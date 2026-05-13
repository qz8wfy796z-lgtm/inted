import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";
import { slugify } from "@/lib/utils";
import crypto from "node:crypto";

async function getVintedConfig() {
  const account = await readCurrentAccountDatabase();
  const settings = account?.settings || {};

  return withCookieFallback({
    accessToken: settings.vintedAccessToken || "",
    refreshToken: settings.vintedRefreshToken || "",
    csrfToken: sanitizeVintedCsrfToken(settings.vintedCsrfToken || ""),
    cookie: settings.vintedCookie || "",
    userId: settings.vintedUserId || "",
    dressingIdentifier: settings.vintedDressingIdentifier || "",
    syncStatus: settings.vintedSyncStatus || "all"
  });
}

async function persistVintedSettings(partialSettings) {
  try {
    await mutateCurrentAccount((account) => ({
      ...account,
      settings: {
        ...account.settings,
        ...partialSettings
      }
    }));
  } catch {
    return;
  }
}

function sanitizeVintedCsrfToken(value) {
  return String(value || "")
    .trim()
    .split(/\s+/)[0];
}

export async function fetchVintedOrders() {
  const { soldOrders } = await fetchRawVintedOrders();
  const config = await getVintedConfig();
  const orders = soldOrders.my_orders || [];
  const detailsByConversationId = await fetchConversationDetailsBatch(
    config,
    orders.map((order) => order.conversation_id).filter(Boolean)
  );
  const buyerProfilesById = await fetchBuyerProfilesBatch(
    config,
    orders.flatMap((order) => [
      order?.buyer?.id,
      order?.buyer_id,
      order?.sale?.customer_id,
      order?.sale?.customer?.id,
      order?.user?.id,
      order?.user_id,
      order?.counterparty?.id,
      order?.member?.id,
      order?.transaction?.user?.id,
      order?.transaction?.buyer?.id
    ])
  );

  return orders.map((order) =>
    mapVintedOrderToSale(
      order,
      detailsByConversationId.get(order.conversation_id),
      buyerProfilesById.get(
        firstDefined(
          order?.buyer?.id,
          order?.buyer_id,
          order?.sale?.customer_id,
          order?.sale?.customer?.id,
          order?.user?.id,
          order?.user_id,
          order?.counterparty?.id,
          order?.member?.id,
          order?.transaction?.user?.id,
          order?.transaction?.buyer?.id
        )
      )
    )
  );
}

export async function fetchVintedActiveListings() {
  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    await fetchDefaultShippingAddress(activeConfig);
  }

  const profile = await resolveCurrentMemberProfile(activeConfig);
  const raw = await fetchProfileItemsRawResponse(activeConfig, profile);
  const items = extractProfileItems(raw.json);

  if (!items.length) {
    return [];
  }

  return items.map((item) => mapVintedListingToInventoryItem(item));
}

export async function buildVintedRepostTask(
  itemId,
  { price = null, descriptionMode = "none", imageMode = "none" } = {}
) {
  const normalizedItemId = cleanString(itemId);
  if (!normalizedItemId) {
    throw new Error("Impossible de preparer le repost sans identifiant d'annonce.");
  }

  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    await fetchDefaultShippingAddress(activeConfig);
  }

  const editData = await fetchVintedEditItemData(activeConfig, normalizedItemId);
  const createPayload = mapEditItemDataToCreatePayload(editData.itemEditModel, editData.uploadPhotos);

  if (price !== null && price !== undefined && price !== "") {
    const numericPrice = Math.max(1, roundToCurrency(Number(price || 0)));
    if (!numericPrice) {
      throw new Error("Le prix du repost est invalide.");
    }
    createPayload.item.price = numericPrice;
  }

  if (descriptionMode === "light") {
    createPayload.item.description = buildOptimizedDescription(editData.itemEditModel, 5);
  } else if (descriptionMode === "creative") {
    createPayload.item.description = buildOptimizedDescription(editData.itemEditModel, 10);
  }

  return {
    itemId: normalizedItemId,
    productName: cleanString(firstDefined(editData.itemEditModel?.title, `Article ${normalizedItemId}`)),
    editUrl: `https://www.vinted.fr/items/${normalizedItemId}/edit`,
    itemUrl: `https://www.vinted.fr/items/${normalizedItemId}`,
    deletePath: `/api/v2/items/${normalizedItemId}/delete`,
    createPath: "/api/v2/item_upload/items",
    createPayload,
    photoSources: editData.uploadPhotos.map((photo) => ({
      id: firstDefined(photo.id, null),
      url: cleanString(firstDefined(photo.fullSizeUrl, photo.url)),
      orientation: Number(firstDefined(photo.highResolution?.orientation, 0))
    })),
    auth: {
      accessToken: activeConfig.accessToken,
      csrfToken: activeConfig.csrfToken
    },
    repostOptions: {
      price: createPayload.item.price,
      descriptionMode,
      imageMode
    }
  };
}

export async function buildVintedUpdateTask(
  itemId,
  { mode = "price", percentage = 0, amount = 0, intensity = 0, targetPrice = 0 } = {}
) {
  const normalizedItemId = cleanString(itemId);
  if (!normalizedItemId) {
    throw new Error("Impossible de preparer la modification sans identifiant d'annonce.");
  }

  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    await fetchDefaultShippingAddress(activeConfig);
  }

  const editData = await fetchVintedEditItemData(activeConfig, normalizedItemId);
  const updatePayload = mapEditItemDataToUpdatePayload(normalizedItemId, editData.itemEditModel, editData.uploadPhotos);
  const changeSummary = applyInventoryOptimization(updatePayload.item, editData.itemEditModel, {
    mode,
    percentage,
    amount,
    intensity,
    targetPrice
  });

  return {
    itemId: normalizedItemId,
    productName: cleanString(firstDefined(editData.itemEditModel?.title, `Article ${normalizedItemId}`)),
    editUrl: `https://www.vinted.fr/items/${normalizedItemId}/edit`,
    itemUrl: `https://www.vinted.fr/items/${normalizedItemId}`,
    updatePath: `/api/v2/item_upload/items/${normalizedItemId}`,
    updatePayload,
    auth: {
      accessToken: activeConfig.accessToken,
      csrfToken: activeConfig.csrfToken
    },
    optimization: {
      mode,
      percentage: Number(percentage || 0),
      amount: Number(amount || 0),
      intensity: Number(intensity || 0),
      targetPrice: Number(targetPrice || 0)
    },
    changeSummary
  };
}

export async function executeVintedRepost(itemId) {
  const { request: playwrightRequest } = await import("playwright-core");
  const task = await buildVintedRepostTask(itemId);
  const config = await getVintedConfig();
  const apiContext = await playwrightRequest.newContext({
    baseURL: "https://www.vinted.fr",
    storageState: {
      cookies: buildPlaywrightCookiesFromCookieHeader(config.cookie),
      origins: []
    },
    extraHTTPHeaders: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
      Authorization: `Bearer ${task.auth.accessToken}`,
      "x-csrf-token": sanitizeVintedCsrfToken(task.auth.csrfToken),
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://www.vinted.fr",
      Referer: task.editUrl
    }
  });

  try {
    const uploadSessionId = crypto.randomUUID();
    const uploadedPhotos = [];

    for (let index = 0; index < task.photoSources.length; index += 1) {
      const source = task.photoSources[index];
      const imageResponse = await fetch(source.url, {
        cache: "no-store"
      });

      if (!imageResponse.ok) {
        throw new Error(`Telechargement photo impossible (${imageResponse.status}).`);
      }

      const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
      const mimeType = imageResponse.headers.get("content-type") || "image/jpeg";
      const uploadResponse = await apiContext.post("/api/v2/photos", {
        multipart: {
          "photo[type]": "item",
          "photo[temp_uuid]": uploadSessionId,
          "photo[file]": {
            name: `repost-${index + 1}.jpg`,
            mimeType,
            buffer: imageBuffer
          }
        }
      });

      const uploadText = await uploadResponse.text();
      const uploadJson = tryParseJson(uploadText);

      if (!uploadResponse.ok || !uploadJson?.id) {
        throw new Error(
          toVintedValidationError("Reupload photo impossible", uploadResponse.status(), uploadJson, uploadText)
        );
      }

      uploadedPhotos.push({
        id: uploadJson.id,
        orientation: Number(source.orientation || 0)
      });
    }

    const createPayload = structuredClone(task.createPayload);
    createPayload.item.temp_uuid = uploadSessionId;
    createPayload.item.assigned_photos = uploadedPhotos;
    createPayload.item.status_id =
      createPayload.item.status_id ||
      createPayload.item.item_attributes?.find((attribute) => attribute.code === "condition")?.ids?.[0] ||
      2;
    createPayload.upload_session_id = uploadSessionId;

    const createResponse = await apiContext.post(task.createPath, {
      data: createPayload
    });
    const createText = await createResponse.text();
    const createJson = tryParseJson(createText);

    if (!createResponse.ok || !createJson?.item?.id) {
      throw new Error(toVintedValidationError("Creation de l'annonce impossible", createResponse.status(), createJson, createText));
    }

    const deleteResponse = await apiContext.post(task.deletePath);
    const deleteText = await deleteResponse.text();
    const deleteJson = tryParseJson(deleteText);

    if (!deleteResponse.ok || deleteJson?.code !== 0) {
      throw new Error(
        toVintedValidationError(
          "Nouvelle annonce creee mais suppression de l'ancienne impossible",
          deleteResponse.status(),
          deleteJson,
          deleteText
        )
      );
    }

    return {
      ok: true,
      previousItemId: task.itemId,
      newItemId: String(firstDefined(createJson?.item?.id, createJson?.id, "")),
      message: "Repost Vinted termine avec succes."
    };
  } finally {
    await apiContext.dispose();
  }
}

