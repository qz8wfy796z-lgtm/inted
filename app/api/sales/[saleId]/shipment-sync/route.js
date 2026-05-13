import { NextResponse } from "next/server";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";
import { ensureSaleShipmentLabel } from "@/lib/sales-shipments";

export async function POST(_request, { params }) {
  const { saleId } = await params;
  const account = await readCurrentAccountDatabase();
  if (!account) {
    return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
  }

  const db = structuredClone(account);

  try {
    const sale = await ensureSaleShipmentLabel(db, saleId);
    await mutateCurrentAccount(() => db);
    return NextResponse.json({
      ok: true,
      synced: true,
      shipment: sale.shipment
    });
  } catch (error) {
    const message = error.message || "Synchronisation du bordereau impossible.";
    return NextResponse.json(
      {
        ok: false,
        error: message
      },
      { status: message === "Vente introuvable" ? 404 : 409 }
    );
  }
}
