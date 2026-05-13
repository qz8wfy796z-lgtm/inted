import { formatCurrency, toValidDate } from "@/lib/utils";

const STOPWORDS = new Set([
  "the",
  "and",
  "avec",
  "pour",
  "sur",
  "dans",
  "taille",
  "vinted",
  "article",
  "homme",
  "femme",
  "unisexe",
  "les",
  "des",
  "une",
  "un",
  "du",
  "de",
  "la",
  "le",
  "new",
  "authentic",
  "vrai"
]);

const CONDITION_RULES = [
  { key: "new_tags", label: "Neuf avec etiquette", keywords: ["neuf avec etiquette", "new with tags", "nwt"] },
  { key: "new", label: "Neuf sans etiquette", keywords: ["neuf sans etiquette", "never worn", "jamais porte", "neuf"] },
  { key: "very_good", label: "Tres bon etat", keywords: ["tres bon etat", "very good"] },
  { key: "good", label: "Bon etat", keywords: ["bon etat", "good condition", "good"] },
  { key: "fair", label: "Satisfaisant", keywords: ["satisfaisant", "fair", "correct", "used"] }
];

export function buildDeepMarketContext(items = [], sales = []) {
  const normalizedItems = (Array.isArray(items) ? items : []).map((item) => normalizeComparable(item, "inventory")).filter(Boolean);
  const normalizedSales = (Array.isArray(sales) ? sales : []).map((sale) => normalizeComparable(sale, "sale")).filter(Boolean);

  return {
    items: normalizedItems,
    sales: normalizedSales,
    recentSales: normalizedSales.filter((entry) => entry.saleAgeDays !== null && entry.saleAgeDays <= 45),
    extendedRecentSales: normalizedSales.filter((entry) => entry.saleAgeDays !== null && entry.saleAgeDays <= 120)
  };
}

export function analyzeSelectedInventory(items = [], context) {
  return (Array.isArray(items) ? items : []).map((item) => analyzeInventoryCandidate(item, context));
}

export function buildClaudeComparableBrief(item, context) {
  const target = normalizeComparable(item, "inventory");
  if (!target) {
    return null;
  }

  const comparables = collectComparableSales(target, context);
  const exactComparableSales = comparables.filter((sale) => isExactComparable(target, sale));
  const viewsPerDay =
    target.daysInStock !== null && target.daysInStock >= 0
      ? roundMetric(Number(item?.viewCount || 0) / Math.max(1, target.daysInStock + 1))
      : Number(item?.viewCount || 0);
  const rarityHints = extractRarityHints(item?.productName || item?.title || "");
  const priceStats = buildComparablePriceStats(comparables);

  return {
    title: item?.productName || item?.title || "Article Vinted",
    brand: item?.brand || "",
    model: target.modelLabel || "",
    condition: target.conditionLabel,
    currentPrice: target.price,
    views: Number(item?.viewCount || 0),
    likes: Number(item?.likesCount || 0),
    daysInStock: target.daysInStock,
    viewsPerDay,
    highInterestColdRisk: Number(item?.likesCount || 0) > 20 && (target.daysInStock || 0) >= 1,
    rarityHints,
    exactComparableCount: exactComparableSales.length,
    broadComparableCount: comparables.length,
    priceStats,
    fallbackReasoning: buildFallbackReasoning(comparables, viewsPerDay, Number(item?.likesCount || 0)),
    comparableSales: comparables.slice(0, 8).map((sale) => ({
      title: sale.title,
      model: sale.modelLabel,
      condition: sale.conditionLabel,
      price: sale.price,
      soldDaysAgo: sale.saleAgeDays
    })),
    comparableSummary: buildComparableSummary(target, comparables, exactComparableSales, priceStats)
  };
}

