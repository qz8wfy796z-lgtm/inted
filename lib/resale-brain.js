import { analyzeInventoryCandidate, buildDeepMarketContext } from "@/lib/market-analysis";

export function trainMarketMemory(sales = []) {
  const safeSales = Array.isArray(sales) ? sales : [];
  const memory = {
    version: 1,
    trainedAt: new Date().toISOString(),
    salesSeen: safeSales.length,
    patterns: {
      brands: {},
      categories: {},
      models: {},
      categoryConditions: {}
    }
  };

  for (const sale of safeSales) {
    const title = cleanText(sale?.productName || sale?.title || "");
    const brand = cleanText(sale?.brand || inferBrand(title));
    const category = inferCategory(title);
    const condition = inferCondition(sale);
    const price = Number(sale?.salePrice || sale?.price || 0);
    const profit = Number(sale?.grossProfit || 0);
    const roi = Number(sale?.roi || 0);
    const model = inferModel(title, brand);

    registerPattern(memory.patterns.brands, brand || "sans-marque", { price, profit, roi });
    registerPattern(memory.patterns.categories, category, { price, profit, roi });
    registerPattern(memory.patterns.models, model, { price, profit, roi });
    registerPattern(memory.patterns.categoryConditions, `${category}::${condition}`, { price, profit, roi });
  }

  finalizePatternMap(memory.patterns.brands);
  finalizePatternMap(memory.patterns.categories);
  finalizePatternMap(memory.patterns.models);
  finalizePatternMap(memory.patterns.categoryConditions);
  return memory;
}

export function analyzeWithMarketMemory(items = [], sales = [], marketMemory = null) {
  const context = buildDeepMarketContext(items, sales);
  const brain = marketMemory || trainMarketMemory(sales);
  return (Array.isArray(items) ? items : []).map((item) => buildAdaptiveResult(item, context, brain));
}

function buildAdaptiveResult(item, context, memory) {
  const baseline = analyzeInventoryCandidate(item, context);
  const title = cleanText(item?.productName || item?.title || "");
  const brand = cleanText(item?.brand || inferBrand(title));
  const category = inferCategory(title);
  const condition = inferCondition(item);
  const model = inferModel(title, brand);

  const modelStats = memory?.patterns?.models?.[model] || null;
  const categoryConditionStats = memory?.patterns?.categoryConditions?.[`${category}::${condition}`] || null;
  const categoryStats = memory?.patterns?.categories?.[category] || null;
  const brandStats = memory?.patterns?.brands?.[brand || "sans-marque"] || null;

  const weightedMarket = weightedAverage([
    { value: modelStats?.averagePrice, weight: modelStats?.count >= 2 ? 5 : 0 },
    { value: categoryConditionStats?.averagePrice, weight: categoryConditionStats?.count >= 2 ? 3 : 0 },
    { value: categoryStats?.averagePrice, weight: categoryStats?.count >= 2 ? 2 : 0 },
    { value: brandStats?.averagePrice, weight: brandStats?.count >= 2 ? 1 : 0 },
    { value: baseline.marketPrice, weight: baseline.comparisonCount ? 4 : 0 }
  ]);

  const evidenceCount =
    Number(modelStats?.count || 0) +
    Number(categoryConditionStats?.count || 0) +
    Number(categoryStats?.count || 0) +
    Number(brandStats?.count || 0);

  if (!(weightedMarket > 0)) {
    return {
      ...baseline,
      advice: "Pas assez d'historique fiable pour sortir une recommandation precise.",
      reasoning: "La base de connaissance locale n'a pas encore assez de ventes comparables.",
      confidence: `Memoire ${Number(memory?.salesSeen || 0)} ventes`,
      score: Math.max(35, Number(baseline.score || 0))
    };
  }

  const currentPrice = Number(item?.currentPrice || item?.askingPrice || baseline.currentPrice || 0);
  const deltaPercent = weightedMarket > 0 ? roundPct(((currentPrice - weightedMarket) / weightedMarket) * 100) : 0;
  const likes = Number(item?.likesCount || 0);
  const views = Number(item?.viewCount || 0);
  const daysOnline = Number(item?.daysOnline || item?.inventoryAgeDays || 0);
  const viewsPerDay = daysOnline >= 0 ? roundPct(views / Math.max(1, daysOnline + 1)) : views;

  const tone = inferTone({
    deltaPercent,
    likes,
    views,
    viewsPerDay,
    daysOnline,
    evidenceCount
  });

  const suggestedPrice = buildSuggestedPrice(currentPrice, weightedMarket, tone);
  const score = scoreConfidence(evidenceCount, likes, views, daysOnline, tone);

  return {
    ...baseline,
    marketPrice: roundMoney(weightedMarket),
    marketPriceLabel: formatEuro(roundMoney(weightedMarket)),
    deltaPercent,
    tone: tone.tone,
    label: tone.label,
    advice: tone.advice,
    reasoning: buildReasoning({
      model,
      category,
      condition,
      modelStats,
      categoryConditionStats,
      categoryStats,
      weightedMarket
    }),
    suggestedPrice,
    suggestedPriceLabel: formatEuro(suggestedPrice),
    score,
    confidence: `Memoire ${Number(memory?.salesSeen || 0)} ventes`,
    marketSignal: buildMarketSignal(tone.tone, likes, daysOnline),
    canApply: Boolean(item?.itemId) && suggestedPrice > 0
  };
}

