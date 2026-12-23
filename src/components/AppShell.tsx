"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bike,
  BookOpen,
  CalendarClock,
  ChefHat,
  ClipboardList,
  Clock,
  CreditCard,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ScrollText,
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
import { OfflineSyncBar } from "./OfflineSyncBar";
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
      { href: "/menu", label: "Menu", icon: ScrollText },
      { href: "/purchases", label: "Purchases", icon: ShoppingCart },
      { href: "/suppliers", label: "Suppliers", icon: Store },
    ],
  },
  {
    label: "Management",
    items: [
      { href: "/shifts", label: "Shifts", icon: Clock },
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

interface StaffAuthContextValue {
  profile: Profile | null;
  role: StaffRole | null;
  roleLoaded: boolean;
}

const StaffAuthContext = createContext<StaffAuthContextValue>({
  profile: null,
  role: null,
  roleLoaded: false,
});

export function useStaffAuth() {
  return useContext(StaffAuthContext);
}

export function AppShell({
  title,
  subtitle,
  actions,
  defaultSidebarCollapsed = false,
  hideNewOrderButton = false,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  defaultSidebarCollapsed?: boolean;
  hideNewOrderButton?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(defaultSidebarCollapsed);
  const [jumpOpen, setJumpOpen] = useState(false);

  // Restore saved desktop sidebar preference on non-forced-collapsed pages
  useEffect(() => {
    if (defaultSidebarCollapsed) return;
    try {
      const saved = window.localStorage.getItem("bb_sidebar_collapsed");
      if (saved === "true") setSidebarCollapsed(true);
      if (saved === "false") setSidebarCollapsed(false);
    } catch {
      // ignore storage errors
    }
  }, [defaultSidebarCollapsed]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      if (!defaultSidebarCollapsed) {
        try {
          window.localStorage.setItem("bb_sidebar_collapsed", String(next));
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
  };
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  const [activeShiftLabel, setActiveShiftLabel] = useState<string | null>(null);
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
      if (data) {
        const p = data as Profile;
        setProfile(p);
        if (["admin", "manager", "cashier"].includes(p.role)) {
          const { data: shift } = await supabase
            .from("staff_shifts")
            .select("opened_at")
            .eq("status", "open")
            .order("opened_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (shift?.opened_at) {
            setActiveShiftLabel(
              new Date(shift.opened_at).toLocaleTimeString("en-PK", {
                hour: "2-digit",
                minute: "2-digit",
              })
            );
          }
        }
      }
      setRoleLoaded(true);
    });
  }, [isConfigured]);

  const role: StaffRole | null = profile?.is_active === false ? null : profile?.role || null;
  const homeHref = getDefaultRouteForRole(role);
  const routeAllowed = !isConfigured || (roleLoaded && Boolean(role) && canAccessRoute(role, pathname));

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
    if (href === "/riders") return pathname === "/riders";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const initials = (profile?.full_name || "BB")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join("");

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="bb-sidebar-bg flex h-full flex-col text-white">
      {/* Brand header */}
      <div
        className={`flex h-16 items-center ${
          collapsed ? "justify-center px-2" : "justify-between px-4"
        }`}
      >
        {!collapsed && (
          <Link href={homeHref} className="focus:outline-none">
            <div className="flex items-center gap-2.5">
              <div
                aria-label="KODNOD"
                className="h-9 w-9 shrink-0 rounded-xl bg-[#32486C] shadow-sm ring-1 ring-white/20"
                style={{
                  backgroundImage: "url('/kodnod-logo.png')",
                  backgroundRepeat: "no-repeat",
                  backgroundSize: "auto 88%",
                  backgroundPosition: "-1px center",
                }}
              />
              <div className="leading-tight">
                <div className="text-[16px] font-bold tracking-tight text-white">
                  KodDine
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/75">
                  <img
                    src="/bella-bite-logo.png"
                    alt="Bella Bite"
                    className="h-3.5 w-3.5 rounded-full bg-white object-contain"
                  />
                  <span>Bella Bite · Mansehra</span>
                </div>
              </div>
            </div>
          </Link>
        )}
        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          className="hidden h-8 w-8 items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/15 hover:text-white lg:inline-flex"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.6} />
          ) : (
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.6} />
          )}
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-white/80 transition-colors hover:bg-white/15 lg:hidden"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>

      {/* Blink-style staff profile + shift badge card */}
      {!collapsed && (
        <div className="mx-3 mb-3 flex items-center gap-2.5 rounded-xl bg-white/10 p-2.5 ring-1 ring-white/10 backdrop-blur-sm">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-0.5 shadow-sm">
            <img
              src="/bella-bite-logo.png"
              alt="Bella Bite"
              className="h-full w-full object-contain"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-white">
              {profile?.full_name || "Bella Bite staff"}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-white/75">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeShiftLabel ? "bg-emerald-400" : "bg-white/40"
                }`}
              />
              <span className="truncate">
                {role ? getRoleDisplayLabel(role) : "Staff"}
                {activeShiftLabel ? ` · Shift ${activeShiftLabel}` : ""}
              </span>
            </div>
          </div>
        </div>
      )}

      <div className={collapsed ? "space-y-2 px-2 pb-2" : "space-y-2 px-3 pb-2"}>
        {!hideNewOrderButton && (!isConfigured || canCreateOrders(role)) && (
          <Link
            href="/orders/new"
            onClick={() => setMobileOpen(false)}
            title="New order"
            aria-label="New order"
            className={`flex h-10 items-center justify-center rounded-xl bg-white text-[13px] font-semibold text-[#8C2113] shadow-sm transition-colors hover:bg-white/95 ${
              collapsed ? "mx-auto w-10" : "w-full gap-2 px-3"
            }`}
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
            {!collapsed && <span>Create Order</span>}
          </Link>
        )}
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            setJumpOpen(true);
          }}
          title="Quick jump (⌘K)"
          aria-label="Quick jump"
          className={`flex h-9 items-center rounded-xl bg-white/10 text-[12px] text-white/80 ring-1 ring-white/10 transition-colors hover:bg-white/15 hover:text-white ${
            collapsed ? "mx-auto w-9 justify-center" : "w-full justify-between px-2.5"
          }`}
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" strokeWidth={1.6} />
            {!collapsed && <span>Quick jump</span>}
          </span>
          {!collapsed && (
            <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white/85">
              ⌘K
            </kbd>
          )}
        </button>
      </div>

      <nav className={`flex-1 overflow-y-auto pb-4 ${collapsed ? "px-2" : "px-3"}`}>
        {!roleLoaded ? (
          <div className="mt-6 space-y-2 px-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-8 rounded-lg bg-white/10" />
            ))}
          </div>
        ) : (
          visibleSections.map((section, idx) => (
            <div key={section.label} className={idx === 0 ? "mt-3" : collapsed ? "mt-3" : "mt-5"}>
              {!collapsed && (
                <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-white/50">
                  {section.label}
                </div>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      title={collapsed ? item.label : undefined}
                      aria-label={collapsed ? item.label : undefined}
                      className={`group relative flex h-9 items-center rounded-xl text-[13px] transition-colors ${
                        collapsed ? "mx-auto w-9 justify-center" : "gap-2.5 px-3"
                      } ${
                        active
                          ? "bg-white font-semibold text-[#8C2113] shadow-xs"
                          : "font-normal text-white/82 hover:bg-white/12 hover:text-white"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-[#C9331A]" : "text-white/75"
                        }`}
                        strokeWidth={active ? 2 : 1.6}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {collapsed && (
                        <span className="pointer-events-none absolute left-full z-50 ml-2.5 whitespace-nowrap rounded-md bg-[#181817] px-2 py-1 text-[12px] font-medium text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus:opacity-100">
                          {item.label}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </nav>

      <div className="border-t border-white/12 p-3">
        <button
          type="button"
          onClick={handleSignOut}
          title="Sign out"
          aria-label="Sign out"
          className={`flex h-9 w-full items-center rounded-xl text-[13px] font-medium text-white/85 transition-colors hover:bg-white/12 hover:text-white ${
            collapsed ? "justify-center" : "gap-2.5 px-3"
          }`}
        >
          <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.6} />
          {!collapsed && <span>Logout</span>}
        </button>
      </div>
    </div>
  );

  return (
    <StaffAuthContext.Provider value={{ profile, role, roleLoaded }}>
    <div className="flex min-h-screen bg-[#F5F6F9] text-[#18181B]">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print sticky top-0 hidden h-screen shrink-0 transition-[width] duration-150 lg:block ${
          sidebarCollapsed ? "w-[68px]" : "w-[248px]"
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 h-full w-[252px] shadow-2xl">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] bg-white/95 px-4 py-3 backdrop-blur sm:px-8">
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
            <OfflineSyncBar />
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
          {isConfigured && !roleLoaded ? (
            <div className="flex min-h-[240px] items-center justify-center text-[13px] text-[#84817B]">
              Verifying staff session...
            </div>
          ) : !routeAllowed ? (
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
          className="no-print fixed inset-x-0 bottom-0 z-40 grid border-t border-black/[0.08] bg-white/95 px-1 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur lg:hidden"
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
    </StaffAuthContext.Provider>
  );
}
