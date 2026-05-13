import { NextResponse } from "next/server";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";

export async function POST(request) {
  const payload = await request.json();
  const type = payload?.type;
  const id = String(payload?.id || "");

  if (!id || !["sales", "purchases"].includes(type)) {
    return NextResponse.json({ error: "Type ou identifiant invalide." }, { status: 400 });
  }

  const account = await readCurrentAccountDatabase();
  if (!account) {
    return NextResponse.json({ error: "Session introuvable." }, { status: 401 });
  }

  const currentOverrides = account.settings?.localOverrides || { sales: {}, purchases: {} };
  const nextOverrides = {
    sales: { ...(currentOverrides.sales || {}) },
    purchases: { ...(currentOverrides.purchases || {}) }
  };

  nextOverrides[type][id] = buildOkOverride(type, payload);

  await mutateCurrentAccount((currentAccount) => ({
    ...currentAccount,
    settings: {
      ...currentAccount.settings,
      localOverrides: nextOverrides
    }
  }));

  return NextResponse.json({ ok: true, override: nextOverrides[type][id] });
}

function buildOkOverride(type, payload) {
  if (type === "sales") {
    return {
      status: "completed",
      localWorkflowStatus: "ok",
      shipment: {
        ...(payload?.shipment || {}),
        status: "validated"
      }
    };
  }

  return {
    status: "completed",
    localWorkflowStatus: "ok",
    autoValidationAt: payload?.autoValidationAt || new Date().toISOString()
  };
}
