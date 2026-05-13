"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";

const FRANCE_CENTER = [46.603354, 1.888334];

export default function DashboardLogisticsMap({
  relayPoints,
  activeRelayId,
  onSelectRelay,
  homeAddress,
  homeLat,
  homeLng,
  onHomeResolved,
  onNearbyRelaysLoaded
}) {
  const [resolvedDropoffs, setResolvedDropoffs] = useState([]);
  const [searchCenter, setSearchCenter] = useState(null);
  const [nearbyRelayPoints, setNearbyRelayPoints] = useState([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [mapNotice, setMapNotice] = useState("");
  const lastAutoSearchRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function resolveDropoffRelayPoints() {
      const next = await Promise.all(
        relayPoints.map(async (relay, index) => ({
          ...relay,
          latLng: relay.hasExactAddress
            ? await resolveRelayLatLng(relay.address, relay.id, index)
            : fallbackLatLng(index),
          isActive: relay.id === activeRelayId
        }))
      );

      if (!cancelled) {
        setResolvedDropoffs(next);
      }
    }

    resolveDropoffRelayPoints();
    return () => {
      cancelled = true;
    };
  }, [relayPoints, activeRelayId]);

  useEffect(() => {
    if (!homeAddress && !homeLat && !homeLng) return;

    let ignore = false;
    async function bootstrapNearbyRelays() {
      setLoadingNearby(true);
      try {
        const result = await fetchNearbyRelays({
          address: homeAddress,
          lat: homeLat,
          lng: homeLng
        });
        if (ignore || !mountedRef.current) return;
        setNearbyRelayPoints(result.relayPoints);
        setSearchCenter(result.center);
        setMapNotice(result.relayPoints.length ? "" : "Aucun point relais detecte dans cette zone.");
        onNearbyRelaysLoaded?.(result.relayPoints);
        onHomeResolved?.(result.center);
      } catch (error) {
        if (ignore || !mountedRef.current) return;
        setMapNotice(error.message || "Recherche des points relais impossible.");
      } finally {
        if (!ignore && mountedRef.current) {
          setLoadingNearby(false);
        }
      }
    }

    bootstrapNearbyRelays();
    return () => {
      ignore = true;
    };
  }, [homeAddress, homeLat, homeLng, onHomeResolved, onNearbyRelaysLoaded]);

  const activeRelay = resolvedDropoffs.find((relay) => relay.id === activeRelayId) || resolvedDropoffs[0] || null;
  const homePosition = Number.isFinite(Number(homeLat)) && Number.isFinite(Number(homeLng))
    ? [Number(homeLat), Number(homeLng)]
    : searchCenter
      ? [Number(searchCenter.lat), Number(searchCenter.lng)]
      : null;

  const bounds = useMemo(() => {
    const coordinates = [
      ...resolvedDropoffs.map((relay) => relay.latLng),
      ...nearbyRelayPoints.map((relay) => [relay.lat, relay.lng]),
      ...(homePosition ? [homePosition] : [])
    ].filter((value) => Array.isArray(value) && value.length === 2);

    if (!coordinates.length) {
      return null;
    }

    return L.latLngBounds(coordinates.map((coordinate) => L.latLng(coordinate[0], coordinate[1]))).pad(0.22);
  }, [resolvedDropoffs, nearbyRelayPoints, homePosition]);

  return (
    <div className="dashboard-logistics-map">
      <MapContainer
        center={homePosition || FRANCE_CENTER}
        zoom={homePosition ? 12 : 6}
        minZoom={5}
        maxZoom={17}
        scrollWheelZoom
        className="dashboard-logistics-map-canvas"
        zoomControl
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />

        <MapViewport bounds={bounds} homePosition={homePosition} activeRelay={activeRelay} />
        <AutoSearchViewport
          homePosition={homePosition}
          loading={loadingNearby}
          lastAutoSearchRef={lastAutoSearchRef}
          onSearchArea={async (center) => {
            setLoadingNearby(true);
            setMapNotice("");
            try {
              const result = await fetchNearbyRelays({ lat: center.lat, lng: center.lng });
              if (!mountedRef.current) return;
              setNearbyRelayPoints(result.relayPoints);
              setSearchCenter(result.center);
              setMapNotice(result.relayPoints.length ? "" : "Aucun point relais detecte dans cette zone.");
              onNearbyRelaysLoaded?.(result.relayPoints);
            } catch (error) {
              if (!mountedRef.current) return;
              setMapNotice(error.message || "Recherche des points relais impossible.");
            } finally {
              if (mountedRef.current) {
                setLoadingNearby(false);
              }
            }
          }}
        />

        {homePosition ? (
          <Marker position={homePosition} icon={buildHomeIcon()}>
            <Popup className="dashboard-logistics-popup">
              <div className="dashboard-logistics-popup-body">
                <strong>Adresse de depart</strong>
                <p>{homeAddress || searchCenter?.label || "Position actuelle du dashboard"}</p>
              </div>
            </Popup>
          </Marker>
        ) : null}

        <NearbyRelayLayer relayPoints={nearbyRelayPoints} />

        {resolvedDropoffs.map((relay) => (
          <Marker
            key={relay.id}
            position={relay.latLng}
            icon={buildDropoffIcon(relay)}
            eventHandlers={{
              click: () => onSelectRelay?.(relay.id)
            }}
          >
            <Popup className="dashboard-logistics-popup">
              <div className="dashboard-logistics-popup-body">
                <strong>{relay.name}</strong>
                <p>{relay.address}</p>
                <div className="dashboard-logistics-popup-meta">
                  <span>{relay.carrier}</span>
                  <span>{relay.parcelCount} colis</span>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {loadingNearby ? <div className="dashboard-map-status">Recherche des points relais...</div> : null}
      {mapNotice ? <div className="dashboard-map-status warning">{mapNotice}</div> : null}
    </div>
  );
}

function MapViewport({ bounds, homePosition, activeRelay }) {
  const map = useMap();

  useEffect(() => {
    if (bounds) {
      map.fitBounds(bounds, { padding: [36, 36] });
      return;
    }

    if (homePosition) {
      map.setView(homePosition, 12);
    }
  }, [bounds, homePosition, map]);

  useEffect(() => {
    if (!activeRelay?.latLng) return;
    map.flyTo(activeRelay.latLng, Math.max(map.getZoom(), 12), { duration: 0.8 });
  }, [activeRelay, map]);

  return null;
}

function AutoSearchViewport({ homePosition, loading, lastAutoSearchRef, onSearchArea }) {
  const map = useMap();

  useEffect(() => {
    if (!homePosition) return;

    const handleMoveEnd = () => {
      if (loading) return;

      const center = map.getCenter();
      const nextCenter = { lat: center.lat, lng: center.lng };
      const lastCenter = lastAutoSearchRef.current;

      if (lastCenter) {
        const distance = center.distanceTo(L.latLng(lastCenter.lat, lastCenter.lng));
        if (distance < 1000) {
          return;
        }
      }

      lastAutoSearchRef.current = nextCenter;
      onSearchArea(nextCenter);
    };

    map.on("moveend", handleMoveEnd);
    return () => {
      map.off("moveend", handleMoveEnd);
    };
  }, [homePosition, loading, lastAutoSearchRef, map, onSearchArea]);

  return null;
}

function NearbyRelayLayer({ relayPoints }) {
  const map = useMap();
  const [viewState, setViewState] = useState(() => ({
    zoom: map.getZoom(),
    bounds: map.getBounds()
  }));

  useEffect(() => {
    const syncView = () => {
      setViewState({
        zoom: map.getZoom(),
        bounds: map.getBounds()
      });
    };

    map.on("zoomend", syncView);
    map.on("moveend", syncView);
    return () => {
      map.off("zoomend", syncView);
      map.off("moveend", syncView);
    };
  }, [map]);

  const clusters = useMemo(() => {
    return clusterRelayPoints(relayPoints, viewState.zoom, viewState.bounds);
  }, [relayPoints, viewState]);

  return (
    <>
      {clusters.map((cluster) =>
        cluster.count === 1 ? (
          <Marker
            key={`nearby-${cluster.relay.id}`}
            position={[cluster.relay.lat, cluster.relay.lng]}
            icon={buildNearbyRelayIcon(cluster.relay.carrier)}
          >
            <Popup className="dashboard-logistics-popup">
              <div className="dashboard-logistics-popup-body">
                <strong>{cluster.relay.name}</strong>
                <p>{cluster.relay.address}</p>
                <div className="dashboard-logistics-popup-meta">
                  <span>{cluster.relay.carrier}</span>
                  <span>{formatDistance(cluster.relay.distanceKm)}</span>
                </div>
              </div>
            </Popup>
          </Marker>
        ) : (
          <Marker
            key={`nearby-cluster-${cluster.key}`}
            position={[cluster.lat, cluster.lng]}
            icon={buildNearbyClusterIcon(cluster.count)}
            eventHandlers={{
              click: () => {
                map.flyTo([cluster.lat, cluster.lng], Math.min(map.getZoom() + 2, 16), { duration: 0.6 });
              }
            }}
          >
            <Popup className="dashboard-logistics-popup">
              <div className="dashboard-logistics-popup-body">
                <strong>{cluster.count} points relais</strong>
                <p>{cluster.topCarrierSummary}</p>
                <div className="dashboard-logistics-popup-meta">
                  <span>Zoom pour detailler</span>
                </div>
              </div>
            </Popup>
          </Marker>
        )
      )}
    </>
  );
}

function buildDropoffIcon(relay) {
  return L.divIcon({
    className: "",
    html: `<div class="dashboard-relay-pin ${relay.urgentCount ? "urgent" : ""} ${relay.isActive ? "active" : ""}"><span>${relay.parcelCount}</span></div>`,
    iconSize: [42, 42],
    iconAnchor: [21, 21],
    popupAnchor: [0, -18]
  });
}

function buildNearbyRelayIcon(carrier) {
  return L.divIcon({
    className: "",
    html: `<div class="dashboard-nearby-pin"><span>${carrierLabel(carrier)}</span></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -12]
  });
}

function buildNearbyClusterIcon(count) {
  return L.divIcon({
    className: "",
    html: `<div class="dashboard-nearby-cluster"><span>${count}</span></div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
    popupAnchor: [0, -16]
  });
}

function buildHomeIcon() {
  return L.divIcon({
    className: "",
    html: `<div class="dashboard-home-pin"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -10]
  });
}

async function fetchNearbyRelays({ address = "", lat = "", lng = "" }) {
  const response = await fetch("/api/logistics/relay-points", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      address,
      lat,
      lng,
      radius: 100000
    })
  });

  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || "Recherche des points relais impossible.");
  }

  return payload;
}

async function resolveRelayLatLng(address, relayId, index) {
  const cacheKey = `dashboard-relay:${relayId}:${address}`;
  const cached = typeof window !== "undefined" ? window.localStorage.getItem(cacheKey) : null;

  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length === 2) {
        return parsed;
      }
    } catch {
      // Ignore invalid cache and refetch.
    }
  }

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=fr&q=${encodeURIComponent(address)}`,
      {
        headers: {
          Accept: "application/json"
        }
      }
    );

    if (!response.ok) {
      return fallbackLatLng(index);
    }

    const payload = await response.json();
    const first = Array.isArray(payload) ? payload[0] : null;
    const lat = Number(first?.lat);
    const lon = Number(first?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return fallbackLatLng(index);
    }

    const latLng = [lat, lon];
    if (typeof window !== "undefined") {
      window.localStorage.setItem(cacheKey, JSON.stringify(latLng));
    }
    return latLng;
  } catch {
    return fallbackLatLng(index);
  }
}

function fallbackLatLng(index) {
  const offsets = [
    [48.8566, 2.3522],
    [45.764, 4.8357],
    [43.6047, 1.4442],
    [50.6292, 3.0573],
    [47.2184, -1.5536],
    [43.2965, 5.3698]
  ];
  return offsets[index % offsets.length];
}

function carrierLabel(carrier) {
  const text = String(carrier || "").trim();
  if (!text) return "R";
  return text.slice(0, 1).toUpperCase();
}

function clusterRelayPoints(relayPoints, zoom, bounds) {
  const paddedBounds = bounds?.pad ? bounds.pad(0.35) : bounds;
  const visibleRelayPoints = Array.isArray(relayPoints)
    ? relayPoints.filter((relay) => {
        if (!paddedBounds) return true;
        return paddedBounds.contains(L.latLng(relay.lat, relay.lng));
      })
    : [];

  const gridSize = getClusterGridSize(zoom);
  const clusters = new Map();

  for (const relay of visibleRelayPoints) {
    const latBucket = Math.floor(relay.lat / gridSize);
    const lngBucket = Math.floor(relay.lng / gridSize);
    const key = `${latBucket}:${lngBucket}`;
    const current = clusters.get(key) || {
      key,
      latTotal: 0,
      lngTotal: 0,
      count: 0,
      relays: [],
      carrierCounts: new Map()
    };

    current.latTotal += relay.lat;
    current.lngTotal += relay.lng;
    current.count += 1;
    current.relays.push(relay);
    current.carrierCounts.set(relay.carrier, (current.carrierCounts.get(relay.carrier) || 0) + 1);
    clusters.set(key, current);
  }

  return [...clusters.values()].map((cluster) => {
    if (cluster.count === 1) {
      return {
        key: cluster.key,
        count: 1,
        relay: cluster.relays[0]
      };
    }

    const topCarrierSummary = [...cluster.carrierCounts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 3)
      .map(([carrier, count]) => `${carrier} : ${count}`)
      .join(" • ");

    return {
      key: cluster.key,
      count: cluster.count,
      lat: cluster.latTotal / cluster.count,
      lng: cluster.lngTotal / cluster.count,
      topCarrierSummary
    };
  });
}

function getClusterGridSize(zoom) {
  if (zoom >= 15) return 0.0035;
  if (zoom >= 13) return 0.008;
  if (zoom >= 11) return 0.016;
  if (zoom >= 9) return 0.035;
  if (zoom >= 7) return 0.08;
  return 0.16;
}

function formatDistance(value) {
  const distance = Number(value || 0);
  if (!Number.isFinite(distance) || distance <= 0) return "Distance inconnue";
  if (distance < 1) return `${Math.round(distance * 1000)} m`;
  return `${distance.toFixed(1)} km`;
}