export async function executeVintedDelete(itemId) {
  const normalizedItemId = cleanString(itemId);
  if (!normalizedItemId) {
    throw new Error("Impossible de supprimer l'annonce sans identifiant Vinted.");
  }

  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    await fetchDefaultShippingAddress(activeConfig);
  }

  const { request: playwrightRequest } = await import("playwright-core");
  const apiContext = await playwrightRequest.newContext({
    baseURL: "https://www.vinted.fr",
    storageState: {
      cookies: buildPlaywrightCookiesFromCookieHeader(activeConfig.cookie),
      origins: []
    },
    extraHTTPHeaders: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
      Authorization: `Bearer ${activeConfig.accessToken}`,
      "x-csrf-token": sanitizeVintedCsrfToken(activeConfig.csrfToken),
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://www.vinted.fr",
      Referer: `https://www.vinted.fr/items/${normalizedItemId}/edit`
    }
  });

  try {
    let deleteResponse = await apiContext.post(`/api/v2/items/${normalizedItemId}/delete`);
    let deleteText = await deleteResponse.text();
    let deleteJson = tryParseJson(deleteText);

    if ((!deleteResponse.ok || deleteJson?.code !== 0) && [401, 403].includes(deleteResponse.status())) {
      activeConfig = await refreshVintedTokens(activeConfig, { persist: true });
      await apiContext.dispose();

      const retryContext = await playwrightRequest.newContext({
        baseURL: "https://www.vinted.fr",
        storageState: {
          cookies: buildPlaywrightCookiesFromCookieHeader(activeConfig.cookie),
          origins: []
        },
        extraHTTPHeaders: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
          Authorization: `Bearer ${activeConfig.accessToken}`,
          "x-csrf-token": sanitizeVintedCsrfToken(activeConfig.csrfToken),
          "X-Requested-With": "XMLHttpRequest",
          Origin: "https://www.vinted.fr",
          Referer: `https://www.vinted.fr/items/${normalizedItemId}/edit`
        }
      });

      try {
        deleteResponse = await retryContext.post(`/api/v2/items/${normalizedItemId}/delete`);
        deleteText = await deleteResponse.text();
        deleteJson = tryParseJson(deleteText);
      } finally {
        await retryContext.dispose();
      }
    }

    if (!deleteResponse.ok || deleteJson?.code !== 0) {
      throw new Error(
        toVintedValidationError(
          "Suppression de l'annonce impossible",
          deleteResponse.status(),
          deleteJson,
          deleteText
        )
      );
    }

    return {
      ok: true,
      itemId: normalizedItemId,
      message: "Annonce Vinted supprimee avec succes."
    };
  } finally {
    await apiContext.dispose();
  }
}

export async function fetchVintedPurchases() {
  const { boughtOrders } = await fetchRawVintedOrders("bought");
  let soldIdentitySet = new Set();

  try {
    const { soldOrders } = await fetchRawVintedOrders("sold");
    soldIdentitySet = buildOrderIdentitySet(soldOrders.my_orders || []);
  } catch {
    // If sold orders cannot be read, keep the raw bought feed instead of failing the page.
  }

  const config = await getVintedConfig();
  const orders = (boughtOrders.my_orders || []).filter((order) => !isOrderDuplicateOfSoldFeed(order, soldIdentitySet));
  const detailsByConversationId = await fetchConversationDetailsBatch(
    config,
    orders.map((order) => order.conversation_id).filter(Boolean)
  );
  const buyerSideOrders = orders.filter((order) => {
    const conversation = detailsByConversationId.get(order.conversation_id);
    const currentUserSide = cleanString(conversation?.transaction?.current_user_side).toLowerCase();
    return currentUserSide !== "seller";
  });
  const sellerProfilesById = await fetchBuyerProfilesBatch(
    config,
    buyerSideOrders.flatMap((order) => [
      order?.seller?.id,
      order?.seller_id,
      order?.user?.id,
      order?.user_id,
      order?.member?.id,
      order?.counterparty?.id,
      order?.transaction?.seller?.id,
      order?.transaction?.user?.id
    ])
  );

  return buyerSideOrders.map((order) =>
    mapVintedOrderToPurchase(
      order,
      detailsByConversationId.get(order.conversation_id),
      sellerProfilesById.get(
        firstDefined(
          order?.seller?.id,
          order?.seller_id,
          order?.user?.id,
          order?.user_id,
          order?.member?.id,
          order?.counterparty?.id,
          order?.transaction?.seller?.id,
          order?.transaction?.user?.id
        )
      )
    )
  );
}

export async function resolveVintedPurchaseShipmentAction({ transactionId, shipmentId }) {
  const normalizedTransactionId = cleanString(transactionId);
  const normalizedShipmentId = cleanString(shipmentId);

  if (!normalizedTransactionId && !normalizedShipmentId) {
    throw new Error("Impossible de retrouver le bordereau sans transaction Vinted.");
  }

  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    await fetchDefaultShippingAddress(activeConfig);
  }

  const candidates = [];

  if (normalizedTransactionId) {
    candidates.push(
      {
        key: "pickup-pdf",
        label: "Bordereau Vinted",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/parcel_collection_code_pdf`
      },
      {
        key: "pickup-code",
        label: "Code de retrait Vinted",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/parcel_collection_code`
      },
      {
        key: "digital-label",
        label: "Bordereau digital Vinted",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/digital_label`
      },
      {
        key: "pdf-label",
        label: "PDF bordereau Vinted",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/pdf_label`
      },
      {
        key: "journey-summary",
        label: "Suivi colis",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/journey_summary`
      },
      {
        key: "shipment-instructions",
        label: "Instructions colis",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment_instructions`
      },
      {
        key: "shipping-instructions",
        label: "Instructions livraison",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipping_instructions`
      }
    );
  }

  if (normalizedShipmentId) {
    candidates.push(
      {
        key: "shipment-label-url",
        label: "Lien bordereau Vinted",
        url: `https://www.vinted.fr/api/v2/shipments/${normalizedShipmentId}/label_url`
      },
      {
        key: "shipment-details",
        label: "Details colis",
        url: `https://www.vinted.fr/api/v2/shipments/${normalizedShipmentId}`
      }
    );
  }

  const attempts = [];

  for (const candidate of candidates) {
    const result = await fetchVintedApiCandidate(activeConfig, candidate.url);
    attempts.push({
      key: candidate.key,
      status: result.status,
      snippet: result.snippet
    });

    const resolved = extractShipmentAction(candidate, result);
    if (resolved?.url) {
      return {
        ok: true,
        kind: resolved.kind || candidate.key,
        label: resolved.label || candidate.label,
        url: resolved.url,
        message:
          resolved.message ||
          (resolved.kind === "journey-summary"
            ? "Vinted n'expose pas de bordereau PDF pour cet achat. Le suivi officiel du transporteur est disponible."
            : `${candidate.label} disponible.`)
      };
    }
  }

  const firstFailure = attempts.find((attempt) => attempt.status);
  const diagnostic = attempts
    .filter((attempt) => attempt.status)
    .map((attempt) => `${attempt.key}:${attempt.status}`)
    .join(", ");

  throw new Error(
    firstFailure
      ? `Vinted n'a pas fourni de bordereau exploitable pour cet achat. (${diagnostic || `HTTP ${firstFailure.status}`})`
      : "Vinted n'a pas fourni de bordereau exploitable pour cet achat."
  );
}

export async function resolveVintedSaleShipmentAction({ transactionId, shipmentId, conversationId, itemId }) {
  const normalizedConversationId = cleanString(conversationId);
  let normalizedTransactionId = cleanString(transactionId);
  let normalizedShipmentId = cleanString(shipmentId);
  let normalizedItemId = cleanString(itemId);
  let defaultShippingAddress = null;

  if (!normalizedTransactionId && !normalizedShipmentId && !normalizedConversationId) {
    throw new Error("Impossible de retrouver le bordereau sans transaction ou conversation Vinted.");
  }

  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    defaultShippingAddress = await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    defaultShippingAddress = await fetchDefaultShippingAddress(activeConfig);
  }

  if (normalizedConversationId && (!normalizedTransactionId || !normalizedShipmentId || !normalizedItemId)) {
    const conversation = await fetchConversationDetailsBatch(activeConfig, [normalizedConversationId]).then((map) =>
      map.get(normalizedConversationId)
    );
    normalizedTransactionId = normalizedTransactionId || cleanString(firstDefined(conversation?.transaction?.id));
    normalizedShipmentId = normalizedShipmentId || cleanString(firstDefined(conversation?.transaction?.shipment_id));
    normalizedItemId = normalizedItemId || cleanString(firstDefined(conversation?.transaction?.item_id));
  }

  const candidates = [];

  if (normalizedShipmentId) {
    candidates.push(
      {
        key: "shipment-label-url",
        label: "Bordereau vendeur Vinted",
        url: `https://www.vinted.fr/api/v2/shipments/${normalizedShipmentId}/label_url`
      },
      {
        key: "shipment-details",
        label: "Details envoi vendeur",
        url: `https://www.vinted.fr/api/v2/shipments/${normalizedShipmentId}`
      }
    );
  }

  if (normalizedTransactionId) {
    candidates.push(
      {
        key: "shipment-instructions",
        label: "Instructions envoi vendeur",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment_instructions`
      },
      {
        key: "shipping-instructions",
        label: "Instructions livraison vendeur",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipping_instructions`
      },
      {
        key: "journey-summary",
        label: "Suivi vendeur",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/journey_summary`
      },
      {
        key: "digital-label",
        label: "Bordereau numerique vendeur",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/digital_label`
      },
      {
        key: "pdf-label",
        label: "PDF bordereau vendeur",
        url: `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/pdf_label`
      }
    );
  }

  const attempts = [];

  for (const candidate of candidates) {
    const result = await fetchVintedApiCandidate(activeConfig, candidate.url);
    attempts.push({
      key: candidate.key,
      status: result.status,
      snippet: result.snippet
    });

    const resolved = extractShipmentAction(candidate, result);
    if (resolved?.url) {
      return {
        ok: true,
        transactionId: normalizedTransactionId,
        shipmentId: normalizedShipmentId,
        itemId: normalizedItemId,
        kind: resolved.kind || candidate.key,
        label: resolved.label || candidate.label,
        url: resolved.url,
        message: resolved.message || `${candidate.label} disponible.`
      };
    }
  }

  if (normalizedTransactionId && normalizedShipmentId) {
    const generatedShipment = await orderVintedSaleShippingLabel(activeConfig, {
      transactionId: normalizedTransactionId,
      shipmentId: normalizedShipmentId,
      conversationId: normalizedConversationId,
      defaultShippingAddress
    });

    if (generatedShipment?.url) {
      return {
        ok: true,
        transactionId: normalizedTransactionId,
        shipmentId: normalizedShipmentId,
        itemId: normalizedItemId,
        kind: generatedShipment.kind,
        label: generatedShipment.label,
        url: generatedShipment.url,
        message: generatedShipment.message
      };
    }
  }

  const diagnostic = attempts
    .filter((attempt) => attempt.status)
    .map((attempt) => `${attempt.key}:${attempt.status}`)
    .join(", ");

  throw new Error(
    diagnostic
      ? `Aucun bordereau vendeur exploitable retourne par Vinted. (${diagnostic})`
      : "Aucun bordereau vendeur exploitable retourne par Vinted."
  );
}

