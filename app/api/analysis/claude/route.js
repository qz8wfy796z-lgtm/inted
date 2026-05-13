import { NextResponse } from "next/server";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";
import { analyzeWithMarketMemory, trainMarketMemory } from "@/lib/resale-brain";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const selectedItems = Array.isArray(body?.items) ? body.items : [];
    if (!selectedItems.length) {
      return NextResponse.json({ ok: false, error: "Aucun article selectionne." }, { status: 400 });
    }

    const account = await readCurrentAccountDatabase();
    if (!account) {
      return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
    }

    const sales = Array.isArray(account.sales) ? account.sales : [];
    const nextMemory = trainMarketMemory(sales);

    const results = analyzeWithMarketMemory(selectedItems, sales, nextMemory);
    await mutateCurrentAccount((currentAccount) => ({
      ...currentAccount,
      intelligence: {
        ...(currentAccount.intelligence || {}),
        marketMemory: nextMemory
      }
    }));

    return NextResponse.json({
      ok: true,
      engine: {
        name: "resale-brain-local",
        trainedAt: nextMemory.trainedAt,
        salesSeen: nextMemory.salesSeen
      },
      results
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error?.message || "L'expertise IA a echoue." },
      { status: 500 }
    );
  }
}
