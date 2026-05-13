"use client";

import { useDeferredValue, useState } from "react";
import { Flag, MessageCircleMore, Search, Truck, Zap, CheckCircle2 } from "lucide-react";
import AppSidebar from "@/components/app-sidebar";
import { formatCurrency, toValidDate } from "@/lib/utils";

const PURCHASE_SECTIONS = [
  { key: "pickup", title: "A RECUPERER", icon: Flag, tone: "pickup" },
  { key: "moving", title: "EN CHEMIN", icon: Truck, tone: "moving" },
  { key: "done", title: "TERMINE", icon: CheckCircle2, tone: "done" }
];

export default function PurchasesShell({ initialPurchases, initialSettings, currentUser = null }) {
  const purchases = Array.isArray(initialPurchases)
    ? initialPurchases.map(normalizePurchase).sort((a, b) => new Date(b.purchaseDate) - new Date(a.purchaseDate))
    : [];
  const syncReady = Boolean(
    initialSettings?.vintedRefreshToken && initialSettings?.vintedCsrfToken && initialSettings?.vintedCookie
  );
  const [query, setQuery] = useState("");
  const [quickMessageTemplate, setQuickMessageTemplate] = useState("Bonjour, quand comptez-vous envoyer le colis ?");
  const [notice, setNotice] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const purchasesInDateRange = purchases.filter((purchase) => {
    const purchaseDate = toValidDate(purchase.purchaseDate);
    const fromDate = toValidDate(dateFrom);
    const toDate = toValidDate(dateTo);
    const matchesFrom = !fromDate || (purchaseDate && purchaseDate >= startOfDay(fromDate));
    const matchesTo = !toDate || (purchaseDate && purchaseDate <= endOfDay(toDate));
    return matchesFrom && matchesTo;
  });

  const filteredPurchases = purchasesInDateRange.filter((purchase) => {
    const purchaseDate = toValidDate(purchase.purchaseDate);
    const fromDate = toValidDate(dateFrom);
    const toDate = toValidDate(dateTo);
    const matchesFrom = !fromDate || (purchaseDate && purchaseDate >= startOfDay(fromDate));
    const matchesTo = !toDate || (purchaseDate && purchaseDate <= endOfDay(toDate));
    if (!matchesFrom || !matchesTo) return false;
    if (!deferredQuery) return true;
    return [purchase.productName, purchase.brand, purchase.sellerName, purchase.statusInfo]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(deferredQuery));
  });

  const monthlyBudget = purchasesInDateRange
    .filter((purchase) => isInCurrentMonth(purchase.purchaseDate))
    .reduce((sum, purchase) => sum + purchase.totalPaid, 0);
  const todayBudget = purchasesInDateRange
    .filter((purchase) => getPurchaseBucket(purchase.purchaseDate) === "today")
    .reduce((sum, purchase) => sum + purchase.totalPaid, 0);
  const yesterdayBudget = purchasesInDateRange
    .filter((purchase) => getPurchaseBucket(purchase.purchaseDate) === "yesterday")
    .reduce((sum, purchase) => sum + purchase.totalPaid, 0);
  const totalBudget = purchasesInDateRange.reduce((sum, purchase) => sum + purchase.totalPaid, 0);
  const hasDateFilter = Boolean(dateFrom || dateTo);

  const purchasesBySection = {
    pickup: filteredPurchases.filter((purchase) => purchase.sectionKey === "pickup"),
    moving: filteredPurchases.filter((purchase) => purchase.sectionKey === "moving"),
    done: filteredPurchases.filter((purchase) => purchase.sectionKey === "done")
  };

  return (
    <main className="dashboard-app fade-in-screen">
      <AppSidebar active="purchases" syncReady={syncReady} currentUser={currentUser} isAdmin={Boolean(currentUser?.isAdmin)} />

      <section className="workspace-shell purchases-workspace purchases-horizontal-layout">
        <header className="purchases-header">
          <div className="purchases-header-title">
            <h1>Mes Achats</h1>
          </div>

          <div className="purchases-header-tools">
            <label className="search-field purchases-message-field">
              <Zap size={16} />
              <input
                value={quickMessageTemplate}
                onChange={(event) => setQuickMessageTemplate(event.target.value)}
                placeholder="Bonjour, quand comptez-vous envoyer le colis ?"
              />
            </label>
            <label className="search-field purchases-search-field">
              <Search size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher un achat" />
            </label>
            <div className="purchases-date-stack">
              <label className="search-field purchases-search-field">
                <span>Du</span>
                <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
              </label>
              <label className="search-field purchases-search-field">
                <span>Au</span>
                <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
              </label>
            </div>
            <div className="purchases-budget-card">
              <span>{hasDateFilter ? "Budget de la periode" : "Budget du mois"}</span>
              <strong>{formatCurrency(hasDateFilter ? totalBudget : monthlyBudget)}</strong>
            </div>
          </div>
        </header>

        {notice ? <div className="notice purchases-notice">{notice}</div> : null}

        <section className="sales-kpi-grid purchases-kpi-grid">
          <PurchaseKpi label="Aujourd'hui" value={formatCurrency(todayBudget)} meta={countPurchases(purchasesInDateRange, "today")} />
          <PurchaseKpi label="Hier" value={formatCurrency(yesterdayBudget)} meta={countPurchases(purchasesInDateRange, "yesterday")} />
          <PurchaseKpi label="Ce mois-ci" value={formatCurrency(monthlyBudget)} meta={countPurchases(purchasesInDateRange, "month")} />
          <PurchaseKpi
            label="Total"
            value={formatCurrency(totalBudget)}
            meta={`${purchasesInDateRange.length} achat${purchasesInDateRange.length > 1 ? "s" : ""}`}
          />
        </section>

        <section className="purchase-sections">
          {PURCHASE_SECTIONS.map((section) => (
            <PurchaseSection
              key={section.key}
              section={section}
              items={purchasesBySection[section.key]}
              quickMessageTemplate={quickMessageTemplate}
              onNotice={setNotice}
            />
          ))}
        </section>
      </section>
    </main>
  );
}

