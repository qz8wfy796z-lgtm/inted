import SalesShell from "@/components/sales-shell";
import { computeDashboard } from "@/lib/analytics";
import { getCurrentUser } from "@/lib/auth";
import { applySalesOverrides } from "@/lib/local-overrides";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function SalesPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/");
  }

  const db = user.account;
  const hydratedDb = {
    ...db,
    sales: applySalesOverrides(db.sales, db.settings)
  };
  const dashboard = computeDashboard(hydratedDb);

  return <SalesShell initialData={dashboard} initialSettings={db.settings} currentUser={user} />;
}