async function orderVintedSaleShippingLabel(
  config,
  { transactionId, shipmentId, conversationId = "", defaultShippingAddress = null }
) {
  const normalizedTransactionId = cleanString(transactionId);
  const normalizedShipmentId = cleanString(shipmentId);

  if (!normalizedTransactionId || !normalizedShipmentId) {
    return null;
  }

  const labelOptionsResult = await fetchVintedApiCandidate(
    config,
    `https://www.vinted.fr/api/v2/shipments/${normalizedShipmentId}/label_options`
  );
  const labelOptions = labelOptionsResult.json?.label_options;
  const shippingAddressId = firstDefined(defaultShippingAddress?.user_address?.id, defaultShippingAddress?.id);

  if (!labelOptions || !shippingAddressId) {
    return null;
  }

  const firstDropOff = Array.isArray(labelOptions.drop_offs) ? labelOptions.drop_offs[0] : null;
  const firstDropOffOption = Array.isArray(firstDropOff?.options) ? firstDropOff.options[0] : null;
  const selectedDropOffType = cleanString(firstDropOff?.type || "");
  const payload = {
    seller_address_id: shippingAddressId,
    pick_up_date: null,
    reusable_package_selected: false,
    label_type: cleanString(firstDefined(firstDropOffOption?.label_types?.[0], "printable")) || "printable"
  };

  if (selectedDropOffType && selectedDropOffType !== "point") {
    payload.drop_off_type = selectedDropOffType;
  }

  const orderResponse = await fetch(`https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/order`, {
    method: "PUT",
    headers: buildBrowserHeaders(config, {
      Referer: conversationId ? `https://www.vinted.fr/inbox/${conversationId}` : "https://www.vinted.fr/member/orders",
      "Content-Type": "application/json"
    }),
    body: JSON.stringify(payload),
    cache: "no-store"
  });

  const orderText = await orderResponse.text();
  const orderJson = tryParseJson(orderText);
  const validationErrors = Array.isArray(orderJson?.errors)
    ? orderJson.errors.map((entry) => cleanString(entry?.value || entry?.message)).filter(Boolean)
    : [];
  const canContinuePolling =
    orderResponse.ok ||
    validationErrors.some((message) =>
      /reessaie|réessaie|statut 230|statut 220|deja|déjà|en cours/i.test(message)
    );

  if (!canContinuePolling) {
    return null;
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const labelResult = await fetchVintedApiCandidate(
      config,
      `https://www.vinted.fr/api/v2/shipments/${normalizedShipmentId}/label_url`
    );
    const labelResolved = extractShipmentAction(
      {
        key: "shipment-label-url",
        label: "Bordereau vendeur Vinted"
      },
      labelResult
    );

    if (labelResolved?.url) {
      return {
        kind: labelResolved.kind || "shipment-label-url",
        label: labelResolved.label || "Bordereau vendeur Vinted",
        url: labelResolved.url,
        message: "Bordereau vendeur genere avec succes."
      };
    }

    const digitalLabelResult = await fetchVintedApiCandidate(
      config,
      `https://www.vinted.fr/api/v2/transactions/${normalizedTransactionId}/shipment/digital_label`
    );
    const digitalLabelResolved = extractShipmentAction(
      {
        key: "digital-label",
        label: "Bordereau numerique vendeur"
      },
      digitalLabelResult
    );

    if (digitalLabelResolved?.url) {
      return {
        kind: digitalLabelResolved.kind || "digital-label",
        label: digitalLabelResolved.label || "Bordereau numerique vendeur",
        url: digitalLabelResolved.url,
        message: "Bordereau vendeur genere avec succes."
      };
    }

    await wait(1500);
  }

  const shipmentFailureTitle = cleanString(firstDefined(orderJson?.shipment?.status_title, orderJson?.shipment?.status_label));
  if (shipmentFailureTitle) {
    throw new Error(shipmentFailureTitle);
  }

  return null;
}

export async function diagnoseVintedConnection() {
  const config = await getVintedConfig();
  const diagnosis = {
    config: {
      hasAccessToken: Boolean(config.accessToken),
      hasRefreshToken: Boolean(config.refreshToken),
      hasCsrfToken: Boolean(config.csrfToken),
      hasCookie: Boolean(config.cookie),
      syncStatus: config.syncStatus
    },
    steps: {
      credentials: { ok: false, detail: "" },
      refresh: { ok: false, detail: "" },
      init: { ok: false, detail: "" },
      orders: { ok: false, detail: "" }
    },
    preview: {
      ordersCount: 0,
      firstOrderTitle: "",
      statuses: [],
      rawStatus: null,
      rawKeys: [],
      rawSnippet: ""
    }
  };

  try {
    validateConfig(config);
    diagnosis.steps.credentials = { ok: true, detail: "Jetons et cookie presents." };
  } catch (error) {
    diagnosis.steps.credentials = { ok: false, detail: error.message };
    return diagnosis;
  }

  try {
    const initData = await fetchDefaultShippingAddress(config);
    diagnosis.steps.init = {
      ok: true,
      detail: initData?.user_address?.name
        ? `Session initialisee pour ${initData.user_address.name}.`
        : "Session initialisee."
    };
    diagnosis.steps.refresh = { ok: true, detail: "Refresh non necessaire: la session actuelle repond deja." };

    const raw = await fetchOrdersRawResponse(config, 10);
    if (!raw.json || !Array.isArray(raw.json.my_orders)) {
      diagnosis.steps.orders = {
        ok: false,
        detail: buildOrdersFailureDetail(raw)
      };
      diagnosis.preview.rawStatus = raw.status;
      diagnosis.preview.rawKeys = raw.keys;
      diagnosis.preview.rawSnippet = raw.snippet;
      return diagnosis;
    }

    const orders = raw.json.my_orders || [];
    diagnosis.steps.orders = {
      ok: true,
      detail: orders.length ? `${orders.length} commandes detectees.` : "Connexion valide mais aucune vente remontee."
    };
    diagnosis.preview = {
      ordersCount: orders.length,
      firstOrderTitle: orders[0]?.title || "",
      statuses: [...new Set(orders.map((order) => order.transaction_user_status || order.status).filter(Boolean))].slice(0, 5),
      rawStatus: raw.status,
      rawKeys: raw.keys,
      rawSnippet: raw.snippet
    };
    return diagnosis;
  } catch (error) {
    diagnosis.steps.init = { ok: false, detail: normalizeVintedError(error) };

    try {
      const liveConfig = await refreshVintedTokens(config, { persist: true });
      diagnosis.steps.refresh = {
        ok: true,
        detail: "Refresh token accepte, access token renouvele et sauvegarde."
      };

      const initData = await fetchDefaultShippingAddress(liveConfig);
      diagnosis.steps.init = {
        ok: true,
        detail: initData?.user_address?.name
          ? `Session restauree pour ${initData.user_address.name}.`
          : "Session restauree."
      };

      const raw = await fetchOrdersRawResponse(liveConfig, 10);
      if (!raw.json || !Array.isArray(raw.json.my_orders)) {
        diagnosis.steps.orders = {
          ok: false,
          detail: buildOrdersFailureDetail(raw)
        };
        diagnosis.preview.rawStatus = raw.status;
        diagnosis.preview.rawKeys = raw.keys;
        diagnosis.preview.rawSnippet = raw.snippet;
        return diagnosis;
      }

      const orders = raw.json.my_orders || [];
      diagnosis.steps.orders = {
        ok: true,
        detail: orders.length ? `${orders.length} commandes detectees.` : "Connexion valide mais aucune vente remontee."
      };
      diagnosis.preview = {
        ordersCount: orders.length,
        firstOrderTitle: orders[0]?.title || "",
        statuses: [...new Set(orders.map((order) => order.transaction_user_status || order.status).filter(Boolean))].slice(0, 5),
        rawStatus: raw.status,
        rawKeys: raw.keys,
        rawSnippet: raw.snippet
      };
      return diagnosis;
    } catch (refreshError) {
      diagnosis.steps.refresh = { ok: false, detail: normalizeVintedError(refreshError) };
      return diagnosis;
    }
  }
}

async function fetchRawVintedOrders(type = "sold") {
  const config = await getVintedConfig();
  validateConfig(config);

  let activeConfig = config;

  try {
    await fetchDefaultShippingAddress(activeConfig);
  } catch {
    activeConfig = await refreshVintedTokens(config, { persist: true });
    await fetchDefaultShippingAddress(activeConfig);
  }

  let raw = await fetchOrdersRawResponse(activeConfig, 80, type);
  if ((!raw.json || !Array.isArray(raw.json.my_orders)) && shouldRetryWithRefresh(raw)) {
    activeConfig = await refreshVintedTokens(activeConfig, { persist: true });
    raw = await fetchOrdersRawResponse(activeConfig, 80, type);
  }

  if (!raw.json || !Array.isArray(raw.json.my_orders)) {
    throw new Error(buildOrdersFailureDetail(raw));
  }

  return type === "bought" ? { boughtOrders: raw.json } : { soldOrders: raw.json };
}

