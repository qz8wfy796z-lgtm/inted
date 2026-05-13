import RepostTestClient from "@/components/repost-test-client";
import { promises as fs } from "node:fs";
import path from "node:path";

const LOG_PATH = path.join(process.cwd(), "data", "repost-log.json");

export default async function RepostTestPage({ searchParams }) {
  const params = await searchParams;
  await fs.mkdir(path.dirname(LOG_PATH), { recursive: true });
  await fs.writeFile(
    LOG_PATH,
    JSON.stringify(
      {
        updatedAt: new Date().toISOString(),
        status: "server-rendered",
        itemId: params?.itemId || "",
        message: "La page de test de repost a ete rendue cote serveur."
      },
      null,
      2
    ),
    "utf8"
  );
  return <RepostTestClient itemId={params?.itemId || ""} />;
}
