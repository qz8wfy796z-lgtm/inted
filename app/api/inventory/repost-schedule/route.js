import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { mutateCurrentAccount } from "@/lib/auth";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const itemIds = Array.isArray(body?.itemIds)
      ? body.itemIds.map((itemId) => String(itemId || "").trim()).filter(Boolean)
      : [];
    const runAt = String(body?.runAt || "").trim();

    if (!itemIds.length) {
      return NextResponse.json({ ok: false, error: "Aucune annonce Vinted n'a ete selectionnee." }, { status: 400 });
    }

    const scheduledDate = new Date(runAt);
    if (Number.isNaN(scheduledDate.getTime())) {
      return NextResponse.json({ ok: false, error: "Date de planification invalide." }, { status: 400 });
    }

    const tasks = itemIds.map((itemId) => ({
      id: `scheduled_repost_${randomUUID()}`,
      itemId,
      runAt: scheduledDate.toISOString(),
      status: "pending",
      createdAt: new Date().toISOString()
    }));

    await mutateCurrentAccount((account) => ({
      ...account,
      scheduledReposts: [...tasks, ...(Array.isArray(account.scheduledReposts) ? account.scheduledReposts : [])]
    }));

    return NextResponse.json({
      ok: true,
      scheduledCount: tasks.length,
      message: `${tasks.length} repost${tasks.length > 1 ? "s sont planifies" : " est planifie"} pour ${scheduledDate.toLocaleString("fr-FR")}.`
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "La planification du repost a echoue."
      },
      { status: 500 }
    );
  }
}
