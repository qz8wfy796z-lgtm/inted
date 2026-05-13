import { NextResponse } from "next/server";
import { getCurrentUser, mutateCurrentAccount } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
  }

  return NextResponse.json(user.account.settings || {});
}

export async function POST(request) {
  const payload = await request.json();

  const result = await mutateCurrentAccount((account) => ({
    ...account,
    settings: {
      ...account.settings,
      vintedAccessToken: sanitizeTokenInput(payload.vintedAccessToken),
      vintedRefreshToken: sanitizeTokenInput(payload.vintedRefreshToken),
      vintedCsrfToken: sanitizeTokenInput(payload.vintedCsrfToken),
      vintedCookie: sanitizeCookieInput(payload.vintedCookie),
      vintedUserId: String(payload.vintedUserId || "").trim(),
      vintedDressingIdentifier: String(payload.vintedDressingIdentifier || "").trim(),
      vintedSyncStatus: String(payload.vintedSyncStatus || "").trim() || "all",
      logisticsHomeAddress: String(payload.logisticsHomeAddress || "").trim(),
      logisticsHomeLat: String(payload.logisticsHomeLat || "").trim(),
      logisticsHomeLng: String(payload.logisticsHomeLng || "").trim(),
      extensionBridgeKey: String(payload.extensionBridgeKey || account.settings?.extensionBridgeKey || "").trim()
    }
  }));

  return NextResponse.json({ ok: true, settings: result.account.settings });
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
