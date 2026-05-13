"use client";
import dynamic from "next/dynamic";
import { useDeferredValue, useEffect, useState, useTransition } from "react";
import {
  AlarmClock,
  ArrowDownToLine,
  ArrowUpRight,
  BadgeEuro,
  BellRing,
  ChevronDown,
  FileBarChart2,
  Filter,
  Gauge,
  Mail,
  Package2,
  Printer,
  RefreshCcw,
  Route,
  ScanSearch,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Upload
} from "lucide-react";
import AppSidebar from "@/components/app-sidebar";
import { formatCurrency, formatDate, toValidDate } from "@/lib/utils";

const STATUS_OPTIONS = ["all", "paid", "shipped", "completed"];
const PAGE_SOURCE = "vinted-dashboard-page";
const EXTENSION_SOURCE = "vinted-repost-extension";
const DashboardLogisticsMap = dynamic(() => import("@/components/dashboard-logistics-map"), {
  ssr: false
});
const ApexChart = dynamic(() => import("react-apexcharts"), {
  ssr: false
});
export default function DashboardShell({ initialData, initialSettings, currentUser = null }) {
  const [data, setData] = useState(normalizeDashboard(initialData));
  const [settingsForm, setSettingsForm] = useState(normalizeSettings(initialSettings));
  const [addressSuggestions, setAddressSuggestions] = useState([]);
  const [addressSuggesting, setAddressSuggesting] = useState(false);
  const [filters, setFilters] = useState({ status: "all", minProfit: 0, search: "", period: "365" });
  const [csvValue, setCsvValue] = useState("");
  const [shipmentForm, setShipmentForm] = useState({ saleId: "", pdfUrl: "", printUrl: "" });
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);
  const [nearbyRelayPoints, setNearbyRelayPoints] = useState([]);
  const [syncPending, startSync] = useTransition();
  const [csvPending, startCsv] = useTransition();
  const [shipmentPending, startShipment] = useTransition();
  const [settingsPending, startSettings] = useTransition();
  const [diagnosticPending, startDiagnostic] = useTransition();
  const [notice, setNotice] = useState("");
  const [diagnostic, setDiagnostic] = useState(null);
  const [bridgeLinked, setBridgeLinked] = useState(false);
  const deferredSearch = useDeferredValue(filters.search);

  const filteredSales = data.sales.filter((sale) => {
    const matchesPeriod = withinPeriod(sale.saleDate, filters.period);
    const matchesStatus = filters.status === "all" || sale.status === filters.status;
    const matchesProfit = sale.grossProfit >= Number(filters.minProfit || 0);
    const query = deferredSearch.trim().toLowerCase();
    const matchesSearch =
      !query ||
      sale.productName.toLowerCase().includes(query) ||
      sale.sku.toLowerCase().includes(query);
    return matchesPeriod && matchesStatus && matchesProfit && matchesSearch;
  });

  const filteredProfit = filteredSales.reduce((sum, sale) => sum + sale.grossProfit, 0);
  const filteredRevenue = filteredSales.reduce((sum, sale) => sum + sale.salePrice, 0);
  const syncReady = isVintedConfigured(settingsForm);
  const toolCards = buildToolCards(data, syncReady);
  const quickActions = buildQuickActions(data, syncReady);
  const [selectedRelayIds, setSelectedRelayIds] = useState(
    data.logistics.relayPoints.filter((relay) => relay.hasExactAddress).map((relay) => relay.id)
  );
  const [activeRelayId, setActiveRelayId] = useState(data.logistics.relayPoints[0]?.id || "");

  useEffect(() => {
    const availableIds = new Set(data.logistics.relayPoints.map((relay) => relay.id));
    setSelectedRelayIds((previous) => {
      const kept = previous.filter((relayId) => availableIds.has(relayId));
      if (kept.length) return kept;
      return data.logistics.relayPoints.filter((relay) => relay.hasExactAddress).map((relay) => relay.id);
    });
    setActiveRelayId((previous) => {
      if (previous && availableIds.has(previous)) return previous;
      return data.logistics.relayPoints[0]?.id || "";
    });
  }, [data.logistics.relayPoints]);

  const activeRelay =
    data.logistics.relayPoints.find((relay) => relay.id === activeRelayId) || data.logistics.relayPoints[0] || null;
  const visibleRelayPoints = data.logistics.relayPoints.filter((relay) => relay.hasExactAddress);
  const routeTargets = data.logistics.relayPoints.filter(
    (relay) => selectedRelayIds.includes(relay.id) && relay.hasExactAddress
  );
  const dropoffCarrierSummary = summarizeCarrierCounts(
    data.logistics.relayPoints,
    (relay) => relay.carrier,
    (relay) => relay.parcelCount
  );
  const nearbyCarrierSummary = summarizeCarrierCounts(
    nearbyRelayPoints,
    (relay) => relay.carrier,
    () => 1
  );

  useEffect(() => {
    const query = String(settingsForm.logisticsHomeAddress || "").trim();
    if (query.length < 2 || (settingsForm.logisticsHomeLat && settingsForm.logisticsHomeLng)) {
      setAddressSuggestions([]);
      return;
    }

    let active = true;
    const timeout = setTimeout(async () => {
      setAddressSuggesting(true);
      try {
        const result = await readJson("/api/logistics/address-suggest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query,
            lat: settingsForm.logisticsHomeLat,
            lng: settingsForm.logisticsHomeLng
          })
        });

        if (active) {
          setAddressSuggestions(Array.isArray(result.suggestions) ? result.suggestions : []);
        }
      } catch {
        if (active) {
          setAddressSuggestions([]);
        }
      } finally {
        if (active) {
          setAddressSuggesting(false);
        }
      }
    }, 260);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [settingsForm.logisticsHomeAddress, settingsForm.logisticsHomeLat, settingsForm.logisticsHomeLng]);

  async function loadDashboard() {
    const nextData = await readJson("/api/dashboard");
    setData(normalizeDashboard(nextData));
  }

  useEffect(() => {
    let active = true;

    async function registerDashboardBridge() {
      try {
        const result = await readJson("/api/extension/bridge-config");
        if (!active) return;

        setSettingsForm((prev) => ({
          ...prev,
          extensionBridgeKey: result.bridgeKey || prev.extensionBridgeKey
        }));

        window.postMessage(
          {
            source: PAGE_SOURCE,
            type: "register-dashboard-bridge",
            bridgeKey: result.bridgeKey
          },
          window.location.origin
        );
      } catch {
        // The dashboard can still be used without the extension bridge.
      }
    }

    function handleExtensionMessage(event) {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }

      const payload = event.data;
      if (!payload || payload.source !== EXTENSION_SOURCE) {
        return;
      }

      if (payload.type === "bridge-ready") {
        registerDashboardBridge();
        return;
      }

      if (payload.type === "bridge-registration") {
        setBridgeLinked(Boolean(payload.ok));
        if (!payload.ok && payload.message) {
          setNotice(payload.message);
        }
        return;
      }

      if (payload.type !== "vinted-bridge-sync") {
        return;
      }

      if (payload.status === "success") {
        setBridgeLinked(true);
        if (payload.settings) {
          setSettingsForm((prev) => ({
            ...prev,
            ...normalizeSettings(payload.settings),
            extensionBridgeKey: prev.extensionBridgeKey
          }));
        }
        window.localStorage.setItem("vinted-bridge:last-success", new Date().toISOString());
        setNotice(
          `Connexion Vinted etablie avec succes ! ${payload.importedSales || 0} ventes synchronisees, ${payload.inventoryCount || 0} annonces detectees.`
        );
        loadDashboard().catch(() => {
          setNotice("Connexion Vinted etablie, mais le rechargement du dashboard a echoue.");
        });
        return;
      }

      if (payload.status === "error") {
        setNotice(payload.message || "La synchronisation Vinted depuis l'extension a echoue.");
      }
    }

    window.addEventListener("message", handleExtensionMessage);
    registerDashboardBridge();

    return () => {
      active = false;
      window.removeEventListener("message", handleExtensionMessage);
    };
  }, []);

  function runVintedSync({ silent = false } = {}) {
    startSync(async () => {
      try {
        const result = await readJson("/api/sync/vinted", { method: "POST" });
        if (result.ok) {
          if (!silent) setNotice(`${result.imported} ventes synchronisees depuis Vinted.`);
          await loadDashboard();
        }
      } catch (error) {
        if (!silent) setNotice(error.message || "Synchronisation Vinted impossible.");
      }
    });
  }

  function refreshDashboard() {
    startSync(async () => {
      await loadDashboard();
    });
  }

  function submitCsv() {
    startCsv(async () => {
      try {
        const result = await readJson("/api/imports/csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ csv: csvValue })
        });
        setNotice(result.ok ? "Import CSV termine." : result.error || "Import impossible.");
        if (result.ok) {
          setCsvValue("");
          await loadDashboard();
        }
      } catch (error) {
        setNotice(error.message || "Import impossible.");
      }
    });
  }

  function saveSettings() {
    startSettings(async () => {
      try {
        const result = await readJson("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(settingsForm)
        });

        if (result.ok) {
          setSettingsForm(normalizeSettings(result.settings));
          setNotice("Configuration Vinted enregistree.");
        }
      } catch (error) {
        setNotice(error.message || "Impossible d'enregistrer la configuration Vinted.");
      }
    });
  }

  function saveShipment() {
    startShipment(async () => {
      try {
        const result = await readJson("/api/shipments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(shipmentForm)
        });
        setNotice(result.ok ? "Bordereau mis a jour." : result.error);
        if (result.ok) {
          setShipmentForm({ saleId: "", pdfUrl: "", printUrl: "" });
          await loadDashboard();
        }
      } catch (error) {
        setNotice(error.message || "Mise a jour du bordereau impossible.");
      }
    });
  }

  function runDiagnostic() {
    startDiagnostic(async () => {
      try {
        const result = await readJson("/api/vinted/diagnostic");
        setDiagnostic(result.diagnosis || null);
        setNotice("Diagnostic Vinted termine.");
      } catch (error) {
        setNotice(error.message || "Diagnostic Vinted impossible.");
      }
    });
  }

  function toggleRelaySelection(relayId) {
    setSelectedRelayIds((previous) =>
      previous.includes(relayId) ? previous.filter((id) => id !== relayId) : [...previous, relayId]
    );
  }

  function openRoutePlanner() {
    const url = buildGoogleMapsRouteUrl(routeTargets);
    if (!url) {
      setNotice("Aucune adresse exploitable disponible pour calculer l'itineraire.");
      return;
    }

    window.open(url, "_blank", "noopener,noreferrer");
  }

  function chooseAddressSuggestion(suggestion) {
    setSettingsForm((prev) => ({
      ...prev,
      logisticsHomeAddress: suggestion.label,
      logisticsHomeLat: String(suggestion.lat),
      logisticsHomeLng: String(suggestion.lng)
    }));
    setAddressSuggestions([]);
  }

  return (
    <main className="dashboard-app fade-in-screen">
      <AppSidebar active="dashboard" syncReady={syncReady} currentUser={currentUser} isAdmin={Boolean(currentUser?.isAdmin)} />

      <section className="workspace-shell">
        <header className="hero-shell">
          <div className="hero-copy">
            <h1>Dashboard Vinted</h1>
          </div>

          <div className="hero-actions">
            <select
              className="period-select"
              value={filters.period}
              onChange={(event) => setFilters((prev) => ({ ...prev, period: event.target.value }))}
            >
              <option value="30">30 jours</option>
              <option value="90">90 jours</option>
              <option value="365">12 mois</option>
              <option value="all">Depuis le debut</option>
            </select>
            <button className="button secondary" onClick={refreshDashboard} disabled={syncPending}>
              <Filter size={16} />
              Actualiser
            </button>
            <button className="button" onClick={() => runVintedSync()} disabled={syncPending || !syncReady}>
              <RefreshCcw size={16} />
              {syncPending ? "Sync..." : "Synchroniser Vinted"}
            </button>
          </div>
        </header>

        {notice ? <div className="notice">{notice}</div> : null}
        <section className="summary-strip">
          <Kpi
            label="CA total"
            value={formatCurrency(data.kpis.totalRevenue)}
            meta={`${formatCurrency(filteredRevenue)} sur ${periodLabel(filters.period)}`}
            icon={BadgeEuro}
          />
          <Kpi
            label="Benefice net"
            value={formatCurrency(data.kpis.totalProfit)}
            meta={`${formatCurrency(filteredProfit)} sur ${periodLabel(filters.period)}`}
            icon={TrendingUp}
          />
          <Kpi
            label="Panier moyen"
            value={formatCurrency(data.kpis.averageBasket)}
            meta={`${data.kpis.totalSales} ventes suivies`}
            icon={ShoppingBag}
          />
          <Kpi
            label="ROI global"
            value={`${data.kpis.roi.toFixed(1)}%`}
            meta={`${data.operations.stockCount} pieces en stock`}
            icon={Gauge}
          />
        </section>

        <section className="hero-grid">
          <article className="feature-panel surface-highlight">
            <PerformanceSpotlight
              monthlySeries={data.monthlySeries}
              projectionValue={data.forecast.nextMonthProfit}
              projectionConfidence={data.forecast.confidence}
            />
          </article>

        </section>
      </section>
    </main>
  );
}