export function analyzeInventoryCandidate(item, context) {
  const target = normalizeComparable(item, "inventory");
  if (!target) {
    return createUnavailableAnalysis(item, "Analyse impossible: prix ou titre manquant.");
  }

  const comparables = collectComparableSales(target, context);
  if (!comparables.length) {
    return createUnavailableAnalysis(item, "Pas assez de ventes recentes comparables pour sortir une cote fiable.");
  }

  const exactMatches = comparables.filter((sale) => isExactComparable(target, sale));

  const marketAverage = roundCurrency(
    comparables.reduce((sum, sale) => sum + sale.price, 0) / comparables.length
  );
  const deltaPercent = marketAverage > 0 ? roundPercentage(((target.price - marketAverage) / marketAverage) * 100) : 0;
  const suggestedPrice = buildSuggestedPrice(target.price, marketAverage);

  let tone = "warm";
  let label = "⚖️ TIEDE";
  let advice = "Prix du marche. Vente standard prevue.";
  let confidence = exactMatches.length >= 2 ? "Modele exact confirme" : "Modele proche";

  if (deltaPercent > 15) {
    tone = "cold";
    label = "❄️ FROID";
    advice = "Prix trop eleve. Peu de chances de vente rapide.";
  } else if (deltaPercent < -15) {
    tone = "hot";
    label = "🔥 BRULANT";
    advice = "Pepite detectee ! Va se vendre tres vite.";
  }

  if (tone === "hot" && target.daysInStock !== null && target.daysInStock > 7) {
    tone = "warm";
    label = "⚖️ TIEDE";
    advice = "Le prix semble agressif, mais l'article dort deja en stock. Le score a ete retrograde.";
    confidence = "Retrogradation de coherence";
  }

  return {
    id: String(item.id || target.lookupKey),
    itemId: item.itemId || "",
    productName: item.productName || item.title || "Article Vinted",
    imageUrl: item.imageUrl || "",
    brand: item.brand || "",
    conditionLabel: target.conditionLabel,
    modelLabel: target.modelLabel,
    currentPrice: target.price,
    currentPriceLabel: formatCurrency(target.price),
    marketPrice: marketAverage,
    marketPriceLabel: formatCurrency(marketAverage),
    deltaPercent,
    score: toGaugeScore(deltaPercent, tone),
    tone,
    label,
    advice,
    suggestedPrice,
    suggestedPriceLabel: formatCurrency(suggestedPrice),
    comparisonCount: comparables.length,
    comparisonSource: `${comparables.length} vente${comparables.length > 1 ? "s" : ""} recente${comparables.length > 1 ? "s" : ""}`,
    confidence,
    canApply: Number.isFinite(suggestedPrice) && suggestedPrice > 0,
    unavailable: false
  };
}

function normalizeComparable(entity, source) {
  const title = String(entity?.productName || entity?.title || "").trim();
  const price = roundCurrency(
    Number(entity?.currentPrice ?? entity?.askingPrice ?? entity?.salePrice ?? entity?.price ?? 0)
  );

  if (!title || !(price > 0)) {
    return null;
  }

  const brand = normalizeString(entity?.brand || entity?.brandTitle || "");
  const conditionLabel = inferConditionLabel(entity);
  const conditionKey = normalizeString(conditionLabel);
  const modelTokens = extractModelTokens(title, brand);
  const modelLabel = modelTokens.slice(0, 4).join(" ");
  const saleDate = toValidDate(entity?.saleDate || entity?.soldAt || entity?.date || "");
  const listedAt = toValidDate(entity?.listedAt || entity?.createdAt || entity?.purchaseDate || "");

  return {
    lookupKey: `${source}:${entity?.id || entity?.itemId || title}`,
    source,
    title,
    brand,
    price,
    conditionKey,
    conditionLabel,
    modelTokens,
    modelLabel,
    saleAgeDays: saleDate ? dayDiff(saleDate) : null,
    daysInStock: listedAt ? dayDiff(listedAt) : null
  };
}

function isExactComparable(target, candidate) {
  if (target.brand && candidate.brand && target.brand !== candidate.brand) return false;
  if (target.conditionKey && candidate.conditionKey && target.conditionKey !== candidate.conditionKey) return false;
  return tokenOverlap(target.modelTokens, candidate.modelTokens) >= Math.min(2, target.modelTokens.length || 1);
}

function isModelComparable(target, candidate) {
  if (target.brand && candidate.brand && target.brand !== candidate.brand) return false;
  return tokenOverlap(target.modelTokens, candidate.modelTokens) >= 1;
}

function collectComparableSales(target, context) {
  const strictRecent = filterComparableSales(Array.isArray(context?.recentSales) ? context.recentSales : [], target, "strict");
  if (strictRecent.length) return strictRecent;

  const modelRecent = filterComparableSales(Array.isArray(context?.recentSales) ? context.recentSales : [], target, "model");
  if (modelRecent.length) return modelRecent;

  const strictExtended = filterComparableSales(
    Array.isArray(context?.extendedRecentSales) ? context.extendedRecentSales : [],
    target,
    "strict"
  );
  if (strictExtended.length) return strictExtended;

  const modelExtended = filterComparableSales(
    Array.isArray(context?.extendedRecentSales) ? context.extendedRecentSales : [],
    target,
    "model"
  );
  if (modelExtended.length) return modelExtended;

  return [];
}

function filterComparableSales(sales, target, mode) {
  const base = sales.filter((sale) => (mode === "strict" ? isExactComparable(target, sale) : isModelComparable(target, sale)));
  return base
    .sort((a, b) => {
      const overlapGap = tokenOverlap(target.modelTokens, b.modelTokens) - tokenOverlap(target.modelTokens, a.modelTokens);
      if (overlapGap !== 0) return overlapGap;
      return (a.saleAgeDays ?? 999) - (b.saleAgeDays ?? 999);
    })
    .slice(0, 12);
}

