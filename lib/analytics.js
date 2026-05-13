import { toMonthKey } from "@/lib/utils";

function normalizeAmount(value) {
  return Number(value || 0);
}

export function enrichSale(sale, purchase) {
  const purchaseTotal = normalizeAmount(purchase?.purchasePrice) + normalizeAmount(purchase?.shippingFees);
  const revenue = normalizeAmount(sale.salePrice);
  const directCosts = normalizeAmount(sale.fees) + normalizeAmount(sale.shippingCost) + purchaseTotal;
  const grossProfit = revenue - directCosts;
  const roi = purchaseTotal > 0 ? (grossProfit / purchaseTotal) * 100 : 0;

  return {
    ...sale,
    purchase,
    purchaseTotal,
    grossProfit,
    roi,
    netMarginPercent: revenue > 0 ? (grossProfit / revenue) * 100 : 0
  };
}

export function computeDashboard(db) {
  const purchasesById = new Map(db.purchases.map((purchase) => [purchase.id, purchase]));
  const enrichedSales = db.sales.map((sale) => enrichSale(sale, purchasesById.get(sale.purchaseId)));
  const logistics = buildLogisticsInsights(enrichedSales);

  const totalRevenue = enrichedSales.reduce((sum, sale) => sum + sale.salePrice, 0);
  const totalProfit = enrichedSales.reduce((sum, sale) => sum + sale.grossProfit, 0);
  const totalSales = enrichedSales.length;
  const totalPurchases = db.purchases.length;
  const totalFees = enrichedSales.reduce((sum, sale) => sum + sale.fees + sale.shippingCost, 0);
  const averageBasket = totalSales > 0 ? totalRevenue / totalSales : 0;
  const totalInventoryCost = db.purchases.reduce(
    (sum, purchase) => sum + normalizeAmount(purchase.purchasePrice) + normalizeAmount(purchase.shippingFees),
    0
  );
  const roi = totalInventoryCost > 0 ? (totalProfit / totalInventoryCost) * 100 : 0;

  const monthlyMap = new Map();
  for (const sale of enrichedSales) {
    const key = toMonthKey(sale.saleDate);
    const current = monthlyMap.get(key) || { month: key, revenue: 0, profit: 0, salesCount: 0 };
    current.revenue += sale.salePrice;
    current.profit += sale.grossProfit;
    current.salesCount += 1;
    monthlyMap.set(key, current);
  }

  const monthlySeries = [...monthlyMap.values()].sort((a, b) => a.month.localeCompare(b.month));
  const pendingInventory = db.purchases.filter(
    (purchase) => !db.sales.some((sale) => sale.purchaseId === purchase.id)
  );
  const normalizedInventoryItems = Array.isArray(db.inventoryItems)
    ? db.inventoryItems.map(normalizeInventoryItem)
    : [];
  const profitableCandidates = pendingInventory
    .map((purchase) => {
      const cost = normalizeAmount(purchase.purchasePrice) + normalizeAmount(purchase.shippingFees);
      const estimatedResale = cost * 2.4;
      return {
        ...purchase,
        estimatedResale,
        estimatedProfit: estimatedResale - cost
      };
    })
    .filter((item) => item.estimatedProfit >= 20)
    .sort((a, b) => b.estimatedProfit - a.estimatedProfit);

  const forecastNextMonth = monthlySeries.length
    ? monthlySeries.reduce((sum, item) => sum + item.profit, 0) / monthlySeries.length
    : 0;
  const shipmentQueue = enrichedSales.filter((sale) => !sale.shipment?.pdfUrl || !sale.shipment?.printUrl).length;
  const stockCount = pendingInventory.length;
  const dormantInventory = pendingInventory
    .map((purchase) => ({
      ...purchase,
      inventoryAgeDays: ageInDays(purchase.purchaseDate)
    }))
    .filter((purchase) => purchase.inventoryAgeDays >= 21)
    .sort((a, b) => b.inventoryAgeDays - a.inventoryAgeDays);
  const listingsHealth = {
    profitableAlerts: profitableCandidates.length,
    dormantCount: dormantInventory.length,
    averageEstimatedMarkup: profitableCandidates.length
      ? profitableCandidates.reduce((sum, item) => sum + item.estimatedProfit, 0) / profitableCandidates.length
      : 0
  };
  const latestImport = [...db.imports].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const activityFeed = [
    ...db.imports.slice(0, 3).map((item) => ({
      id: item.id,
      title: `${item.type.toUpperCase()} import`,
      description: item.message,
      label: item.createdAt ? new Date(item.createdAt).toISOString().slice(0, 10) : "recent"
    })),
    ...enrichedSales.slice(0, 2).map((sale) => ({
      id: `sale_${sale.id}`,
      title: sale.productName,
      description: `Vente ${sale.status} avec ${formatMetric(sale.grossProfit)} de profit`,
      label: sale.saleDate || "date inconnue"
    }))
  ].slice(0, 5);
  const coach = buildCoachInsights({
    sales: enrichedSales,
    purchases: db.purchases,
    pendingInventory,
    dormantInventory,
    inventoryItems: normalizedInventoryItems
  });

  return {
    kpis: {
      totalRevenue,
      totalProfit,
      totalSales,
      totalPurchases,
      totalFees,
      averageBasket,
      roi
    },
    monthlySeries,
    sales: enrichedSales.sort((a, b) => new Date(b.saleDate) - new Date(a.saleDate)),
    purchases: db.purchases.sort((a, b) => new Date(b.purchaseDate) - new Date(a.purchaseDate)),
    imports: db.imports.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
    alerts: profitableCandidates.slice(0, 5),
    inventory: {
      dormant: dormantInventory.slice(0, 5),
      listingsHealth
    },
    operations: {
      stockCount,
      shipmentQueue,
      lastImportLabel: latestImport?.createdAt ? new Date(latestImport.createdAt).toISOString().slice(0, 10) : "Aucune sync",
      activityFeed
    },
    logistics,
    coach,
    forecast: {
      nextMonthProfit: forecastNextMonth,
      confidence: monthlySeries.length >= 3 ? "medium" : "low"
    }
  };
}

