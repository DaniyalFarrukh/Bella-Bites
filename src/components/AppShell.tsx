"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bike,
  BookOpen,
  CalendarClock,
  ChefHat,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  Plus,
  Search,
  Settings,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  Users,
  Utensils,
  Wallet,
  X,
} from "lucide-react";
import { BellaLogo } from "./BellaLogo";
import { QuickJumpModal } from "./QuickJumpModal";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import {
  canAccessRoute,
  canCreateOrders,
  getDefaultRouteForRole,
  getRoleDisplayLabel,
} from "@/lib/auth/permissions";
import type { Profile, StaffRole } from "@/types/database";

const NAV_SECTIONS = [
  {
    label: "Operations",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/orders", label: "Orders", icon: ClipboardList },
      { href: "/tables", label: "Tables", icon: Utensils },
      { href: "/reservations", label: "Reservations", icon: CalendarClock },
      { href: "/kitchen", label: "Kitchen board", icon: ChefHat },
    ],
  },
  {
    label: "Delivery & finance",
    items: [
      { href: "/deliveries", label: "Deliveries", icon: Truck },
      { href: "/riders", label: "Riders", icon: Bike },
      { href: "/riders/settlements", label: "Settlements", icon: Wallet },
      { href: "/payments", label: "Payments", icon: CreditCard },
    ],
  },
  {
    label: "Stock & catalog",
    items: [
      { href: "/inventory", label: "Inventory", icon: Package },
      { href: "/inventory/wastage", label: "Wastage", icon: Trash2 },
      { href: "/recipes", label: "Recipes", icon: BookOpen },
      { href: "/menu", label: "Menu", icon: Utensils },
      { href: "/purchases", label: "Purchases", icon: ShoppingCart },
      { href: "/suppliers", label: "Suppliers", icon: Store },
    ],
  },
  {
    label: "Management",
    items: [
      { href: "/reports", label: "Reports", icon: BarChart3 },
      { href: "/staff", label: "Staff", icon: Users },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_NAV = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/orders", label: "Orders", icon: ClipboardList },
  { href: "/orders/new", label: "New", icon: Plus },
  { href: "/tables", label: "Tables", icon: Utensils },
  { href: "/kitchen", label: "Kitchen", icon: ChefHat },
  { href: "/deliveries", label: "Deliveries", icon: Truck },
];

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const { isConfigured } = getSupabaseEnv();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setJumpOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!isConfigured) {
      setRoleLoaded(true);
      return;
    }
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) {
        setRoleLoaded(true);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();
      if (data) setProfile(data as Profile);
      setRoleLoaded(true);
    });
  }, [isConfigured]);

  const role: StaffRole | null = profile?.role || null;
  const homeHref = getDefaultRouteForRole(role);
  const routeAllowed = !isConfigured || !roleLoaded || !role || canAccessRoute(role, pathname);

  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => {
      // Only show standalone Wastage link for Kitchen (Admin/Manager already see Inventory tabs)
      if (item.href === "/inventory/wastage" && role !== "kitchen") return false;
      if (!isConfigured) return true;
      if (!role) return false;
      return canAccessRoute(role, item.href);
    }),
  })).filter((s) => s.items.length > 0);

  const visibleMobileNav = MOBILE_NAV.filter((item) => {
    if (!isConfigured) return true;
    if (!role) return false;
    return canAccessRoute(role, item.href);
  }).slice(0, 5);

  const handleSignOut = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    window.location.href = "/login";
  };

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col border-r border-black/[0.08] bg-white">
      <div className="flex h-16 items-center justify-between px-4">
        <Link href={homeHref} className="focus:outline-none">
          <BellaLogo />
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-[#595753] transition-colors hover:bg-[#F1F0EC] lg:hidden"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>

      <div className="space-y-2 px-4 pb-2">
        {(!isConfigured || canCreateOrders(role)) && (
          <Link
            href="/orders/new"
            onClick={() => setMobileOpen(false)}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-[#C9331A] px-3 text-[13px] font-medium text-white transition-colors hover:bg-[#AE2912]"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            New order
          </Link>
        )}
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            setJumpOpen(true);
          }}
          className="flex h-9 w-full items-center justify-between rounded-lg border border-black/[0.09] bg-[#F7F7F5] px-2.5 text-[12px] text-[#84817B] transition-colors hover:bg-[#F1F0EC] hover:text-[#181817]"
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" strokeWidth={1.6} />
            Quick jump
          </span>
          <kbd className="rounded border border-black/[0.08] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#84817B]">
            ⌘K
          </kbd>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4">
        {!roleLoaded ? (
          <div className="mt-6 space-y-2 px-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-8 rounded-lg bg-[#F1F0EC]" />
            ))}
          </div>
        ) : (
          visibleSections.map((section, idx) => (
            <div key={section.label} className={idx === 0 ? "mt-4" : "mt-6"}>
              <div className="mb-1.5 px-2.5 text-[11px] font-medium text-[#84817B]">
                {section.label}
              </div>
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={`flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors ${
                        active
                          ? "bg-[#FDF2F0] font-medium text-[#A82712]"
                          : "font-normal text-[#595753] hover:bg-[#F7F7F5] hover:text-[#181817]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-[#C9331A]" : "text-[#84817B]"
                        }`}
                        strokeWidth={1.6}
                      />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </nav>

      <div className="border-t border-black/[0.08] p-3">
        <div className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-[#181817]">
              {profile?.full_name || "Bella Bite staff"}
            </div>
            <div className="truncate text-[11px] text-[#84817B]">
              {role ? getRoleDisplayLabel(role) : isConfigured ? "Loading role..." : "Setup mode"}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign out"
            className="rounded-lg p-1.5 text-[#84817B] transition-colors hover:bg-[#F1F0EC] hover:text-[#181817]"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F7F7F5] text-[#181817]">
      {/* Desktop Sidebar */}
      <aside className="no-print sticky top-0 hidden h-screen w-[248px] shrink-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 h-full w-[248px]">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-black/[0.08] bg-[#F7F7F5]/95 px-4 py-3 backdrop-blur sm:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-black/[0.1] bg-white p-2 text-[#181817] lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" strokeWidth={1.6} />
            </button>
            <div>
              <h1 className="text-[18px] font-semibold leading-tight tracking-tight text-[#181817]">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-0.5 text-[13px] text-[#84817B]">{subtitle}</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setJumpOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12px] text-[#595753] transition-colors hover:bg-[#F1F0EC] lg:hidden"
              aria-label="Quick search"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            {routeAllowed && actions}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 pb-24 sm:p-8 lg:pb-8">
          {!routeAllowed ? (
            <div className="mx-auto mt-12 max-w-md rounded-2xl border border-black/[0.08] bg-white p-8 text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#FDF2F0] text-[#C9331A]">
                <Lock className="h-5 w-5" strokeWidth={1.6} />
              </div>
              <h2 className="text-[17px] font-semibold text-[#181817]">
                Access restricted
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[#595753]">
                Your account role (<strong>{getRoleDisplayLabel(role)}</strong>) does not have permission to view this page.
              </p>
              <Link
                href={homeHref}
                className="mt-5 inline-flex h-9 items-center justify-center rounded-lg bg-[#C9331A] px-4 text-[13px] font-medium text-white hover:bg-[#AE2912]"
              >
                Go to your home screen
              </Link>
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb Bar — Scoped strictly to the logged-in role */}
      {visibleMobileNav.length > 0 && (
        <nav
          className="no-print fixed inset-x-0 bottom-0 z-40 grid border-t border-black/[0.08] bg-white/95 px-1 py-1.5 backdrop-blur lg:hidden"
          style={{ gridTemplateColumns: `repeat(${visibleMobileNav.length}, minmax(0, 1fr))` }}
        >
          {visibleMobileNav.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/orders/new" ? pathname === "/orders/new" : isActive(item.href);
            const isNew = item.href === "/orders/new";
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[11px] font-medium transition-colors ${
                  isNew ? "text-[#C9331A]" : active ? "text-[#181817]" : "text-[#84817B]"
                }`}
              >
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-full ${
                    isNew ? "bg-[#C9331A] text-white" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={isNew ? 2 : 1.6} />
                </div>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <QuickJumpModal open={jumpOpen} onClose={() => setJumpOpen(false)} role={role} />
    </div>
  );
}