function PurchaseKpi({ label, value, meta }) {
  return (
    <article className="kpi sales-kpi purchases-kpi">
      <div className="kpi-top">
        <span>{label}</span>
      </div>
      <strong>{value}</strong>
      <p>{meta}</p>
    </article>
  );
}

function PurchaseSection({ section, items, quickMessageTemplate, onNotice }) {
  const Icon = section.icon;
  const articleLabel = `${items.length} article${items.length > 1 ? "s" : ""}`;

  return (
    <section className={`purchase-section purchase-section-${section.tone}`}>
      <div className="purchase-section-head">
        <div className="purchase-section-title">
          <span className="purchase-section-icon">
            <Icon size={17} />
          </span>
          <h2>{section.title}</h2>
        </div>
        <span className="purchase-section-count">{articleLabel}</span>
      </div>

      <div className="purchase-section-body">
        {items.length ? (
          items.map((purchase) => (
            <PurchaseRow
              key={purchase.id}
              purchase={purchase}
              quickMessageTemplate={quickMessageTemplate}
              onNotice={onNotice}
              urgent={section.key === "pickup"}
            />
          ))
        ) : (
          <article className="purchase-row purchase-row-empty">
            <p>Aucun achat dans cette section.</p>
          </article>
        )}
      </div>
    </section>
  );
}

function PurchaseRow({ purchase, quickMessageTemplate, onNotice, urgent = false }) {
  const conversationUrl = purchase.conversationUrl;
  const [isValidationLaunching, setIsValidationLaunching] = useState(false);
  const validationUrl = getValidationUrl(purchase);
  const canValidateReceipt = shouldShowValidationButton(purchase) && Boolean(validationUrl);
  const shipmentActionUrl = buildShipmentActionUrl(purchase);

  async function handleQuickMessage(event) {
    event.stopPropagation();

    if (!conversationUrl) {
      onNotice("Aucune conversation vendeur n'est disponible pour cet achat.");
      return;
    }

    const sellerName = purchase.sellerName || "vendeur";
    const message =
      personalizeMessage(String(quickMessageTemplate || "").trim() || "Bonjour, quand comptez-vous envoyer le colis ?", sellerName);

    try {
      openMessageLauncher(conversationUrl, message);
      onNotice(`Conversation ouverte pour ${sellerName}. Le message de relance est copie.`);
    } catch {
      window.open(conversationUrl, "_blank", "noopener,noreferrer");
      onNotice("Conversation ouverte. Le navigateur a bloque la copie automatique.");
    }
  }

  function handleValidationClick(event) {
    event.stopPropagation();
    if (!validationUrl) return;

    setIsValidationLaunching(true);
    window.open(validationUrl, "_blank", "noopener,noreferrer");
    window.setTimeout(() => {
      setIsValidationLaunching(false);
    }, 1800);
  }

  return (
    <article className="purchase-row">
      <div className="purchase-row-media">
        {purchase.imageUrl ? (
          <img src={purchase.imageUrl} alt={purchase.productName} className="purchase-row-image" />
        ) : (
          <div className="purchase-row-fallback">Achat</div>
        )}
      </div>

      <div className="purchase-row-center">
        <h3>{purchase.productName}</h3>
        <div className="purchase-row-meta">
          {purchase.brand ? <span>{purchase.brand}</span> : null}
          <span>{formatCurrency(purchase.totalPaid)}</span>
        </div>
      </div>

      <div className="purchase-row-status">
        <strong>{purchase.statusLabel}</strong>
        <span>{purchase.statusInfo}</span>
        {purchase.relayAddress && purchase.sectionKey === "pickup" ? <p>{purchase.relayAddress}</p> : null}
      </div>

      <div className="purchase-row-actions">
        <a
          className={`purchase-row-button ${shipmentActionUrl ? "" : "disabled"} ${urgent ? "urgent" : ""}`}
          href={shipmentActionUrl || undefined}
          target="_blank"
          rel="noreferrer"
        >
          <Truck size={15} />
          <span>Bordereau</span>
        </a>
        <button className="purchase-row-button purchase-row-message purchase-row-lightning" type="button" onClick={handleQuickMessage}>
          <Zap size={15} />
          <span>Eclair</span>
        </button>
        <a
          className={`purchase-row-button ${conversationUrl ? "" : "disabled"}`}
          href={conversationUrl || undefined}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircleMore size={15} />
          <span>Aller sur la conversation</span>
        </a>
        {canValidateReceipt ? (
          <button className="purchase-row-button primary-solid" type="button" onClick={handleValidationClick}>
            <CheckCircle2 size={15} />
            <span>{isValidationLaunching ? "Validation en cours..." : "Tout est OK"}</span>
          </button>
        ) : null}
      </div>
    </article>
  );
}

