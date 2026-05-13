"use client";

import { useDeferredValue, useState, useTransition } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  MessageCircleMore,
  Printer,
  ReceiptText,
  Search,
  ShoppingBag,
  UserRound,
  Zap
} from "lucide-react";
import AppSidebar from "@/components/app-sidebar";
import { formatCurrency, formatDate, toValidDate } from "@/lib/utils";

const ORDER_FILTERS = [
  { value: "all", label: "Toutes" },
  { value: "today", label: "Aujourd'hui" },
  { value: "yesterday", label: "Hier" },
  { value: "month", label: "Ce mois-ci" }
];

export default function SalesShell({ initialData, initialSettings, currentUser = null }) {
  const sales = Array.isArray(initialData?.sales) ? initialData.sales : [];
  const syncReady = Boolean(
    initialSettings?.vintedRefreshToken && initialSettings?.vintedCsrfToken && initialSettings?.vintedCookie
  );
  const [query, setQuery] = useState("");
  const [bucket, setBucket] = useState("all");
  const [shipmentFilter, setShipmentFilter] = useState("all");
  const [selectedSaleIds, setSelectedSaleIds] = useState([]);
  const [notice, setNotice] = useState("");
  const [quickMessageTemplate, setQuickMessageTemplate] = useState("Bonjour {buyer}, votre colis est depose !");
  const [syncPending, startSync] = useTransition();
  const [shipmentPendingSaleId, setShipmentPendingSaleId] = useState("");
  const [bulkPrintPending, setBulkPrintPending] = useState(false);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());

  const todaySales = sales.filter((sale) => getSaleBucket(sale.saleDate) === "today");
  const yesterdaySales = sales.filter((sale) => getSaleBucket(sale.saleDate) === "yesterday");
  const monthSales = sales.filter((sale) => getSaleBucket(sale.saleDate) === "month");
  const readyToPrint = sales.filter((sale) => sale.shipment?.printUrl || sale.shipment?.pdfUrl);
  const missingShipment = sales.filter((sale) => !sale.shipment?.printUrl && !sale.shipment?.pdfUrl);

  const filteredSales = sales.filter((sale) => {
    const matchesBucket = bucket === "all" || getSaleBucket(sale.saleDate) === bucket;
    const matchesShipment =
      shipmentFilter === "all" ||
      (shipmentFilter === "ready" && (sale.shipment?.printUrl || sale.shipment?.pdfUrl)) ||
      (shipmentFilter === "missing" && !sale.shipment?.printUrl && !sale.shipment?.pdfUrl);
    const matchesQuery =
      !deferredQuery ||
      cleanText(sale.productName).toLowerCase().includes(deferredQuery) ||
      String(sale.sku || "").toLowerCase().includes(deferredQuery) ||
      resolveBuyerName(sale).toLowerCase().includes(deferredQuery);

    return matchesBucket && matchesShipment && matchesQuery;
  });

  const allFilteredSelected = filteredSales.length > 0 && filteredSales.every((sale) => selectedSaleIds.includes(sale.id));

  function handleShipmentSync(sale) {
    if (!canRequestShipmentLabel(sale) && !sale.shipment?.printUrl && !sale.shipment?.pdfUrl) {
      setNotice("Ce bordereau n'est plus disponible pour cette vente finalisee.");
      return;
    }

    startSync(async () => {
      try {
        setShipmentPendingSaleId(sale.id);
        const response = await fetch(`/api/sales/${sale.id}/shipment-sync`, { method: "POST" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Synchronisation du bordereau impossible.");

        const target = payload.shipment?.printUrl || payload.shipment?.pdfUrl;
        if (target) {
          window.open(target, "_blank", "noopener,noreferrer");
          setNotice(`Bordereau synchronise pour ${cleanText(sale.productName)}.`);
          return;
        }

        setNotice("Le bordereau a ete synchronise mais aucun lien PDF n'est disponible.");
      } catch (error) {
        setNotice(error.message || "Synchronisation du bordereau impossible.");
      } finally {
        setShipmentPendingSaleId("");
      }
    });
  }

  function handleQuickMessage(sale) {
    const conversationUrl = resolveConversationUrl(sale);
    if (!conversationUrl) {
      setNotice("Aucune conversation Vinted n'est disponible pour cette vente.");
      return;
    }

    const buyerName = resolveBuyerName(sale);
    const baseMessage = String(quickMessageTemplate || "").trim() || "Bonjour {buyer}, votre colis est depose !";
    const message = personalizeMessage(baseMessage, buyerName);
    copyMessageAndOpenConversation(conversationUrl, message)
      .then(() => {
        setNotice(`Conversation ouverte pour ${buyerName}. Le message est copie avant ouverture de Vinted.`);
      })
      .catch(() => {
        window.open(conversationUrl, "_blank");
        setNotice(`Conversation ouverte pour ${buyerName}. Copie automatique indisponible sur ce navigateur.`);
      });
  }

  function handleToggleSelection(saleId) {
    setSelectedSaleIds((current) =>
      current.includes(saleId) ? current.filter((id) => id !== saleId) : [...current, saleId]
    );
  }

  function handleToggleAllSelected() {
    if (!filteredSales.length) return;

    setSelectedSaleIds((current) => {
      const filteredIds = filteredSales.map((sale) => sale.id);
      const filteredSet = new Set(filteredIds);
      const currentlyAllSelected = filteredIds.every((id) => current.includes(id));

      if (currentlyAllSelected) {
        return current.filter((id) => !filteredSet.has(id));
      }

      return Array.from(new Set([...current, ...filteredIds]));
    });
  }

  async function handleBulkPrint() {
    const selectedSales = sales.filter((sale) => selectedSaleIds.includes(sale.id));

    if (!selectedSales.length) {
      setNotice("Aucune vente selectionnee.");
      return;
    }

    try {
      setBulkPrintPending(true);
      const response = await fetch("/api/sales/shipment-bulk-print", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ saleIds: selectedSales.map((sale) => sale.id) })
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || "Fusion des bordereaux impossible.");
      }

      const blob = await response.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      window.open(objectUrl, "_blank", "noopener,noreferrer");
      window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 60_000);

      const printedCount = Number(response.headers.get("X-Printed-Labels") || selectedSales.length);
      const printIssues = String(response.headers.get("X-Print-Issues") || "").trim();
      setNotice(
        printIssues
          ? `${printedCount} bordereau${printedCount > 1 ? "x" : ""} fusionne${printedCount > 1 ? "s" : ""}. Certains articles restent indisponibles: ${printIssues}`
          : `${printedCount} bordereau${printedCount > 1 ? "x" : ""} fusionne${printedCount > 1 ? "s" : ""} dans un seul PDF.`
      );
    } catch (error) {
      setNotice(error.message || "Fusion des bordereaux impossible.");
    } finally {
      setBulkPrintPending(false);
    }
  }

  return (
    <main className="dashboard-app fade-in-screen">
      <AppSidebar active="sales" syncReady={syncReady} currentUser={currentUser} isAdmin={Boolean(currentUser?.isAdmin)} />

      <section className="workspace-shell sales-workspace">
        <header className="hero-shell sales-hero">
          <div className="hero-copy sales-title-block">
            <h1>Ventes</h1>
          </div>

          <div className="hero-actions sales-filters-top">
            <label className="search-field sales-message-field">
              <Zap size={16} />
              <input
                value={quickMessageTemplate}
                onChange={(event) => setQuickMessageTemplate(event.target.value)}
                placeholder="Bonjour {buyer}, votre colis est depose !"
              />
            </label>
            <label className="search-field">
              <Search size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher une vente" />
            </label>
            <select value={bucket} onChange={(event) => setBucket(event.target.value)}>
              {ORDER_FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
            <select value={shipmentFilter} onChange={(event) => setShipmentFilter(event.target.value)}>
              <option value="all">Tous les bordereaux</option>
              <option value="ready">Pret a imprimer</option>
              <option value="missing">Sans bordereau</option>
            </select>
          </div>
        </header>

        {notice ? <div className="notice sales-notice">{notice}</div> : null}

        <section className="sales-kpi-grid">
          <SalesKpi
            label="Aujourd'hui"
            value={`${todaySales.length} vente${todaySales.length > 1 ? "s" : ""}`}
            meta={formatCurrency(sumSales(todaySales))}
            icon={ShoppingBag}
          />
          <SalesKpi
            label="Hier"
            value={`${yesterdaySales.length} vente${yesterdaySales.length > 1 ? "s" : ""}`}
            meta={formatCurrency(sumSales(yesterdaySales))}
            icon={CalendarDays}
          />
          <SalesKpi
            label="Ce mois-ci"
            value={`${monthSales.length} vente${monthSales.length > 1 ? "s" : ""}`}
            meta={formatCurrency(sumSales(monthSales))}
            icon={ArrowUpRight}
          />
          <SalesKpi
            label="A imprimer"
            value={`${readyToPrint.length} bordereau${readyToPrint.length > 1 ? "x" : ""}`}
            meta={`${missingShipment.length} manquant${missingShipment.length > 1 ? "s" : ""}`}
            icon={Printer}
          />
        </section>

        <section className="sales-board">
          <article className="feature-panel sales-table-panel">
            <div className="section-head sales-section-head">
              <h2>Ventes</h2>
              <div className="sales-header-actions">
                <button
                  className={`button secondary sales-select-all-button ${allFilteredSelected ? "active" : ""}`}
                  type="button"
                  onClick={handleToggleAllSelected}
                  disabled={!filteredSales.length}
                >
                  Tout selectionner
                </button>
                <button
                  className="button secondary sales-bulk-button"
                  type="button"
                  onClick={handleBulkPrint}
                  disabled={!selectedSaleIds.length || bulkPrintPending}
                >
                  <Printer size={15} />
                  {bulkPrintPending ? "Preparation du PDF..." : "Imprimer les bordereaux"}
                </button>
              </div>
            </div>

            <div className="sales-card-grid">
              {filteredSales.length ? (
                filteredSales.map((sale) => (
                  <SaleCard
                    key={sale.id}
                    sale={sale}
                    onShipmentSync={handleShipmentSync}
                    onQuickMessage={handleQuickMessage}
                    onToggleSelection={handleToggleSelection}
                    selected={selectedSaleIds.includes(sale.id)}
                    pending={shipmentPendingSaleId === sale.id}
                  />
                ))
              ) : (
                <div className="empty-inline sales-empty-card">Aucune vente ne correspond aux filtres actifs.</div>
              )}
            </div>
          </article>
        </section>
      </section>
    </main>
  );
}

