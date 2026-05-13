import { promises as fs } from "fs";
import path from "path";

const DB_PATH = path.join(process.cwd(), "data", "db.json");

const DEFAULT_DB = {
  users: [],
  sessions: [],
  accounts: {},
  meta: {
    adminEmail: ""
  },
  sales: [],
  purchases: [],
  inventoryItems: [],
  scheduledReposts: [],
  imports: [],
  intelligence: {
    marketMemory: {
      version: 1,
      trainedAt: "",
      salesSeen: 0,
      patterns: {
        brands: {},
        categories: {},
        models: {},
        categoryConditions: {}
      }
    }
  },
  settings: {
    currency: "EUR",
    monthlyFixedCosts: 0,
    vintedAccessToken: "",
    vintedRefreshToken: "",
    vintedCsrfToken: "",
    vintedCookie: "",
    vintedUserId: "",
    vintedDressingIdentifier: "",
    vintedSyncStatus: "all",
    logisticsHomeAddress: "",
    logisticsHomeLat: "",
    logisticsHomeLng: "",
    extensionBridgeKey: "",
    localOverrides: {
      sales: {},
      purchases: {}
    }
  }
};

export async function readDatabase() {
  const raw = await fs.readFile(DB_PATH, "utf8");
  return normalizeDatabase(JSON.parse(raw));
}

export async function writeDatabase(nextDb) {
  const normalized = normalizeDatabase(nextDb);
  await fs.writeFile(DB_PATH, JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
}

export function createDefaultAccountData() {
  return {
    sales: [],
    purchases: [],
    inventoryItems: [],
    scheduledReposts: [],
    imports: [],
    intelligence: structuredClone(DEFAULT_DB.intelligence),
    settings: structuredClone(DEFAULT_DB.settings)
  };
}

export function normalizeAccountData(input) {
  return {
    sales: Array.isArray(input?.sales) ? input.sales : [],
    purchases: Array.isArray(input?.purchases) ? input.purchases : [],
    inventoryItems: Array.isArray(input?.inventoryItems) ? input.inventoryItems : [],
    scheduledReposts: Array.isArray(input?.scheduledReposts) ? input.scheduledReposts : [],
    imports: Array.isArray(input?.imports) ? input.imports : [],
    intelligence: {
      ...DEFAULT_DB.intelligence,
      ...(input?.intelligence || {}),
      marketMemory: {
        ...DEFAULT_DB.intelligence.marketMemory,
        ...(input?.intelligence?.marketMemory || {}),
        patterns: {
          ...DEFAULT_DB.intelligence.marketMemory.patterns,
          ...(input?.intelligence?.marketMemory?.patterns || {})
        }
      }
    },
    settings: {
      ...DEFAULT_DB.settings,
      ...(input?.settings || {})
    }
  };
}

export function getAccountKey(email) {
  return String(email || "").trim().toLowerCase();
}

export function getAccountData(db, email) {
  const key = getAccountKey(email);
  return normalizeAccountData(db?.accounts?.[key]);
}

export function setAccountData(db, email, accountData) {
  const key = getAccountKey(email);
  db.accounts = db.accounts || {};
  db.accounts[key] = normalizeAccountData(accountData);
  return db.accounts[key];
}

function normalizeDatabase(input) {
  const normalized = {
    users: Array.isArray(input?.users) ? input.users : [],
    sessions: Array.isArray(input?.sessions) ? input.sessions : [],
    accounts:
      input?.accounts && typeof input.accounts === "object" && !Array.isArray(input.accounts) ? input.accounts : {},
    meta: {
      ...DEFAULT_DB.meta,
      ...(input?.meta || {})
    },
    sales: Array.isArray(input?.sales) ? input.sales : DEFAULT_DB.sales,
    purchases: Array.isArray(input?.purchases) ? input.purchases : DEFAULT_DB.purchases,
    inventoryItems: Array.isArray(input?.inventoryItems) ? input.inventoryItems : DEFAULT_DB.inventoryItems,
    scheduledReposts: Array.isArray(input?.scheduledReposts) ? input.scheduledReposts : DEFAULT_DB.scheduledReposts,
    imports: Array.isArray(input?.imports) ? input.imports : DEFAULT_DB.imports,
    intelligence: {
      ...DEFAULT_DB.intelligence,
      ...(input?.intelligence || {}),
      marketMemory: {
        ...DEFAULT_DB.intelligence.marketMemory,
        ...(input?.intelligence?.marketMemory || {}),
        patterns: {
          ...DEFAULT_DB.intelligence.marketMemory.patterns,
          ...(input?.intelligence?.marketMemory?.patterns || {})
        }
      }
    },
    settings: {
      ...DEFAULT_DB.settings,
      ...(input?.settings || {})
    }
  };

  normalized.accounts = Object.fromEntries(
    Object.entries(normalized.accounts).map(([key, value]) => [key, normalizeAccountData(value)])
  );

  const hasLegacyData =
    normalized.sales.length ||
    normalized.purchases.length ||
    normalized.inventoryItems.length ||
    normalized.scheduledReposts.length ||
    normalized.imports.length ||
    normalized.settings.vintedRefreshToken ||
    normalized.settings.vintedCookie ||
    normalized.settings.vintedAccessToken ||
    normalized.settings.vintedCsrfToken;

  if (hasLegacyData && !Object.keys(normalized.accounts).length) {
    normalized.accounts.__legacy__ = normalizeAccountData({
      sales: normalized.sales,
      purchases: normalized.purchases,
      inventoryItems: normalized.inventoryItems,
      scheduledReposts: normalized.scheduledReposts,
      imports: normalized.imports,
      intelligence: normalized.intelligence,
      settings: normalized.settings
    });
  }

  return normalized;
}
