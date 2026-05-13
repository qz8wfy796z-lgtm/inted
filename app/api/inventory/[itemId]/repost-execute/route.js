import { NextResponse } from "next/server";
import { buildVintedRepostTask } from "@/lib/vinted";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function POST(request, context) {
  try {
    const itemId = context?.params?.itemId;
    const body = await request.json().catch(() => ({}));
    const task = await buildVintedRepostTask(itemId, {
      price: body?.price,
      descriptionMode: body?.descriptionMode || "none",
      imageMode: body?.imageMode || "none"
    });
    const tempDir = path.join(process.cwd(), "data", "repost-runtime");
    await fs.mkdir(tempDir, { recursive: true });
    const taskFile = path.join(tempDir, `${randomUUID()}.json`);
    await fs.writeFile(taskFile, JSON.stringify(task, null, 2), "utf8");

    const { stdout, stderr } = await execFileAsync(
      "node",
      [path.join(process.cwd(), "scripts", "vinted-repost-runner.mjs"), taskFile, path.join(process.cwd(), "data", "db.json")],
      {
        cwd: process.cwd(),
        timeout: 600000,
        maxBuffer: 1024 * 1024 * 4
      }
    );

    await fs.rm(taskFile, { force: true });
    const payload = JSON.parse(String(stdout || stderr || "{}").trim() || "{}");
    if (!payload?.ok) {
      throw new Error(payload?.error || "Le repost Vinted a echoue.");
    }
    const result = payload;
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "Le repost Vinted a echoue."
      },
      { status: 500 }
    );
  } finally {
    try {
      const tempDir = path.join(process.cwd(), "data", "repost-runtime");
      const files = await fs.readdir(tempDir).catch(() => []);
      const now = Date.now();
      await Promise.all(
        files.map(async (file) => {
          const filePath = path.join(tempDir, file);
          const stats = await fs.stat(filePath).catch(() => null);
          if (stats && now - stats.mtimeMs > 1000 * 60 * 30) {
            await fs.rm(filePath, { force: true });
          }
        })
      );
    } catch {
      // Ignore cleanup failures.
    }
  }
}