function normalizePurchase(purchase) {
  const purchasePrice = Number(purchase.purchasePrice || purchase.price || purchase.itemPrice || 0);
  const shippingFees = Number(purchase.shippingFees || purchase.shippingFee || purchase.postageFee || 0);
  const serviceFees = Number(purchase.serviceFees || purchase.buyerProtectionFee || purchase.fees || 0);
  const rawStatus = String(purchase.status || purchase.shipment?.status || purchase.deliveryStatus || purchase.orderStatus || "");
  const normalizedStatus = normalizeStatusText(rawStatus);
  const trackingUrl = purchase.trackingUrl || purchase.shipment?.trackingUrl || purchase.carrierTrackingUrl || "";
  const trackingNumber = purchase.trackingNumber || purchase.shipment?.trackingNumber || "";
  const relayAddress =
    purchase.relayAddress ||
    purchase.pickupPointAddress ||
    purchase.relayPoint?.address ||
    purchase.shipment?.relayAddress ||
    "";
  const sectionKey = getPurchaseSectionKey(normalizedStatus, trackingNumber, trackingUrl, relayAddress);

  return {
    id: purchase.id || `purchase_${Math.random().toString(36).slice(2, 10)}`,
    productName: purchase.productName || purchase.title || purchase.itemTitle || "Achat Vinted",
    brand: purchase.brand || purchase.brandTitle || "",
    size: purchase.size || purchase.sizeTitle || "",
    imageUrl: purchase.imageUrl || purchase.photoUrl || purchase.itemPhoto || "",
    purchaseDate: purchase.purchaseDate || purchase.date || purchase.createdAt || new Date().toISOString().slice(0, 10),
    trackingUrl,
    trackingNumber,
    transactionId: purchase.transactionId || purchase.transaction?.id || "",
    shipmentId: purchase.shipmentId || purchase.shipment?.id || "",
    conversationUrl: purchase.conversationUrl || purchase.sellerConversationUrl || "",
    sellerName:
      purchase.sellerName ||
      purchase.seller?.username ||
      purchase.seller?.login ||
      purchase.seller?.display_name ||
      (purchase.conversationId ? `Vendeur #${purchase.conversationId}` : "Vendeur"),
    relayAddress,
    autoValidationAt: purchase.autoValidationAt || purchase.validationDeadline || purchase.expectedValidationAt || "",
    totalPaid: purchasePrice + shippingFees + serviceFees,
    status: rawStatus,
    normalizedStatus,
    sectionKey,
    statusLabel: getStatusLabel(sectionKey),
    statusInfo: buildStatusInfo({
      sectionKey,
      rawStatus: normalizedStatus,
      trackingNumber,
      relayAddress,
      autoValidationAt: purchase.autoValidationAt || purchase.validationDeadline || purchase.expectedValidationAt || ""
    })
  };
}

