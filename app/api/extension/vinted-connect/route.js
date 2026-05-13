import { NextResponse } from "next/server";
import { readDatabase, setAccountData, writeDatabase } from "@/lib/db";
import { fetchVintedActiveListings, fetchVintedOrders } from "@/lib/vinted";
import { mergeVintedSalesIntoDatabase } from "@/lib/vinted-sales-sync";

export async function POST(request) {
  try {
    const payload = await request.json();
    const db = await readDatabase();
    const providedBridgeKey = String(payload?.bridgeKey || "").trim();
    const matchedAccountEntry = Object.entries(db.accounts || {}).find(([, account]) => {
      const accountBridgeKey = String(account?.settings?.extensionBridgeKey || "").trim();
      return accountBridgeKey && accountBridgeKey === providedBridgeKey;
    });
    const matchedAccountKey = matchedAccountEntry?.[0] || "";
    const matchedAccount = matchedAccountEntry?.[1] || null;

    if (!providedBridgeKey || !matchedAccountKey || !matchedAccount) {
      return NextResponse.json(
        {
          ok: false,
          error: "La passerelle extension vers dashboard n'est pas autorisee."
        },
        { status: 403 }
      );
    }

    const nextSettings = {
      ...(matchedAccount.settings || {}),
      vintedAccessToken: sanitizeTokenInput(payload.accessToken),
      vintedRefreshToken: sanitizeTokenInput(payload.refreshToken),
      vintedCsrfToken: sanitizeTokenInput(payload.csrfToken),
      vintedCookie: sanitizeCookieInput(payload.cookie),
      vintedUserId: String(payload.userId || "").trim(),
      vintedDressingIdentifier:
        String(matchedAccount.settings?.vintedDressingIdentifier || "").trim() || String(payload.userId || "").trim(),
      vintedSyncStatus: String(matchedAccount.settings?.vintedSyncStatus || "all").trim() || "all"
    };

    const targetAccount = {
      ...matchedAccount,
      settings: nextSettings,
      sales: Array.isArray(matchedAccount.sales) ? matchedAccount.sales : [],
      imports: Array.isArray(matchedAccount.imports) ? matchedAccount.imports : []
    };
    setAccountData(db, matchedAccountKey, targetAccount);
    await writeDatabase(db);

    const parsedSales = await fetchVintedOrders();
    const { imported } = mergeVintedSalesIntoDatabase(targetAccount, parsedSales);
    setAccountData(db, matchedAccountKey, targetAccount);
    await writeDatabase(db);

    let inventoryCount = 0;
    try {
      const activeListings = await fetchVintedActiveListings();
      inventoryCount = Array.isArray(activeListings) ? activeListings.length : 0;
    } catch {
      inventoryCount = 0;
    }

    return NextResponse.json({
      ok: true,
      message: "Connexion Vinted etablie avec succes.",
      importedSales: imported,
      inventoryCount,
      settings: {
        vintedAccessToken: nextSettings.vintedAccessToken,
        vintedRefreshToken: nextSettings.vintedRefreshToken,
        vintedCsrfToken: nextSettings.vintedCsrfToken,
        vintedCookie: nextSettings.vintedCookie,
        vintedUserId: nextSettings.vintedUserId,
        vintedDressingIdentifier: nextSettings.vintedDressingIdentifier,
        vintedSyncStatus: nextSettings.vintedSyncStatus
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "Impossible de connecter la session Vinted au dashboard."
      },
      { status: 400 }
    );
  }
}

function sanitizeTokenInput(value) {
  return String(value || "")
    .trim()
    .replace(/^Bearer\s+/i, "")
    .replace(/^"+|"+$/g, "");
}

function sanitizeCookieInput(value) {
  return String(value || "")
    .trim()
    .replace(/^Cookie:\s*/i, "");
}
