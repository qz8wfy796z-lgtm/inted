import { NextResponse } from "next/server";
import { mutateCurrentAccount } from "@/lib/auth";

export async function POST(request) {
  const payload = await request.json();
  const quantity = Math.max(1, Number(payload.quantity || 1));

  const item = {
    id: payload.id || `inventory_${Date.now()}`,
    source: "manual",
    productName: payload.productName || "Article fournisseur",
    brand: payload.brand || "",
    storageLocation: payload.storageLocation || payload.sku || "Sans emplacement",
    listedAt: payload.listedAt || new Date().toISOString().slice(0, 10),
    purchasePrice: Number(payload.purchasePrice || 0),
    shippingFees: Number(payload.shippingFees || 0),
    askingPrice: Number(payload.askingPrice || 0),
    quantity,
    imageUrl: payload.imageUrl || "",
    supplier: payload.supplier || "",
    notes: payload.notes || "",
    editUrl: "",
    relistUrl: "",
    itemId: ""
  };

  const result = await mutateCurrentAccount((account) => ({
    ...account,
    inventoryItems: [item, ...(Array.isArray(account.inventoryItems) ? account.inventoryItems : [])]
  }));

  return NextResponse.json({ ok: true, item, count: result.account.inventoryItems.length });
}
