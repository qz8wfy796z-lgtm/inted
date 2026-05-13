import CoachShell from "@/components/coach-shell";
import { computeDashboard } from "@/lib/analytics";
import { getCurrentUser } from "@/lib/auth";
import { notFound, redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function CoachPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/");
  }

  if (!user.isAdmin) {
    notFound();
  }

  const db = user.account;
  const dashboard = computeDashboard(db);

  return <CoachShell coach={dashboard.coach} syncReady={Boolean(db.settings?.vintedRefreshToken)} currentUser={user} />;
}
