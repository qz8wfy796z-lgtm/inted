import { NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";

const LOG_PATH = path.join(process.cwd(), "data", "repost-log.json");

export async function GET() {
  const payload = await readLog();
  return NextResponse.json(payload);
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const nextPayload = {
    updatedAt: new Date().toISOString(),
    ...(body && typeof body === "object" ? body : {})
  };

  await fs.mkdir(path.dirname(LOG_PATH), { recursive: true });
  await fs.writeFile(LOG_PATH, JSON.stringify(nextPayload, null, 2), "utf8");
  return NextResponse.json({ ok: true });
}

async function readLog() {
  try {
    const raw = await fs.readFile(LOG_PATH, "utf8");
    return JSON.parse(raw);
  } catch {
    return {
      updatedAt: null,
      status: "idle",
      message: "Aucun test de repost enregistre pour le moment."
    };
  }
}
