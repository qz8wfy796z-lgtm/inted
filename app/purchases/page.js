import PurchasesShell from "@/components/purchases-shell";
import { getCurrentUser } from "@/lib/auth";
import { applyPurchasesOverrides } from "@/lib/local-overrides";
import { fetchVintedPurchases } from "@/lib/vinted";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function PurchasesPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/");
  }

  const db = user.account;
  let purchases = db.purchases;

  if (db.settings?.vintedRefreshToken && db.settings?.vintedCsrfToken && db.settings?.vintedCookie) {
    try {
      const livePurchases = await fetchVintedPurchases();
      if (livePurchases.length) {
        purchases = livePurchases;
      }
    } catch {
      // Keep local purchases fallback when Vinted does not return a readable purchases feed.
    }
  }

  purchases = applyPurchasesOverrides(purchases, db.settings);

  return <PurchasesShell initialPurchases={purchases} initialSettings={db.settings} currentUser={user} />;
}