function Kpi({ label, value, meta, icon: Icon }) {
  return (
    <article className="kpi">
      <div className="kpi-top">
        <span>{label}</span>
        <Icon size={18} />
      </div>
      <strong>{value}</strong>
      {meta ? <p>{meta}</p> : null}
    </article>
  );
}

function PerformanceSpotlight({
  monthlySeries,
  projectionValue,
  projectionConfidence
}) {
  const [hoveredPointIndex, setHoveredPointIndex] = useState(-1);
  const chartData = buildPerformanceChartData(monthlySeries, projectionValue);
  const displayedStats =
    hoveredPointIndex >= 0 && chartData.points[hoveredPointIndex]
      ? chartData.points[hoveredPointIndex]
      : chartData.aggregate;
  const chartOptions = {
    chart: {
      id: "vinted-performance-spotlight",
      type: "area",
      toolbar: { show: false },
      zoom: { enabled: false },
      background: "transparent",
      foreColor: "#94a3b8",
      animations: {
        enabled: true,
        easing: "easeinout",
        speed: 900
      },
      events: {
        mouseMove: (_event, _chartContext, config) => {
          if (typeof config?.dataPointIndex === "number" && config.dataPointIndex >= 0) {
            setHoveredPointIndex(config.dataPointIndex);
          }
        },
        dataPointMouseEnter: (_event, _chartContext, config) => {
          setHoveredPointIndex(config?.dataPointIndex ?? -1);
        },
        mouseLeave: () => {
          setHoveredPointIndex(-1);
        }
      }
    },
    stroke: {
      curve: "smooth",
      width: [4, 3, 3],
      dashArray: [0, 0, 8]
    },
    colors: ["#3b82f6", "#60a5fa", "#93c5fd"],
    dataLabels: {
      enabled: false
    },
    fill: {
      type: ["gradient", "solid", "solid"],
      gradient: {
        shade: "dark",
        type: "vertical",
        shadeIntensity: 0.25,
        gradientToColors: ["rgba(59,130,246,0.02)"],
        inverseColors: false,
        opacityFrom: 0.52,
        opacityTo: 0.02,
        stops: [0, 80, 100]
      },
      opacity: [1, 0]
    },
    grid: {
      borderColor: "rgba(148,163,184,0.12)",
      strokeDashArray: 5,
      xaxis: {
        lines: { show: false }
      }
    },
    xaxis: {
      categories: chartData.categories,
      axisBorder: { show: false },
      axisTicks: { show: false },
      labels: {
        style: {
          colors: "#94a3b8",
          fontSize: "12px",
          fontFamily: "Inter, Segoe UI, Roboto, sans-serif"
        }
      }
    },
    yaxis: {
      labels: {
        formatter: (value) => `${Math.round(value)}€`,
        style: {
          colors: "#94a3b8",
          fontSize: "12px",
          fontFamily: "JetBrains Mono, Inter, monospace"
        }
      }
    },
    legend: {
      show: false
    },
    tooltip: {
      theme: "dark",
      shared: true,
      intersect: false,
      custom: ({ dataPointIndex }) => {
        const point = chartData.points[dataPointIndex];
        if (!point) return "";

        return `
          <div class="performance-tooltip">
            <strong>${point.label}</strong>
            <div class="performance-tooltip-row">
              <span>Chiffre d'affaires</span>
              <b>${formatCurrency(point.revenue)}</b>
            </div>
            <div class="performance-tooltip-row">
              <span>Benefice</span>
              <b>${formatCurrency(point.profit)}</b>
            </div>
          </div>
        `;
      },
      y: {
        formatter: (value) => formatCurrency(value || 0)
      }
    },
    markers: {
      size: [0, 0, 4],
      strokeColors: ["#3b82f6", "#60a5fa", "#bfdbfe"],
      strokeWidth: 0,
      hover: {
        sizeOffset: 3
      }
    },
    states: {
      hover: {
        filter: {
          type: "lighten",
          value: 0.12
        }
      }
    },
    annotations: {
      points: [
        ...(hoveredPointIndex >= 0 && chartData.points[hoveredPointIndex]
          ? [
              {
                x: chartData.categories[hoveredPointIndex],
                y: chartData.points[hoveredPointIndex].revenue,
                marker: {
                  size: 8,
                  fillColor: "#f5f5f5",
                  strokeColor: "#3b82f6",
                  strokeWidth: 5
                }
              }
            ]
          : []),
        {
          x: chartData.categories[chartData.categories.length - 1],
          y: projectionValue,
          marker: {
            size: 6,
            fillColor: "#bfdbfe",
            strokeColor: "#3b82f6",
            strokeWidth: 3
          },
          label: {
            borderColor: "rgba(59,130,246,0.35)",
            style: {
              background: "#0f172a",
              color: "#f5f5f5",
              fontSize: "11px",
              fontWeight: 700
            },
            text: `Projection ${formatCurrency(projectionValue)}`
          }
        }
      ]
    }
  };

  const cardItems = [
      {
        label: "Revenue annuel",
        value: formatCurrency(displayedStats.revenue),
        meta: hoveredPointIndex >= 0 ? `CA de ${displayedStats.label}` : "Cumul des ventes affichees"
      },
      {
        label: "Ventes totales",
        value: String(displayedStats.salesCount),
        meta: hoveredPointIndex >= 0 ? `Ventes sur ${displayedStats.label}` : "Transactions conclues"
      },
      {
        label: "Panier moyen",
        value: formatCurrency(displayedStats.averageBasket),
        meta: hoveredPointIndex >= 0 ? `Panier moyen sur ${displayedStats.label}` : "Par commande"
      }
    ];

  return (
    <div className="performance-spotlight">
      <div className="section-head performance-head">
        <div>
          <p className="eyebrow">Performance</p>
          <h2>Evolution mensuelle et projection IA</h2>
        </div>
        <div className="performance-projection-badge">
          <span>{hoveredPointIndex >= 0 ? "Periode active" : "Projection"}</span>
          <strong>{formatCurrency(projectionValue)}</strong>
          <em>{hoveredPointIndex >= 0 ? displayedStats.label : projectionConfidence}</em>
        </div>
      </div>

      <div className="performance-kpi-grid">
        {cardItems.map((item) => (
          <article
            key={item.label}
            className={`performance-kpi-card ${hoveredPointIndex >= 0 ? "active" : ""}`}
          >
            <span>{item.label}</span>
            <strong>{item.value}</strong>
            <em>{item.meta}</em>
          </article>
        ))}
      </div>

      <div className="performance-chart-shell">
        <ApexChart options={chartOptions} series={chartData.series} type="area" height={360} />
      </div>
    </div>
  );
}

