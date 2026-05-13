"use client";

import Link from "next/link";
import {
  Boxes,
  ChartColumnIncreasing,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  Sparkles,
  Printer,
  RefreshCcw,
  ShoppingCart,
  ShoppingBag
} from "lucide-react";

const NAV_ITEMS = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/" },
  { key: "sync", label: "Synchronisation", icon: RefreshCcw },
  { key: "sales", label: "Ventes", icon: ShoppingBag, href: "/sales" },
  { key: "purchases", label: "Achats", icon: ShoppingCart, href: "/purchases" },
  { key: "inventory", label: "Inventaire", icon: Boxes, href: "/inventory" },
  { key: "analysis", label: "Analyse Vinted", icon: ChartColumnIncreasing, href: "/analysis" },
  { key: "coach", label: "Coach IA", icon: Sparkles, href: "/coach" },
  { key: "shipments", label: "Bordereaux", icon: Printer },
  { key: "exports", label: "Exports", icon: FileBarChart2 }
];

export default function AppSidebar({ active = "dashboard", syncReady = false, currentUser = null, isAdmin = false }) {
  const navItems = NAV_ITEMS.filter((item) => item.key !== "coach" || isAdmin);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.href = "/";
  }

  return (
    <aside className="sidebar-shell">
      <div className="brand-block">
        <div className="brand-mark">V</div>
        <div>
          <p className="eyebrow">Vinteer-style ops</p>
          <strong>Vinted Resale OS</strong>
        </div>
      </div>

      <nav className="sidebar-nav">
        {navItems.map((item) => (
          <SidebarItem key={item.key} item={item} active={item.key === active} />
        ))}
      </nav>

      <div className="sidebar-card">
        <p className="eyebrow">Connexion</p>
        <strong>{syncReady ? "Vinted connecte" : "Jetons manquants"}</strong>
        <p className="subtle">
          {syncReady
            ? "La plateforme peut relancer une synchronisation sans quitter le dashboard."
            : "Ajoute les jetons Vinted dans le centre de configuration pour activer les outils."}
        </p>
        <div className="sidebar-account-block">
          <strong>{currentUser?.email || "Utilisateur non connecte"}</strong>
          <span>
            {currentUser?.subscription?.plan ? `Plan ${currentUser.subscription.plan}` : "Plan BASIC"} ·{" "}
            {isAdmin ? "Coach IA actif" : "Fonctionnalites standards activees"}
          </span>
        </div>
        <button className="sidebar-logout-button" type="button" onClick={handleLogout}>
          <LogOut size={15} />
          Se deconnecter
        </button>
      </div>
    </aside>
  );
}

function SidebarItem({ item, active }) {
  const Icon = item.icon;
  const className = `nav-item ${active ? "active" : ""} ${item.href ? "clickable" : "placeholder"}`;

  if (item.href) {
    return (
      <Link href={item.href} className={className}>
        <Icon size={16} />
        <span>{item.label}</span>
      </Link>
    );
  }

  return (
    <div className={className}>
      <Icon size={16} />
      <span>{item.label}</span>
    </div>
  );
}
