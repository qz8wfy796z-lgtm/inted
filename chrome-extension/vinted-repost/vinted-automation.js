(function vintedAutomation() {
  let currentTask = null;
  let isRunning = false;
  document.documentElement.dataset.vintedRepostAutomation = "ready";

  bootFromLaunchToken();

  chrome.runtime.sendMessage({ type: "vinted-repost.get-pending" }, (response) => {
    if (chrome.runtime.lastError || !response?.ok || !response.task) {
      return;
    }

    maybeRunTask(response.task);
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes.pendingVintedRepostTask?.newValue) {
      return;
    }

    maybeRunTask(changes.pendingVintedRepostTask.newValue);
  });

  async function maybeRunTask(task) {
    const normalizedItemId = String(task?.itemId || "").trim();
    if (!normalizedItemId || isRunning) {
      return;
    }

    if (!location.pathname.includes(`/items/${normalizedItemId}/edit`)) {
      return;
    }

    currentTask = task;
    isRunning = true;
    document.documentElement.dataset.vintedRepostAutomation = "running";

    notifyDashboard({
      status: "running",
      itemId: normalizedItemId,
      message: "Le repost Vinted est en cours dans l'onglet actif."
    });
    persistLocalLog({
      itemId: normalizedItemId,
      status: "running",
      message: "Le repost Vinted est en cours dans l'onglet actif."
    });

    runRepostTask(task);
  }

  async function bootFromLaunchToken() {
    const currentUrl = new URL(window.location.href);
    const token = currentUrl.searchParams.get("codex_repost_token");
    const dashboardOrigin = currentUrl.searchParams.get("codex_dashboard_origin") || "";

    if (!token || !dashboardOrigin) {
      return;
    }

    try {
      const payload = await sendRuntimeMessage({
        type: "vinted-repost.fetch-task",
        token,
        dashboardOrigin
      });

      if (!payload?.ok || !payload?.task) {
        throw new Error(payload?.error || "Impossible de recuperer la tache de repost.");
      }

      maybeRunTask(payload.task);
    } catch (error) {
      notifyDashboard({
        status: "error",
        itemId: "",
        message: error?.message || "Impossible d'initialiser le repost Vinted."
      });
    }
  }

  async function runRepostTask(task) {
    try {
      notifyDashboard({
        status: "preparing",
        itemId: task.itemId,
        message: "Preparation de l'annonce pour le repost..."
      });
      const preparedTask = await prepareTaskForCreation(task);

      notifyDashboard({
        status: "creating",
        itemId: task.itemId,
        message: "Creation de la nouvelle annonce Vinted..."
      });

      const createAttempt = await runVintedRequestWithTimeout({
        path: preparedTask.createPath,
        method: "POST",
        body: JSON.stringify(preparedTask.createPayload),
        csrfToken: task.auth.csrfToken,
        accessToken: task.auth.accessToken,
        isCreate: true,
        timeoutMs: 120000
      });
      const createResponse = createAttempt.response;
      const createParsed = createAttempt.parsed;

      if (!createResponse.ok) {
        throw new Error(toErrorMessage("Creation de l'annonce impossible", createResponse, createParsed));
      }

      notifyDashboard({
        status: "deleting",
        itemId: task.itemId,
        message: "Nouvelle annonce creee. Suppression de l'ancienne..."
      });

      const deleteAttempt = await runVintedRequestWithTimeout({
        path: task.deletePath,
        method: "POST",
        csrfToken: task.auth.csrfToken,
        accessToken: task.auth.accessToken,
        timeoutMs: 60000
      });
      const deleteResponse = deleteAttempt.response;
      const deleteParsed = deleteAttempt.parsed;

      if (!deleteResponse.ok) {
        throw new Error(
          toErrorMessage("Nouvelle annonce creee mais suppression de l'ancienne impossible", deleteResponse, deleteParsed)
        );
      }

      document.documentElement.dataset.vintedRepostAutomation = "success";
      notifyDashboard({
        status: "success",
        itemId: task.itemId,
        message: "Repost Vinted termine avec succes."
      });
    } catch (error) {
      document.documentElement.dataset.vintedRepostAutomation = "error";
      notifyDashboard({
        status: "error",
        itemId: task.itemId,
        message: error?.message || "Le repost Vinted a echoue."
      });
    } finally {
      chrome.runtime.sendMessage({ type: "vinted-repost.finish" });
      isRunning = false;
      currentTask = null;
    }
  }

  function notifyDashboard(payload) {
    chrome.runtime.sendMessage({
      type: "vinted-repost.progress",
      payload
    });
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

  async function parseJsonSafe(response) {
    const text = await response.text();
    try {
      return {
        text,
        json: JSON.parse(text)
      };
    } catch {
      return {
        text,
        json: null
      };
    }
  }

  function toErrorMessage(label, response, parsed) {
    const details = extractValidationDetails(parsed?.json);
    if (parsed?.json?.message) {
      return `${label}: ${parsed.json.message}${details ? ` (${details})` : ""}`;
    }
    if (parsed?.json?.error) return `${label}: ${parsed.json.error}`;
    if (parsed?.json?.url) return `${label}: protection Vinted active (${response.status}).`;
    const snippet = cleanSnippet(parsed?.text);
    return `${label}: HTTP ${response.status}${snippet ? ` - ${snippet}` : ""}`;
  }

  async function runVintedRequest({ path, method, body, csrfToken, accessToken, isCreate = false }) {
    const strategies = [
      buildHeaders({ csrfToken, accessToken, includeAuth: true, isCreate }),
      buildHeaders({ csrfToken, accessToken, includeAuth: false, isCreate })
    ];

    let lastAttempt = null;

    for (const headers of strategies) {
      const response = await fetch(path, {
        method,
        credentials: "include",
        headers,
        body
      });
      const parsed = await parseJsonSafe(response);

      lastAttempt = {
        response,
        parsed
      };

      if (response.ok) {
        return lastAttempt;
      }

      if (!shouldRetryWithoutAuth(response, parsed, headers)) {
        return lastAttempt;
      }
    }

    return lastAttempt;
  }

  async function runVintedRequestWithTimeout({
    path,
    method,
    body,
    csrfToken,
    accessToken,
    isCreate = false,
    timeoutMs = 60000
  }) {
    return withTimeout(
      runVintedRequest({ path, method, body, csrfToken, accessToken, isCreate }),
      timeoutMs,
      `Temps depasse sur ${method} ${path}`
    );
  }

  function buildHeaders({ csrfToken, accessToken, includeAuth, isCreate }) {
    const normalizedCsrfToken = normalizeCsrfToken(csrfToken);
    const headers = {
      Accept: "application/json, text/plain, */*",
      "X-Requested-With": "XMLHttpRequest",
      "x-csrf-token": normalizedCsrfToken
    };

    if (isCreate) {
      headers["Content-Type"] = "application/json";
      headers["X-Upload-Form"] = "true";
      headers["X-Enable-Dynamic-Attribute-Condition"] = "true";
      headers["X-Enable-Dynamic-Attribute-Video-Game-Rating"] = "true";
    }

    if (includeAuth && accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    return headers;
  }

  function shouldRetryWithoutAuth(response, parsed, headers) {
    if (!headers.Authorization) {
      return false;
    }

    if (response.status === 401 || response.status === 403) {
      return true;
    }

    const text = String(parsed?.json?.message || parsed?.json?.error || parsed?.text || "").toLowerCase();
    return text.includes("acc") && text.includes("refus");
  }

  function cleanSnippet(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
  }

  function normalizeCsrfToken(value) {
    return String(value || "")
      .trim()
      .split(/\s+/)[0];
  }

  async function prepareTaskForCreation(task) {
    const photoSources = Array.isArray(task.photoSources) ? task.photoSources.filter((photo) => photo?.url) : [];
    if (!photoSources.length) {
      return task;
    }

    const tempUuid = crypto.randomUUID();
    const uploadedPhotos = [];

    for (let index = 0; index < photoSources.length; index += 1) {
      const source = photoSources[index];
      notifyDashboard({
        status: "uploading-photos",
        itemId: task.itemId,
        message: `Reupload des photos Vinted (${index + 1}/${photoSources.length})...`
      });

      const uploadedPhoto = await withTimeout(
        uploadPhotoSource(source, tempUuid, index, task.auth),
        90000,
        `Temps depasse pendant le reupload photo ${index + 1}/${photoSources.length}`
      );
      uploadedPhotos.push({
        id: uploadedPhoto.id,
        orientation: Number(source.orientation || uploadedPhoto.high_resolution?.orientation || 0)
      });
    }

    return {
      ...task,
      createPayload: {
        ...task.createPayload,
        item: {
          ...(task.createPayload?.item || {}),
          temp_uuid: tempUuid,
          assigned_photos: uploadedPhotos
        },
        upload_session_id: tempUuid
      }
    };
  }

  async function uploadPhotoSource(source, tempUuid, index, auth) {
    const imageResponse = await withTimeout(
      fetch(source.url, {
        credentials: "omit"
      }),
      45000,
      `Temps depasse pendant le telechargement photo ${index + 1}`
    );

    if (!imageResponse.ok) {
      throw new Error(`Telechargement photo impossible: HTTP ${imageResponse.status}`);
    }

    const imageBlob = await imageResponse.blob();
    const extension = guessImageExtension(imageBlob.type, source.url);
    const fileName = `repost-${tempUuid}-${index + 1}.${extension}`;
    const formData = new FormData();
    formData.append("photo[type]", "item");
    formData.append("photo[temp_uuid]", tempUuid);
    formData.append("photo[file]", imageBlob, fileName);

    const attempt = await runVintedRequestWithTimeout({
      path: "/api/v2/photos",
      method: "POST",
      body: formData,
      csrfToken: auth.csrfToken,
      accessToken: auth.accessToken,
      timeoutMs: 60000
    });

    if (!attempt.response.ok || !attempt.parsed?.json?.id) {
      throw new Error(toErrorMessage("Reupload photo impossible", attempt.response, attempt.parsed));
    }

    return attempt.parsed.json;
  }

  function guessImageExtension(mimeType, url) {
    const normalizedMimeType = String(mimeType || "").toLowerCase();
    if (normalizedMimeType.includes("png")) return "png";
    if (normalizedMimeType.includes("webp")) return "webp";
    if (normalizedMimeType.includes("jpeg") || normalizedMimeType.includes("jpg")) return "jpg";

    const match = String(url || "").match(/\.([a-z0-9]{3,4})(?:\?|$)/i);
    return match ? match[1].toLowerCase() : "jpg";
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

          return [entry.field, entry.message, entry.code].filter(Boolean).join(": ");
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

  function withTimeout(promise, timeoutMs, message) {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error(message));
      }, timeoutMs);

      Promise.resolve(promise)
        .then((value) => {
          window.clearTimeout(timer);
          resolve(value);
        })
        .catch((error) => {
          window.clearTimeout(timer);
          reject(error);
        });
    });
  }
})();
