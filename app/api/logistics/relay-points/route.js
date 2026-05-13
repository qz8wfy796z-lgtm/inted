import { NextResponse } from "next/server";

const DEFAULT_RADIUS = 100000;
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter"
];

export async function POST(request) {
  try {
    const payload = await request.json();
    const radius = normalizeRadius(payload.radius);

    let location = null;
    if (payload.address) {
      location = await geocodeAddress(String(payload.address).trim());
    } else if (isFiniteNumber(payload.lat) && isFiniteNumber(payload.lng)) {
      location = {
        lat: Number(payload.lat),
        lng: Number(payload.lng),
        label: ""
      };
    }

    if (!location) {
      return NextResponse.json({ ok: false, error: "Adresse ou coordonnees manquantes." }, { status: 400 });
    }

    const relayPoints = await fetchNearbyRelayPoints(location.lat, location.lng, radius);
    return NextResponse.json({
      ok: true,
      center: location,
      relayPoints
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message || "Recherche des points relais impossible."
      },
      { status: 400 }
    );
  }
}

async function geocodeAddress(address) {
  const response = await fetch(
    `https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(address)}&limit=1&autocomplete=1`,
    {
      headers: { Accept: "application/json" },
      cache: "no-store"
    }
  );

  if (!response.ok) {
    throw new Error("Impossible de geocoder l'adresse de depart.");
  }

  const payload = await response.json();
  const first = Array.isArray(payload?.features) ? payload.features[0] : null;
  const lat = Number(first?.geometry?.coordinates?.[1]);
  const lng = Number(first?.geometry?.coordinates?.[0]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new Error("Adresse introuvable. Precise davantage la ville ou le code postal.");
  }

  return {
    lat,
    lng,
    label: first?.properties?.label || address
  };
}

async function fetchNearbyRelayPoints(lat, lng, radius) {
  const radii = [...new Set([Math.floor(radius * 0.35), Math.floor(radius * 0.6), Math.floor(radius * 0.8), radius])].filter((value) => value >= 1500);
  const queryFactory = (currentRadius) => [
    `[out:json][timeout:25];nwr(around:${currentRadius},${lat},${lng})[brand~"Mondial Relay|Chronopost|Relais Colis|Pickup Station|Shop2Shop",i];out center tags;`,
    `[out:json][timeout:25];nwr(around:${currentRadius},${lat},${lng})[operator~"Mondial Relay|Chronopost|Relais Colis|La Poste|Pickup",i];out center tags;`,
    `[out:json][timeout:25];nwr(around:${currentRadius},${lat},${lng})[amenity~"parcel_locker|post_office",i][name~"Mondial Relay|Chronopost|Relais Colis|Pickup|Shop2Shop|La Poste",i];out center tags;`,
    `[out:json][timeout:25];nwr(around:${currentRadius},${lat},${lng})[name~"Mondial Relay|Chronopost|Relais Colis|Pickup|Shop2Shop",i];out center tags;`
  ];

  const queries = radii.flatMap((currentRadius) => queryFactory(currentRadius));
  const payloads = await Promise.all(
    queries.map(async (query) => {
      return fetchOverpassJson(query);
    })
  );

  const elements = payloads.flatMap((payload) => (Array.isArray(payload?.elements) ? payload.elements : []));
  if (!elements.length) {
    throw new Error("Aucun point relais detecte dans cette zone.");
  }

  const deduped = new Map();

  for (const element of elements) {
    const tags = element?.tags || {};
    const pointLat = Number(element?.lat ?? element?.center?.lat);
    const pointLng = Number(element?.lon ?? element?.center?.lon);
    if (!Number.isFinite(pointLat) || !Number.isFinite(pointLng)) continue;

    const name = cleanText(firstDefined(tags.name, tags.brand, tags.operator));
    const address = formatAddress(tags);
    const carrier = cleanText(firstDefined(tags.brand, tags.operator, inferCarrierFromName(name)));
    const key = `${name}-${address}-${pointLat.toFixed(4)}-${pointLng.toFixed(4)}`;
    if (!name || deduped.has(key)) continue;

    deduped.set(key, {
      id: `${element.type}_${element.id}`,
      name,
      address: address || "Adresse non precisee",
      carrier: normalizeCarrierName(carrier || "Point relais"),
      lat: pointLat,
      lng: pointLng
    });
  }

  return [...deduped.values()]
    .map((relay) => ({
      ...relay,
      distanceKm: haversineDistanceKm(lat, lng, relay.lat, relay.lng)
    }))
    .sort((left, right) => left.distanceKm - right.distanceKm);
}

function formatAddress(tags) {
  const parts = [
    firstDefined(tags["addr:housenumber"], ""),
    firstDefined(tags["addr:street"], ""),
    firstDefined(tags["addr:postcode"], ""),
    firstDefined(tags["addr:city"], "")
  ]
    .map((value) => cleanText(value))
    .filter(Boolean);

  return parts.join(" ").replace(/\s{2,}/g, " ").trim();
}

function inferCarrierFromName(name) {
  const normalized = cleanText(name).toLowerCase();
  if (normalized.includes("mondial")) return "Mondial Relay";
  if (normalized.includes("chronopost")) return "Chronopost";
  if (normalized.includes("relais colis")) return "Relais Colis";
  if (normalized.includes("pickup")) return "Pickup";
  if (normalized.includes("poste")) return "La Poste";
  return "";
}

function normalizeCarrierName(value) {
  const normalized = cleanText(value).toLowerCase();
  if (normalized.includes("mondial")) return "Mondial Relay";
  if (normalized.includes("chronopost")) return "Chronopost";
  if (normalized.includes("relais colis")) return "Relais Colis";
  if (normalized.includes("pickup")) return "Pickup";
  if (normalized.includes("poste")) return "La Poste";
  return cleanText(value) || "Point relais";
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function cleanText(value) {
  return String(value || "").trim();
}

function isFiniteNumber(value) {
  return Number.isFinite(Number(value));
}

function normalizeRadius(value) {
  const radius = Number(value || DEFAULT_RADIUS);
  if (!Number.isFinite(radius)) return DEFAULT_RADIUS;
  return Math.min(Math.max(radius, 1500), 100000);
}

async function fetchOverpassJson(query) {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          Accept: "application/json",
          "User-Agent": "vinted-resale-ops/1.0"
        },
        body: query,
        cache: "no-store",
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!response.ok) {
        continue;
      }

      return response.json();
    } catch {
      continue;
    }
  }

  return { elements: [] };
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRadians = (value) => (value * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(deltaLng / 2) ** 2;
  return 2 * earthRadiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
