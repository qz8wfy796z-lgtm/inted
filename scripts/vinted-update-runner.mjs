import fs from "node:fs";
import { request } from "playwright-core";

const [, , taskFilePath, databaseFilePath] = process.argv;

if (!taskFilePath || !databaseFilePath) {
  console.error(JSON.stringify({ ok: false, error: "Arguments de mise a jour manquants." }));
  process.exit(1);
}

try {
  const task = JSON.parse(fs.readFileSync(taskFilePath, "utf8"));
  const db = JSON.parse(fs.readFileSync(databaseFilePath, "utf8"));
  const settings = db.settings || {};
  const apiContext = await request.newContext({
    baseURL: "https://www.vinted.fr",
    storageState: {
      cookies: buildPlaywrightCookiesFromCookieHeader(settings.vintedCookie || ""),
      origins: []
    },
    extraHTTPHeaders: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7",
      Authorization: `Bearer ${task.auth.accessToken}`,
      "x-csrf-token": String(task.auth.csrfToken || "").trim().split(/\s+/)[0],
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://www.vinted.fr",
      Referer: task.editUrl
    }
  });

  try {
    const { response, text, json } = await retryUpdateRequest(() =>
      apiContext.put(task.updatePath, {
        data: task.updatePayload,
        headers: {
          "X-Upload-Form": "true",
          "X-Enable-Dynamic-Attribute-Condition": "true",
          "X-Enable-Dynamic-Attribute-Video-Game-Rating": "true"
        }
      })
    );

    if (!response.ok() || !(json?.item?.id || json?.id || json?.item)) {
      throw new Error(toVintedValidationError("Mise a jour de l'annonce impossible", response.status(), json, text));
    }

    console.log(
      JSON.stringify({
        ok: true,
        itemId: String(json?.item?.id || json?.id || task.itemId),
        mode: task.optimization?.mode || "",
        updatedPrice: Number(task.updatePayload?.item?.price || 0),
        updatedDescription: String(task.updatePayload?.item?.description || ""),
        message:
          task.optimization?.mode === "description"
            ? "Description Vinted optimisee avec succes."
            : "Prix Vinted mis a jour avec succes."
      })
    );
  } finally {
    await apiContext.dispose();
  }
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      error: error?.message || "La mise a jour Vinted a echoue."
    })
  );
  process.exit(1);
}

function parseCookieHeader(cookieHeader) {
  return String(cookieHeader || "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const index = part.indexOf("=");
      return [part.slice(0, index), part.slice(index + 1)];
    });
}

function buildPlaywrightCookiesFromCookieHeader(cookieHeader) {
  return parseCookieHeader(cookieHeader).map(([name, value]) => ({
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

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function retryUpdateRequest(factory) {
  return retryWithBackoff(
    async () => {
      const response = await factory();
      const text = await response.text();
      const json = tryParseJson(text);
      return { response, text, json };
    },
    {
      retries: 3,
      delayMs: 8000,
      factor: 1.6,
      shouldRetry: (result, error) => {
        if (error) return true;
        return isTemporaryUpdateRejection(result?.response?.status(), result?.text, result?.json);
      }
    }
  );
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

  return "";
}

function toVintedValidationError(label, status, json, rawText) {
  const details = extractValidationDetails(json);
  if (json?.message) {
    return `${label}: ${json.message}${details ? ` (${details})` : ""}`;
  }

  const snippet = String(rawText || "").replace(/\s+/g, " ").trim().slice(0, 180);
  return `${label}: HTTP ${status}${snippet ? ` - ${snippet}` : ""}`;
}

function isTemporaryUpdateRejection(status, rawText, json) {
  const message = String(json?.message || json?.error || rawText || "").toLowerCase();
  return status === 403 && message.includes("accès refusé");
}

async function retryWithBackoff(factory, { retries = 3, delayMs = 1000, factor = 2, shouldRetry = () => false } = {}) {
  let attempt = 0;
  let currentDelay = delayMs;
  let lastError;

  while (attempt <= retries) {
    try {
      const result = await factory();
      if (attempt < retries && shouldRetry(result, null)) {
        await sleep(currentDelay);
        currentDelay = Math.round(currentDelay * factor);
        attempt += 1;
        continue;
      }

      return result;
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !shouldRetry(null, error)) {
        throw error;
      }

      await sleep(currentDelay);
      currentDelay = Math.round(currentDelay * factor);
      attempt += 1;
    }
  }

  throw lastError || new Error("Retry impossible.");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