async function refreshVintedTokens(config, { persist = false } = {}) {
  try {
    const browserRefreshedConfig = await tryBrowserSessionRefresh(config, { persist });
    if (browserRefreshedConfig?.accessToken) {
      return browserRefreshedConfig;
    }
  } catch (browserRefreshError) {
    if (!String(browserRefreshError?.message || "").includes("Refresh session web refuse")) {
      throw browserRefreshError;
    }
  }

  const response = await fetch("https://www.vinted.fr/oauth/token", {
    method: "POST",
    headers: buildBrowserHeaders(config, {
      "Content-Type": "application/json"
    }),
    body: JSON.stringify({
      client_id: "web",
      scope: "user",
      grant_type: "refresh_token",
      refresh_token: config.refreshToken
    }),
    cache: "no-store"
  });

  const text = await response.text();
  const json = tryParseJson(text);

  if (!response.ok || !json?.access_token || !json?.refresh_token) {
    throw new Error(
      `Refresh token refuse (${response.status}). ${json?.error_description || json?.error || text.slice(0, 120)}`
    );
  }

  const nextConfig = {
    ...config,
    accessToken: json.access_token,
    refreshToken: json.refresh_token
  };

  if (persist) {
    await persistVintedSettings({
      vintedAccessToken: json.access_token,
      vintedRefreshToken: json.refresh_token
    });
  }

  return nextConfig;
}

async function tryBrowserSessionRefresh(config, { persist = false } = {}) {
  const response = await fetch("https://www.vinted.fr/web/api/auth/refresh", {
    method: "POST",
    headers: buildBrowserHeaders(config, {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "fr-FR",
      Locale: "fr-FR",
      "X-CSRF-Token": config.csrfToken,
      Referer: "https://www.vinted.fr/session-refresh?ref_url=%2Fmember%2Forders",
      Origin: "https://www.vinted.fr"
    }),
    cache: "no-store"
  });

  const text = await response.text();
  const json = tryParseJson(text);
  const nextCookie = mergeSetCookieIntoCookieHeader(config.cookie, response.headers.get("set-cookie"));
  const nextConfig = withCookieFallback({
    ...config,
    cookie: nextCookie
  });

  if (persist && nextCookie !== config.cookie) {
    await persistVintedSettings({
      vintedCookie: nextCookie
    });
  }

  if (!response.ok || !json?.access_token) {
    throw new Error(
      `Refresh session web refuse (${response.status}). ${json?.message || json?.error || text.slice(0, 120)}`
    );
  }

  const refreshedConfig = {
    ...nextConfig,
    accessToken: json.access_token,
    refreshToken: json.refresh_token || nextConfig.refreshToken
  };

  if (persist) {
    await persistVintedSettings({
      vintedAccessToken: refreshedConfig.accessToken,
      vintedRefreshToken: refreshedConfig.refreshToken,
      vintedCookie: refreshedConfig.cookie
    });
  }

  return refreshedConfig;
}

async function fetchDefaultShippingAddress(config) {
  const response = await fetch("https://www.vinted.fr/api/v2/user_addresses/default_shipping_address", {
    method: "GET",
    headers: buildBrowserHeaders(config),
    cache: "no-store"
  });

  const text = await response.text();
  const json = tryParseJson(text);

  if (!response.ok || !json?.user_address) {
    throw new Error(`Initialisation session refusee (${response.status}). ${text.slice(0, 120)}`);
  }

  return json;
}

async function fetchOrdersRawResponse(config, perPage = 5, type = "sold") {
  try {
    const response = await fetch(
      `https://www.vinted.fr/api/v2/my_orders?type=${type}&status=${config.syncStatus}&page=1&per_page=${perPage}`,
      {
        method: "GET",
        headers: buildBrowserHeaders(config),
        cache: "no-store"
      }
    );

    const text = await response.text();
    const json = tryParseJson(text);

    return {
      status: response.status,
      json,
      keys: json && typeof json === "object" ? Object.keys(json).slice(0, 12) : [],
      snippet: json ? safeSnippet(json) : text.slice(0, 280)
    };
  } catch (error) {
    return {
      status: null,
      json: null,
      keys: [],
      snippet: String(error?.message || error || "")
    };
  }
}

async function fetchProfileItemsRawResponse(config, profile) {
  const loginSearchItems = await fetchCatalogItemsByLogin(config, profile);
  if (loginSearchItems.length) {
    return {
      json: {
        items: loginSearchItems
      },
      source: "catalog-search-login"
    };
  }

  const profileIdentifiers = [
    String(profile?.accountId || "").trim(),
    String(profile?.subjectId || "").trim(),
    String(profile?.userId || "").trim(),
    String(profile?.memberId || "").trim(),
    String(profile?.login || "").trim()
  ].filter(Boolean);

  if (!profileIdentifiers.length) {
    throw new Error("Impossible de retrouver le dressing Vinted du compte connecte.");
  }

  const candidateUrls = profileIdentifiers.flatMap((identifier) => [
    `https://www.vinted.fr/api/member/${identifier}/items?page=1&per_page=120`,
    `https://www.vinted.fr/api/member/${identifier}/items?page=1`,
    `https://www.vinted.fr/api/members/${identifier}/items?page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/member/${identifier}/items?page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/members/${identifier}/items?page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/users/${identifier}/items?page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/users/${identifier}/items?page=1&per_page=120&status=active`,
    `https://www.vinted.fr/api/v2/users/${identifier}/closet_items?page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/closets/${identifier}/items?page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/catalog/items?user_id=${identifier}&page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/catalog/items?user_id=${identifier}&page=1&per_page=120&status_ids[]=1`,
    `https://www.vinted.fr/api/v2/items?user_id=${identifier}&page=1&per_page=120`,
    `https://www.vinted.fr/api/v2/items?user_id=${identifier}&page=1&per_page=120&status=active`
  ]);

  for (const url of candidateUrls) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: buildBrowserHeaders(config, {
          Referer: `https://www.vinted.fr/member/${profile?.userId || profile?.memberId || profile?.login || ""}`
        }),
        cache: "no-store"
      });

      const text = await response.text();
      const json = tryParseJson(text);
      const items = extractProfileItems(json);

      if (response.ok && items.length) {
        return { json, source: url };
      }
    } catch {
      // Try the next candidate endpoint.
    }
  }

  const htmlFallback = await fetchProfileItemsFromMemberPage(config, profile);
  if (htmlFallback.length) {
    return {
      json: {
        items: htmlFallback
      },
      source: "member-page"
    };
  }

  return { json: null, source: "" };
}

async function fetchCatalogItemsByLogin(config, profile) {
  const login = cleanString(profile?.login).replace(/^@/, "");
  if (!login) {
    return [];
  }

  const collected = [];
  const seenIds = new Set();

  for (let page = 1; page <= 6; page += 1) {
    try {
      const response = await fetch(
        `https://www.vinted.fr/api/v2/catalog/items?page=${page}&per_page=20&search_text=${encodeURIComponent(login)}`,
        {
          method: "GET",
          headers: buildBrowserHeaders(config, {
            Referer: `https://www.vinted.fr/member/${profile?.userId || login}-${login}`
          }),
          cache: "no-store"
        }
      );

      if (!response.ok) {
        break;
      }

      const text = await response.text();
      const json = tryParseJson(text);
      const pageItems = extractProfileItems(json).filter(
        (item) => cleanString(firstDefined(item.user?.login, item.user?.username)).toLowerCase() === login.toLowerCase()
      );

      for (const item of pageItems) {
        const itemId = String(firstDefined(item.id, item.item_id, ""));
        if (!itemId || seenIds.has(itemId)) continue;
        seenIds.add(itemId);
        collected.push(item);
      }

      const responseCount = Array.isArray(json?.items) ? json.items.length : 0;
      if (responseCount < 20 || pageItems.length === 0) {
        break;
      }
    } catch {
      break;
    }
  }

  return collected;
}

async function fetchProfileItemsFromMemberPage(config, profile) {
  const candidateIdentifiers = [
    String(profile?.login || "").trim(),
    String(profile?.accountId || "").trim(),
    String(profile?.subjectId || "").trim(),
    String(profile?.memberId || "").trim(),
    String(profile?.userId || "").trim()
  ].filter(Boolean);
  const candidatePages = candidateIdentifiers.flatMap((identifier) => [
    `https://www.vinted.fr/member/${identifier}`,
    `https://www.vinted.fr/member/items/${identifier}`
  ]);

  for (const url of candidatePages) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: buildBrowserHeaders(config, {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Sec-Fetch-Dest": "document",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "same-origin",
          Referer: "https://www.vinted.fr/member/orders"
        }),
        cache: "no-store"
      });

      if (!response.ok) {
        continue;
      }

      const html = await response.text();
      const items = extractItemsFromMemberHtml(html);
      if (items.length) {
        return items;
      }
    } catch {
      // Keep trying with the next member page candidate.
    }
  }

  return [];
}

async function fetchConversationDetailsBatch(config, conversationIds) {
  const uniqueIds = [...new Set(conversationIds.map((value) => String(value)).filter(Boolean))];
  const results = await Promise.all(
    uniqueIds.map(async (conversationId) => {
      try {
        const response = await fetch(`https://www.vinted.fr/api/v2/conversations/${conversationId}`, {
          method: "GET",
          headers: buildBrowserHeaders(config, {
            Referer: "https://www.vinted.fr/member/orders"
          }),
          cache: "no-store"
        });

        const text = await response.text();
        const json = tryParseJson(text);
        return [conversationId, json?.conversation || null];
      } catch {
        return [conversationId, null];
      }
    })
  );

  return new Map(results);
}

async function fetchVintedApiCandidate(config, url) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: buildBrowserHeaders(config),
      cache: "no-store",
      redirect: "follow"
    });

    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    const json = contentType.includes("application/json") ? tryParseJson(text) : tryParseJson(text);

    return {
      ok: response.ok,
      status: response.status,
      contentType,
      text,
      json,
      url: response.url || url,
      snippet: json ? safeSnippet(json) : text.slice(0, 200)
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      contentType: "",
      text: "",
      json: null,
      url,
      snippet: String(error?.message || error || "")
    };
  }
}

async function fetchBuyerProfilesBatch(config, buyerIds) {
  const uniqueIds = [...new Set(buyerIds.map((value) => String(value || "")).filter(Boolean))];
  const results = await Promise.all(
    uniqueIds.map(async (buyerId) => {
      try {
        const response = await fetch(`https://www.vinted.fr/api/v2/users/${buyerId}`, {
          method: "GET",
          headers: buildBrowserHeaders(config, {
            Referer: "https://www.vinted.fr/member/orders"
          }),
          cache: "no-store"
        });

        const text = await response.text();
        const json = tryParseJson(text);
        return [buyerId, json?.user || null];
      } catch {
        return [buyerId, null];
      }
    })
  );

  return new Map(results);
}

