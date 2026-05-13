"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Archive,
  Bell,
  Boxes,
  CalendarClock,
  CalendarDays,
  Eye,
  Flame,
  Heart,
  PackagePlus,
  Pencil,
  Percent,
  Rocket,
  Search,
  Shirt,
  Sparkles,
  Tag,
  Trash2,
  X,
  Zap
} from "lucide-react";
import AppSidebar from "@/components/app-sidebar";
import { formatCurrency, toValidDate } from "@/lib/utils";

const VINTED_FEE_RATE = 0.13;
const EMPTY_MANUAL_FORM = {
  productName: "",
  brand: "",
  storageLocation: "",
  purchasePrice: "",
  shippingFees: "",
  askingPrice: "",
  quantity: "1",
  supplier: "",
  notes: ""
};

export default function InventoryShell({ initialItems, initialSales = [], initialSettings, currentUser = null }) {
  const syncReady = Boolean(
    initialSettings?.vintedRefreshToken && initialSettings?.vintedCsrfToken && initialSettings?.vintedCookie
  );
  const normalizedItems = useMemo(
    () => (Array.isArray(initialItems) ? initialItems.map(enrichInventoryItem) : []),
    [initialItems]
  );
  const [items, setItems] = useState(normalizedItems);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [notice, setNotice] = useState("");
  const [manualForm, setManualForm] = useState(EMPTY_MANUAL_FORM);
  const [isSavingManualItem, setIsSavingManualItem] = useState(false);
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [isBulkReposting, setIsBulkReposting] = useState(false);
  const [deletingItemIds, setDeletingItemIds] = useState([]);
  const [customDiscountAmount, setCustomDiscountAmount] = useState("2");
  const [pricingItemIds, setPricingItemIds] = useState([]);
  const [descriptionItemIds, setDescriptionItemIds] = useState([]);
  const [requestItemId, setRequestItemId] = useState("");
  const [requestDraft, setRequestDraft] = useState(createEmptyRequestDraft());
  const [isBulkRepostModalOpen, setIsBulkRepostModalOpen] = useState(false);
  const [bulkRepostDraft, setBulkRepostDraft] = useState(createDefaultBulkRepostDraft());
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [scheduleDraft, setScheduleDraft] = useState(createDefaultScheduleDraft());
  const [isSchedulingRepost, setIsSchedulingRepost] = useState(false);
  const minuteInputRef = useRef(null);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());

  useEffect(() => {
    return undefined;
  }, []);

  const filteredItems = items.filter((item) => {
    if (!deferredQuery) return true;
    return [
      item.productName,
      item.brand,
      item.storageLocation,
      `${item.daysOnline}`,
      item.supplier,
      `${item.likesCount}`,
      `${item.viewCount}`
    ]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(deferredQuery));
  });

  const aiNotifications = useMemo(
    () =>
      filteredItems.flatMap((item) =>
        (item.aiAlerts || []).map((alert, index) => ({
          id: `${item.id}-${alert.kind}-${index}`,
          itemId: item.id,
          itemName: item.productName,
          ...alert
        }))
      ),
    [filteredItems]
  );

  const stockValue = filteredItems.reduce((sum, item) => sum + item.currentPrice * item.quantity, 0);
  const totalUnits = filteredItems.reduce((sum, item) => sum + item.quantity, 0);
  const allFilteredSelected = filteredItems.length > 0 && filteredItems.every((item) => selectedIds.includes(item.id));
  const selectedItems = items.filter((item) => selectedIds.includes(item.id));
  const selectedRepostableItems = selectedItems.filter(isVintedOptimizableItem);

  useEffect(() => {
    const runScheduledReposts = async () => {
      try {
        const response = await fetch("/api/inventory/repost-schedule/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" }
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok && payload?.executedCount > 0) {
          setNotice(
            `${payload.executedCount} repost${payload.executedCount > 1 ? "s ont ete lances" : " a ete lance"} automatiquement.`
          );
          window.setTimeout(() => {
            window.location.reload();
          }, 1200);
        }
      } catch {
        return undefined;
      }
      return undefined;
    };

    runScheduledReposts();
    const timer = window.setInterval(runScheduledReposts, 60000);
    return () => window.clearInterval(timer);
  }, []);

  function toggleSelection(itemId) {
    setSelectedIds((current) => (current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId]));
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  function handleInventoryCardClick(event, itemId) {
    if (isScheduleModalOpen) {
      return;
    }

    if (event.target.closest("button, a, input, label, textarea, select")) {
      return;
    }

    toggleSelection(itemId);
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

  function updateLocalPriceCut(targetIds, percentage, amount = 0) {
    const ids = targetIds.length ? targetIds : [];
    if (!ids.length) {
      return 0;
    }

    setItems((current) =>
      current.map((item) => {
        if (!ids.includes(item.id)) {
          return item;
        }

        const nextPrice = amount > 0
          ? Math.max(1, roundCurrency(item.currentPrice - amount))
          : roundCurrency(item.currentPrice * (1 - percentage / 100));
        return enrichInventoryItem({
          ...item,
          currentPrice: nextPrice,
          askingPrice: nextPrice
        });
      })
    );

    return ids.length;
  }

  async function applyPriceCut(percentage, targetIds, amount = 0, options = {}) {
    const { silent = false } = options;
    const ids = targetIds.length ? targetIds : [];
    if (!ids.length) {
      if (!silent) {
        setNotice("Selectionne au moins un article pour appliquer une baisse de prix.");
      }
      return { ok: false, count: 0 };
    }

    const targetItems = items.filter((item) => ids.includes(item.id));
    const vintedItems = targetItems.filter(isVintedOptimizableItem);
    const manualItems = targetItems.filter((item) => !isVintedOptimizableItem(item));
    const updatedManualCount = updateLocalPriceCut(
      manualItems.map((item) => item.id),
      percentage,
      amount
    );

    let updatedVintedCount = 0;

    if (vintedItems.length) {
      setPricingItemIds((current) => Array.from(new Set([...current, ...vintedItems.map((item) => item.id)])));
      if (!silent) {
        setNotice(`Mise a jour Vinted de ${vintedItems.length} annonce${vintedItems.length > 1 ? "s" : ""} en cours...`);
      }

      for (const item of vintedItems) {
        try {
          const response = await fetch(`/api/inventory/${encodeURIComponent(resolveInventoryItemId(item))}/optimize`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: "price",
              percentage,
              amount
            })
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload?.ok) {
            throw new Error(payload?.error || `Impossible de mettre a jour ${item.productName}.`);
          }

          updatedVintedCount += 1;
          setItems((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? enrichInventoryItem({
                    ...entry,
                    currentPrice: Number(payload.updatedPrice || entry.currentPrice),
                    askingPrice: Number(payload.updatedPrice || entry.currentPrice)
                  })
                : entry
            )
          );
        } catch (error) {
          if (!silent) {
            setNotice(error?.message || "La mise a jour Vinted a echoue.");
          }
          return { ok: false, count: updatedManualCount + updatedVintedCount, error: error?.message || "La mise a jour Vinted a echoue." };
        } finally {
          setPricingItemIds((current) => current.filter((entryId) => entryId !== item.id));
        }
      }
    }

    const updatedCount = updatedManualCount + updatedVintedCount;
    const priceLabel = amount > 0 ? `${formatCurrency(amount)} de retrait` : `${percentage}%`;
    if (!silent) {
      setNotice(
        updatedCount
          ? `Baisse de prix de ${priceLabel} appliquee sur ${updatedCount} article${updatedCount > 1 ? "s" : ""}.`
          : "Aucun article eligible n'a ete mis a jour."
      );
    }
    return { ok: updatedCount > 0, count: updatedCount, label: priceLabel };
  }

  async function applyCustomAmountCut(targetIds) {
    const normalizedAmount = Number(customDiscountAmount || 0);
    if (!(normalizedAmount > 0)) {
      setNotice("Renseigne un montant valide a retirer.");
      return;
    }

    await applyPriceCut(0, targetIds, normalizedAmount);
  }

  async function applyDescriptionOptimization(intensity, targetIds, options = {}) {
    const { silent = false } = options;
    const ids = targetIds.length ? targetIds : [];
    if (!ids.length) {
      if (!silent) {
        setNotice("Selectionne au moins un article pour appliquer une modification legere IA.");
      }
      return { ok: false, count: 0 };
    }

    const targetItems = items.filter((item) => ids.includes(item.id)).filter(isVintedOptimizableItem);
    if (!targetItems.length) {
      if (!silent) {
        setNotice("La modification legere IA est disponible sur les annonces Vinted actives.");
      }
      return { ok: false, count: 0 };
    }

    setDescriptionItemIds((current) => Array.from(new Set([...current, ...targetItems.map((item) => item.id)])));
    if (!silent) {
      setNotice(`Modification legere IA ${intensity}% en cours sur ${targetItems.length} annonce${targetItems.length > 1 ? "s" : ""}...`);
    }

    let updatedCount = 0;

    for (const item of targetItems) {
      try {
        const response = await fetch(`/api/inventory/${encodeURIComponent(resolveInventoryItemId(item))}/optimize`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "description",
            intensity
          })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.ok) {
          throw new Error(payload?.error || `Impossible de modifier legerement la description de ${item.productName}.`);
        }

        updatedCount += 1;
        setItems((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? enrichInventoryItem({
                  ...entry,
                  notes: payload.updatedDescription || entry.notes
                })
              : entry
          )
        );
      } catch (error) {
        if (!silent) {
          setNotice(error?.message || "La modification legere IA a echoue.");
        }
        return {
          ok: false,
          count: updatedCount,
          error: error?.message || "La modification legere IA a echoue."
        };
      } finally {
        setDescriptionItemIds((current) => current.filter((entryId) => entryId !== item.id));
      }
    }

    if (!silent) {
      setNotice(
        updatedCount
          ? `Modification legere IA ${intensity}% appliquee sur ${updatedCount} annonce${updatedCount > 1 ? "s" : ""}.`
          : "Aucune description n'a ete modifiee."
      );
    }
    return { ok: updatedCount > 0, count: updatedCount, intensity };
  }

  function openRequestPanel(item) {
    setRequestItemId((current) => (current === item.id ? "" : item.id));
    setRequestDraft(createEmptyRequestDraft(customDiscountAmount));
  }

  function updateRequestDraftField(field, value) {
    setRequestDraft((current) => ({
      ...current,
      [field]: value
    }));
  }

  async function confirmRequest(item) {
    const actions = [];
    const { priceMode, customAmount, descriptionMode } = requestDraft;

    if (priceMode === "5") {
      actions.push(() => applyPriceCut(5, [item.id], 0, { silent: true }));
    } else if (priceMode === "10") {
      actions.push(() => applyPriceCut(10, [item.id], 0, { silent: true }));
    } else if (priceMode === "custom") {
      const amount = Number(customAmount || 0);
      if (!(amount > 0)) {
        setNotice("Renseigne un montant valide avant de confirmer.");
        return;
      }
      actions.push(() => applyPriceCut(0, [item.id], amount, { silent: true }));
    }

    if (descriptionMode === "5") {
      actions.push(() => applyDescriptionOptimization(5, [item.id], { silent: true }));
    } else if (descriptionMode === "10") {
      actions.push(() => applyDescriptionOptimization(10, [item.id], { silent: true }));
    }

    if (!actions.length) {
      setNotice("Selectionne au moins une modification dans Request avant de confirmer.");
      return;
    }

    for (const runAction of actions) {
      const result = await runAction();
      if (!result?.ok) {
        setNotice(result?.error || "Une modification a echoue.");
        return;
      }
    }

    setRequestItemId("");
    setRequestDraft(createEmptyRequestDraft(customDiscountAmount));
    setNotice(`Modifications confirmees pour ${item.productName}.`);
  }

  async function handleBulkImmediateRepost() {
    setIsBulkRepostModalOpen(true);
  }

  async function handleConfirmBulkImmediateRepost() {
    if (!selectedRepostableItems.length) {
      setNotice("Selectionne au moins une annonce Vinted active pour lancer un repost.");
      return;
    }

    const delaySeconds = Number(bulkRepostDraft.delaySeconds || 0);
    if (!Number.isFinite(delaySeconds) || delaySeconds < 10) {
      setNotice("Le delai entre chaque annonce doit etre d'au moins 10 secondes.");
      return;
    }

    try {
      setIsBulkReposting(true);
      setIsBulkRepostModalOpen(false);
      setNotice(`Repost automatique en cours sur ${selectedRepostableItems.length} annonce${selectedRepostableItems.length > 1 ? "s" : ""}...`);

      let completed = 0;
      for (let index = 0; index < selectedRepostableItems.length; index += 1) {
        const item = selectedRepostableItems[index];
        const resolvedItemId = resolveInventoryItemId(item);
        if (!resolvedItemId) {
          continue;
        }

        const response = await fetch(`/api/inventory/${encodeURIComponent(resolvedItemId)}/repost-execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageMode: bulkRepostDraft.imageMode,
            descriptionMode: bulkRepostDraft.descriptionMode
          })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.ok) {
          throw new Error(payload?.error || `Le repost Vinted a echoue sur ${item.productName}.`);
        }
        completed += 1;

        if (index < selectedRepostableItems.length - 1) {
          await wait(delaySeconds * 1000);
        }
      }

      clearSelection();
      setNotice(`${completed} annonce${completed > 1 ? "s ont ete repostees" : " a ete repostee"} avec succes.`);
      window.setTimeout(() => {
        window.location.reload();
      }, 1200);
    } catch (error) {
      setNotice(error?.message || "Le repost Vinted a echoue.");
    } finally {
      setIsBulkReposting(false);
    }
  }

  async function handleScheduleRepost() {
    if (!selectedRepostableItems.length) {
      setNotice("Selectionne au moins une annonce Vinted active pour planifier un repost.");
      return;
    }

    const scheduledDate = buildScheduledDateTime(scheduleDraft);
    if (!scheduledDate) {
      setNotice("Choisis une date et une heure de repost.");
      return;
    }

    try {
      setIsSchedulingRepost(true);
      const response = await fetch("/api/inventory/repost-schedule", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            itemIds: selectedRepostableItems.map((item) => resolveInventoryItemId(item)).filter(Boolean),
            runAt: scheduledDate.toISOString()
          })
        });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "La planification du repost a echoue.");
      }

      clearSelection();
      setIsScheduleModalOpen(false);
      setScheduleDraft(createDefaultScheduleDraft());
      setNotice(payload.message || "Repost planifie avec succes.");
    } catch (error) {
      setNotice(error?.message || "La planification du repost a echoue.");
    } finally {
      setIsSchedulingRepost(false);
    }
  }

  function handleOfferResponse(item) {
    const target = item.offerUrl || item.itemUrl || item.editUrl;
    if (!target) {
      setNotice("Aucune page Vinted n'est disponible pour repondre a cette offre.");
      return;
    }

    window.open(target, "_blank", "noopener,noreferrer");
    setNotice(`Page Vinted ouverte pour traiter l'offre sur ${item.productName}.`);
  }

  function handleFavoritesOffer(item) {
    const target = item.itemUrl || item.editUrl;
    if (!target) {
      setNotice("Aucune page Vinted n'est disponible pour cet article.");
      return;
    }

    window.open(target, "_blank", "noopener,noreferrer");
    setNotice(`Page Vinted ouverte pour envoyer une offre aux favoris de ${item.productName}.`);
  }

  function executeAiAction(item, alert) {
    if (alert.kind === "price") {
      applyPriceCut(5, [item.id]);
      return;
    }

    if (alert.kind === "interest") {
      handleFavoritesOffer(item);
      return;
    }

    if (alert.kind === "offer") {
      handleOfferResponse(item);
    }
  }

  async function handleManualSubmit(event) {
    event.preventDefault();
    setIsSavingManualItem(true);

    try {
      const response = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(manualForm)
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Impossible d'ajouter ce lot fournisseur.");

      const nextItem = enrichInventoryItem(payload.item);
      setItems((current) => [nextItem, ...current]);
      setManualForm(EMPTY_MANUAL_FORM);
      setNotice(`Lot ajoute : ${nextItem.productName} x${nextItem.quantity}.`);
    } catch (error) {
      setNotice(error.message || "Impossible d'ajouter ce lot fournisseur.");
    } finally {
      setIsSavingManualItem(false);
    }
  }

  function updateManualField(field, value) {
    setManualForm((current) => ({
      ...current,
      [field]: value
    }));
  }

  async function handleDeleteItem(item) {
    const resolvedItemId = item.source === "vinted-listing" ? resolveInventoryItemId(item) : item.id;
    if (!resolvedItemId) {
      setNotice("Impossible de supprimer cet article car son identifiant est introuvable.");
      return;
    }

    const confirmed = window.confirm(
      item.source === "vinted-listing"
        ? `Supprimer aussi cette annonce sur Vinted : ${item.productName} ?`
        : `Supprimer cet article de l'inventaire : ${item.productName} ?`
    );
    if (!confirmed) {
      return;
    }

    setDeletingItemIds((current) => Array.from(new Set([...current, item.id])));

    try {
      const response = await fetch(`/api/inventory/${encodeURIComponent(resolvedItemId)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: item.source,
          localId: item.id
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "La suppression de l'article a echoue.");
      }

      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setSelectedIds((current) => current.filter((entryId) => entryId !== item.id));
      setRequestItemId((current) => (current === item.id ? "" : current));
      setNotice(payload.message || `${item.productName} a ete supprime.`);
    } catch (error) {
      setNotice(error?.message || "La suppression de l'article a echoue.");
    } finally {
      setDeletingItemIds((current) => current.filter((entryId) => entryId !== item.id));
    }
  }

  return (
    <main className="dashboard-app fade-in-screen">
      <AppSidebar active="inventory" syncReady={syncReady} currentUser={currentUser} isAdmin={Boolean(currentUser?.isAdmin)} />

      <section className="workspace-shell inventory-workspace">
        <header className="hero-shell inventory-hero">
          <div className="hero-copy inventory-title-block">
            <h1>Inventaire</h1>
          </div>

          <div className="hero-actions inventory-actions">
            <label className="search-field inventory-search">
              <Search size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Rechercher par marque, emplacement, vues ou anciennete"
              />
            </label>

            <div className={`inventory-notifications ${isNotificationOpen ? "open" : ""}`}>
              <button
                className="inventory-bell-button"
                type="button"
                onClick={() => setIsNotificationOpen((current) => !current)}
              >
                <Bell size={17} />
                {aiNotifications.length ? <span className="inventory-bell-badge">{aiNotifications.length}</span> : null}
              </button>

              {isNotificationOpen ? (
                <div className="inventory-notification-menu">
                  <div className="inventory-notification-head">
                    <strong>Conseils IA</strong>
                    <span>{aiNotifications.length} action{aiNotifications.length > 1 ? "s" : ""}</span>
                  </div>

                  {aiNotifications.length ? (
                    <div className="inventory-notification-list">
                      {aiNotifications.map((alert) => {
                        const item = filteredItems.find((entry) => entry.id === alert.itemId);
                        if (!item) return null;

                        return (
                          <article key={alert.id} className={`inventory-notification-card ${alert.priority}`}>
                            <div>
                              <strong>{alert.message}</strong>
                              <p>{alert.itemName}</p>
                            </div>
                            {alert.actionLabel ? (
                              <button
                                className="inventory-ai-action-button"
                                type="button"
                                onClick={() => executeAiAction(item, alert)}
                              >
                                {alert.actionLabel}
                              </button>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="subtle">Aucune action urgente detectee pour le moment.</p>
                  )}
                </div>
              ) : null}
            </div>

            <button
              className={`button secondary sales-select-all-button ${allFilteredSelected ? "active" : ""}`}
              type="button"
              onClick={toggleAllSelected}
              disabled={!filteredItems.length}
            >
              Tout selectionner
            </button>
            <label className="inventory-discount-field">
              <span>Retrait libre</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={customDiscountAmount}
                onChange={(event) => setCustomDiscountAmount(event.target.value)}
                placeholder="Montant"
              />
            </label>
            <button className="button secondary" type="button" onClick={() => applyCustomAmountCut(selectedIds)}>
              <Percent size={15} />
              Retirer ce montant
            </button>
          </div>
        </header>

        {notice ? <div className="notice inventory-notice">{notice}</div> : null}

        <section className="sales-kpi-grid inventory-kpi-grid">
          <article className="kpi inventory-kpi">
            <div className="kpi-top">
              <span>Valeur totale du stock</span>
              <Archive size={18} />
            </div>
            <strong>{formatCurrency(stockValue)}</strong>
            <p>Somme des prix de vente x quantite</p>
          </article>
          <article className="kpi inventory-kpi">
            <div className="kpi-top">
              <span>Nombre d'articles</span>
              <Boxes size={18} />
            </div>
            <strong>{totalUnits}</strong>
            <p>{filteredItems.length} fiche{filteredItems.length > 1 ? "s" : ""} de stock</p>
          </article>
        </section>

        <section className="inventory-manual-panel">
          <div className="section-head inventory-section-head">
            <h2>Ajout fournisseur</h2>
            <p className="subtle">Ajoute facilement un lot de vetements identiques avec quantite, emplacement et marge cible.</p>
          </div>

          <form className="inventory-manual-form" onSubmit={handleManualSubmit}>
            <label>
              <span>Produit</span>
              <input value={manualForm.productName} onChange={(event) => updateManualField("productName", event.target.value)} required />
            </label>
            <label>
              <span>Marque</span>
              <input value={manualForm.brand} onChange={(event) => updateManualField("brand", event.target.value)} />
            </label>
            <label>
              <span>Emplacement</span>
              <input value={manualForm.storageLocation} onChange={(event) => updateManualField("storageLocation", event.target.value)} required />
            </label>
            <label>
              <span>Quantite</span>
              <input type="number" min="1" value={manualForm.quantity} onChange={(event) => updateManualField("quantity", event.target.value)} required />
            </label>
            <label>
              <span>Prix d'achat unite</span>
              <input type="number" min="0" step="0.01" value={manualForm.purchasePrice} onChange={(event) => updateManualField("purchasePrice", event.target.value)} required />
            </label>
            <label>
              <span>Frais unite</span>
              <input type="number" min="0" step="0.01" value={manualForm.shippingFees} onChange={(event) => updateManualField("shippingFees", event.target.value)} />
            </label>
            <label>
              <span>Prix de vente vise</span>
              <input type="number" min="0" step="0.01" value={manualForm.askingPrice} onChange={(event) => updateManualField("askingPrice", event.target.value)} required />
            </label>
            <label>
              <span>Fournisseur</span>
              <input value={manualForm.supplier} onChange={(event) => updateManualField("supplier", event.target.value)} />
            </label>
            <label className="inventory-form-wide">
              <span>Notes</span>
              <input value={manualForm.notes} onChange={(event) => updateManualField("notes", event.target.value)} />
            </label>
            <button className="button inventory-manual-submit" type="submit" disabled={isSavingManualItem}>
              <PackagePlus size={16} />
              {isSavingManualItem ? "Ajout..." : "Ajouter le lot"}
            </button>
          </form>
        </section>

        <section className="inventory-grid">
          {filteredItems.length ? (
            filteredItems.map((item) => {
              return (
              <article
                key={item.id}
                className={`inventory-card ${item.hasCriticalAlert ? "inventory-card-critical" : ""} ${selectedIds.includes(item.id) ? "inventory-card-selected" : ""}`}
                onClick={(event) => handleInventoryCardClick(event, item.id)}
              >
                <div className="inventory-card-top">
                  <div className="inventory-top-badges">
                    <span className="inventory-location-badge">{item.storageLocation}</span>
                    {item.quantity > 1 ? <span className="inventory-quantity-badge">x{item.quantity}</span> : null}
                        {item.aiAlerts.length ? (
                        <div className="inventory-ai-chip" title={item.aiAlerts.map((alert) => alert.message).join(" | ")}>
                          <Sparkles size={14} />
                          </div>
                        ) : null}
                    </div>
                    <label className={`inventory-card-select ${selectedIds.includes(item.id) ? "selected" : ""}`}>
                      <input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => toggleSelection(item.id)} />
                      <span className="inventory-card-select-box" />
                    </label>
                  </div>

                <div className="inventory-card-body">
                  <div className="inventory-media">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.productName} className="inventory-media-image" />
                    ) : (
                      <div className="inventory-media-fallback">
                        <Shirt size={28} />
                      </div>
                    )}
                  </div>

                  <div className="inventory-copy">
                    <h3>{item.productName}</h3>

                    <div className="inventory-meta">
                      {item.brand ? (
                        <span>
                          <Tag size={14} />
                          {item.brand}
                        </span>
                      ) : null}
                      <span>
                        <CalendarDays size={14} />
                        {item.hasReliableListedAt
                          ? `En ligne depuis ${item.daysOnline} jour${item.daysOnline > 1 ? "s" : ""}`
                          : "Date de mise en ligne a confirmer"}
                      </span>
                      <span>
                        <Archive size={14} />
                        {item.storageLocation}
                      </span>
                      {item.supplier ? (
                        <span>
                          <PackagePlus size={14} />
                          {item.supplier}
                        </span>
                      ) : null}
                      {item.likesCount ? (
                        <span>
                          <Heart size={14} />
                          {item.likesCount} likes
                        </span>
                      ) : null}
                      {item.viewCount ? (
                        <span>
                          <Eye size={14} />
                          {item.viewCount} vues
                        </span>
                      ) : null}
                      {item.daysOnline > 30 ? (
                        <span className="inventory-aging-flag">
                          <Flame size={14} />
                          L'article commence a dater
                        </span>
                      ) : null}
                    </div>

                    {item.aiAlerts.length ? (
                      <div className="inventory-ai-alerts">
                        {item.aiAlerts.map((alert) => (
                          <div key={`${item.id}-${alert.kind}`} className={`inventory-ai-alert ${alert.priority}`}>
                            <div>
                              <strong>{alert.message}</strong>
                              <p>{alert.detail}</p>
                            </div>
                            {alert.actionLabel ? (
                              <button
                                className="inventory-ai-action-button"
                                type="button"
                                onClick={() => executeAiAction(item, alert)}
                              >
                                {alert.actionLabel}
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="inventory-price-panel">
                      <div>
                        <span>Prix de vente</span>
                        <strong>{formatCurrency(item.currentPrice)}</strong>
                      </div>
                      <div>
                        <span>COGS</span>
                        <strong>{formatCurrency(item.costOfGoods)}</strong>
                      </div>
                      <div className="inventory-profit-block">
                        <span>Profit estime</span>
                        <strong>{formatCurrency(item.estimatedProfit)}</strong>
                      </div>
                    </div>

                    <div className="inventory-actions-row">
                      <button
                        className="inventory-action-button"
                        type="button"
                        onClick={() => openRequestPanel(item)}
                        disabled={pricingItemIds.includes(item.id) || descriptionItemIds.includes(item.id) || deletingItemIds.includes(item.id)}
                      >
                        <Zap size={15} />
                        {requestItemId === item.id ? "Fermer Request" : "Request"}
                      </button>
                      <Link className={`inventory-action-button ${item.editUrl ? "" : "disabled"}`} href={item.editUrl || "#"} target="_blank">
                        <Pencil size={15} />
                        Modifier
                      </Link>
                      <button
                        className="inventory-action-button inventory-delete-button"
                        type="button"
                        onClick={() => handleDeleteItem(item)}
                        disabled={deletingItemIds.includes(item.id)}
                      >
                        <Trash2 size={15} />
                        {deletingItemIds.includes(item.id) ? "Suppression..." : "Supprimer"}
                      </button>
                    </div>

                    {requestItemId === item.id ? (
                      <div className="inventory-request-panel">
                        <div className="inventory-request-section">
                          <strong>Prix</strong>
                          <div className="inventory-request-options">
                            <label className={`inventory-request-option ${requestDraft.priceMode === "5" ? "active" : ""}`}>
                              <input
                                type="radio"
                                name={`price-mode-${item.id}`}
                                checked={requestDraft.priceMode === "5"}
                                onChange={() => updateRequestDraftField("priceMode", "5")}
                              />
                              <span>Baisse 5%</span>
                            </label>
                            <label className={`inventory-request-option ${requestDraft.priceMode === "10" ? "active" : ""}`}>
                              <input
                                type="radio"
                                name={`price-mode-${item.id}`}
                                checked={requestDraft.priceMode === "10"}
                                onChange={() => updateRequestDraftField("priceMode", "10")}
                              />
                              <span>Baisse 10%</span>
                            </label>
                            <label className={`inventory-request-option ${requestDraft.priceMode === "custom" ? "active" : ""}`}>
                              <input
                                type="radio"
                                name={`price-mode-${item.id}`}
                                checked={requestDraft.priceMode === "custom"}
                                onChange={() => updateRequestDraftField("priceMode", "custom")}
                              />
                              <span>Retrait libre</span>
                            </label>
                          </div>
                          {requestDraft.priceMode === "custom" ? (
                            <label className="inventory-request-amount">
                              <span>Montant a retirer</span>
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={requestDraft.customAmount}
                                onChange={(event) => updateRequestDraftField("customAmount", event.target.value)}
                                placeholder="Montant"
                              />
                            </label>
                          ) : null}
                        </div>

                        <div className="inventory-request-section">
                          <strong>Description</strong>
                          <div className="inventory-request-options">
                            <label className={`inventory-request-option ${requestDraft.descriptionMode === "5" ? "active" : ""}`}>
                              <input
                                type="radio"
                                name={`description-mode-${item.id}`}
                                checked={requestDraft.descriptionMode === "5"}
                                onChange={() => updateRequestDraftField("descriptionMode", "5")}
                              />
                              <span>Modif legere IA 5%</span>
                            </label>
                            <label className={`inventory-request-option ${requestDraft.descriptionMode === "10" ? "active" : ""}`}>
                              <input
                                type="radio"
                                name={`description-mode-${item.id}`}
                                checked={requestDraft.descriptionMode === "10"}
                                onChange={() => updateRequestDraftField("descriptionMode", "10")}
                              />
                              <span>Modif legere IA 10%</span>
                            </label>
                          </div>
                        </div>

                        <div className="inventory-request-actions">
                          <button className="inventory-action-button" type="button" onClick={() => confirmRequest(item)}>
                            <Sparkles size={15} />
                            Confirmer
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              </article>
              );
            })
          ) : (
            <article className="inventory-empty-card">
              <h2>Aucun article en stock</h2>
              <p>Ajoute un lot fournisseur ou laisse Vinted remonter automatiquement les annonces actives de ton profil.</p>
            </article>
          )}
        </section>

        {selectedIds.length ? (
          <div className="inventory-selection-bar">
            <div className="inventory-selection-bar-count">{selectedIds.length} articles selectionnes</div>
            <div className="inventory-selection-bar-actions">
              <button
                className="inventory-selection-button primary"
                type="button"
                onClick={handleBulkImmediateRepost}
                disabled={isBulkReposting || !selectedRepostableItems.length}
              >
                <Rocket size={16} />
                {isBulkReposting ? "Reposte en cours..." : "Reposte immediat"}
              </button>
              <button
                className="inventory-selection-button"
                type="button"
                onClick={() => setIsScheduleModalOpen(true)}
                disabled={!selectedRepostableItems.length}
              >
                <CalendarClock size={16} />
                Planifier le Reposte
              </button>
              <button className="inventory-selection-cancel" type="button" onClick={clearSelection}>
                <X size={16} />
                Annuler
              </button>
            </div>
          </div>
          ) : null}

        {isBulkRepostModalOpen ? (
          <div className="inventory-modal-overlay" onClick={() => setIsBulkRepostModalOpen(false)}>
            <div className="inventory-modal-card inventory-bulk-repost-modal" onClick={(event) => event.stopPropagation()}>
              <div className="inventory-modal-head">
                <h2>Configuration du Reposte</h2>
              </div>

              <div className="inventory-modal-body">
                <section className="inventory-modal-section">
                  <div className="inventory-modal-label">Photos</div>
                  <div className="inventory-modal-toggle-row inventory-modal-toggle-row-triple">
                    {[
                      { value: "none", label: "Aucune" },
                      { value: "light", label: "Alteration 5%" },
                      { value: "strong", label: "Alteration 10%" }
                    ].map((option) => (
                      <button
                        key={option.value}
                        className={`inventory-modal-toggle ${bulkRepostDraft.imageMode === option.value ? "active" : ""}`}
                        type="button"
                        onClick={() => setBulkRepostDraft((current) => ({ ...current, imageMode: option.value }))}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="inventory-modal-section">
                  <div className="inventory-modal-label">Description</div>
                  <div className="inventory-modal-toggle-row inventory-modal-toggle-row-triple">
                    {[
                      { value: "none", label: "Aucune" },
                      { value: "light", label: "Reecriture 5%" },
                      { value: "creative", label: "Reecriture 10%" }
                    ].map((option) => (
                      <button
                        key={option.value}
                        className={`inventory-modal-toggle ${bulkRepostDraft.descriptionMode === option.value ? "active" : ""}`}
                        type="button"
                        onClick={() => setBulkRepostDraft((current) => ({ ...current, descriptionMode: option.value }))}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="inventory-modal-section">
                  <div className="inventory-modal-label">Delai entre chaque annonce</div>
                  <div className="inventory-delay-input-shell">
                    <input
                      className="inventory-delay-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      spellCheck="false"
                      value={bulkRepostDraft.delaySeconds}
                      onChange={(event) =>
                        setBulkRepostDraft((current) => ({
                          ...current,
                          delaySeconds: sanitizeDelaySeconds(event.target.value)
                        }))
                      }
                      onBlur={() =>
                        setBulkRepostDraft((current) => ({
                          ...current,
                          delaySeconds: normalizeDelaySeconds(current.delaySeconds)
                        }))
                      }
                    />
                    <span className="inventory-delay-suffix">secondes</span>
                  </div>
                  <p className="inventory-modal-hint">
                    Un delai plus long reduit les risques de detection. Minimum: 10 secondes.
                  </p>
                </section>
              </div>

              <div className="inventory-modal-actions">
                <button className="inventory-modal-confirm" type="button" onClick={handleConfirmBulkImmediateRepost} disabled={isBulkReposting}>
                  {isBulkReposting ? "Lancement..." : "Confirmer et Lancer le Flux"}
                </button>
                <button className="inventory-modal-cancel" type="button" onClick={() => setIsBulkRepostModalOpen(false)}>
                  Annuler
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {isScheduleModalOpen ? (
          <div className="inventory-modal-overlay" onClick={() => setIsScheduleModalOpen(false)}>
            <div className="inventory-modal-card inventory-schedule-modal" onClick={(event) => event.stopPropagation()}>
              <div className="inventory-modal-head">
                <h2>Planifier le Reposte</h2>
              </div>

                <div className="inventory-modal-body">
                  <section className="inventory-modal-section">
                    <div className="inventory-modal-label">Choix rapide</div>
                    <div className="inventory-schedule-presets">
                      <button
                        className={`inventory-schedule-preset ${scheduleDraft.preset === "tonight" ? "active" : ""}`}
                        type="button"
                        onClick={() => setScheduleDraft(createScheduleDraftFromPreset("tonight"))}
                      >
                        Ce soir 19h
                      </button>
                      <button
                        className={`inventory-schedule-preset ${scheduleDraft.preset === "tomorrow" ? "active" : ""}`}
                        type="button"
                        onClick={() => setScheduleDraft(createScheduleDraftFromPreset("tomorrow"))}
                      >
                        Demain 19h
                      </button>
                      <button
                        className={`inventory-schedule-preset ${scheduleDraft.preset === "sunday" ? "active" : ""}`}
                        type="button"
                        onClick={() => setScheduleDraft(createScheduleDraftFromPreset("sunday"))}
                      >
                        Dimanche 19h
                      </button>
                    </div>
                  </section>

                  <section className="inventory-modal-section">
                    <div className="inventory-modal-label">Date et heure</div>
                    <div className="inventory-schedule-fields">
                      <label className="inventory-schedule-field">
                        <span>Date</span>
                        <input
                          className="inventory-modal-price"
                          type="date"
                          value={scheduleDraft.date}
                          min={new Date().toISOString().slice(0, 10)}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) =>
                            setScheduleDraft((current) => ({ ...current, preset: "custom", date: event.target.value }))
                          }
                        />
                      </label>
                      <label className="inventory-schedule-field">
                        <span>Heure</span>
                        <div className="inventory-time-editor" onClick={(event) => event.stopPropagation()}>
                          <input
                            className="inventory-time-input"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            spellCheck="false"
                            value={getScheduleTimeParts(scheduleDraft.time).hours}
                            placeholder="19"
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => handleScheduleHoursChange(event.target.value, setScheduleDraft, minuteInputRef)}
                          />
                          <span className="inventory-time-separator">:</span>
                          <input
                            ref={minuteInputRef}
                            className="inventory-time-input"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            spellCheck="false"
                            value={getScheduleTimeParts(scheduleDraft.time).minutes}
                            placeholder="00"
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => handleScheduleMinutesChange(event.target.value, setScheduleDraft)}
                          />
                        </div>
                      </label>
                    </div>
                    <p className="inventory-modal-hint">
                      Les annonces selectionnees seront relancees automatiquement a l'heure choisie tant que l'app est ouverte.
                    </p>
                </section>
              </div>

              <div className="inventory-modal-actions">
                <button
                  className="inventory-modal-confirm"
                  type="button"
                  onClick={handleScheduleRepost}
                  disabled={isSchedulingRepost}
                >
                  {isSchedulingRepost ? "Planification..." : "Confirmer la planification"}
                </button>
                <button className="inventory-modal-cancel" type="button" onClick={() => setIsScheduleModalOpen(false)}>
                  Annuler
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </main>
  );
}

function normalizeInventoryItem(item) {
  const quantity = Math.max(1, Number(item.quantity || 1));
  const shippingFees = roundCurrency(Number(item.shippingFees || 0));
  const costOfGoods = roundCurrency(Number(item.purchasePrice || 0));
  const currentPrice = roundCurrency(Number(item.askingPrice || item.salePrice || costOfGoods * 2.4 || 0));
  const listedAtInfo = normalizeListedAtInfo(item);
  const itemId = resolveInventoryItemId(item);
  const daysOnline = listedAtInfo.hasReliableListedAt ? daysSince(listedAtInfo.listedAt) : null;

  return {
    id: item.id,
    source: item.source || "manual",
    productName: item.productName || item.title || "Article inventaire",
    brand: item.brand || item.brandTitle || "",
    imageUrl: item.imageUrl || item.photoUrl || "",
    storageLocation: item.storageLocation || item.sku || item.binLocation || "Sans emplacement",
    listedAt: listedAtInfo.listedAt,
    listedAtEstimated: listedAtInfo.listedAtEstimated,
    hasReliableListedAt: listedAtInfo.hasReliableListedAt,
    daysOnline,
    currentPrice,
    shippingFees,
    costOfGoods,
    quantity,
    supplier: item.supplier || "",
    likesCount: Number(item.likesCount || item.likes || 0),
    likesLast48h: Number(item.likesLast48h || 0),
    viewCount: Number(item.viewCount || 0),
    repostCount: Number(item.repostCount || 0),
    offerCount: Number(item.offerCount || 0),
    openOfferCount: Number(item.openOfferCount || 0),
    pendingOfferAgeHours: Number(item.pendingOfferAgeHours || 0),
    itemUrl: item.itemUrl || (itemId ? `https://www.vinted.fr/items/${itemId}` : ""),
    offerUrl: item.offerUrl || item.itemUrl || (itemId ? `https://www.vinted.fr/items/${itemId}` : ""),
    editUrl: item.editUrl || (itemId ? `https://www.vinted.fr/items/${itemId}/edit` : ""),
    relistUrl: item.relistUrl || (itemId ? `https://www.vinted.fr/items/${itemId}/edit` : ""),
    canShowRepostAction: Boolean(listedAtInfo.hasReliableListedAt && daysOnline !== null && daysOnline > 15)
  };
}

function enrichInventoryItem(item) {
  const normalized = normalizeInventoryItem(item);
  const estimatedProfit = computeEstimatedProfit(normalized.currentPrice, normalized.costOfGoods, normalized.shippingFees);
  const aiAlerts = buildAiAlerts(normalized);

  return {
    ...normalized,
    estimatedProfit,
    aiAlerts,
    hasCriticalAlert: aiAlerts.some((alert) => alert.priority === "critical")
  };
}

function buildAiAlerts(item) {
  const alerts = [];
  const likes48h = item.likesLast48h || (item.daysOnline !== null && item.daysOnline <= 2 ? item.likesCount : 0);

  if (item.canShowRepostAction) {
    alerts.push({
      kind: "visibility",
      priority: "medium",
      message: "🔥 Cet article perd en visibilite.",
      detail: "Clique pour reposter et remonter dans le feed Vinted.",
      actionLabel: ""
    });
  }

  if (likes48h > 10 && item.offerCount === 0 && item.openOfferCount === 0) {
    alerts.push({
      kind: "interest",
      priority: "medium",
      message: "👀 Gros interet detecte !",
      detail: "Envoie une offre aux favoris tant que l'attention est chaude.",
      actionLabel: "Envoyer l'offre"
    });
  }

  if (item.repostCount >= 2 && item.viewCount < 50) {
    alerts.push({
      kind: "price",
      priority: "high",
      message: "💰 Le prix semble trop eleve pour le marche.",
      detail: "Teste une baisse de 5% pour relancer les clics.",
      actionLabel: "Baisser le prix"
    });
  }

  if (item.openOfferCount > 0 && item.pendingOfferAgeHours >= 2) {
    alerts.push({
      kind: "offer",
      priority: "critical",
      message: "⚡ Offre recue ! Reponds vite.",
      detail: "Une offre attend depuis plus de 2h sur Vinted.",
      actionLabel: "Repondre a l'offre"
    });
  }

  return alerts;
}

function normalizeListedAtInfo(item) {
  const reliableListedAt = normalizeDateValue(item.listedAt, item.createdAt, item.purchaseDate);
  const estimatedListedAt = normalizeDateValue(item.listedAtEstimated, item.photoTimestamp, item.photoTakenAt);
  const fallbackListedAt = reliableListedAt || estimatedListedAt || new Date().toISOString().slice(0, 10);
  const isManualItem = (item.source || "manual") !== "vinted-listing";

  return {
    listedAt: fallbackListedAt,
    listedAtEstimated: estimatedListedAt,
    hasReliableListedAt: Boolean(reliableListedAt || isManualItem)
  };
}

function normalizeDateValue(...values) {
  for (const value of values) {
    if (typeof value === "string" && value) {
      const parsed = toValidDate(value);
      if (parsed) {
        return parsed.toISOString().slice(0, 10);
      }
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString().slice(0, 10);
      }
    }
  }

  return "";
}

function resolveInventoryItemId(item) {
  const directId = cleanIdentifier(item?.itemId);
  if (directId) {
    return directId;
  }

  const fromItemUrl = extractVintedItemId(item?.itemUrl);
  if (fromItemUrl) {
    return fromItemUrl;
  }

  const fromEditUrl = extractVintedItemId(item?.editUrl);
  if (fromEditUrl) {
    return fromEditUrl;
  }

  const fromRelistUrl = extractVintedItemId(item?.relistUrl);
  if (fromRelistUrl) {
    return fromRelistUrl;
  }

  const fromCardId = cleanIdentifier(String(item?.id || "").replace(/^listing_/, ""));
  return fromCardId;
}

function extractVintedItemId(urlLike) {
  const value = String(urlLike || "");
  const match = value.match(/\/items\/(\d+)/i);
  return cleanIdentifier(match?.[1] || "");
}

function cleanIdentifier(value) {
  const normalized = String(value || "").trim();
  return /^\d+$/.test(normalized) ? normalized : "";
}

function daysSince(dateLike) {
  const date = toValidDate(dateLike);
  if (!date) return null;
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24)));
}