function formatMetric(value) {
  return `${Math.round(value * 100) / 100} EUR`;
}

function ageInDays(dateLike) {
  const date = new Date(dateLike);
  if (Number.isNaN(date.getTime())) return 0;
  return Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
}

function normalizeInventoryItem(item) {
  return {
    ...item,
    id: item?.id || item?.itemId || `inventory_${Math.random().toString(36).slice(2, 8)}`,
    productName: item?.productName || item?.title || "Article Vinted",
    brand: item?.brand || "",
    currentPrice: Number(item?.currentPrice || item?.askingPrice || item?.price || 0),
    purchasePrice: Number(item?.purchasePrice || item?.cogs || 0),
    shippingFees: Number(item?.shippingFees || 0),
    likesCount: Number(item?.likesCount || item?.likes || 0),
    viewCount: Number(item?.viewCount || item?.views || 0),
    openOfferCount: Number(item?.openOfferCount || item?.offerCount || 0),
    pendingOfferAgeHours: Number(item?.pendingOfferAgeHours || 0),
    daysOnline: Number(
      item?.daysOnline ??
        item?.inventoryAgeDays ??
        (item?.listedAt || item?.createdAt ? ageInDays(item?.listedAt || item?.createdAt) : 0)
    )
  };
}

function buildLogisticsInsights(sales) {
  const dropoffSales = sales
    .filter((sale) => resolveDropoffStage(sale) === "dropoff")
    .map((sale, index) => {
      const hasRelayAddress = Boolean(
        cleanText(
          firstDefined(
            sale.relayAddress,
            sale.shipment?.relayAddress,
            sale.pickupPointAddress,
            sale.shipment?.pickupPointAddress
          )
        )
      );
      const relayAddress = cleanText(
        firstDefined(
          sale.relayAddress,
          sale.shipment?.relayAddress,
          sale.pickupPointAddress,
          sale.shipment?.pickupPointAddress
        )
      );
      const relayName = cleanText(
        firstDefined(
          sale.relayName,
          sale.shipment?.relayName,
          relayAddress ? relayAddress.split(",")[0] : "",
          inferRelayCarrier(sale)
        )
      );
      const carrier = inferRelayCarrier(sale);
      const deadline = toSafeDate(
        firstDefined(
          sale.dropOffDeadline,
          sale.shipment?.dropOffDeadline,
          sale.shippingDeadline,
          sale.shipment?.deadlineAt
        )
      );
      const urgent = Boolean(deadline && deadline.getTime() - Date.now() <= 24 * 60 * 60 * 1000) || ageInDays(sale.saleDate) >= 1;
      const coordinates = buildPseudoCoordinates(`${relayName}-${relayAddress || carrier}-${index}`);

      return {
        ...sale,
        relayName: relayName || "Point relais Vinted",
        relayAddress: relayAddress || "Adresse extraite au prochain refresh Vinted",
        relayCarrier: carrier,
        dropOffDeadline: deadline ? deadline.toISOString() : "",
        urgent,
        coordinates,
        hasExactAddress: hasRelayAddress
      };
    });

  const groupedByRelay = new Map();
  for (const sale of dropoffSales) {
      const key = sale.relayAddress ? `${sale.relayName}__${sale.relayAddress}` : `${sale.id}__pending`;
      const current = groupedByRelay.get(key) || {
        id: slugify(key || sale.id).slice(0, 24) || `relay_${groupedByRelay.size + 1}`,
        name: sale.hasExactAddress ? sale.relayName : `${sale.relayName} - ${sale.productName.slice(0, 28)}`,
        address: sale.relayAddress,
        carrier: sale.relayCarrier || "Vinted",
        urgentCount: 0,
        parcelCount: 0,
        buyers: [],
        coordinates: sale.coordinates,
        hasExactAddress: sale.hasExactAddress
      };

    current.parcelCount += 1;
    current.urgentCount += sale.urgent ? 1 : 0;
    current.buyers.push({
      saleId: sale.id,
      buyerName: cleanText(sale.buyerName) || `Acheteur #${sale.conversationId || sale.transactionId || current.parcelCount}`,
      productName: sale.productName,
      urgent: sale.urgent,
      deadline: sale.dropOffDeadline || ""
    });
    groupedByRelay.set(key, current);
  }

  const relayPoints = [...groupedByRelay.values()].sort((a, b) => {
    if (b.urgentCount !== a.urgentCount) return b.urgentCount - a.urgentCount;
    return b.parcelCount - a.parcelCount;
  });

  return {
    totalDropoffs: dropoffSales.length,
    relayCount: relayPoints.length,
    urgentDropoffs: dropoffSales.filter((sale) => sale.urgent).length,
    routeReadyCount: relayPoints.filter((relay) => relay.hasExactAddress).length,
    relayPoints
  };
}