function SalesKpi({ label, value, meta, icon: Icon }) {
  return (
    <article className="kpi sales-kpi">
      <div className="kpi-top">
        <span>{label}</span>
        <Icon size={18} />
      </div>
      <strong>{value}</strong>
      <p>{meta}</p>
    </article>
  );
}

function SaleCard({ sale, onShipmentSync, onQuickMessage, onToggleSelection, selected, pending }) {
  const details = describeSale(sale);
  const shipmentState = getShipmentStateV2(sale);
  const storageLocation = sale.storageLocation || sale.purchase?.storageLocation || "";
  const conversationUrl = resolveConversationUrl(sale);
  const canOpenShipment = Boolean(sale.shipment?.printUrl || sale.shipment?.pdfUrl || canRequestShipmentLabel(sale));

  return (
    <article className="sales-order-card">
      <div className="sales-order-topline">
        <label className={`sales-select-toggle ${selected ? "selected" : ""}`}>
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelection(sale.id)}
            onClick={(event) => event.stopPropagation()}
          />
          <span className="sales-select-box" />
        </label>
        <span className={`shipment-state ${shipmentState.tone}`}>{shipmentState.label}</span>
        <span className={`sales-badge ${getSaleBucket(sale.saleDate)}`}>{getSoldSinceLabel(sale.saleDate)}</span>
      </div>

      <div className="sales-order-body">
        <div className="sales-media">
          {sale.imageUrl ? (
            <img src={sale.imageUrl} alt={sale.productName} className="sales-media-image" />
          ) : (
            <div className="sales-media-fallback">
              <ShoppingBag size={30} />
            </div>
          )}
        </div>

        <div className="sales-order-copy">
          <div className="sales-copy-main">
            <div className="sales-copy-head">
              <h3>{cleanText(sale.productName)}</h3>
              <p className="sales-copy-meta">
                {details.size ? <span>{details.size}</span> : null}
                {details.size && details.brand ? <span className="meta-separator" /> : null}
                {details.brand ? <span>{details.brand}</span> : null}
              </p>
            </div>

            <div className="sales-price-stack">
              <strong>{formatCurrency(sale.salePrice)}</strong>
              <em>{formatCurrency(Number(sale.grossProfit || 0))} net</em>
              <span>{formatDate(sale.saleDate)}</span>
            </div>
          </div>

          <div className="sales-buyer-row">
            <div className="sales-buyer-line">
              <span className="sales-inline-icon">
                <UserRound size={15} />
              </span>
              <span>{details.buyerName}</span>
            </div>
            <button
              className="sales-quick-message"
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onQuickMessage(sale);
              }}
              title="Message rapide"
            >
              <Zap size={14} />
            </button>
          </div>

          <div className="sales-actions-grid">
            <ActionButton href={`/api/sales/${sale.id}/invoice`} icon={ReceiptText} label="Facture" secondary />
            <ActionButtonButton
              onClick={() => onShipmentSync(sale)}
              icon={Printer}
              label="Bordereau"
              pending={pending}
              disabled={!canOpenShipment}
            />
            <ActionButton href={conversationUrl} icon={MessageCircleMore} label="Conversation" secondary />
          </div>

          {storageLocation ? <div className="sales-storage-line">Emplacement: {storageLocation}</div> : null}
        </div>
      </div>
    </article>
  );
}