function MiniStat({ label, value }) {
  return (
    <div className="mini-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function DiagnosticStep({ title, step }) {
  return (
    <div className={`diagnostic-step ${step?.ok ? "ok" : "fail"}`}>
      <strong>{title}</strong>
      <span>{step?.ok ? "OK" : "Echec"}</span>
      <p>{step?.detail || "Aucun detail."}</p>
    </div>
  );
}

function StatusPill({ ready }) {
  return <span className={`status-pill ${ready ? "ready" : "warn"}`}>{ready ? "Pret a sync" : "Setup requis"}</span>;
}

async function readJson(url, init) {
  const response = await fetch(url, init);
  const text = await response.text();
  let payload = {};

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error("Le serveur a renvoye une reponse invalide.");
    }
  }

  if (!response.ok) {
    throw new Error(payload.error || "Une erreur serveur est survenue.");
  }

  return payload;
}

function normalizeDashboard(input) {
  return {
    kpis: {
      totalRevenue: Number(input?.kpis?.totalRevenue || 0),
      totalProfit: Number(input?.kpis?.totalProfit || 0),
      totalSales: Number(input?.kpis?.totalSales || 0),
      totalPurchases: Number(input?.kpis?.totalPurchases || 0),
      totalFees: Number(input?.kpis?.totalFees || 0),
      averageBasket: Number(input?.kpis?.averageBasket || 0),
      roi: Number(input?.kpis?.roi || 0)
    },
    monthlySeries: Array.isArray(input?.monthlySeries) ? input.monthlySeries : [],
    sales: Array.isArray(input?.sales) ? input.sales : [],
    purchases: Array.isArray(input?.purchases) ? input.purchases : [],
    imports: Array.isArray(input?.imports) ? input.imports : [],
    alerts: Array.isArray(input?.alerts) ? input.alerts : [],
    inventory: {
      dormant: Array.isArray(input?.inventory?.dormant) ? input.inventory.dormant : [],
      listingsHealth: {
        profitableAlerts: Number(input?.inventory?.listingsHealth?.profitableAlerts || 0),
        dormantCount: Number(input?.inventory?.listingsHealth?.dormantCount || 0),
        averageEstimatedMarkup: Number(input?.inventory?.listingsHealth?.averageEstimatedMarkup || 0)
      }
    },
    operations: {
      stockCount: Number(input?.operations?.stockCount || 0),
      shipmentQueue: Number(input?.operations?.shipmentQueue || 0),
      lastImportLabel: input?.operations?.lastImportLabel || "Aucune sync",
      activityFeed: Array.isArray(input?.operations?.activityFeed) ? input.operations.activityFeed : []
    },
    logistics: {
      totalDropoffs: Number(input?.logistics?.totalDropoffs || 0),
      relayCount: Number(input?.logistics?.relayCount || 0),
      urgentDropoffs: Number(input?.logistics?.urgentDropoffs || 0),
      routeReadyCount: Number(input?.logistics?.routeReadyCount || 0),
      relayPoints: Array.isArray(input?.logistics?.relayPoints)
        ? input.logistics.relayPoints.map((relay) => ({
            ...relay,
            parcelCount: Number(relay?.parcelCount || 0),
            urgentCount: Number(relay?.urgentCount || 0),
            hasExactAddress: Boolean(relay?.hasExactAddress),
            buyers: Array.isArray(relay?.buyers) ? relay.buyers : [],
            coordinates: {
              x: Number(relay?.coordinates?.x || 50),
              y: Number(relay?.coordinates?.y || 50)
            }
          }))
        : []
    },
    forecast: {
      nextMonthProfit: Number(input?.forecast?.nextMonthProfit || 0),
      confidence: input?.forecast?.confidence || "low"
    },
    coach: {
      tips: Array.isArray(input?.coach?.tips) ? input.coach.tips : [],
      weekly: input?.coach?.weekly || null
    }
  };
}

  function normalizeSettings(input) {
    return {
      vintedAccessToken: input?.vintedAccessToken || "",
      vintedRefreshToken: input?.vintedRefreshToken || "",
      vintedCsrfToken: input?.vintedCsrfToken || "",
      vintedUserId: input?.vintedUserId || "",
      vintedCookie: input?.vintedCookie || "",
      vintedDressingIdentifier: input?.vintedDressingIdentifier || "",
      vintedSyncStatus: input?.vintedSyncStatus || "all",
      logisticsHomeAddress: input?.logisticsHomeAddress || "",
      logisticsHomeLat: input?.logisticsHomeLat || "",
      logisticsHomeLng: input?.logisticsHomeLng || "",
      extensionBridgeKey: input?.extensionBridgeKey || ""
    };
  }

