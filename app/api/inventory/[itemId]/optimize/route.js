import { NextResponse } from "next/server";
import { buildVintedUpdateTask } from "@/lib/vinted";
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
    const mode = body?.mode === "description" ? "description" : "price";
    const percentage = Number(body?.percentage || 0);
    const amount = Number(body?.amount || 0);
    const intensity = Number(body?.intensity || 0);
    const targetPrice = Number(body?.targetPrice || 0);

    if (mode === "price" && ![5, 10].includes(percentage) && !(amount > 0) && !(targetPrice > 0)) {
      throw new Error("Le prix doit etre modifie via 5%, 10%, un montant libre ou un prix conseille.");
    }

    if (mode === "description" && ![5, 10].includes(intensity)) {
      throw new Error("L'optimisation IA de description doit etre de 5% ou 10%.");
    }

    const task = await buildVintedUpdateTask(itemId, { mode, percentage, amount, intensity, targetPrice });
    const tempDir = path.join(process.cwd(), "data", "update-runtime");
    await fs.mkdir(tempDir, { recursive: true });
    const taskFile = path.join(tempDir, `${randomUUID()}.json`);
    await fs.writeFile(taskFile, JSON.stringify(task, null, 2), "utf8");

    const { stdout, stderr } = await execFileAsync(
      "node",
      [path.join(process.cwd(), "scripts", "vinted-update-runner.mjs"), taskFile, path.join(process.cwd(), "data", "db.json")],
      {
        cwd: process.cwd(),
        timeout: 600000,
        maxBuffer: 1024 * 1024 * 4
      }
    );

    await fs.rm(taskFile, { force: true });
    const payload = JSON.parse(String(stdout || stderr || "{}").trim() || "{}");
    if (!payload?.ok) {
      throw new Error(payload?.error || "La mise a jour Vinted a echoue.");
    }

    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error?.message || "La mise a jour Vinted a echoue."
      },
      { status: 500 }
    );
  } finally {
    try {
      const tempDir = path.join(process.cwd(), "data", "update-runtime");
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