function ActionButton({ href, icon: Icon, label, secondary = false }) {
  const className = `sales-action-button ${secondary ? "secondary" : "primary"} ${href ? "" : "disabled"}`;

  if (!href) {
    return (
      <span className={className}>
        <Icon size={15} />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <a className={className} href={href} target="_blank" rel="noreferrer">
      <Icon size={15} />
      <span>{label}</span>
    </a>
  );
}

function ActionButtonButton({ onClick, icon: Icon, label, pending = false, secondary = false, disabled = false }) {
  const isDisabled = pending || disabled;

  return (
    <button
      className={`sales-action-button ${secondary ? "secondary" : "primary"} ${isDisabled ? "disabled" : ""}`}
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        if (isDisabled) return;
        onClick();
      }}
      disabled={isDisabled}
    >
      <Icon size={15} />
      <span>{pending ? "Sync..." : disabled ? "Indisponible" : label}</span>
    </button>
  );
}

function getSaleBucket(dateLike) {
  const date = toValidDate(dateLike);
  if (!date) return "older";
  const today = startOfDay(new Date());
  const target = startOfDay(date);
  const diff = Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));

  if (diff === 0) return "today";
  if (diff === 1) return "yesterday";
  if (today.getFullYear() === target.getFullYear() && today.getMonth() === target.getMonth()) return "month";
  return "older";
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function sumSales(items) {
  return items.reduce((sum, sale) => sum + Number(sale.salePrice || 0), 0);
}