function isVintedConfigured(settings) {
  return Boolean(settings?.vintedRefreshToken);
}

function TrendChart({ data }) {
  if (!data.length) {
    return <div className="empty-inline">Aucune evolution disponible pour le moment.</div>;
  }

  const peakRevenue = Math.max(...data.map((item) => item.revenue), 1);
  const peakProfit = Math.max(...data.map((item) => item.profit), 1);

  return (
    <div className="trend-chart">
      {data.map((item) => (
        <div key={item.month} className="trend-row">
          <div className="trend-meta">
            <strong>{formatMonthLabel(item.month)}</strong>
            <span>{item.salesCount} ventes</span>
          </div>
          <div className="trend-bars">
            <div className="trend-bar revenue" style={{ width: `${Math.max((item.revenue / peakRevenue) * 100, 10)}%` }}>
              <span>{formatCurrency(item.revenue)}</span>
            </div>
            <div className="trend-bar profit" style={{ width: `${Math.max((item.profit / peakProfit) * 100, 10)}%` }}>
              <span>{formatCurrency(item.profit)}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function buildPerformanceChartData(monthlySeries, projectionValue) {
  const sourceSeries = Array.isArray(monthlySeries) ? monthlySeries : [];
  const sortedSeries = [...sourceSeries]
    .filter((item) => item?.month)
    .sort((left, right) => String(left.month).localeCompare(String(right.month)))
    .slice(-7);
  const labels = sortedSeries.map((item) => formatMonthLabelShort(item.month));
  const revenueSeries = sortedSeries.map((item) => Number(item.revenue || 0));
  const profitSeries = sortedSeries.map((item) => Number(item.profit || 0));
  const salesCountSeries = sortedSeries.map((item) => Number(item.salesCount || 0));
  const projectionCategories = [...labels, "Proj."];
  const actualWithProjectionGap = [...revenueSeries, null];
  const projectionSeries = new Array(labels.length - 1).fill(null);
  projectionSeries.push(revenueSeries[revenueSeries.length - 1] || 0, projectionValue);
  const points = projectionCategories.map((label, index) => ({
    label,
    revenue: Number(revenueSeries[index] || 0),
    profit: Number(profitSeries[index] || 0),
    salesCount: Number(salesCountSeries[index] || 0),
    averageBasket: Number(salesCountSeries[index] || 0) > 0 ? Number(revenueSeries[index] || 0) / Number(salesCountSeries[index] || 0) : 0
  }));
  const aggregateRevenue = revenueSeries.reduce((sum, value) => sum + Number(value || 0), 0);
  const aggregateSalesCount = salesCountSeries.reduce((sum, value) => sum + Number(value || 0), 0);

  return {
    categories: projectionCategories,
    points,
    aggregate: {
      label: "Periode",
      revenue: aggregateRevenue,
      profit: profitSeries.reduce((sum, value) => sum + Number(value || 0), 0),
      salesCount: aggregateSalesCount,
      averageBasket: aggregateSalesCount > 0 ? aggregateRevenue / aggregateSalesCount : 0
    },
    series: [
      {
        name: "Revenue",
        data: actualWithProjectionGap
      },
      {
        name: "Benefice",
        data: [...profitSeries, null]
      },
      {
        name: "Projection",
        data: projectionSeries
      }
    ]
  };
}

function formatMonthLabelShort(monthValue) {
  const safeDate = toValidDate(monthValue);
  if (!safeDate) return "";

  const month = safeDate.getUTCMonth();
  return ["Jan", "Fev", "Mars", "Avr", "Mai", "Juin", "Juil", "Aout", "Sept", "Oct", "Nov", "Dec"][month] || "";
}

function withinPeriod(dateValue, period) {
  if (period === "all") return true;
  const date = toValidDate(dateValue);
  if (!date) return false;
  const days = Number(period || 0);
  const ms = days * 24 * 60 * 60 * 1000;
  return Date.now() - date.getTime() <= ms;
}

function periodLabel(period) {
  if (period === "all") return "tout l'historique";
  if (period === "30") return "30 jours";
  if (period === "90") return "90 jours";
  return "12 mois";
}

function formatMonthLabel(monthKey) {
  const date = toValidDate(`${monthKey}-01`);
  if (!date) return monthKey;
  return new Intl.DateTimeFormat("fr-FR", {
    month: "short",
    year: "numeric"
  }).format(date);
}

function buildGoogleMapsRouteUrl(relays) {
  const addresses = relays
    .map((relay) => String(relay.address || "").trim())
    .filter((address) => address && !/a confirmer/i.test(address));

  if (!addresses.length) {
    return "";
  }

  if (addresses.length === 1) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addresses[0])}`;
  }

  const origin = addresses[0];
  const destination = addresses[addresses.length - 1];
  const waypoints = addresses.slice(1, -1);
  const params = new URLSearchParams({
    api: "1",
    origin,
    destination,
    travelmode: "driving"
  });

  if (waypoints.length) {
    params.set("waypoints", waypoints.join("|"));
  }

  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function summarizeCarrierCounts(items, getCarrier, getCount) {
  const grouped = new Map();

  for (const item of items || []) {
    const carrier = normalizeCarrierLabel(getCarrier(item));
    const current = grouped.get(carrier) || 0;
    grouped.set(carrier, current + Number(getCount(item) || 0));
  }

  return [...grouped.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([carrier, count]) => ({ carrier, count }));
}

function normalizeCarrierLabel(value) {
  const text = String(value || "").trim().toLowerCase();
  if (text.includes("mondial")) return "Mondial Relay";
  if (text.includes("chronopost")) return "Chronopost";
  if (text.includes("relais colis")) return "Relais Colis";
  if (text.includes("pickup")) return "Pickup";
  if (text.includes("poste")) return "La Poste";
  return String(value || "Point relais").trim() || "Point relais";
}

function formatCarrierSummary(summary, unit) {
  if (!summary.length) {
    return unit === "colis" ? "Aucun colis detecte" : "Aucun relais detecte";
  }

  return summary
    .map(({ carrier, count }) => `${carrier} : ${count} ${unit}`)
    .join(" • ");
}

function buildToolCards(data, syncReady) {
  return [
    {
      kicker: "Outil",
      title: "Sync Vinted",
      description: "Centralise les ventes detectees depuis le compte connecte et garde un historique des imports.",
      metric: syncReady ? "Actif" : "Configuration requise",
      icon: RefreshCcw
    },
    {
      kicker: "Bordereaux",
      title: "Queue impression",
      description: "Retrouve rapidement les ventes sans PDF ou sans lien d'impression pour traiter l'expedition.",
      metric: `${data.operations.shipmentQueue} a traiter`,
      icon: Printer
    },
    {
      kicker: "Analyse",
      title: "Score rentabilite",
      description: "Repere les pieces avec le meilleur potentiel de marge avant publication ou relisting.",
      metric: `${data.alerts.length} alertes`,
      icon: BellRing
    },
    {
      kicker: "Compta",
      title: "Export business",
      description: "Sort un export consolide pour suivi comptable, recapitulatif mensuel et reporting.",
      metric: `${data.imports.length} imports historises`,
      icon: FileBarChart2
    }
  ];
}

function buildQuickActions(data, syncReady) {
  return [
    {
      title: syncReady ? "Relancer la synchronisation Vinted" : "Configurer les jetons Vinted",
      description: syncReady
        ? "Verifier les nouvelles commandes et rafraichir les chiffres avant traitement."
        : "La synchronisation automatique reste bloquee tant que les jetons ne sont pas valides.",
      metric: syncReady ? "pret" : "requis",
      icon: RefreshCcw
    },
    {
      title: "Traiter les bordereaux",
      description: "Completer les PDF ou liens d'impression avant la preparation des colis.",
      metric: `${data.operations.shipmentQueue}`,
      icon: Printer
    },
    {
      title: "Relancer le stock dormant",
      description: "Republier les articles qui restent trop longtemps sans conversion.",
      metric: `${data.inventory.listingsHealth.dormantCount}`,
      icon: AlarmClock
    }
  ];
}
