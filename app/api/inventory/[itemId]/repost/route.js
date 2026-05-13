import { NextResponse } from "next/server";
import { buildVintedRepostTask } from "@/lib/vinted";

export async function GET(_request, { params }) {
  try {
    const { itemId } = await params;
    const task = await buildVintedRepostTask(itemId);
    return NextResponse.json({ ok: true, task });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "Impossible de preparer le repost Vinted."
      },
      { status: 500 }
    );
  }
}
