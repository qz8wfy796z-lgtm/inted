import { NextResponse } from "next/server";
import { fetchVintedOrders } from "@/lib/vinted";
import { mutateCurrentAccount } from "@/lib/auth";
import { mergeVintedSalesIntoDatabase } from "@/lib/vinted-sales-sync";

export async function POST() {
  try {
    const parsedSales = await fetchVintedOrders();
    let imported = 0;

    await mutateCurrentAccount((account) => {
      const nextAccount = {
        ...account,
        sales: Array.isArray(account.sales) ? account.sales : [],
        imports: Array.isArray(account.imports) ? account.imports : []
      };
      imported = mergeVintedSalesIntoDatabase(nextAccount, parsedSales).imported;
      return nextAccount;
    });

    return NextResponse.json({ ok: true, imported });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error.message
      },
      { status: 400 }
    );
  }
}
