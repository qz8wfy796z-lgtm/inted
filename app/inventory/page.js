import InventoryShell from "@/components/inventory-shell";
import { getCurrentUser } from "@/lib/auth";
import { fetchVintedActiveListings } from "@/lib/vinted";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function InventoryPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/");
  }

  const db = user.account;
  const manualInventoryItems = Array.isArray(db.inventoryItems) ? db.inventoryItems : [];
  const soldItemIds = new Set(
    (Array.isArray(db.sales) ? db.sales : [])
      .map((sale) => String(sale.itemId || ""))
      .filter(Boolean)
  );
  let liveListings = [];

  if (db.settings?.vintedRefreshToken && db.settings?.vintedCsrfToken && db.settings?.vintedCookie) {
    try {
      liveListings = await fetchVintedActiveListings();
    } catch {
      liveListings = [];
    }
  }

  const existingListingItemIds = new Set(manualInventoryItems.map((item) => String(item.itemId || "")).filter(Boolean));
  const dedupedLiveListings = liveListings.filter((item) => {
    const itemId = String(item.itemId || "");
    if (!itemId) return !existingListingItemIds.has(itemId);
    return !existingListingItemIds.has(itemId) && !soldItemIds.has(itemId);
  });
  const inventoryItems = [...dedupedLiveListings, ...manualInventoryItems].sort(
    (a, b) => new Date(b.listedAt || b.purchaseDate || 0) - new Date(a.listedAt || a.purchaseDate || 0)
  );

  return (
    <InventoryShell
      initialItems={inventoryItems}
      initialSales={Array.isArray(db.sales) ? db.sales : []}
      initialSettings={db.settings}
      currentUser={user}
    />
  );
}
