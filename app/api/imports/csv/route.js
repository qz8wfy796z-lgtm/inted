import { NextResponse } from "next/server";
import { parsePurchaseRow, parseSaleRow } from "@/lib/parsers";
import { mutateCurrentAccount } from "@/lib/auth";
import { parseCsv } from "@/lib/utils";

export async function POST(request) {
  const payload = await request.json();
  const rows = parseCsv(payload.csv || "");

  const importedSales = [];
  const importedPurchases = [];

  for (const row of rows) {
    const type = String(row.type || "sale").toLowerCase();
    if (type === "purchase") {
      importedPurchases.push(parsePurchaseRow(row));
    } else {
      importedSales.push(parseSaleRow(row));
    }
  }

  await mutateCurrentAccount((account) => ({
    ...account,
    sales: [...importedSales, ...(Array.isArray(account.sales) ? account.sales : [])],
    purchases: [...importedPurchases, ...(Array.isArray(account.purchases) ? account.purchases : [])],
    imports: [
      {
        id: `import_${Date.now()}`,
        type: "csv",
        createdAt: new Date().toISOString(),
        itemsCreated: importedSales.length + importedPurchases.length,
        status: "success",
        message: `${importedSales.length} ventes et ${importedPurchases.length} achats importes`
      },
      ...(Array.isArray(account.imports) ? account.imports : [])
    ]
  }));

  return NextResponse.json({
    ok: true,
    importedSales: importedSales.length,
    importedPurchases: importedPurchases.length
  });
}