function cleanText(value) {
  return String(value || "")
    .replace(/ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢/g, "'")
    .replace(/ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“/g, "-")
    .replace(/ÃƒÆ’Ã‚Â©/g, "e")
    .replace(/ÃƒÆ’Ã‚Â¨/g, "e")
    .replace(/ÃƒÆ’ /g, "a")
    .replace(/ÃƒÆ’Ã‚Â¢/g, "a")
    .replace(/ÃƒÆ’Ã‚Â®/g, "i")
    .replace(/ÃƒÆ’Ã‚Â´/g, "o")
    .replace(/ÃƒÆ’Ã‚Â»/g, "u")
    .replace(/ÃƒÆ’/g, "")
    .trim();
}

function describeSale(sale) {
  const title = cleanText(sale.productName).toLowerCase();
  const sizeMatch = title.match(/taille\s*([a-z0-9.,/-]+)/i) || title.match(/\b([xsml]{1,3}|w\d{2}|l\d{2}|[3-4]\d(?:[.,]\d)?)\b/i);
  const brand = extractBrand(title);
  const resolvedSize = cleanText(sale.size || (sizeMatch ? `Taille ${String(sizeMatch[1]).toUpperCase()}` : ""));
  const resolvedBrand = cleanText(sale.brand || brand || "");

  return {
    size: resolvedSize,
    brand: resolvedBrand,
    buyerName: resolveBuyerName(sale)
  };
}

