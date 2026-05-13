import { NextResponse } from "next/server";
import { computeDashboard } from "@/lib/analytics";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
  }

  return NextResponse.json(computeDashboard(user.account));
}
