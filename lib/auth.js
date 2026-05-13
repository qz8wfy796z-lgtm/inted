import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { createDefaultAccountData, getAccountData, getAccountKey, readDatabase, setAccountData, writeDatabase } from "@/lib/db";

export const SESSION_COOKIE_NAME = "vinted_os_session";

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export async function getCurrentUser() {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value || "";
  if (!sessionToken) {
    return null;
  }

  const db = await readDatabase();
  const session = (Array.isArray(db.sessions) ? db.sessions : []).find((entry) => entry.token === sessionToken);
  if (!session?.email) {
    return null;
  }

  const email = normalizeEmail(session.email);
  const userRecord = (Array.isArray(db.users) ? db.users : []).find((entry) => normalizeEmail(entry.email) === email);
  const account = getAccountData(db, email);
  const adminEmail = resolveAdminEmail(db);

  return {
    email,
    isAdmin: email === adminEmail,
    subscription: userRecord?.subscription || {
      plan: "BASIC",
      status: "active",
      priceMonthly: 20,
      currency: "EUR"
    },
    account
  };
}

export async function requireCurrentUser() {
  return getCurrentUser();
}

export async function createSessionForEmail(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    throw new Error("Adresse mail invalide.");
  }

  const db = await readDatabase();
  const now = new Date().toISOString();
  const existingUser = (Array.isArray(db.users) ? db.users : []).find((entry) => normalizeEmail(entry.email) === normalizedEmail);

  if (!existingUser) {
    db.users = Array.isArray(db.users) ? db.users : [];
    db.users.push({
      id: `user_${randomUUID()}`,
      email: normalizedEmail,
      createdAt: now,
      subscription: {
        plan: "BASIC",
        status: "active",
        priceMonthly: 20,
        currency: "EUR",
        startedAt: now
      }
    });
  }

  const hasRealAccounts = Object.keys(db.accounts || {}).some((key) => key !== "__legacy__");
  if (!db.meta?.adminEmail && !hasRealAccounts) {
    db.meta = {
      ...(db.meta || {}),
      adminEmail: normalizedEmail
    };
  }

  if (db.accounts?.__legacy__) {
    setAccountData(db, normalizedEmail, db.accounts.__legacy__);
    delete db.accounts.__legacy__;
  } else if (!db.accounts?.[getAccountKey(normalizedEmail)]) {
    setAccountData(db, normalizedEmail, createDefaultAccountData());
  }

  db.sessions = Array.isArray(db.sessions) ? db.sessions.filter((entry) => normalizeEmail(entry.email) !== normalizedEmail) : [];
  const token = randomUUID();
  db.sessions.push({
    token,
    email: normalizedEmail,
    createdAt: now
  });

  await writeDatabase(db);
  return {
    token,
    email: normalizedEmail,
    isAdmin: normalizedEmail === resolveAdminEmail(db)
  };
}

export async function destroySession(token) {
  const db = await readDatabase();
  db.sessions = Array.isArray(db.sessions) ? db.sessions.filter((entry) => entry.token !== token) : [];
  await writeDatabase(db);
}

export async function readCurrentAccountDatabase() {
  const user = await getCurrentUser();
  if (!user) {
    return null;
  }

  return user.account;
}

export async function mutateCurrentAccount(mutator) {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error("Session utilisateur introuvable.");
  }

  const db = await readDatabase();
  const currentAccount = getAccountData(db, user.email);
  const nextAccount = await mutator(structuredClone(currentAccount), {
    email: user.email,
    isAdmin: user.isAdmin
  });

  setAccountData(db, user.email, nextAccount);
  await writeDatabase(db);
  return {
    user,
    account: getAccountData(db, user.email)
  };
}

export function resolveAdminEmail(db) {
  const configured = normalizeEmail(process.env.ADMIN_EMAIL || "");
  if (configured) return configured;
  return normalizeEmail(db?.meta?.adminEmail || "");
}