function getPurchaseSectionKey(rawStatus, trackingNumber, trackingUrl, relayAddress) {
  const raw = normalizeStatusText(rawStatus);

  if (hasAny(raw, ["relay", "pickup", "available", "point relais", "disponible"])) {
    return "pickup";
  }

  if (
    hasAny(raw, [
      "validated",
      "completed",
      "received",
      "finalisee",
      "finalise",
      "valide",
      "remboursement",
      "refund",
      "failed",
      "cancel",
      "annul"
    ])
  ) {
    return "done";
  }

  if (
    trackingNumber ||
    hasAny(raw, ["waiting", "pending", "shipped", "transit", "acheminement", "expedie", "en cours"])
  ) {
    return "moving";
  }

  if (trackingUrl) {
    return "moving";
  }

  return "done";
}

function getStatusLabel(sectionKey) {
  if (sectionKey === "pickup") return "📍 Disponible au point relais";
  if (sectionKey === "done") return "✅ Termine";
  return "🚚 En transit";
}

function buildStatusInfo({ sectionKey, rawStatus, trackingNumber, relayAddress, autoValidationAt }) {
  const raw = normalizeStatusText(rawStatus);

  if (sectionKey === "pickup") {
    return "A recuperer maintenant";
  }

  if (sectionKey === "moving" && trackingNumber) {
    return `Suivi ${trackingNumber}`;
  }

  const countdown = buildValidationCountdown(autoValidationAt);
  if (
    sectionKey === "done" ||
    hasAny(raw, ["validated", "completed", "received", "finalisee", "finalise", "valide"])
  ) {
    return "Achat cloture";
  }

  if (hasAny(raw, ["shipped", "transit", "acheminement", "expedie", "en cours"])) {
    return "Acheminement en cours";
  }

  if (hasAny(raw, ["waiting", "pending", "preparation", "prepared"])) {
    return "En attente d'envoi";
  }

  return countdown === "Validation auto indisponible" ? "En attente d'expedition" : countdown;
}

function hasAny(rawValue, needles) {
  return needles.some((needle) => rawValue.includes(needle));
}

function normalizeStatusText(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";

  let repaired = raw;
  if (/[Ãâ€]/.test(repaired)) {
    try {
      repaired = decodeURIComponent(escape(repaired));
    } catch {
      repaired = raw;
    }
  }

  return repaired
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function buildValidationCountdown(dateLike) {
  const date = toValidDate(dateLike);
  if (!date) return "Validation auto indisponible";

  const diffMs = date.getTime() - Date.now();
  if (diffMs <= 0) return "Validation automatique imminente";

  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const diffHours = Math.floor((diffMs / (1000 * 60 * 60)) % 24);

  if (diffDays > 0) {
    return `Arrive dans ${diffDays} jour${diffDays > 1 ? "s" : ""}`;
  }

  return `Arrive dans ${diffHours || 1} h`;
}

function isInCurrentMonth(dateLike) {
  const date = toValidDate(dateLike);
  if (!date) return false;
  const now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
}

function getPurchaseBucket(dateLike) {
  const date = toValidDate(dateLike);
  if (!date) return "older";

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));

  if (diff === 0) return "today";
  if (diff === 1) return "yesterday";
  if (today.getFullYear() === target.getFullYear() && today.getMonth() === target.getMonth()) return "month";
  return "older";
}

function countPurchases(purchases, bucket) {
  const count = purchases.filter((purchase) => getPurchaseBucket(purchase.purchaseDate) === bucket).length;
  return `${count} achat${count > 1 ? "s" : ""}`;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function shouldShowValidationButton(purchase) {
  const raw = normalizeStatusText(purchase.normalizedStatus || purchase.status || "");
  return (
    purchase.sectionKey === "pickup" ||
    hasAny(raw, ["delivered", "received", "livr", "relay", "pickup", "available"])
  );
}

function getValidationUrl(purchase) {
  if (!purchase.transactionId) {
    return "";
  }

  return `https://www.vinted.fr/payments/transactions/${purchase.transactionId}/validate`;
}

function buildShipmentActionUrl(purchase) {
  const query = new URLSearchParams();

  if (purchase.transactionId) {
    query.set("transactionId", purchase.transactionId);
  }

  if (purchase.shipmentId) {
    query.set("shipmentId", purchase.shipmentId);
  }

  if (!query.toString()) {
    return "";
  }

  return `/api/purchases/shipment-link/redirect?${query.toString()}`;
}

function personalizeMessage(template, sellerName) {
  if (template.includes("{seller}")) {
    return template.replaceAll("{seller}", sellerName);
  }

  return template;
}

function openMessageLauncher(targetUrl, message) {
  const launcherUrl = `/message-launch?target=${encodeURIComponent(targetUrl)}&message=${encodeURIComponent(message)}`;
  window.open(launcherUrl, "_blank", "noopener,noreferrer");
}
