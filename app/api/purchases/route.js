import { NextResponse } from "next/server";
import { mutateCurrentAccount } from "@/lib/auth";

export async function POST(request) {
  const payload = await request.json();
  const purchase = {
    id: payload.id || `purchase_${Date.now()}`,
    productName: payload.productName,
    purchaseDate: payload.purchaseDate,
    purchasePrice: Number(payload.purchasePrice || 0),
    shippingFees: Number(payload.shippingFees || 0),
    supplier: payload.supplier || "manual",
    notes: payload.notes || ""
  };

  await mutateCurrentAccount((account) => ({
    ...account,
    purchases: [purchase, ...(Array.isArray(account.purchases) ? account.purchases : [])]
  }));

  return NextResponse.json({ ok: true, purchase });
}