function buildBrowserHeaders(config, extra = {}) {
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
    Authorization: `Bearer ${config.accessToken}`,
    "x-csrf-token": config.csrfToken,
    Referer: "https://www.vinted.fr/member/orders",
    Origin: "https://www.vinted.fr",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    "X-Requested-With": "XMLHttpRequest",
    ...(config.cookie ? { Cookie: config.cookie } : {}),
    ...extra
  };
}

function validateConfig({ accessToken, refreshToken, csrfToken, cookie }) {
  if (!refreshToken) {
    throw new Error("Renseignez au minimum le refresh token Vinted.");
  }

  if (!accessToken || !csrfToken) {
    throw new Error("La session Vinted est incomplete: ajoute aussi le access token et le x-csrf-token, ou reconnecte une session navigateur Vinted valide.");
  }

  if (!cookie) {
    throw new Error("Le cookie session Vinted est requis pour reproduire la session navigateur.");
  }
}

function withCookieFallback(config) {
  const cookieMap = parseCookieHeader(config.cookie);
  const bestAccessToken = pickBestJwtToken(config.accessToken, cookieMap.access_token_web);
  const bestRefreshToken = pickBestJwtToken(config.refreshToken, cookieMap.refresh_token_web);
  const accessPayload = decodeJwtPayload(bestAccessToken);
  const refreshPayload = decodeJwtPayload(bestRefreshToken);

  return {
    ...config,
    userId: config.userId || cookieMap.v_uid || "",
    accountId:
      config.accountId ||
      cleanString(firstDefined(accessPayload.account_id, refreshPayload.account_id, cookieMap.last_user_id)),
    subjectId: config.subjectId || cleanString(firstDefined(accessPayload.sub, refreshPayload.sub)),
    accessToken: bestAccessToken,
    refreshToken: bestRefreshToken
  };
}

function pickBestJwtToken(primaryToken, fallbackToken) {
  const primary = cleanString(primaryToken);
  const fallback = cleanString(fallbackToken);

  if (!primary) return fallback;
  if (!fallback) return primary;

  const primaryPayload = decodeJwtPayload(primary);
  const fallbackPayload = decodeJwtPayload(fallback);
  const primaryExp = Number(primaryPayload?.exp || 0);
  const fallbackExp = Number(fallbackPayload?.exp || 0);

  if (!primaryExp && fallbackExp) {
    return fallback;
  }

  if (!fallbackExp && primaryExp) {
    return primary;
  }

  return fallbackExp > primaryExp ? fallback : primary;
}

function parseCookieHeader(cookieHeader) {
  return Object.fromEntries(
    String(cookieHeader || "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const separatorIndex = part.indexOf("=");
        if (separatorIndex === -1) {
          return [part, ""];
        }

        return [part.slice(0, separatorIndex), part.slice(separatorIndex + 1)];
      })
  );
}

function buildPlaywrightCookiesFromCookieHeader(cookieHeader) {
  return Object.entries(parseCookieHeader(cookieHeader)).map(([name, value]) => ({
    name,
    value,
    domain: ".vinted.fr",
    path: "/",
    expires: -1,
    httpOnly: false,
    secure: true,
    sameSite: "Lax"
  }));
}

