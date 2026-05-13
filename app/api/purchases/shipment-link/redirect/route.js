import { NextResponse } from "next/server";
import { resolveVintedPurchaseShipmentAction } from "@/lib/vinted";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const transactionId = searchParams.get("transactionId") || "";
  const shipmentId = searchParams.get("shipmentId") || "";

  try {
    const result = await resolveVintedPurchaseShipmentAction({ transactionId, shipmentId });
    return NextResponse.redirect(result.url, { status: 302 });
  } catch (error) {
    const fallback = new URL("/purchases", request.url);
    fallback.searchParams.set("shipmentError", "1");
    fallback.searchParams.set(
      "message",
      error?.message || "Impossible de recuperer le bordereau Vinted."
    );
    return NextResponse.redirect(fallback.toString(), { status: 302 });
  }
}
