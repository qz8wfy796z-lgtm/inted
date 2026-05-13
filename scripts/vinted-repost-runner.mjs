import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { request } from "playwright-core";

const [, , taskFilePath, databaseFilePath] = process.argv;

if (!taskFilePath || !databaseFilePath) {
  console.error(JSON.stringify({ ok: false, error: "Arguments de repost manquants." }));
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
    const uploadSessionId = crypto.randomUUID();
    const uploadedPhotos = [];

    for (let index = 0; index < task.photoSources.length; index += 1) {
      const source = task.photoSources[index];
      const imageResponse = await retryWithBackoff(
        () => fetch(source.url, { cache: "no-store" }),
        {
          retries: 3,
          delayMs: 1200,
          factor: 2,
          shouldRetry: (result, error) => {
            if (error) return true;
            return !result?.ok && result?.status >= 500;
          }
        }
      );
      if (!imageResponse.ok) {
        throw new Error(`Telechargement photo impossible (${imageResponse.status}).`);
      }

      const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
      const mimeType = imageResponse.headers.get("content-type") || "image/jpeg";

      const { response: uploadResponse, text: uploadText, json: uploadJson } = await retryUploadPhoto({
        apiContext,
        uploadSessionId,
        index,
        mimeType,
        imageBuffer
      });

      if (!uploadResponse.ok() || !uploadJson?.id) {
        throw new Error(toVintedValidationError("Reupload photo impossible", uploadResponse.status(), uploadJson, uploadText));
      }

      uploadedPhotos.push({
        id: uploadJson.id,
        orientation: Number(source.orientation || 0)
      });

      await sleep(1500);
    }

    const createPayload = structuredClone(task.createPayload);
    createPayload.item.temp_uuid = uploadSessionId;
    createPayload.item.assigned_photos = uploadedPhotos;
    createPayload.item.status_id =
      createPayload.item.status_id ||
      createPayload.item.item_attributes?.find((attribute) => attribute.code === "condition")?.ids?.[0] ||
      2;
    createPayload.upload_session_id = uploadSessionId;

    const { response: createResponse, text: createText, json: createJson } = await retryApiJson(() =>
      apiContext.post(task.createPath, {
        data: createPayload
      })
    );
    if (!createResponse.ok() || !createJson?.item?.id) {
      throw new Error(toVintedValidationError("Creation de l'annonce impossible", createResponse.status(), createJson, createText));
    }

    await sleep(1200);

    const { response: deleteResponse, text: deleteText, json: deleteJson } = await retryApiJson(() =>
      apiContext.post(task.deletePath)
    );
    if (!deleteResponse.ok() || deleteJson?.code !== 0) {
      throw new Error(
        toVintedValidationError(
          "Nouvelle annonce creee mais suppression de l'ancienne impossible",
          deleteResponse.status(),
          deleteJson,
          deleteText
        )
      );
    }

    console.log(
      JSON.stringify({
        ok: true,
        previousItemId: task.itemId,
        newItemId: String(createJson.item.id),
        message: "Repost Vinted termine avec succes."
      })
    );
  } finally {
    await apiContext.dispose();
  }
} catch (error) {
  console.error(
    JSON.stringify({
      ok: false,
      error: error?.message || "Le repost Vinted a echoue."
    })
  );
  process.exit(1);
}

async function retryUploadPhoto({ apiContext, uploadSessionId, index, mimeType, imageBuffer }) {
  return retryWithBackoff(
    async () => {
      const response = await apiContext.post("/api/v2/photos", {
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
      const text = await response.text();
      const json = tryParseJson(text);
      return { response, text, json };
    },
    {
      retries: 6,
      delayMs: 2500,
      factor: 1.8,
      shouldRetry: (result, error) => {
        if (error) return true;
        return isRateLimitedUpload(result?.response?.status(), result?.text, result?.json);
      }
    }
  );
}

async function retryApiJson(factory) {
  const response = await factory();
  const text = await response.text();
  const json = tryParseJson(text);
  return { response, text, json };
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

function isRateLimitedUpload(status, rawText, json) {
  if (status === 429) {
    return true;
  }

  const message = String(json?.message || json?.error || rawText || "").toLowerCase();
  return message.includes("rate limit") || message.includes("too many") || message.includes("request rate limit exceeded");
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