function mergeSetCookieIntoCookieHeader(cookieHeader, setCookieHeader) {
  if (!setCookieHeader) {
    return cookieHeader;
  }

  const cookieMap = parseCookieHeader(cookieHeader);
  for (const entry of splitSetCookieHeader(setCookieHeader)) {
    const firstPart = entry.split(";")[0];
    const separatorIndex = firstPart.indexOf("=");
    if (separatorIndex === -1) continue;
    cookieMap[firstPart.slice(0, separatorIndex)] = firstPart.slice(separatorIndex + 1);
  }

  return Object.entries(cookieMap)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

function splitSetCookieHeader(value) {
  return String(value || "").split(/, (?=[A-Za-z0-9_-]+=)/g);
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function safeSnippet(value) {
  try {
    return JSON.stringify(value).slice(0, 280);
  } catch {
    return "";
  }
}

function buildOrdersFailureDetail(raw) {
  const statusText = raw.status ? `HTTP ${raw.status}` : "status inconnu";
  const keysText = raw.keys.length ? `cles: ${raw.keys.join(", ")}` : "aucune cle exploitable";
  return `Le endpoint orders n'a pas retourne de structure exploitable. (${statusText}, ${keysText})`;
}

function toVintedValidationError(label, status, json, rawText) {
  const details = extractValidationDetails(json);
  if (json?.message) {
    return `${label}: ${json.message}${details ? ` (${details})` : ""}`;
  }

  if (json?.error) {
    return `${label}: ${json.error}`;
  }

  const snippet = String(rawText || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  return `${label}: HTTP ${status}${snippet ? ` - ${snippet}` : ""}`;
}

function shouldRetryWithRefresh(raw) {
  return raw.status === 401 || raw.status === 403;
}

function normalizeVintedError(error) {
  const message = String(error?.message || error || "");
  if (message.includes("invalid_authentication_token")) {
    return "Le access token Vinted est invalide ou deja revoque par Vinted.";
  }

  if (message.includes("invalid_grant")) {
    return "Le refresh token Vinted est invalide, expire ou ne correspond plus a la session actuelle.";
  }

  if (message.includes("Refresh session web refuse (401)")) {
    return "La session navigateur Vinted fournie est deja expiree ou invalidee: meme le refresh web natif retourne 401.";
  }

  if (message.includes("406")) {
    return "Erreur 406 Vinted: les jetons sont refuses par l'API non officielle. Regenerer access token, refresh token et x-csrf-token depuis la meme session navigateur.";
  }

  return message || "Connexion Vinted impossible.";
}

function mapVintedOrderToSale(order, conversation = null, buyerProfile = null) {
  const transaction = conversation?.transaction || {};
  const title = order.title || order.item?.title || order.order_item?.title || "Article Vinted";
  const conversationId = firstDefined(
    order.conversation_id,
    order.conversation?.id,
    order.thread_id,
    order.message_thread_id
  );
  const transactionId = firstDefined(order.transaction_id, order.transaction?.id, order.id);
  const shipmentId = firstDefined(order.shipment?.id, order.shipment_id, transaction.shipment_id, transaction.shipment?.id);
  const itemId = firstDefined(order.item_id, order.item?.id, order.order_item?.id, order.catalog_item_id, transaction.item_id);
  const shipmentPdf = firstDefined(
    order.shipping_label_url,
    order.shipping_label?.url,
    order.shipment?.label_url,
    order.shipment?.pdf_url,
    order.label?.pdf_url
  );
  const shipmentPrint = firstDefined(
    order.shipping_label_print_url,
    order.shipment?.print_url,
    order.label?.print_url
  );
  const trackingNumber = cleanString(
    firstDefined(
      order.shipment?.tracking_number,
      order.shipment?.tracking_code,
      order.shipment?.tracking_id,
      order.shipment?.trackingNumber,
      order.shipping_tracking_number,
      order.shipping_tracking_code,
      order.tracking_number,
      order.tracking_code,
      transaction.shipment?.tracking_number
    )
  );
  const shipmentStatus = cleanString(
    firstDefined(
      order.shipment?.status,
      order.shipment_status,
      order.shipping_status,
      order.delivery_status,
      transaction.shipment?.status,
      order.status,
      order.transaction_user_status
    )
  );
  const relayAddress = cleanString(
    firstDefined(
      order.pickup_point?.address,
      order.relay_point?.address,
      order.shipment?.relay_address,
      order.shipment?.pickup_point_address,
      transaction.shipment?.relay_address
    )
  );
  const relayName = cleanString(
    firstDefined(
      order.pickup_point?.name,
      order.pickup_point?.title,
      order.relay_point?.name,
      order.relay_point?.title,
      order.shipment?.relay_name,
      order.shipment?.pickup_point_name,
      transaction.shipment?.relay_name
    )
  );
  const relayCarrier = cleanString(
    firstDefined(
      order.shipment?.carrier,
      order.shipment?.carrier_name,
      order.shipping_carrier,
      order.delivery_company,
      order.relay_point?.carrier,
      transaction.shipment?.carrier
    )
  );
  const dropOffDeadline = firstDefined(
    order.shipment?.drop_off_deadline,
    order.shipment?.drop_off_deadline_at,
    order.shipment?.expires_at,
    order.shipping_deadline,
    order.delivery_deadline,
    transaction.shipment?.drop_off_deadline
  );
  const conversationUrl = firstDefined(
    conversation?.conversation_url,
    order.conversation_url,
    buildConversationUrl(itemId, conversationId)
  );

  return {
    id: `sale_vinted_${conversationId || transactionId || Date.now()}`,
    productName: title,
    sku: slugify(title || `conversation-${conversationId || transactionId}`).slice(0, 16).toUpperCase(),
    status: order.transaction_user_status || order.status || "completed",
    saleDate: order.date ? new Date(order.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    salePrice: Number(order.price?.amount || order.amount || 0),
    fees: Number(order.fee?.amount || order.service_fee?.amount || 0),
    shippingCost: Number(order.shipping_fee?.amount || order.postage_fee?.amount || 0),
    purchaseId: "",
    rawMarketplaceStatus: cleanString(order.status),
    rawUserStatus: cleanString(order.transaction_user_status),
    buyerName: cleanString(
      firstDefined(
        order.buyer?.username,
        order.buyer?.display_name,
        conversation?.opposite_user?.login,
        conversation?.opposite_user?.username,
        conversation?.opposite_user?.display_name,
        conversation?.opposite_user?.name,
        conversation?.buyer?.username,
        buyerProfile?.username,
        buyerProfile?.login,
        buyerProfile?.display_name,
        buyerProfile?.name,
        order.sale?.customer_name,
        order.sale?.customer?.username,
        order.sale?.customer?.display_name,
        transaction.user?.login,
        transaction.user?.username,
        transaction.user?.display_name,
        transaction.user?.name,
        transaction.buyer?.login,
        transaction.buyer?.username,
        transaction.buyer?.display_name,
        transaction.buyer?.name,
        order.buyer?.login,
        order.buyer?.name,
        order.transaction?.user?.username,
        order.transaction?.user?.login,
        order.transaction?.user?.display_name,
        order.transaction?.user?.name,
        order.user?.login,
        order.user?.username,
        order.user?.display_name,
        order.user?.name,
        order.member?.login,
        order.member?.username,
        order.member?.display_name,
        order.member?.name,
        order.counterparty?.login,
        order.counterparty?.username,
        order.counterparty?.display_name,
        order.counterparty?.name
      )
    ),
    imageUrl: firstDefined(
      transaction.item_photo?.full_size_url,
      transaction.item_photo?.url,
      order.item?.photo?.url,
      order.item?.photos?.[0]?.url,
      order.item?.photos?.[0]?.full_size_url,
      order.photo?.url,
      order.photo?.full_size_url,
      order.photos?.[0]?.url
    ),
    brand: cleanString(
      firstDefined(order.item?.brand_title, order.item?.brand, order.brand_title, order.brand)
    ),
    size: cleanString(
      firstDefined(order.item?.size_title, order.item?.size, order.size_title, order.size, deriveSizeFromTitle(title))
    ),
    invoiceUrl: firstDefined(order.invoice_url, order.receipt_url, order.order_invoice_url),
    itemId: itemId ? String(itemId) : "",
    transactionId: transactionId ? String(transactionId) : "",
    shipmentId: shipmentId ? String(shipmentId) : "",
    conversationId: conversationId ? String(conversationId) : "",
    itemUrl: firstDefined(transaction.item_url, conversation?.item_url),
    conversationUrl,
    relayAddress,
    relayName,
    relayCarrier,
    dropOffDeadline,
    shipment: {
      pdfUrl: shipmentPdf || "",
      printUrl: shipmentPrint || shipmentPdf || "",
      trackingNumber,
      status: shipmentStatus,
      relayAddress,
      relayName,
      carrier: relayCarrier,
      dropOffDeadline: dropOffDeadline || ""
    },
    source: "vinted"
  };
}

function mapVintedOrderToPurchase(order, conversation = null, sellerProfile = null) {
  const transaction = conversation?.transaction || {};
  const title = order.title || order.item?.title || order.order_item?.title || "Achat Vinted";
  const conversationId = firstDefined(order.conversation_id, order.conversation?.id, order.thread_id, order.message_thread_id);
  const transactionId = firstDefined(order.transaction_id, order.transaction?.id, transaction.id);
  const itemId = firstDefined(order.item_id, order.item?.id, order.order_item?.id, order.catalog_item_id, transaction.item_id);
  const trackingNumber = cleanString(
    firstDefined(
      order.shipment?.tracking_number,
      order.shipment?.tracking_code,
      order.shipment?.tracking_id,
      order.shipment?.trackingNumber,
      order.shipping_tracking_number,
      order.shipping_tracking_code,
      order.tracking_number,
      order.tracking_code,
      transaction.shipment?.tracking_number
    )
  );
  const trackingUrl = firstDefined(
    order.shipment?.tracking_url,
    order.tracking_url,
    transaction.shipment?.tracking_url
  );
  const shipmentId = firstDefined(order.shipment?.id, transaction.shipment?.id, order.shipment_id);
  const relayAddress = cleanString(
    firstDefined(
      order.pickup_point?.address,
      order.relay_point?.address,
      order.shipment?.relay_address,
      order.shipment?.pickup_point_address
    )
  );

  return {
    id: `purchase_vinted_${conversationId || itemId || Date.now()}`,
    productName: title,
    brand: cleanString(firstDefined(order.item?.brand_title, order.item?.brand, order.brand_title, order.brand)),
    size: cleanString(firstDefined(order.item?.size_title, order.item?.size, order.size_title, order.size)),
    imageUrl: firstDefined(
      transaction.item_photo?.full_size_url,
      transaction.item_photo?.url,
      order.item?.photo?.url,
      order.item?.photos?.[0]?.url,
      order.photo?.url,
      order.photos?.[0]?.url
    ),
    purchaseDate: order.date ? new Date(order.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    purchasePrice: Number(order.price?.amount || order.amount || 0),
    shippingFees: Number(order.shipping_fee?.amount || order.postage_fee?.amount || 0),
    serviceFees: Number(order.fee?.amount || order.service_fee?.amount || 0),
    status: order.transaction_user_status || order.status || "",
    trackingNumber,
    trackingUrl: trackingUrl || "",
    transactionId: transactionId ? String(transactionId) : "",
    shipmentId: shipmentId ? String(shipmentId) : "",
    conversationId: conversationId ? String(conversationId) : "",
    conversationUrl: buildConversationUrl(itemId, conversationId),
    sellerName: cleanString(
      firstDefined(
        conversation?.opposite_user?.login,
        conversation?.opposite_user?.username,
        conversation?.opposite_user?.display_name,
        conversation?.opposite_user?.name,
        sellerProfile?.username,
        sellerProfile?.login,
        sellerProfile?.display_name,
        sellerProfile?.name,
        order.seller?.username,
        order.seller?.login,
        order.seller?.display_name,
        order.seller?.name,
        order.user?.username,
        order.user?.login,
        order.user?.display_name,
        order.user?.name,
        order.member?.username,
        order.member?.login,
        order.member?.display_name,
        order.member?.name,
        order.counterparty?.username,
        order.counterparty?.login,
        order.counterparty?.display_name,
        order.counterparty?.name
      )
    ),
    relayAddress,
    autoValidationAt: firstDefined(
      order.auto_validation_at,
      order.validation_deadline,
      order.expected_validation_at,
      order.shipment?.auto_validation_at
    )
  };
}

function resolveCurrentUserId(config) {
  return String(config.userId || "").trim();
}

async function resolveCurrentMemberProfile(config) {
  const explicitProfile = extractProfileHint(config.dressingIdentifier);
  if (explicitProfile.userId || explicitProfile.memberId || explicitProfile.login) {
    return explicitProfile;
  }

  const cookieUserId = resolveCurrentUserId(config);
  const fallbackProfile = {
    accountId: cleanString(config.accountId),
    subjectId: cleanString(config.subjectId),
    userId: cookieUserId,
    memberId: cookieUserId,
    login: ""
  };

  const profileEndpoints = [
    "https://www.vinted.fr/api/v2/users/current",
    "https://www.vinted.fr/api/v2/users/me",
    "https://www.vinted.fr/api/v2/me",
    "https://www.vinted.fr/api/v2/member/current"
  ];

  for (const url of profileEndpoints) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: buildBrowserHeaders(config, {
          Referer: "https://www.vinted.fr/member/orders"
        }),
        cache: "no-store"
      });

      if (!response.ok) {
        continue;
      }

      const text = await response.text();
      const json = tryParseJson(text);
      const profile = extractCurrentMemberProfile(json);
      if (profile.userId || profile.memberId || profile.login) {
        return {
          accountId: profile.accountId || fallbackProfile.accountId,
          subjectId: profile.subjectId || fallbackProfile.subjectId,
          userId: profile.userId || fallbackProfile.userId,
          memberId: profile.memberId || fallbackProfile.memberId,
          login: profile.login || fallbackProfile.login
        };
      }
    } catch {
      // Keep trying other profile endpoints.
    }
  }

  return fallbackProfile;
}

function extractProfileItems(payload) {
  if (!payload || typeof payload !== "object") {
    return [];
  }

  const candidates = [
    payload.items,
    payload.catalog_items,
    payload.closet_items,
    payload.member_items,
    payload.results,
    payload.data,
    payload.payload?.items,
    payload.payload?.catalog_items,
    payload.payload?.results,
    payload.user?.items,
    payload.member?.items
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.length) {
      return filterUnsoldActiveItems(candidate);
    }
  }

  const nestedCollections = [
    payload.data?.items,
    payload.data?.catalog_items,
    payload.data?.results,
    payload.catalog?.items
  ];

  for (const collection of nestedCollections) {
    if (Array.isArray(collection) && collection.length) {
      return filterUnsoldActiveItems(collection);
    }
  }

  return [];
}

async function fetchVintedEditItemData(config, itemId) {
  const response = await fetch(`https://www.vinted.fr/items/${itemId}/edit`, {
    method: "GET",
    headers: buildBrowserHeaders(config, {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "same-origin",
      Referer: `https://www.vinted.fr/items/${itemId}`
    }),
    cache: "no-store"
  });

  const html = await response.text();
  if (!response.ok) {
    throw new Error(`Impossible d'ouvrir l'annonce Vinted pour le repost (${response.status}).`);
  }

  const itemEditModelRaw = extractEscapedJsonBlock(html, '\\"itemEditModel\\":', "{");
  const uploadPhotosStart = html.indexOf('\\"parcelModel\\":');
  const uploadPhotosRaw = extractEscapedJsonBlock(html, '\\"photos\\":', "[", uploadPhotosStart >= 0 ? uploadPhotosStart : 0);

  const itemEditModel = itemEditModelRaw ? decodeEscapedJsonBlock(itemEditModelRaw) : null;
  const uploadPhotos = uploadPhotosRaw ? decodeEscapedJsonBlock(uploadPhotosRaw) : [];

  if (!itemEditModel || !Array.isArray(uploadPhotos) || !uploadPhotos.length) {
    throw new Error("Le formulaire Vinted ne contient pas assez d'informations pour reconstruire l'annonce.");
  }

  return {
    itemEditModel,
    uploadPhotos
  };
}

