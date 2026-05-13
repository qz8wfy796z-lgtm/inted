const PENDING_TASK_KEY = "pendingVintedRepostTask";
const DASHBOARD_BRIDGE_KEY = "vintedDashboardBridgeConfig";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") {
    return false;
  }

  if (message.type === "vinted-bridge.register-dashboard") {
    registerDashboardBridge(message.dashboardOrigin, message.bridgeKey, sender?.tab?.id || null)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "Impossible d'enregistrer le dashboard."
        })
      );
    return true;
  }

  if (message.type === "vinted-bridge.push-session") {
    pushVintedSessionToDashboard(message.sessionPayload)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "Impossible de synchroniser la session Vinted vers le dashboard."
        })
      );
    return true;
  }

  if (message.type === "vinted-repost.start") {
    handleStartTask(message.task, sender?.tab?.id || null)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "Impossible de demarrer le repost Vinted."
        })
      );
    return true;
  }

  if (message.type === "vinted-repost.get-pending") {
    chrome.storage.local.get(PENDING_TASK_KEY, (result) => {
      sendResponse({
        ok: true,
        task: result[PENDING_TASK_KEY] || null
      });
    });
    return true;
  }

  if (message.type === "vinted-repost.finish") {
    chrome.storage.local.remove(PENDING_TASK_KEY, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === "vinted-repost.progress") {
    relayProgressToDashboard(message.payload)
      .then(() => sendResponse({ ok: true }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "Impossible de relayer l'etat du repost."
        })
      );
    return true;
  }

  if (message.type === "vinted-repost.fetch-task") {
    fetchLaunchTask(message.token, message.dashboardOrigin)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "Impossible de recuperer la tache de repost."
        })
      );
    return true;
  }

  return false;
});

async function registerDashboardBridge(dashboardOrigin, bridgeKey, dashboardTabId) {
  const normalizedOrigin = normalizeDashboardOrigin(dashboardOrigin);
  const normalizedBridgeKey = String(bridgeKey || "").trim();

  if (!normalizedOrigin) {
    throw new Error("Origine du dashboard non autorisee.");
  }

  if (!normalizedBridgeKey) {
    throw new Error("Cle de bridge dashboard manquante.");
  }

  await chrome.storage.local.set({
    [DASHBOARD_BRIDGE_KEY]: {
      dashboardOrigin: normalizedOrigin,
      bridgeKey: normalizedBridgeKey,
      dashboardTabId: dashboardTabId || null,
      updatedAt: new Date().toISOString()
    }
  });

  return {
    dashboardOrigin: normalizedOrigin
  };
}

async function pushVintedSessionToDashboard(sessionPayload) {
  const result = await chrome.storage.local.get(DASHBOARD_BRIDGE_KEY);
  const bridge = result[DASHBOARD_BRIDGE_KEY];

  if (!bridge?.dashboardOrigin || !bridge?.bridgeKey) {
    throw new Error("Aucun dashboard n'est relie a l'extension pour le moment.");
  }

  const cookieHeader = await buildVintedCookieHeader();
  const cookieMap = parseCookieHeader(cookieHeader);
  const accessToken = cleanString(
    firstDefined(sessionPayload?.accessToken, cookieMap.access_token_web)
  );
  const refreshToken = cleanString(
    firstDefined(sessionPayload?.refreshToken, cookieMap.refresh_token_web)
  );
  const csrfToken = cleanString(
    firstDefined(sessionPayload?.csrfToken, sessionPayload?.csrf, cookieMap.csrf_web_token)
  );
  const userId = cleanString(
    firstDefined(sessionPayload?.userId, cookieMap.v_uid, decodeJwtPayload(accessToken).account_id, decodeJwtPayload(refreshToken).account_id)
  );
  const sessionId = cleanString(firstDefined(sessionPayload?.sessionId, cookieMap._vinted_fr_session));

  const response = await fetch(`${bridge.dashboardOrigin}/api/extension/vinted-connect`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      bridgeKey: bridge.bridgeKey,
      dashboardOrigin: bridge.dashboardOrigin,
      accessToken,
      refreshToken,
      csrfToken,
      cookie: cookieHeader,
      sessionId,
      userId
    })
  });

  const payload = await response.json().catch(() => ({}));

  await relayBridgeStatusToDashboard(bridge, {
    status: response.ok && payload?.ok ? "success" : "error",
    message:
      response.ok && payload?.ok
        ? payload?.message || "Connexion Vinted etablie avec succes."
        : payload?.error || "La connexion Vinted au dashboard a echoue.",
    settings: payload?.settings || null,
    importedSales: Number(payload?.importedSales || 0),
    inventoryCount: Number(payload?.inventoryCount || 0)
  });

  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || "La connexion Vinted au dashboard a echoue.");
  }

  return payload;
}

