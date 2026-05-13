import { NextResponse } from "next/server";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";

export async function POST(request) {
  const payload = await request.json();
  const account = await readCurrentAccountDatabase();
  if (!account) {
    return NextResponse.json({ ok: false, error: "Session introuvable" }, { status: 401 });
  }

  const sale = (Array.isArray(account.sales) ? account.sales : []).find((item) => item.id === payload.saleId);

  if (!sale) {
    return NextResponse.json({ ok: false, error: "Vente introuvable" }, { status: 404 });
  }

  const nextShipment = {
    pdfUrl: payload.pdfUrl || sale.shipment?.pdfUrl || "",
    printUrl: payload.printUrl || sale.shipment?.printUrl || ""
  };

  await mutateCurrentAccount((currentAccount) => ({
    ...currentAccount,
    sales: (Array.isArray(currentAccount.sales) ? currentAccount.sales : []).map((item) =>
      item.id === payload.saleId
        ? {
            ...item,
            shipment: nextShipment
          }
        : item
    )
  }));

  return NextResponse.json({ ok: true, shipment: nextShipment });
}