function roundCurrency(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function createEmptyRequestDraft(defaultCustomAmount = "2") {
  return {
    priceMode: "none",
    customAmount: defaultCustomAmount,
    descriptionMode: "none"
  };
}

function createDefaultBulkRepostDraft() {
  return {
    imageMode: "none",
    descriptionMode: "none",
    delaySeconds: "30"
  };
}

function createDefaultScheduleDraft() {
  return createScheduleDraftFromPreset("tonight");
}

function getScheduleTimeParts(timeValue) {
  const [hours = "", minutes = ""] = String(timeValue || "").split(":");
  return { hours, minutes };
}

function clampTimePart(value, max) {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric)) return "";
  return String(Math.max(0, Math.min(max, numeric))).padStart(2, "0");
}

function handleScheduleHoursChange(rawValue, setScheduleDraft, minuteInputRef) {
  const digits = String(rawValue || "").replace(/\D/g, "").slice(0, 4);

  if (!digits) {
    setScheduleDraft((current) => ({ ...current, preset: "custom", time: "" }));
    return;
  }

  if (digits.length >= 3) {
    const nextHours = clampTimePart(digits.slice(0, 2), 23);
    const nextMinutes = clampTimePart(digits.slice(2, 4), 59);
    setScheduleDraft((current) => ({
      ...current,
      preset: "custom",
      time: `${nextHours}:${nextMinutes || "00"}`
    }));
    window.setTimeout(() => minuteInputRef.current?.focus(), 0);
    return;
  }

  setScheduleDraft((current) => {
    const currentParts = getScheduleTimeParts(current.time);
    return {
      ...current,
      preset: "custom",
      time: `${digits}:${currentParts.minutes || ""}`.replace(/:$/, "")
    };
  });
}