async function handleStartTask(task, dashboardTabId) {
  if (!task?.itemId || !task?.editUrl) {
    throw new Error("Tache de repost incomplete.");
  }

  const pendingTask = {
    ...task,
    dashboardTabId,
    startedAt: new Date().toISOString()
  };

  await chrome.storage.local.set({ [PENDING_TASK_KEY]: pendingTask });

  const [existingTab] = await chrome.tabs.query({
    url: "https://www.vinted.fr/*"
  });

  if (existingTab?.id) {
    await chrome.tabs.update(existingTab.id, {
      active: false,
      url: pendingTask.editUrl
    });
    return { tabId: existingTab.id };
  }

  const createdTab = await chrome.tabs.create({
    url: pendingTask.editUrl,
    active: false
  });

  return { tabId: createdTab.id };
}

async function relayProgressToDashboard(payload) {
  const result = await chrome.storage.local.get(PENDING_TASK_KEY);
  const task = result[PENDING_TASK_KEY];
  const dashboardTabId = task?.dashboardTabId;
  const dashboardOrigin = task?.dashboardOrigin;

  if (dashboardOrigin) {
    await persistProgressToDashboard(dashboardOrigin, payload);
  }

  if (!dashboardTabId) {
    return;
  }

  await chrome.tabs.sendMessage(dashboardTabId, {
    type: "vinted-repost.dashboard-status",
    payload
  });
}

async function relayBridgeStatusToDashboard(bridge, payload) {
  if (!bridge?.dashboardOrigin) {
    return;
  }

  if (bridge.dashboardTabId) {
    try {
      await chrome.tabs.sendMessage(bridge.dashboardTabId, {
        type: "vinted-bridge.dashboard-status",
        payload
      });
      return;
    } catch {
      // Fall back to URL query if the original tab id changed.
    }
  }

  const tabs = await chrome.tabs.query({
    url: `${bridge.dashboardOrigin}/*`
  });

  if (!tabs.length) {
    return;
  }

  await Promise.allSettled(
    tabs.map((tab) =>
      chrome.tabs.sendMessage(tab.id, {
        type: "vinted-bridge.dashboard-status",
        payload
      })
    )
  );
}

async function fetchLaunchTask(token, dashboardOrigin) {
  if (!token || !dashboardOrigin) {
    throw new Error("Informations de lancement du repost manquantes.");
  }

  const response = await fetch(
    `${dashboardOrigin}/api/repost-task?token=${encodeURIComponent(String(token).trim())}`
  );
  const payload = await response.json().catch(() => ({}));

  if (!response.ok || !payload?.task) {
    throw new Error(payload?.error || "Impossible de recuperer la tache de repost.");
  }

  await chrome.storage.local.set({
    [PENDING_TASK_KEY]: {
      ...payload.task,
      dashboardOrigin,
      dashboardTabId: null,
      startedAt: new Date().toISOString()
    }
  });

  return {
    task: payload.task
  };
}

async function persistProgressToDashboard(dashboardOrigin, payload) {
  try {
    await fetch(`${dashboardOrigin}/api/repost-log`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        updatedAt: new Date().toISOString(),
        source: "vinted-repost-extension",
        type: "repost-status",
        ...(payload || {})
      })
    });
  } catch {
    // Ignore local dashboard logging failures.
  }
}

async function buildVintedCookieHeader() {
  const cookies = await chrome.cookies.getAll({
    domain: "vinted.fr"
  });

  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

function normalizeDashboardOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    const isAllowedHost = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (!isAllowedHost || !/^https?:$/.test(url.protocol)) {
      return "";
    }
    return `${url.protocol}//${url.host}`;
  } catch {
    return "";
  }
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

function decodeJwtPayload(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length < 2) {
      return {};
    }

    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4 || 4)) % 4), "=");
    return JSON.parse(atob(padded));
  } catch {
    return {};
  }
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function cleanString(value) {
  return value ? String(value).trim() : "";
}
