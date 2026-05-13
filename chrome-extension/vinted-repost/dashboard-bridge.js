(function dashboardBridge() {
  const PAGE_SOURCE = "vinted-dashboard-page";
  const EXTENSION_SOURCE = "vinted-repost-extension";
  document.documentElement.dataset.vintedRepostBridge = "ready";

  notifyPage({
    type: "bridge-ready"
  });

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== window.location.origin) {
      return;
    }

    const payload = event.data;
    if (!payload || payload.source !== PAGE_SOURCE) {
      return;
    }

    if (payload.type === "register-dashboard-bridge") {
      const registrationResult = await sendRuntimeMessage({
        type: "vinted-bridge.register-dashboard",
        dashboardOrigin: window.location.origin,
        bridgeKey: String(payload.bridgeKey || "").trim()
      });

      notifyPage({
        type: "bridge-registration",
        ok: Boolean(registrationResult?.ok),
        message: registrationResult?.ok
          ? "Dashboard relie a l'extension Vinted."
          : registrationResult?.error || "Impossible de relier le dashboard a l'extension."
      });
      return;
    }

    if (payload.type !== "start-repost") {
      return;
    }

    const itemId = String(payload.itemId || "").trim();
    if (!itemId) {
      notifyPage({
        type: "repost-status",
        status: "error",
        itemId,
        message: "Aucun article Vinted n'a ete fourni pour le repost."
      });
      return;
    }

    try {
      notifyPage({
        type: "repost-status",
        status: "preparing",
        itemId,
        message: "Preparation du repost en cours..."
      });

      const response = await fetch(`${window.location.origin}/api/inventory/${encodeURIComponent(itemId)}/repost`, {
        credentials: "include"
      });
      const result = await response.json();

      if (!response.ok || !result?.task) {
        throw new Error(result?.error || "Le dashboard n'a pas pu preparer le repost.");
      }

      const extensionResult = await sendRuntimeMessage({
        type: "vinted-repost.start",
        task: result.task
      });

      if (!extensionResult?.ok) {
        throw new Error(extensionResult?.error || "Impossible d'ouvrir Vinted pour le repost.");
      }

      notifyPage({
        type: "repost-status",
        status: "opened",
        itemId,
        message: "Vinted est ouvert. L'extension lance le repost..."
      });
    } catch (error) {
      notifyPage({
        type: "repost-status",
        status: "error",
        itemId,
        message: error?.message || "Le repost Vinted a echoue."
      });
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== "vinted-repost.dashboard-status") {
      if (message?.type === "vinted-bridge.dashboard-status") {
        notifyPage({
          type: "vinted-bridge-sync",
          ...(message.payload || {})
        });
      }
      return;
    }

    notifyPage({
      type: "repost-status",
      ...(message.payload || {})
    });
  });

  function notifyPage(message) {
    window.postMessage(
      {
        source: EXTENSION_SOURCE,
        ...message
      },
      window.location.origin
    );
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            error: chrome.runtime.lastError.message
          });
          return;
        }

        resolve(response || { ok: false, error: "Aucune reponse de l'extension." });
      });
    });
  }
})();
