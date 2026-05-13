import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser, mutateCurrentAccount } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
  }

  const existingKey = String(user.account.settings?.extensionBridgeKey || "").trim();
  const bridgeKey = existingKey || crypto.randomUUID();

  if (!existingKey) {
    await mutateCurrentAccount((account) => ({
      ...account,
      settings: {
        ...account.settings,
        extensionBridgeKey: bridgeKey
      }
    }));
  }

  return NextResponse.json({
    ok: true,
    bridgeKey
  });
}