function mapEditItemDataToCreatePayload(itemEditModel, uploadPhotos) {
  const normalizedDescription = cleanString(firstDefined(itemEditModel.description, ""));
  const safeDescription =
    normalizedDescription && !normalizedDescription.startsWith("$")
      ? normalizedDescription
      : cleanString(firstDefined(itemEditModel.title, "Article Vinted"));
  const normalizedItemAttributes = Array.isArray(itemEditModel.itemAttributes)
    ? itemEditModel.itemAttributes
        .map((attribute) => ({
          code: cleanString(attribute.code),
          ids: Array.isArray(attribute.ids) ? attribute.ids : []
        }))
        .filter((attribute) => attribute.code)
    : [];
  const conditionAttribute = normalizedItemAttributes.find((attribute) => attribute.code === "condition");

  const createItem = {
    currency: cleanString(firstDefined(itemEditModel.currency, "EUR")),
    title: cleanString(itemEditModel.title),
    description: safeDescription,
    brand_id: firstDefined(itemEditModel.brandId, itemEditModel.brand?.id, null),
    size_id: firstDefined(itemEditModel.sizeId, null),
    catalog_id: firstDefined(itemEditModel.catalogId, null),
    isbn: firstDefined(itemEditModel.isbn, null),
    is_unisex: Boolean(itemEditModel.isUnisex),
    price: Number(firstDefined(itemEditModel.price, 0)),
    package_size_id: firstDefined(itemEditModel.packageSizeId, null),
    shipment_prices: {
      domestic: firstDefined(itemEditModel.domesticShipmentPrice, null),
      international: firstDefined(itemEditModel.internationalShipmentPrice, null)
    },
    color_ids: Array.isArray(itemEditModel.colorIds) ? itemEditModel.colorIds : [],
    assigned_photos: uploadPhotos
      .map((photo) => ({
        id: firstDefined(photo.id, null),
        orientation: Number(firstDefined(photo.highResolution?.orientation, 0))
      }))
      .filter((photo) => photo.id),
    measurement_length: firstDefined(itemEditModel.measurementLength, null),
    measurement_width: firstDefined(itemEditModel.measurementWidth, null),
    item_attributes: normalizedItemAttributes,
    manufacturer: firstDefined(itemEditModel.manufacturer, null),
    manufacturer_labelling: firstDefined(itemEditModel.manufacturerLabel, null)
  };

  if (itemEditModel.statusId !== undefined && itemEditModel.statusId !== null && itemEditModel.statusId !== "") {
    createItem.status_id = itemEditModel.statusId;
  } else if (conditionAttribute?.ids?.length) {
    createItem.status_id = conditionAttribute.ids[0];
  }

  if (itemEditModel.videoGameRatingId !== undefined && itemEditModel.videoGameRatingId !== null && itemEditModel.videoGameRatingId !== "") {
    createItem.video_game_rating_id = itemEditModel.videoGameRatingId;
  }

  if (itemEditModel.model?.id) {
    createItem.model = itemEditModel.model;
  }

  return {
    item: createItem,
    feedback_id: null,
    push_up: false,
    parcel: null,
    upload_session_id: null
  };
}

function mapEditItemDataToUpdatePayload(itemId, itemEditModel, uploadPhotos) {
  const payload = mapEditItemDataToCreatePayload(itemEditModel, uploadPhotos);
  payload.item.id = firstDefined(itemEditModel?.id, itemId);
  return payload;
}

function applyInventoryOptimization(itemPayload, itemEditModel, { mode, percentage, amount, intensity, targetPrice }) {
  if (mode === "price") {
    const currentPrice = Number(firstDefined(itemPayload?.price, itemEditModel?.price, 0));
    const safePercentage = Number(percentage || 0);
    const safeAmount = Number(amount || 0);
    const safeTargetPrice = Number(targetPrice || 0);
    if (!currentPrice || (!safePercentage && !safeAmount && !safeTargetPrice)) {
      throw new Error("Impossible de recalculer le prix de cette annonce.");
    }

    const nextPrice = safeTargetPrice
      ? Math.max(1, roundToCurrency(safeTargetPrice))
      : safeAmount
        ? Math.max(1, roundToCurrency(currentPrice - safeAmount))
        : Math.max(1, roundToCurrency(currentPrice * (1 - safePercentage / 100)));
    itemPayload.price = nextPrice;

    return {
      mode,
      previousPrice: currentPrice,
      nextPrice,
      amountRemoved: safeAmount || roundToCurrency(currentPrice - nextPrice)
    };
  }

  if (mode === "description") {
    const nextDescription = buildOptimizedDescription(itemEditModel, Number(intensity || 0));
    itemPayload.description = nextDescription;

    return {
      mode,
      intensity: Number(intensity || 0),
      nextDescription
    };
  }

  throw new Error("Mode d'optimisation Vinted non pris en charge.");
}

function buildOptimizedDescription(itemEditModel, intensity = 5) {
  const title = cleanString(firstDefined(itemEditModel?.title, "Article Vinted"));
  const brand = cleanString(
    firstDefined(
      itemEditModel?.brandTitle,
      itemEditModel?.brand?.title,
      itemEditModel?.brand?.name,
      itemEditModel?.brandName
    )
  );
  const size = cleanString(
    firstDefined(itemEditModel?.sizeTitle, itemEditModel?.size?.title, itemEditModel?.sizeName, deriveSizeFromTitle(title))
  );
  const baseDescription =
    cleanString(firstDefined(itemEditModel?.description, "")) && !cleanString(firstDefined(itemEditModel?.description, "")).startsWith("$")
      ? cleanString(firstDefined(itemEditModel?.description, ""))
      : title;
  const normalizedDescriptionSource = String(baseDescription || "")
    .replace(/\\r/g, "")
    .replace(/\\n/g, "\n")
    .replace(/\\+/g, " ");
  const sourceLines = Array.from(
    new Set(
      normalizedDescriptionSource
        .split(/\r?\n+/)
        .map((line) => cleanString(line))
        .filter(Boolean)
    )
  );
  const comparableTitle = normalizeComparableText(title);
  const detailLines = sourceLines.filter((line) => {
    const normalizedLine = line.toLowerCase();
    const comparableLine = normalizeComparableText(line);
    return (
      comparableLine !== comparableTitle &&
      !comparableLine.includes(comparableTitle) &&
      !normalizedLine.startsWith("marque :") &&
      !normalizedLine.startsWith("taille :") &&
      !normalizedLine.startsWith("envoi soigne")
    );
  });
  const strongMode = Number(intensity || 0) >= 10;

  const optimizedLines = strongMode
    ? [
        title,
        ...detailLines.slice(0, 2),
        brand ? `Marque : ${brand}` : "",
        size ? `Taille : ${size}` : "",
        "Annonce mise a jour pour gagner en clarte.",
        "Envoi soigne et rapide via Vinted."
      ]
    : [
        title,
        ...detailLines.slice(0, 4),
        brand && !detailLines.some((line) => line.toLowerCase().includes(brand.toLowerCase())) ? `Marque : ${brand}` : "",
        size && !detailLines.some((line) => line.toLowerCase().includes(size.toLowerCase())) ? `Taille : ${size}` : ""
      ];

  const compactDescription = Array.from(new Set(optimizedLines.map((line) => cleanString(line)).filter(Boolean)))
    .join("\n")
    .slice(0, 1950)
    .trim();

  return compactDescription || title;
}

function mapVintedListingToInventoryItem(item) {
  const itemId = firstDefined(item.id, item.item_id, item.item_box?.item_id);
  const itemUrl = firstDefined(
    item.url,
    item.path ? `https://www.vinted.fr${item.path}` : "",
    itemId ? `https://www.vinted.fr/items/${itemId}` : ""
  );
  const verifiedListedAt = firstDefined(
    item.created_at_ts ? new Date(item.created_at_ts * 1000).toISOString().slice(0, 10) : "",
    item.created_at,
    item.uploaded_at,
    item.uploaded_date,
    item.published_at
  );
  const estimatedListedAt = firstDefined(
    item.photo?.high_resolution?.timestamp ? new Date(item.photo.high_resolution.timestamp * 1000).toISOString().slice(0, 10) : "",
    item.photos?.[0]?.high_resolution?.timestamp
      ? new Date(item.photos[0].high_resolution.timestamp * 1000).toISOString().slice(0, 10)
      : ""
  );

  return {
    id: `listing_${firstDefined(itemId, Date.now())}`,
    source: "vinted-listing",
    productName: firstDefined(item.title, item.name, "Article Vinted"),
    brand: cleanString(firstDefined(item.brand_title, item.brand, item.brand_name)),
    imageUrl: firstDefined(item.photo?.url, item.photos?.[0]?.url, item.photos?.[0]?.full_size_url, item.image_url),
    storageLocation: cleanString(firstDefined(item.storage_location, item.sku, item.bin_location, "Sans emplacement")),
    listedAt: verifiedListedAt || estimatedListedAt || new Date().toISOString().slice(0, 10),
    listedAtEstimated: estimatedListedAt || "",
    purchasePrice: Number(firstDefined(item.purchase_price, item.cost_of_goods, 0)),
    shippingFees: Number(firstDefined(item.purchase_shipping_fees, 0)),
    askingPrice: Number(firstDefined(item.price?.amount, item.price_numeric, item.price, 0)),
    quantity: 1,
    editUrl: itemId ? `https://www.vinted.fr/items/${itemId}/edit` : "",
    relistUrl: itemId ? `https://www.vinted.fr/items/${itemId}/edit` : "",
    itemId: itemId ? String(itemId) : "",
    itemUrl,
    offerUrl: firstDefined(item.offer_url, item.offers_url, itemUrl),
    likesCount: Number(firstDefined(item.favourite_count, item.favorite_count, item.likes_count, 0)),
    likesLast48h: Number(firstDefined(item.likes_last_48h, item.favourites_last_48h, item.favorite_count_48h, 0)),
    viewCount: Number(firstDefined(item.view_count, item.views_count, item.impressions_count, 0)),
    repostCount: Number(firstDefined(item.repost_count, item.relist_count, item.bump_count, item.bumps_count, 0)),
    offerCount: Number(firstDefined(item.offers_count, item.offer_count, item.received_offers_count, 0)),
    openOfferCount: Number(firstDefined(item.open_offers_count, item.pending_offers_count, item.active_offers_count, 0)),
    pendingOfferAgeHours: Number(firstDefined(item.pending_offer_age_hours, item.oldest_offer_age_hours, 0)),
    notes: cleanString(firstDefined(item.description, item.notes, ""))
  };
}

