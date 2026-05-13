import { NextResponse } from "next/server";
import { mutateCurrentAccount } from "@/lib/auth";

export async function POST(request) {
  const payload = await request.json();
  const sale = {
    id: payload.id || `sale_${Date.now()}`,
    productName: payload.productName,
    sku: payload.sku || "",
    status: payload.status || "completed",
    saleDate: payload.saleDate,
    salePrice: Number(payload.salePrice || 0),
    fees: Number(payload.fees || 0),
    shippingCost: Number(payload.shippingCost || 0),
    purchaseId: payload.purchaseId || "",
    shipment: payload.shipment || { pdfUrl: "", printUrl: "" },
    source: payload.source || "manual"
  };

  await mutateCurrentAccount((account) => ({
    ...account,
    sales: [sale, ...(Array.isArray(account.sales) ? account.sales : [])]
  }));

  return NextResponse.json({ ok: true, sale });
}
