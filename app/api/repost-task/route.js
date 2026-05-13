import { NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";

const TASKS_DIR = path.join(process.cwd(), "data", "repost-tasks");

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const token = String(searchParams.get("token") || "").trim();

  if (!token) {
    return NextResponse.json({ ok: false, error: "Token de repost manquant." }, { status: 400 });
  }

  try {
    const raw = await fs.readFile(path.join(TASKS_DIR, `${token}.json`), "utf8");
    const payload = JSON.parse(raw);
    return NextResponse.json({ ok: true, ...payload });
  } catch {
    return NextResponse.json({ ok: false, error: "Tache de repost introuvable." }, { status: 404 });
  }
}