function handleScheduleMinutesChange(rawValue, setScheduleDraft) {
  const digits = String(rawValue || "").replace(/\D/g, "").slice(0, 2);

  setScheduleDraft((current) => {
    const currentParts = getScheduleTimeParts(current.time);
    return {
      ...current,
      preset: "custom",
      time: `${currentParts.hours || ""}:${digits}`.replace(/^:/, "")
    };
  });
}

function createScheduleDraftFromPreset(preset) {
  const base = new Date();
  base.setSeconds(0, 0);

  if (preset === "tomorrow") {
    base.setDate(base.getDate() + 1);
  } else if (preset === "sunday") {
    const daysUntilSunday = (7 - base.getDay()) % 7 || 7;
    base.setDate(base.getDate() + daysUntilSunday);
  }

  base.setHours(19, 0, 0, 0);

  return {
    preset,
    date: base.toISOString().slice(0, 10),
    time: "19:00"
  };
}

function buildScheduledDateTime(scheduleDraft) {
  if (!scheduleDraft?.date || !scheduleDraft?.time) {
    return null;
  }

  const parts = getScheduleTimeParts(scheduleDraft.time);
  if (parts.hours.length !== 2 || parts.minutes.length !== 2) {
    return null;
  }

  const normalizedTime = `${clampTimePart(parts.hours, 23)}:${clampTimePart(parts.minutes, 59)}`;
  const date = new Date(`${scheduleDraft.date}T${normalizedTime}:00`);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date;
}

function sanitizeDelaySeconds(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 4);
}

function normalizeDelaySeconds(value) {
  const digits = sanitizeDelaySeconds(value);
  if (!digits) {
    return "10";
  }

  return String(Math.max(10, Number(digits)));
}

function isVintedOptimizableItem(item) {
  return item?.source === "vinted-listing" && Boolean(resolveInventoryItemId(item));
}

function computeEstimatedProfit(currentPrice, costOfGoods, shippingFees) {
  const estimatedFees = roundCurrency(currentPrice * VINTED_FEE_RATE);
  return roundCurrency(currentPrice - estimatedFees - costOfGoods - shippingFees);
}

function wait(durationMs) {
  return new Promise((resolve) => window.setTimeout(resolve, durationMs));
}
