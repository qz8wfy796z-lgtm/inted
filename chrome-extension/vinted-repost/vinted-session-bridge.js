(function vintedSessionBridge() {
  if (!location.hostname.endsWith("vinted.fr")) {
    return;
  }

  const BUTTON_ID = "codex-vinted-dashboard-sync";
  const STYLE_ID = "codex-vinted-dashboard-sync-style";
  let syncPending = false;

  injectStyles();
  mountButton();

  function mountButton() {
    if (document.getElementById(BUTTON_ID)) {
      return;
    }

    const button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.className = "codex-vinted-sync-button";
    button.innerHTML = `
      <span class="codex-vinted-sync-icon">🔗</span>
      <span class="codex-vinted-sync-label">Synchroniser avec mon Dashboard</span>
    `;
    button.addEventListener("click", handleSyncClick);

    document.body.appendChild(button);
  }

  async function handleSyncClick() {
    if (syncPending) {
      return;
    }

    syncPending = true;
    setButtonState("Synchronisation...", true);

    try {
      const sessionPayload = extractCurrentSession();
      const result = await sendRuntimeMessage({
        type: "vinted-bridge.push-session",
        sessionPayload
      });

      if (!result?.ok) {
        throw new Error(result?.error || "La synchronisation du dashboard a echoue.");
      }

      setButtonState("Dashboard connecte", false);
      window.setTimeout(() => {
        setButtonState("Synchroniser avec mon Dashboard", false);
      }, 2600);
    } catch (error) {
      setButtonState("Sync impossible", false, true);
      window.setTimeout(() => {
        setButtonState("Synchroniser avec mon Dashboard", false);
      }, 2600);
      alert(error?.message || "Impossible de synchroniser la session Vinted avec le dashboard.");
    } finally {
      syncPending = false;
    }
  }

  function extractCurrentSession() {
    const storageEntries = readStorageEntries(window.localStorage)
      .concat(readStorageEntries(window.sessionStorage));
    const metaCsrf =
      document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") ||
      document.querySelector('meta[name="x-csrf-token"]')?.getAttribute("content") ||
      "";
    const accessToken = pickTokenFromEntries(storageEntries, ["access", "token"]);
    const refreshToken = pickTokenFromEntries(storageEntries, ["refresh", "token"]);
    const csrfToken =
      pickValueFromEntries(storageEntries, ["csrf"]) ||
      pickValueFromEntries(storageEntries, ["xsrf"]) ||
      metaCsrf;
    const userId = pickValueFromEntries(storageEntries, ["user", "id"]) || pickValueFromEntries(storageEntries, ["member", "id"]);
    const sessionId = document.cookie
      .split(";")
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith("_vinted_fr_session="))
      ?.split("=")
      ?.slice(1)
      ?.join("=") || "";

    return {
      accessToken,
      refreshToken,
      csrfToken,
      userId,
      sessionId
    };
  }

  function readStorageEntries(storage) {
    try {
      return Object.keys(storage || {}).map((key) => ({
        key,
        value: String(storage.getItem(key) || "")
      }));
    } catch {
      return [];
    }
  }

  function pickTokenFromEntries(entries, requiredFragments) {
    const byKey = entries.find((entry) => includesAll(entry.key, requiredFragments) && looksLikeJwt(entry.value));
    if (byKey) {
      return byKey.value.trim();
    }

    const byValue = entries.find((entry) => looksLikeJwt(entry.value));
    return byValue?.value?.trim() || "";
  }

  function pickValueFromEntries(entries, requiredFragments) {
    const match = entries.find((entry) => includesAll(entry.key, requiredFragments) && entry.value.trim());
    return match?.value?.trim() || "";
  }

  function includesAll(value, fragments) {
    const normalized = String(value || "").toLowerCase();
    return fragments.every((fragment) => normalized.includes(String(fragment).toLowerCase()));
  }

  function looksLikeJwt(value) {
    return /^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(String(value || "").trim());
  }

  function setButtonState(label, isBusy, isError = false) {
    const button = document.getElementById(BUTTON_ID);
    if (!button) {
      return;
    }

    button.disabled = Boolean(isBusy);
    button.dataset.busy = isBusy ? "true" : "false";
    button.dataset.error = isError ? "true" : "false";
    const labelNode = button.querySelector(".codex-vinted-sync-label");
    if (labelNode) {
      labelNode.textContent = label;
    }
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .codex-vinted-sync-button {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483647;
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 12px 18px;
        border-radius: 999px;
        border: 1px solid #007BFF;
        background: #000000;
        color: #ffffff;
        box-shadow: 0 0 0 1px rgba(0, 123, 255, 0.25), 0 12px 30px rgba(0, 0, 0, 0.35);
        font: 600 13px/1.2 Inter, Roboto, Arial, sans-serif;
        cursor: pointer;
        transition: transform 140ms ease, box-shadow 140ms ease, opacity 140ms ease;
      }

      .codex-vinted-sync-button:hover {
        transform: translateY(-1px);
        box-shadow: 0 0 0 1px rgba(0, 123, 255, 0.38), 0 18px 36px rgba(0, 123, 255, 0.18);
      }

      .codex-vinted-sync-button[data-busy="true"] {
        opacity: 0.8;
        cursor: wait;
      }

      .codex-vinted-sync-button[data-error="true"] {
        border-color: #5fa2ff;
        box-shadow: 0 0 0 1px rgba(95, 162, 255, 0.4), 0 18px 36px rgba(95, 162, 255, 0.22);
      }

      .codex-vinted-sync-icon {
        font-size: 15px;
      }
    `;

    document.documentElement.appendChild(style);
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