function registerPattern(map, key, values) {
  const normalizedKey = key || "inconnu";
  const current = map[normalizedKey] || {
    count: 0,
    totalPrice: 0,
    totalProfit: 0,
    totalRoi: 0
  };
  current.count += 1;
  current.totalPrice += Number(values.price || 0);
  current.totalProfit += Number(values.profit || 0);
  current.totalRoi += Number(values.roi || 0);
  map[normalizedKey] = current;
}

function finalizePatternMap(map) {
  for (const [key, entry] of Object.entries(map)) {
    map[key] = {
      ...entry,
      averagePrice: entry.count ? roundMoney(entry.totalPrice / entry.count) : 0,
      averageProfit: entry.count ? roundMoney(entry.totalProfit / entry.count) : 0,
      averageRoi: entry.count ? roundPct(entry.totalRoi / entry.count) : 0
    };
  }
}

function weightedAverage(entries) {
  const usable = entries.filter((entry) => Number(entry?.value || 0) > 0 && Number(entry?.weight || 0) > 0);
  if (!usable.length) return 0;
  const totalWeight = usable.reduce((sum, entry) => sum + Number(entry.weight || 0), 0);
  if (!totalWeight) return 0;
  return usable.reduce((sum, entry) => sum + Number(entry.value || 0) * Number(entry.weight || 0), 0) / totalWeight;
}

function inferTone({ deltaPercent, likes, views, viewsPerDay, daysOnline, evidenceCount }) {
  if (deltaPercent > 18) {
    return {
      tone: "cold",
      label: "FROID",
      advice: "Prix trop au-dessus du marche reel. Revois le prix ou la photo principale."
    };
  }

  if (deltaPercent < -14 && daysOnline <= 7 && evidenceCount >= 3 && !(likes > 20 && daysOnline >= 2)) {
    return {
      tone: "hot",
      label: "BRULANT",
      advice: "Prix agressif et cohérent avec l'historique. Forte chance de vente rapide."
    };
  }

  if (views > 200 && likes < 5) {
    return {
      tone: "cold",
      label: "FROID",
      advice: "Visibilite correcte mais desir faible. Change la couverture ou repositionne le prix."
    };
  }

  if (likes > 20 && daysOnline >= 2) {
    return {
      tone: "cold",
      label: "FROID",
      advice: "Beaucoup d'interet sans achat. Le prix ou les photos bloquent la conversion."
    };
  }

  if (viewsPerDay >= 25 && daysOnline <= 3) {
    return {
      tone: "warm",
      label: "TIEDE",
      advice: "Le marche regarde deja l'annonce. Ne bouge pas trop vite, surveille encore 24h."
    };
  }

  return {
    tone: "warm",
    label: "TIEDE",
    advice: "Prix dans la zone du marche. Vente standard probable si l'annonce reste propre."
  };
}

