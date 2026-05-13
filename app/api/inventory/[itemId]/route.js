import { NextResponse } from "next/server";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";
import { executeVintedDelete } from "@/lib/vinted";

export async function DELETE(request, { params }) {
  try {
    const { itemId } = await params;
    const normalizedItemId = String(itemId || "").trim();

    if (!normalizedItemId) {
      return NextResponse.json(
        {
          ok: false,
          error: "Identifiant d'article manquant."
        },
        { status: 400 }
      );
    }

    const rawBody = await request.text().catch(() => "");
    const payload = rawBody ? JSON.parse(rawBody) : {};
    const source = String(payload?.source || "").trim();
    const localId = String(payload?.localId || "").trim();
    const account = await readCurrentAccountDatabase();
    if (!account) {
      return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
    }

    if (source === "vinted-listing") {
      const result = await executeVintedDelete(normalizedItemId);

      if (localId) {
        await mutateCurrentAccount((currentAccount) => ({
          ...currentAccount,
          inventoryItems: (Array.isArray(currentAccount.inventoryItems) ? currentAccount.inventoryItems : []).filter(
            (item) => String(item.id || "") !== localId
          )
        }));
      }

      return NextResponse.json({
        ok: true,
        deleted: "vinted-listing",
        message: result.message
      });
    }

    const beforeCount = Array.isArray(account.inventoryItems) ? account.inventoryItems.length : 0;
    const nextItems = (Array.isArray(account.inventoryItems) ? account.inventoryItems : []).filter(
      (item) =>
        String(item.id || "") !== normalizedItemId &&
        String(item.itemId || "") !== normalizedItemId
    );

    if (nextItems.length === beforeCount) {
      return NextResponse.json(
        {
          ok: false,
          error: "Article introuvable dans l'inventaire local."
        },
        { status: 404 }
      );
    }

    await mutateCurrentAccount((currentAccount) => ({
      ...currentAccount,
      inventoryItems: nextItems
    }));

    return NextResponse.json({
      ok: true,
      deleted: "manual",
      message: "Article supprime de l'inventaire."
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "La suppression de l'article a echoue."
      },
      { status: 400 }
    );
  }
}