function extractModelTokens(title, brand) {
  const normalized = normalizeString(title);
  const withoutBrand = brand ? normalized.replaceAll(brand, " ") : normalized;
  return withoutBrand
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

function inferConditionLabel(entity) {
  const raw = normalizeString(
    entity?.condition ||
      entity?.conditionLabel ||
      entity?.itemCondition ||
      entity?.statusLabel ||
      entity?.notes ||
      entity?.productName ||
      entity?.title ||
      ""
  );
  const match = CONDITION_RULES.find((rule) => rule.keywords.some((keyword) => raw.includes(normalizeString(keyword))));
  return match?.label || "Etat inconnu";
}

function tokenOverlap(a, b) {
  const setA = new Set(a);
  let count = 0;
  for (const token of b) {
    if (setA.has(token)) count += 1;
  }
  return count;
}

function buildSuggestedPrice(currentPrice, marketAverage) {
  if (!(marketAverage > 0)) return currentPrice;
  const target = marketAverage <= currentPrice ? marketAverage : marketAverage * 0.99;
  return Math.max(1, roundCurrency(target));
}

function toGaugeScore(deltaPercent, tone) {
  if (tone === "hot") return clamp(Math.round(88 - Math.max(0, -deltaPercent - 15)), 70, 100);
  if (tone === "cold") return clamp(Math.round(28 - Math.min(20, deltaPercent - 15)), 0, 40);
  return clamp(Math.round(55 - deltaPercent), 40, 70);
}

function createUnavailableAnalysis(item, advice) {
  return {
    id: String(item?.id || Math.random()),
    itemId: item?.itemId || "",
    productName: item?.productName || item?.title || "Article Vinted",
    imageUrl: item?.imageUrl || "",
    brand: item?.brand || "",
    conditionLabel: inferConditionLabel(item || {}),
    modelLabel: "",
    currentPrice: Number(item?.currentPrice || item?.askingPrice || 0),
    currentPriceLabel: formatCurrency(Number(item?.currentPrice || item?.askingPrice || 0)),
    marketPrice: 0,
    marketPriceLabel: formatCurrency(0),
    deltaPercent: 0,
    score: 50,
    tone: "warm",
    label: "⚖️ TIEDE",
    advice,
    suggestedPrice: Number(item?.currentPrice || item?.askingPrice || 0),
    suggestedPriceLabel: formatCurrency(Number(item?.currentPrice || item?.askingPrice || 0)),
    comparisonCount: 0,
    comparisonSource: "Pas de base recente",
    confidence: "Analyse suspendue",
    canApply: false,
    unavailable: true
  };
}

function normalizeString(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function dayDiff(date) {
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24)));
}

function roundCurrency(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function roundPercentage(value) {
  return Math.round(Number(value || 0) * 10) / 10;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundMetric(value) {
  return Math.round(Number(value || 0) * 10) / 10;
}

function extractRarityHints(title) {
  const normalized = normalizeString(title);
  return ["rare", "limited", "edition", "og", "archive", "collector", "special", "exclusive"].filter((token) =>
    normalized.includes(token)
  );
}

function buildFallbackReasoning(comparables, viewsPerDay, likes) {
  const sample = comparables
    .slice(0, 3)
    .map((sale) => `${sale.modelLabel || sale.title} @ ${sale.price}€`)
    .join(", ");

  return `Base locale: ${comparables.length} ventes recentes. Echantillon: ${sample || "aucun"}. Vues/jour ${viewsPerDay}. Likes ${likes}.`;
}

function buildComparablePriceStats(comparables) {
  const prices = comparables
    .map((sale) => Number(sale?.price || 0))
    .filter((price) => Number.isFinite(price) && price > 0)
    .sort((a, b) => a - b);

  if (!prices.length) {
    return {
      min: 0,
      q1: 0,
      median: 0,
      q3: 0,
      max: 0,
      average: 0
    };
  }

  return {
    min: prices[0],
    q1: percentile(prices, 0.25),
    median: percentile(prices, 0.5),
    q3: percentile(prices, 0.75),
    max: prices[prices.length - 1],
    average: roundCurrency(prices.reduce((sum, price) => sum + price, 0) / prices.length)
  };
}

function buildComparableSummary(target, comparables, exactComparableSales, priceStats) {
  const oldest = comparables.reduce((best, sale) => {
    if (best === null) return sale.saleAgeDays;
    if (sale.saleAgeDays === null) return best;
    return Math.max(best, sale.saleAgeDays);
  }, null);
  const newest = comparables.reduce((best, sale) => {
    if (best === null) return sale.saleAgeDays;
    if (sale.saleAgeDays === null) return best;
    return Math.min(best, sale.saleAgeDays);
  }, null);

  return {
    targetModel: target.modelLabel,
    targetCondition: target.conditionLabel,
    exactComparableCount: exactComparableSales.length,
    comparableCount: comparables.length,
    soldWindowDays: {
      newest: newest ?? null,
      oldest: oldest ?? null
    },
    priceStats
  };
}

function percentile(values, ratio) {
  if (!values.length) return 0;
  const index = (values.length - 1) * ratio;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return values[lower];
  const weight = index - lower;
  return roundCurrency(values[lower] * (1 - weight) + values[upper] * weight);
}