function getShipmentState(sale) {
  const rawStatus = normalizeStatusText(sale.status);
  const shipmentStatus = normalizeStatusText(sale.shipment?.status);
  const marketplaceStatus = normalizeStatusText(sale.rawMarketplaceStatus);
  const userStatus = normalizeStatusText(sale.rawUserStatus);
  const trackingNumber = String(sale.shipment?.trackingNumber || "").trim();
  const hasShipmentDocument = Boolean(sale.shipment?.printUrl || sale.shipment?.pdfUrl);
  const saleDate = toValidDate(sale.saleDate);
  const saleAgeDays = saleDate ? Math.floor((Date.now() - saleDate.getTime()) / (1000 * 60 * 60 * 24)) : 0;
  const mergedStatus = `${rawStatus} ${shipmentStatus} ${marketplaceStatus} ${userStatus}`;

  if (containsAny(mergedStatus, ["completed", "success", "validated", "finalis", "funds released"])) {
    return { label: "✅ Valide", tone: "validated" };
  }

  if (containsAny(mergedStatus, ["delivered", "received", "livr", "validation", "awaiting confirmation", "buyer confirmation", "confirmation de l acheteur", "disponible au point relais", "available for pickup", "held at post office", "point relais", "relay"])) {
    return { label: "⏳ Validation", tone: "awaiting" };
  }

  if (
    trackingNumber ||
    hasShipmentDocument ||
    (sale.source === "vinted" && containsAny(mergedStatus, ["waiting"]) && saleAgeDays >= 1) ||
    containsAny(mergedStatus, ["shipped", "sent", "transit", "acheminement", "en_cours", "in_transit", "expedie", "expédi"])
  ) {
    return { label: "🚚 En transit", tone: "transit" };
  }

  return { label: "📦 Preparation", tone: "pending" };
}

function getShipmentStateV2(sale) {
  const rawStatus = normalizeStatusText(sale.status);
  const shipmentStatus = normalizeStatusText(sale.shipment?.status);
  const marketplaceStatus = normalizeStatusText(sale.rawMarketplaceStatus);
  const userStatus = normalizeStatusText(sale.rawUserStatus);
  const trackingNumber = String(sale.shipment?.trackingNumber || "").trim();
  const mergedStatus = `${rawStatus} ${shipmentStatus} ${marketplaceStatus} ${userStatus}`;

  if (containsAny(mergedStatus, ["completed", "success", "validated", "finalis", "funds released"])) {
    return { label: "✅ Commande validee", tone: "validated" };
  }

  if (
    containsAny(mergedStatus, [
      "delivered",
      "received",
      "livr",
      "validation",
      "awaiting confirmation",
      "buyer confirmation",
      "confirmation de l acheteur",
      "disponible au point relais",
      "available for pickup",
      "held at post office",
      "point relais",
      "relay"
    ])
  ) {
    return { label: "⏳ Validation acheteur", tone: "awaiting" };
  }

  if (
    trackingNumber ||
    containsAny(mergedStatus, [
      "shipped",
      "sent",
      "transit",
      "acheminement",
      "en cours d acheminement",
      "in_transit",
      "in transit",
      "expedie",
      "expediee",
      "colis pris en charge",
      "package in transit"
    ])
  ) {
    return { label: "🚚 En transit", tone: "transit" };
  }

  if (
    containsAny(mergedStatus, [
      "disponible au point relais",
      "available for pickup",
      "held at post office",
      "relay",
      "point relais",
      "delivered",
      "received",
      "livr"
    ])
  ) {
    return { label: "🚚 En transit", tone: "transit" };
  }

  if (
    trackingNumber ||
    containsAny(mergedStatus, ["validation", "awaiting confirmation", "buyer confirmation", "confirmation de l'acheteur"])
  ) {
    return { label: "⏳ Validation acheteur", tone: "awaiting" };
  }

  return { label: "📦 Preparation du colis", tone: "pending" };
}