function resolveDropoffStage(sale) {
  const rawSignals = [
    sale.status,
    sale.rawMarketplaceStatus,
    sale.rawUserStatus,
    sale.shipment?.status
  ]
    .map(normalizeSignal)
    .filter(Boolean)
    .join(" ");

  if (!rawSignals) {
    return sale.shipment?.pdfUrl || sale.shipment?.printUrl ? "dropoff" : "unknown";
  }

  if (/valide|complete|completed|termine|fonds/.test(rawSignals)) {
    return "completed";
  }

  if (/livre|delivered|relay|point relais|pickup|available for pickup|validation acheteur/.test(rawSignals)) {
    return "validation";
  }

  if (/expedie|shipped|in transit|transit|acheminement|tracking/.test(rawSignals)) {
    return "transit";
  }

  if (
    /paiement valide|bordereau|label|a deposer|a envoyer|preparation|preparer|waiting|needs action|pending/.test(
      rawSignals
    ) ||
    sale.shipment?.pdfUrl ||
    sale.shipment?.printUrl
  ) {
    return "dropoff";
  }

  return "unknown";
}

function inferRelayCarrier(sale) {
  const source = [
    sale.relayCarrier,
    sale.shipment?.carrier,
    sale.relayName,
    sale.relayAddress,
    sale.shipment?.pdfUrl,
    sale.shipment?.printUrl,
    sale.rawMarketplaceStatus,
    sale.rawUserStatus
  ]
    .map(normalizeSignal)
    .filter(Boolean)
    .join(" ");

  if (source.includes("mondial")) return "Mondial Relay";
  if (source.includes("chronopost")) return "Chronopost";
  if (source.includes("relais colis")) return "Relais Colis";
  if (source.includes("colissimo")) return "Colissimo";
  return "Point relais Vinted";
}

function buildPseudoCoordinates(seed) {
  let hash = 0;
  for (const char of String(seed || "")) {
    hash = (hash * 31 + char.charCodeAt(0)) % 100000;
  }

  return {
    x: 18 + (hash % 62),
    y: 16 + (Math.floor(hash / 97) % 58)
  };
}