function buildReasoning({ model, category, condition, modelStats, categoryConditionStats, categoryStats, weightedMarket }) {
  const parts = [];
  if (modelStats?.count) parts.push(`${modelStats.count} ventes exactes sur ${model}`);
  if (categoryConditionStats?.count) parts.push(`${categoryConditionStats.count} ventes ${category} en ${condition}`);
  if (!parts.length && categoryStats?.count) parts.push(`${categoryStats.count} ventes sur ${category}`);
  parts.push(`prix cible ${formatEuro(roundMoney(weightedMarket))}`);
  return parts.join(" · ");
}

function buildSuggestedPrice(currentPrice, marketPrice, tone) {
  if (!(marketPrice > 0)) return roundMoney(currentPrice);
  if (tone.tone === "cold") return Math.max(1, roundMoney(Math.min(currentPrice, marketPrice)));
  if (tone.tone === "hot") return Math.max(1, roundMoney(Math.max(currentPrice, marketPrice * 0.98)));
  return Math.max(1, roundMoney(marketPrice));
}

function scoreConfidence(evidenceCount, likes, views, daysOnline, tone) {
  let score = 40;
  score += Math.min(35, evidenceCount * 4);
  score += Math.min(10, Math.floor((likes || 0) / 5));
  score += Math.min(10, Math.floor((views || 0) / 100));
  if (daysOnline > 14 && tone.tone === "hot") score -= 20;
  if (tone.tone === "warm") score += 5;
  return clamp(score, 25, 96);
}

function buildMarketSignal(tone, likes, daysOnline) {
  if (tone === "hot") return { tone: "green", label: "Vendu rapidement sur le marche" };
  if (tone === "cold") return { tone: "red", label: likes > 20 ? "Interet fort, conversion faible" : "Invendable a ce prix" };
  return { tone: "orange", label: daysOnline > 14 ? "Marche lent" : "Marche sature" };
}

function inferCategory(title) {
  const text = cleanText(title);
  if (/laine|wool|pull|sweat|cardigan|zip|half zip/.test(text)) return "pulls";
  if (/sneaker|air max|jordan|nike|adidas|chaussure|crocs/.test(text)) return "sneakers";
  if (/jean|cargo|denim|parachute/.test(text)) return "pantalons";
  if (/chemise|shirt|polo/.test(text)) return "hauts";
  return "autres";
}

function inferBrand(title) {
  const match = String(title || "").match(/\b(Nike|Adidas|Jordan|Tommy Hilfiger|Ralph Lauren|Diesel|Crocs|Levis|Levi's)\b/i);
  return cleanText(match ? match[0] : "");
}

function inferCondition(entity) {
  const raw = cleanText(
    entity?.condition || entity?.conditionLabel || entity?.statusLabel || entity?.notes || entity?.productName || entity?.title || ""
  );
  if (/neuf avec etiquette|new with tags|nwt/.test(raw)) return "neuf-avec-etiquette";
  if (/neuf|never worn|jamais porte/.test(raw)) return "neuf";
  if (/tres bon etat|very good/.test(raw)) return "tres-bon-etat";
  if (/bon etat|good condition/.test(raw)) return "bon-etat";
  if (/satisfaisant|fair|correct|used/.test(raw)) return "satisfaisant";
  return "etat-inconnu";
}

function inferModel(title, brand) {
  const normalized = cleanText(title).replaceAll(brand || "", " ").trim();
  return normalized
    .split(" ")
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token))
    .slice(0, 5)
    .join(" ") || "modele-inconnu";
}

const STOPWORDS = new Set([
  "the", "and", "avec", "pour", "sur", "dans", "taille", "vinted", "article", "homme", "femme",
  "unisexe", "les", "des", "une", "un", "du", "de", "la", "le", "new", "authentic", "vrai"
]);

function cleanText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function roundPct(value) {
  return Math.round(Number(value || 0) * 10) / 10;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatEuro(value) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}