function extractBrand(title) {
  const brands = [
    "carhartt",
    "nike",
    "jordan",
    "new balance",
    "lacoste",
    "amazon",
    "kodak",
    "asics",
    "levi's",
    "red wing",
    "the north face",
    "hugo boss"
  ];

  const match = brands.find((brand) => title.includes(brand));
  if (!match) return "";
  return match
    .split(" ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function resolveBuyerName(sale) {
  const value = cleanText(
    sale.buyerName ||
      sale.customer_name ||
      sale.customer?.display_name ||
      sale.customer?.username ||
      sale.user_id?.display_name ||
      sale.user_id?.username ||
      sale.buyer?.username ||
      sale.buyer?.login ||
      sale.buyer?.name ||
      sale.transaction?.user?.username ||
      sale.transaction?.user?.login ||
      sale.transaction?.user?.name ||
      sale.user?.username ||
      sale.user?.login ||
      sale.user?.name ||
      ""
  );

  return value || (sale.conversationId ? `Acheteur #${sale.conversationId}` : "Acheteur Vinted");
}

function resolveConversationUrl(sale) {
  if (sale.itemId) return `https://www.vinted.fr/items/${sale.itemId}/messages`;
  if (sale.conversationUrl) return sale.conversationUrl;
  if (sale.conversationId) return `https://www.vinted.fr/inbox/${sale.conversationId}`;
  return "";
}

function getSoldSinceLabel(dateLike) {
  const date = toValidDate(dateLike);
  if (!date) return "Date inconnue";

  const today = startOfDay(new Date());
  const target = startOfDay(date);
  const diff = Math.max(0, Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24)));

  if (diff === 0) return "Vendu aujourd'hui";
  if (diff === 1) return "Vendu il y a 1 jour";
  if (diff < 7) return `Vendu il y a ${diff} jours`;

  const weeks = Math.floor(diff / 7);
  if (weeks < 5) return `Vendu il y a ${weeks} semaine${weeks > 1 ? "s" : ""}`;

  const months = Math.floor(diff / 30);
  return `Vendu il y a ${months} mois`;
}

function personalizeMessage(template, buyerName) {
  if (template.includes("{buyer}")) {
    return template.replaceAll("{buyer}", buyerName);
  }

  return template;
}

function containsAny(rawValue, needles) {
  const normalizedValue = normalizeStatusText(rawValue);
  return needles.some((needle) => normalizedValue.includes(normalizeStatusText(needle)));
}

function canRequestShipmentLabel(sale) {
  const mergedStatus = [
    sale.status,
    sale.shipment?.status,
    sale.rawMarketplaceStatus,
    sale.rawUserStatus
  ]
    .map((value) => normalizeStatusText(value))
    .join(" ");

  return !containsAny(mergedStatus, [
    "completed",
    "validated",
    "finalis",
    "funds released",
    "delivered",
    "received",
    "cancel",
    "refunded"
  ]);
}

function normalizeStatusText(value) {
  const input = String(value || "").trim().toLowerCase();
  if (!input) return "";

  let repaired = input;
  if (/[ÃÂâ]/.test(repaired)) {
    try {
      repaired = decodeURIComponent(escape(repaired));
    } catch {
      repaired = input;
    }
  }

  return repaired
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function copyMessageAndOpenConversation(targetUrl, message) {
  await copyToClipboardFallback(message);
  window.open(targetUrl, "_blank");
}

async function copyToClipboardFallback(text) {
  if (!text) return;

  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const successful = document.execCommand("copy");
  document.body.removeChild(textarea);

  if (!successful) {
    throw new Error("copy_failed");
  }
}
