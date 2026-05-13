"use client";

import { useDeferredValue, useState } from "react";
import {
  ChartColumnIncreasing,
  Search,
  Sparkles,
  Target
} from "lucide-react";
import AppSidebar from "@/components/app-sidebar";
import PriceHeatGauge from "@/components/price-heat-gauge";
import { formatCurrency } from "@/lib/utils";

export default function AnalysisShell({ initialItems, initialSales, initialSettings, currentUser = null }) {
  const syncReady = Boolean(
    initialSettings?.vintedRefreshToken && initialSettings?.vintedCsrfToken && initialSettings?.vintedCookie
  );
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [results, setResults] = useState([]);
  const [notice, setNotice] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [applyingItemIds, setApplyingItemIds] = useState([]);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());

  const items = Array.isArray(initialItems) ? initialItems : [];
  const filteredItems = items.filter((item) => {
    if (!deferredQuery) return true;
    return [item.productName, item.brand, item.storageLocation]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(deferredQuery));
  });

  const allFilteredSelected = filteredItems.length > 0 && filteredItems.every((item) => selectedIds.includes(item.id));

  function toggleSelection(itemId) {
    setSelectedIds((current) => (current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId]));
  }

  function toggleAllSelected() {
    const filteredIds = filteredItems.map((item) => item.id);
    const currentlyAllSelected = filteredIds.every((id) => selectedIds.includes(id));
    if (currentlyAllSelected) {
      setSelectedIds((current) => current.filter((id) => !filteredIds.includes(id)));
      return;
    }

    setSelectedIds((current) => Array.from(new Set([...current, ...filteredIds])));
  }

  async function handleAnalyzeSelection() {
    const selectedItems = items.filter((item) => selectedIds.includes(item.id));
    if (!selectedItems.length) {
      setNotice("Selectionne au moins un article a analyser.");
      return;
    }

    setIsAnalyzing(true);
    setNotice("");
    setResults([]);

    try {
      const response = await fetch("/api/analysis/claude", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: selectedItems })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "L'expertise IA a echoue.");
      }

      const nextResults = Array.isArray(payload.results) ? payload.results : [];
      setResults(nextResults);
      const engineLabel = payload?.engine?.salesSeen
        ? `IA maison entrainee sur ${payload.engine.salesSeen} vente${payload.engine.salesSeen > 1 ? "s" : ""}.`
        : `${nextResults.length} article${nextResults.length > 1 ? "s" : ""} analyse${nextResults.length > 1 ? "s" : ""}.`;
      setNotice(engineLabel);
    } catch (error) {
      setNotice(error?.message || "L'expertise IA a echoue.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function applySuggestedPrice(result) {
    if (!result?.canApply || !result?.itemId) {
      setNotice("Aucun prix conseille exploitable pour cet article.");
      return;
    }

    setApplyingItemIds((current) => Array.from(new Set([...current, result.id])));

    try {
      const response = await fetch(`/api/inventory/${encodeURIComponent(result.itemId)}/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "price",
          targetPrice: result.suggestedPrice
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Impossible d'appliquer le prix conseille.");
      }

      setResults((current) =>
        current.map((entry) =>
          entry.id === result.id
            ? {
                ...entry,
                currentPrice: Number(payload.updatedPrice || result.suggestedPrice),
                currentPriceLabel: formatCurrency(Number(payload.updatedPrice || result.suggestedPrice)),
                deltaPercent: 0,
                tone: "warm",
                label: "⚖️ TIEDE",
                advice: "Prix conseille applique sur Vinted.",
                suggestedPrice: Number(payload.updatedPrice || result.suggestedPrice),
                suggestedPriceLabel: formatCurrency(Number(payload.updatedPrice || result.suggestedPrice))
              }
            : entry
        )
      );
      setNotice(`Prix conseille applique pour ${result.productName}.`);
    } catch (error) {
      setNotice(error?.message || "Impossible d'appliquer le prix conseille.");
    } finally {
      setApplyingItemIds((current) => current.filter((id) => id !== result.id));
    }
  }

  return (
    <main className="dashboard-app fade-in-screen">
      <AppSidebar active="analysis" syncReady={syncReady} currentUser={currentUser} isAdmin={Boolean(currentUser?.isAdmin)} />

      <section className="workspace-shell analysis-workspace">
        <header className="analysis-header">
          <div className="analysis-title-block">
            <span className="analysis-title-icon">📊</span>
            <div>
              <h1>ANALYSE VINTED</h1>
              <p>Analyse ultra-selective basee sur le modele exact, l'etat, les ventes recentes et la coherence du stock.</p>
            </div>
          </div>

          <label className="search-field analysis-search-field">
            <Search size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher un article a verifier" />
          </label>
        </header>

        {notice ? <div className="notice analysis-notice">{notice}</div> : null}

        <section className="analysis-module-grid">
          <article className="analysis-module-card analysis-module-primary">
            <div className="analysis-module-head">
              <div className="analysis-module-label">
                <ChartColumnIncreasing size={18} />
                <span>Analyseur de cote</span>
              </div>
              <strong>{selectedIds.length} selection{selectedIds.length > 1 ? "s" : ""}</strong>
            </div>

            <div className="analysis-selection-toolbar">
              <button
                className={`button secondary sales-select-all-button ${allFilteredSelected ? "active" : ""}`}
                type="button"
                onClick={toggleAllSelected}
                disabled={!filteredItems.length}
              >
                Tout selectionner
              </button>
            </div>

            <div className="analysis-checklist">
              {filteredItems.length ? (
                filteredItems.map((item) => (
                  <label key={item.id} className={`analysis-check-item ${selectedIds.includes(item.id) ? "selected" : ""}`}>
                    <input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => toggleSelection(item.id)} />
                    <div className="analysis-check-item-copy">
                      <strong title={item.productName}>{trimTitle(item.productName)}</strong>
                      <span>{item.brand || "Sans marque"} · {formatCurrency(Number(item.currentPrice || item.askingPrice || 0))}</span>
                    </div>
                  </label>
                ))
              ) : (
                <div className="analysis-empty-card">Aucun article ne correspond a la recherche.</div>
              )}
            </div>
          </article>

          <article className="analysis-module-card analysis-module-placeholder">
            <div className="analysis-module-head">
              <div className="analysis-module-label">
                <Target size={18} />
                <span>Sniper Multi-Plateforme</span>
              </div>
            </div>
            <p>Bientot disponible</p>
          </article>
        </section>

        <section className="analysis-results-panel">
          <div className="analysis-results-head">
            <h2>Resultats de l'analyse</h2>
            <span>{results.length} ligne{results.length > 1 ? "s" : ""}</span>
          </div>

          {isAnalyzing ? (
            <div className="analysis-skeleton-table">
              {Array.from({ length: Math.max(2, selectedIds.length || 2) }).map((_, index) => (
                <div key={index} className="analysis-skeleton-row">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              ))}
            </div>
          ) : results.length ? (
            <div className="analysis-results-table">
              <div className="analysis-results-row analysis-results-row-head">
                <span>Photo</span>
                <span>Ton prix</span>
                <span>Prix marche reel</span>
                <span>Jauge de temperature</span>
                <span>Conseil IA</span>
              </div>

              {results.map((result) => (
                <div key={result.id} className={`analysis-results-row analysis-results-row-data ${result.tone}`}>
                  <div className="analysis-result-photo">
                    {result.imageUrl ? <img src={result.imageUrl} alt={result.productName} className="analysis-result-photo-image" /> : <div className="analysis-result-photo-fallback">V</div>}
                    <div className="analysis-result-photo-copy">
                      <div className="analysis-result-title-row">
                        <span className={`analysis-market-dot ${result.marketSignal?.tone || "orange"}`} aria-hidden="true" />
                        <strong title={result.productName}>{trimTitle(result.productName)}</strong>
                      </div>
                      <span>{result.modelLabel || result.brand || "Modele a confirmer"}</span>
                    </div>
                  </div>
                  <div className="analysis-result-number">
                    <strong>{result.currentPriceLabel}</strong>
                    <span>{result.conditionLabel}</span>
                  </div>
                  <div className="analysis-result-number">
                    <strong>{result.marketPriceLabel}</strong>
                    <span>{result.comparisonSource}</span>
                  </div>
                  <div className="analysis-result-gauge">
                    <PriceHeatGauge analysis={result} compact />
                  </div>
                  <div className="analysis-result-advice">
                    <div className="analysis-result-chat">
                      <p>{result.advice}</p>
                    </div>
                    <p className="analysis-result-reasoning">{result.reasoning}</p>
                    <div className="analysis-result-footer">
                      <div className="analysis-result-meta">
                        <div className="analysis-confidence-ring" aria-label={result.confidence}>
                          <svg viewBox="0 0 42 42" aria-hidden="true">
                            <circle className="analysis-confidence-track" cx="21" cy="21" r="16" />
                            <circle
                              className="analysis-confidence-progress"
                              cx="21"
                              cy="21"
                              r="16"
                              pathLength="100"
                              style={{
                                strokeDasharray: 100,
                                strokeDashoffset: 100 - Math.max(0, Math.min(100, Number(result.score || 0)))
                              }}
                            />
                          </svg>
                          <strong>{Number(result.score || 0)}%</strong>
                        </div>
                        <span>{result.deltaPercent > 0 ? "+" : ""}{result.deltaPercent.toFixed(1)}%</span>
                      </div>
                      <button
                        className="button analysis-apply-button"
                        type="button"
                        onClick={() => applySuggestedPrice(result)}
                        disabled={!result.canApply || applyingItemIds.includes(result.id)}
                      >
                        {applyingItemIds.includes(result.id) ? "Application..." : `Appliquer ${result.suggestedPriceLabel}`}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="analysis-empty-card">Coche les pieces qui t'interessent puis lance l'analyse.</div>
          )}
        </section>
      </section>

      <button
        className="analysis-floating-button"
        type="button"
        onClick={handleAnalyzeSelection}
        disabled={!selectedIds.length || isAnalyzing}
      >
        <Sparkles size={17} />
        {isAnalyzing ? "Expertise IA..." : "Lancer l'expertise IA"}
      </button>
    </main>
  );
}

function trimTitle(value) {
  const text = String(value || "").trim();
  if (text.length <= 50) return text;
  return `${text.slice(0, 50)}...`;
}
