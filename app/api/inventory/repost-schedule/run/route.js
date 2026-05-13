import { NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildVintedRepostTask } from "@/lib/vinted";
import { mutateCurrentAccount, readCurrentAccountDatabase } from "@/lib/auth";

const execFileAsync = promisify(execFile);

export async function POST() {
  const account = await readCurrentAccountDatabase();
  if (!account) {
    return NextResponse.json({ ok: false, error: "Session introuvable." }, { status: 401 });
  }

  const scheduledReposts = Array.isArray(account.scheduledReposts) ? account.scheduledReposts : [];
  const now = Date.now();
  const dueTasks = scheduledReposts.filter(
    (task) => task?.status === "pending" && task?.runAt && new Date(task.runAt).getTime() <= now
  );

  if (!dueTasks.length) {
    return NextResponse.json({ ok: true, executedCount: 0 });
  }

  const results = [];
  const tempDir = path.join(process.cwd(), "data", "repost-runtime");
  await fs.mkdir(tempDir, { recursive: true });

  for (const task of dueTasks) {
    try {
      const repostTask = await buildVintedRepostTask(task.itemId);
      const taskFile = path.join(tempDir, `${randomUUID()}.json`);
      await fs.writeFile(taskFile, JSON.stringify(repostTask, null, 2), "utf8");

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

      results.push({
        ...task,
        status: "completed",
        completedAt: new Date().toISOString(),
        result: payload
      });
    } catch (error) {
      results.push({
        ...task,
        status: "failed",
        completedAt: new Date().toISOString(),
        error: error?.message || "Le repost Vinted a echoue."
      });
    }
  }

  const resultMap = new Map(results.map((task) => [task.id, task]));
  await mutateCurrentAccount((currentAccount) => ({
    ...currentAccount,
    scheduledReposts: scheduledReposts.map((task) => resultMap.get(task.id) || task)
  }));

  return NextResponse.json({
    ok: true,
    executedCount: results.filter((task) => task.status === "completed").length,
    failedCount: results.filter((task) => task.status === "failed").length
  });
}
