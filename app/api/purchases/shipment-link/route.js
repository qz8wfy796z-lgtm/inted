import { NextResponse } from "next/server";
import { resolveVintedPurchaseShipmentAction } from "@/lib/vinted";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const transactionId = searchParams.get("transactionId") || "";
  const shipmentId = searchParams.get("shipmentId") || "";

  try {
    const result = await resolveVintedPurchaseShipmentAction({ transactionId, shipmentId });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "Impossible de recuperer le bordereau Vinted."
      },
      { status: 500 }
    );
  }
}