function normalizeSignal(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function cleanText(value) {
  return String(value || "").trim();
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function toSafeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function slugify(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildCoachInsights({ sales, purchases, pendingInventory, dormantInventory, inventoryItems }) {
  const sourcing = [];
  const algorithm = [];
  const psychology = [];

  const marginTip = buildMarginTip(sales);
  if (marginTip) sourcing.push(marginTip);

  const badBuyTip = buildBadBuyTip(dormantInventory);
  if (badBuyTip) sourcing.push(badBuyTip);

  const sourcingFocusTip = buildSourcingFocusTip(purchases, sales);
  if (sourcingFocusTip) sourcing.push(sourcingFocusTip);

  const algorithmTip = buildAlgorithmTip(inventoryItems);
  if (algorithmTip) algorithm.push(algorithmTip);

  const timingTip = buildTimingTip(sales);
  if (timingTip) algorithm.push(timingTip);

  const staleVisibilityTip = buildStaleVisibilityTip(inventoryItems);
  if (staleVisibilityTip) algorithm.push(staleVisibilityTip);

  const negotiationTip = buildNegotiationTip(inventoryItems);
  if (negotiationTip) psychology.push(negotiationTip);

  const buyerReliabilityTip = buildBuyerReliabilityTip(inventoryItems);
  if (buyerReliabilityTip) psychology.push(buyerReliabilityTip);

  const tips = [...sourcing, ...algorithm, ...psychology];
  if (!tips.length) {
    tips.push({
      id: "coach-default",
      category: "algorithm",
      badge: "⚡ Optimisation algorithme",
      title: "Active d'abord plus de donnees de pilotage",
      message: "Synchronise plus d'annonces, d'offres et de ventes pour debloquer des recommandations plus precises.",
      metric: `${inventoryItems.length} annonces analysees`
    });
  }

  return {
    tips: tips.slice(0, 4),
    sourcing: sourcing.slice(0, 3),
    algorithm: algorithm.slice(0, 3),
    psychology: psychology.slice(0, 3),
    weekly: buildWeeklySummary({ sales, pendingInventory, purchases })
  };
}

function buildMarginTip(sales) {
  const scoredSales = sales.filter((sale) => sale.purchaseTotal > 0 && sale.salePrice > 0);
  const byCategory = new Map();

  for (const sale of scoredSales) {
    const category = inferCategory(sale.productName);
    const current = byCategory.get(category) || { label: category, roiTotal: 0, marginTotal: 0, count: 0 };
    current.roiTotal += Number(sale.roi || 0);
    current.marginTotal += Number(sale.netMarginPercent || 0);
    current.count += 1;
    byCategory.set(category, current);
  }

  const ranked = [...byCategory.values()]
    .filter((entry) => entry.count >= 1)
    .map((entry) => ({
      ...entry,
      roiAverage: entry.roiTotal / entry.count,
      marginAverage: entry.marginTotal / entry.count
    }))
    .sort((a, b) => b.marginAverage - a.marginAverage);

  if (ranked.length < 2) return null;

  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  return {
    id: "coach-margin",
    category: "margin",
    badge: "📊 Analyse de marge",
    title: "Realloue ton budget sur les meilleures marges",
    message: `Tu tournes a +${roundMetric(best.marginAverage)}% sur ${best.label}, contre +${roundMetric(worst.marginAverage)}% sur ${worst.label}. Coupe ${worst.label} 30 jours et pousse ${best.label}.`,
    metric: `${best.count} vente${best.count > 1 ? "s" : ""} fortes`
  };
}

function buildBadBuyTip(dormantInventory) {
  const item = dormantInventory.find((entry) => entry.inventoryAgeDays >= 45) || dormantInventory[0];
  if (!item) return null;

  const brand = item.brand || inferLeadingBrand(item.productName);
  return {
    id: "coach-bad-buy",
    category: "margin",
    badge: "📊 Analyse de marge",
    title: "Bad buy detecte",
    message: `${item.productName} dort depuis ${item.inventoryAgeDays} jours. Evite ${brand || "ce type de piece"} pendant quelques semaines si ta demande ne reagit pas.`,
    metric: `${item.inventoryAgeDays} jours en stock`
  };
}

function buildSourcingFocusTip(purchases, sales) {
  if (!Array.isArray(purchases) || !Array.isArray(sales) || !purchases.length || !sales.length) {
    return null;
  }

  const soldPurchaseIds = new Set(sales.map((sale) => sale.purchaseId).filter(Boolean));
  const unsoldByCategory = new Map();

  for (const purchase of purchases) {
    if (soldPurchaseIds.has(purchase.id)) continue;
    const category = inferCategory(purchase.productName);
    const current = unsoldByCategory.get(category) || { label: category, count: 0, ageTotal: 0 };
    current.count += 1;
    current.ageTotal += ageInDays(purchase.purchaseDate);
    unsoldByCategory.set(category, current);
  }

  const riskiest = [...unsoldByCategory.values()]
    .filter((entry) => entry.count >= 2)
    .map((entry) => ({ ...entry, averageAge: entry.ageTotal / entry.count }))
    .sort((a, b) => b.averageAge - a.averageAge)[0];

  if (!riskiest) return null;

  return {
    id: "coach-sourcing-focus",
    category: "margin",
    badge: "📊 Analyse de marge",
    title: "Stoppe les achats qui s'accumulent",
    message: `${riskiest.label} s'empile en stock avec ${roundMetric(riskiest.averageAge)} jours de moyenne. Coupe cette famille d'achat jusqu'a retour de traction.`,
    metric: `${riskiest.count} pieces bloquees`
  };
}

function buildAlgorithmTip(inventoryItems) {
  const weakEngagement = inventoryItems.find((item) => item.viewCount > 200 && item.likesCount < 5);
  if (weakEngagement) {
    return {
      id: "coach-views-likes",
      category: "algorithm",
      badge: "⚡ Optimisation algorithme",
      title: "La visibilite est la, pas l'envie",
      message: `${weakEngagement.productName} fait ${weakEngagement.viewCount} vues pour ${weakEngagement.likesCount} likes. Change d'abord la photo de couverture ou le prix.`,
      metric: `${weakEngagement.viewCount}/${weakEngagement.likesCount}`
    };
  }

  const fastMover = inventoryItems.find((item) => item.likesCount > 20 && item.daysOnline > 7);
  if (!fastMover) return null;

  return {
    id: "coach-high-interest",
    category: "algorithm",
    badge: "⚡ Optimisation algorithme",
    title: "Interet fort mais conversion faible",
    message: `${fastMover.productName} attire deja ${fastMover.likesCount} likes. Garde la visibilite et teste une baisse legere ou un repost cible.`,
    metric: `${fastMover.likesCount} likes`
  };
}

function buildStaleVisibilityTip(inventoryItems) {
  const stale = inventoryItems.find(
    (item) => Number(item.daysOnline || 0) >= 15 && Number(item.viewCount || 0) < 50 && Number(item.likesCount || 0) < 3
  );
  if (!stale) return null;

  return {
    id: "coach-stale-visibility",
    category: "algorithm",
    badge: "⚡ Optimisation algorithme",
    title: "Annonce en train de disparaitre",
    message: `${stale.productName} est en ligne depuis ${stale.daysOnline} jours sans signal fort. Reposte-la ou change la photo d'ouverture.`,
    metric: `${stale.viewCount} vues`
  };
}

function buildNegotiationTip(inventoryItems) {
  const liveOffer =
    inventoryItems.find((item) => item.openOfferCount >= 3 && item.pendingOfferAgeHours <= 10) ||
    inventoryItems.find((item) => item.openOfferCount > 0 && item.pendingOfferAgeHours >= 2);
  if (!liveOffer) return null;

  const counterAmount = Math.max(1, Math.min(4, Math.round((Number(liveOffer.currentPrice || 0) * 0.08) * 2) / 2));
  return {
    id: "coach-negotiation",
    category: "negotiation",
    badge: "🤝 Strategie negociation",
    title: liveOffer.openOfferCount >= 3 ? "Acheteur tres chaud a cadrer" : "Offre agressive detectee",
    message:
      liveOffer.openOfferCount >= 3
        ? `${liveOffer.openOfferCount} offres en peu de temps sur ${liveOffer.productName}. Tente une contre-offre a -${counterAmount} EUR, la conversion est probablement proche.`
        : `${liveOffer.openOfferCount} offre${liveOffer.openOfferCount > 1 ? "s" : ""} ouverte${liveOffer.openOfferCount > 1 ? "s" : ""} sur ${liveOffer.productName}. Contre-propose a mi-chemin pour proteger ton profit net.`,
    metric: `${roundMetric(liveOffer.pendingOfferAgeHours)}h sans reponse`
  };
}

function buildBuyerReliabilityTip(inventoryItems) {
  const noisyLead = inventoryItems.find(
    (item) =>
      Number(item.viewCount || 0) >= 150 &&
      Number(item.likesCount || 0) >= 8 &&
      Number(item.openOfferCount || 0) === 0 &&
      Number(item.daysOnline || 0) >= 10
  );

  if (!noisyLead) return null;

  return {
    id: "coach-buyer-reliability",
    category: "negotiation",
    badge: "🤝 Strategie negociation",
    title: "Lead bavard, peu engageant",
    message: `${noisyLead.productName} accumule vues et likes mais zero offre. Ne surinvestis pas la conversation tant que l'acheteur ne passe pas a l'acte.`,
    metric: `${noisyLead.viewCount} vues / ${noisyLead.likesCount} likes`
  };
}

function buildTimingTip(sales) {
  const datedSales = sales
    .map((sale) => ({
      ...sale,
      parsedDate: safeDate(sale.saleDate)
    }))
    .filter((sale) => sale.parsedDate);

  if (!datedSales.length) return null;

  const bySlot = new Map();
  for (const sale of datedSales) {
    const day = sale.parsedDate.toLocaleDateString("fr-FR", { weekday: "long" });
    const hour = sale.parsedDate.getHours();
    const slot = `${day} ${String(hour).padStart(2, "0")}h`;
    bySlot.set(slot, (bySlot.get(slot) || 0) + 1);
  }

  const topSlot = [...bySlot.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!topSlot || topSlot[1] < 2) return null;

  return {
    id: "coach-timing",
    category: "algorithm",
    badge: "⚡ Optimisation algorithme",
    title: "Reliste quand ta demande repond",
    message: `Tes clients achetent surtout autour de ${topSlot[0]}. Programme tes repostes sur cette fenetre pour capter le pic d'attention.`,
    metric: `${topSlot[1]} ventes`
  };
}

function buildWeeklySummary({ sales, pendingInventory }) {
  const now = new Date();
  const lastWeekSales = sales.filter((sale) => {
    const date = safeDate(sale.saleDate);
    if (!date) return false;
    return now.getTime() - date.getTime() <= 7 * 24 * 60 * 60 * 1000;
  });

  const weeklyProfit = lastWeekSales.reduce((sum, sale) => sum + Number(sale.grossProfit || 0), 0);
  const byBrand = new Map();
  for (const sale of lastWeekSales) {
    const brand = inferLeadingBrand(sale.productName) || sale.brand || "Sans marque";
    byBrand.set(brand, (byBrand.get(brand) || 0) + Number(sale.grossProfit || 0));
  }

  const topBrand = [...byBrand.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "Aucune marque dominante";
  const oldest = [...pendingInventory]
    .map((purchase) => ({ ...purchase, inventoryAgeDays: ageInDays(purchase.purchaseDate) }))
    .sort((a, b) => b.inventoryAgeDays - a.inventoryAgeDays)
    .slice(0, 5);

  return {
    headline: `La semaine derniere, tu as genere ${formatMetric(weeklyProfit)} de profit.`,
    strength: `Point fort: ${topBrand}.`,
    weakness: oldest.length
      ? `Point faible: ${oldest.length} article${oldest.length > 1 ? "s" : ""} tres ancien${oldest.length > 1 ? "s" : ""} en stock.`
      : "Point faible: peu de stock a auditer cette semaine.",
    action: oldest.length
      ? `Action conseillee: relister les ${oldest.length} articles les plus anciens.`
      : "Action conseillee: injecter plus de pieces a forte marge dans le dressing."
  };
}

function inferCategory(title) {
  const text = String(title || "").toLowerCase();
  if (/laine|wool|pull|sweat|cardigan|zip|half zip/.test(text)) return "les pulls";
  if (/sneaker|air max|jordan|nike|adidas|chaussure|crocs/.test(text)) return "les sneakers";
  if (/jean|cargo|denim|parachute/.test(text)) return "les pantalons";
  if (/chemise|shirt|polo/.test(text)) return "les hauts";
  return "les autres pieces";
}

function inferLeadingBrand(title) {
  const text = String(title || "");
  const match = text.match(/\b(Nike|Adidas|Jordan|Tommy Hilfiger|Ralph Lauren|Diesel|Crocs|Levis|Levi's)\b/i);
  return match ? match[0] : "";
}

function safeDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function roundMetric(value) {
  return Math.round(Number(value || 0) * 10) / 10;
}
