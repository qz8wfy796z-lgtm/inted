import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { buildVintedRepostTask } from "@/lib/vinted";

const TASKS_DIR = path.join(process.cwd(), "data", "repost-tasks");

export async function GET(request, context) {
  try {
    const itemId = context?.params?.itemId;
    const task = await buildVintedRepostTask(itemId);
    const token = randomUUID();
    const dashboardOrigin = new URL(request.url).origin;

    await fs.mkdir(TASKS_DIR, { recursive: true });
    await fs.writeFile(
      path.join(TASKS_DIR, `${token}.json`),
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          token,
          dashboardOrigin,
          task
        },
        null,
        2
      ),
      "utf8"
    );

    const targetUrl = new URL(task.editUrl);
    targetUrl.searchParams.set("codex_repost_token", token);
    targetUrl.searchParams.set("codex_dashboard_origin", dashboardOrigin);

    return NextResponse.redirect(targetUrl.toString(), { status: 302 });
  } catch (error) {
    const fallbackUrl = new URL("/inventory?repostError=1", request.url);
    fallbackUrl.searchParams.set(
      "message",
      error?.message || "Impossible de preparer le repost Vinted."
    );
    return NextResponse.redirect(fallbackUrl.toString(), { status: 302 });
  }
}
