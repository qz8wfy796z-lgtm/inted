import DashboardShell from "@/components/dashboard-shell";
import LandingShell from "@/components/landing-shell";
import { computeDashboard } from "@/lib/analytics";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) {
    return <LandingShell />;
  }

  const dashboard = computeDashboard(user.account);

  return (
    <DashboardShell
      initialData={dashboard}
      initialSettings={user.account.settings}
      currentUser={user}
    />
  );
}