function extractCurrentMemberProfile(payload) {
  const user = payload?.user || payload?.member || payload?.data?.user || payload?.data?.member || payload?.data || {};

  return {
    accountId: cleanString(firstDefined(user.account_id, user.account?.id)),
    subjectId: cleanString(firstDefined(user.subject_id, user.sub)),
    userId: cleanString(firstDefined(user.id, user.user_id, user.member_id, user.account_id)),
    memberId: cleanString(firstDefined(user.member_id, user.id, user.user_id, user.account_id)),
    login: cleanString(firstDefined(user.login, user.username, user.slug, user.profile_url_name))
  };
}

function decodeJwtPayload(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length < 2) {
      return {};
    }

    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4 || 4)) % 4), "=");
    const json = Buffer.from(padded, "base64").toString("utf8");
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function extractProfileHint(rawValue) {
  const value = String(rawValue || "").trim();
  if (!value) {
    return { accountId: "", subjectId: "", userId: "", memberId: "", login: "" };
  }

  const numericMatch = value.match(/member\/items\/(\d+)|member\/(\d+)|(\d+)/i);
  const loginMatch = value.match(/@?([a-z0-9._-]{3,})$/i);
  const numericId = cleanString(firstDefined(numericMatch?.[1], numericMatch?.[2], numericMatch?.[3]));
  const login = value.includes("/") ? cleanString(loginMatch?.[1]) : numericId ? "" : cleanString(value.replace(/^@/, ""));

  return {
    accountId: "",
    subjectId: "",
    userId: numericId,
    memberId: numericId,
    login
  };
}

function filterUnsoldActiveItems(items) {
  return items.filter((item) => {
    const status = cleanString(
      firstDefined(item.status, item.item_status, item.state, item.lifecycle_state, item.item_state)
    ).toLowerCase();
    const visibility = cleanString(firstDefined(item.visibility, item.catalog_visibility)).toLowerCase();
    const isSold = Boolean(
      item.is_sold ||
        item.sold ||
        item.reserved_for_buyer ||
        status.includes("sold") ||
        status.includes("deleted") ||
        status.includes("hidden") ||
        status.includes("inactive") ||
        visibility === "hidden"
    );

    return !isSold;
  });
}

function extractShipmentAction(candidate, result) {
  if (!result?.ok) {
    return null;
  }

  const normalizedUrl = cleanString(result.url);
  const json = result.json;
  const text = String(result.text || "");

  if (candidate.key === "pickup-pdf" || candidate.key === "pdf-label") {
    if (result.contentType.includes("application/pdf")) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: normalizedUrl
      };
    }

    const remoteUrl = cleanString(
      firstDefined(
        json?.url,
        json?.pdf_url,
        json?.label_url,
        json?.shipment?.pdf_url,
        json?.shipment?.label_url
      )
    );
    if (remoteUrl) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: remoteUrl
      };
    }
  }

  if (candidate.key === "pickup-code") {
    const pickupUrl = cleanString(firstDefined(json?.url, json?.pdf_url, json?.pickup_url));
    if (pickupUrl) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: pickupUrl
      };
    }
  }

  if (candidate.key === "digital-label" || candidate.key === "shipment-label-url") {
    const labelUrl = cleanString(
      firstDefined(
        json?.url,
        json?.label_url,
        json?.digital_label?.url,
        json?.shipment?.label_url,
        json?.shipment?.pdf_url
      )
    );
    if (labelUrl) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: labelUrl
      };
    }
  }

  if (candidate.key === "journey-summary") {
    const trackingUrl = cleanString(
      firstDefined(
        json?.journey_summary?.current_carrier?.tracking_url,
        json?.journey_summary?.tracking_url,
        json?.current_carrier?.tracking_url,
        json?.tracking_url
      )
    );
    if (trackingUrl) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: trackingUrl,
        message: "Lien de suivi Vinted disponible."
      };
    }
  }

  if (candidate.key === "shipment-instructions" || candidate.key === "shipping-instructions") {
    const instructionsUrl = cleanString(
      firstDefined(
        json?.instructions_url,
        json?.url,
        json?.instruction?.url,
        json?.shipment_instructions?.url,
        json?.shipping_instructions?.url
      )
    );
    if (instructionsUrl) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: instructionsUrl
      };
    }
  }

  if (candidate.key === "shipment-details") {
    const detailsUrl = cleanString(
      firstDefined(
        json?.shipment?.label_url,
        json?.shipment?.pdf_url,
        json?.shipment?.tracking_url,
        json?.label_url,
        json?.tracking_url
      )
    );
    if (detailsUrl) {
      return {
        kind: candidate.key,
        label: candidate.label,
        url: detailsUrl
      };
    }
  }

  if (result.contentType.includes("text/html") && /tracking|relay|parcel|mondialrelay|chronopost/i.test(text)) {
    return {
      kind: candidate.key,
      label: candidate.label,
      url: normalizedUrl
    };
  }

  return null;
}

function extractItemsFromMemberHtml(html) {
  const normalizedHtml = String(html || "");
  if (!normalizedHtml) {
    return [];
  }

  const matches = normalizedHtml.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const rawScript of matches) {
    const jsonText = rawScript.replace(/^.*?>/s, "").replace(/<\/script>$/i, "").trim();
    const parsed = tryParseJson(jsonText);
    const possibleArray = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.itemListElement) ? parsed.itemListElement : [];
    const mapped = possibleArray
      .map((entry) => entry?.item || entry)
      .filter((entry) => entry && typeof entry === "object")
      .map((entry) => ({
        id: firstDefined(entry.productID, entry.sku, entry.id),
        title: firstDefined(entry.name, entry.title),
        price: firstDefined(
          entry.offers?.price ? { amount: entry.offers.price } : null,
          entry.price ? { amount: entry.price } : null
        ),
        photo: {
          url: Array.isArray(entry.image) ? entry.image[0] : entry.image
        },
        brand_title: cleanString(firstDefined(entry.brand?.name, entry.brand)),
        created_at: firstDefined(entry.releaseDate, entry.datePublished)
      }))
      .filter((entry) => entry.id || entry.title);

    if (mapped.length) {
      return mapped;
    }
  }

  const statePatterns = [
    /__NEXT_DATA__"\s*type="application\/json">([\s\S]*?)<\/script>/i,
    /window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});/i,
    /window\.__PRELOADED_STATE__\s*=\s*(\{[\s\S]*?\});/i
  ];

  for (const pattern of statePatterns) {
    const match = normalizedHtml.match(pattern);
    if (!match?.[1]) {
      continue;
    }

    const parsed = tryParseJson(match[1].trim());
    const items = extractProfileItems(parsed);
    if (items.length) {
      return items;
    }
  }

  return [];
}

function buildOrderIdentitySet(orders) {
  return new Set(
    orders.flatMap((order) => {
      const identities = [
        buildOrderIdentity(order?.conversation_id, order?.transaction_id),
        buildOrderIdentity(order?.conversation?.id, order?.transaction?.id)
      ].filter(Boolean);

      return identities;
    })
  );
}

function isOrderDuplicateOfSoldFeed(order, soldIdentitySet) {
  if (!soldIdentitySet.size) {
    return false;
  }

  const identities = [
    buildOrderIdentity(order?.conversation_id, order?.transaction_id),
    buildOrderIdentity(order?.conversation?.id, order?.transaction?.id)
  ].filter(Boolean);

  return identities.some((identity) => soldIdentitySet.has(identity));
}

function buildOrderIdentity(conversationId, transactionId) {
  if (!conversationId && !transactionId) {
    return "";
  }

  return `${conversationId || "no-conversation"}::${transactionId || "no-transaction"}`;
}

function extractEscapedJsonBlock(source, marker, openChar, searchStart = 0) {
  const text = String(source || "");
  const start = text.indexOf(marker, Math.max(0, searchStart));
  if (start === -1) {
    return "";
  }

  let index = start + marker.length;
  while (text[index] && /\s/.test(text[index])) {
    index += 1;
  }

  if (text[index] !== openChar) {
    return "";
  }

  const closeChar = openChar === "{" ? "}" : "]";
  const begin = index;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (; index < text.length; index += 1) {
    const character = text[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (character === "\\") {
      escaped = true;
      continue;
    }

    if (character === '"') {
      inString = !inString;
      continue;
    }

    if (inString) {
      continue;
    }

    if (character === openChar) {
      depth += 1;
      continue;
    }

    if (character === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return text.slice(begin, index + 1);
      }
    }
  }

  return "";
}

function extractValidationDetails(json) {
  if (!json || typeof json !== "object") {
    return "";
  }

  if (Array.isArray(json.errors)) {
    return json.errors
      .map((entry) => {
        if (!entry || typeof entry !== "object") {
          return String(entry || "");
        }

        return [entry.field, entry.value, entry.message, entry.code].filter(Boolean).join(": ");
      })
      .filter(Boolean)
      .join(" | ");
  }

  if (json.errors && typeof json.errors === "object") {
    return Object.entries(json.errors)
      .map(([field, value]) => `${field}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
      .join(" | ");
  }

  if (json.details && typeof json.details === "object") {
    return Object.entries(json.details)
      .map(([field, value]) => `${field}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
      .join(" | ");
  }

  return "";
}

function decodeEscapedJsonBlock(rawBlock) {
  const normalized = String(rawBlock || "")
    .replace(/\\"/g, '"')
    .replace(/"\$undefined"/g, "null");

  return tryParseJson(normalized);
}

function wait(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function buildConversationUrl(itemId, conversationId) {
  if (itemId) {
    return `https://www.vinted.fr/items/${itemId}/messages`;
  }

  if (conversationId) {
    return `https://www.vinted.fr/inbox/${conversationId}`;
  }

  return "";
}

function cleanString(value) {
  return value ? String(value).trim() : "";
}

function roundToCurrency(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function normalizeComparableText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\\+/g, " ")
    .replace(/[^a-zA-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function deriveSizeFromTitle(title) {
  const normalized = String(title || "");
  const sizeMatch =
    normalized.match(/taille\s*([a-z0-9.,/-]+)/i) ||
    normalized.match(/\b(XXS|XS|S|M|L|XL|XXL|3XL|W\d{2}|L\d{2}|[3-4]\d(?:[.,]\d)?)\b/i);
  return sizeMatch?.[1] || "";
}
