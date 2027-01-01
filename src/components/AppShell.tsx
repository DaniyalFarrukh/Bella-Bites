"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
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
  Receipt,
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
import { OfflineSyncBar } from "./OfflineSyncBar";
import { QuickJumpModal } from "./QuickJumpModal";
import { DialogFrame } from "./ui/DialogFrame";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import {
  canAccessRoute,
  canCreateOrders,
  getDefaultRouteForRole,
  getRoleDisplayLabel,
  isStaffRole,
} from "@/lib/auth/permissions";
import { INVENTORY_ENABLED } from "@/lib/features";
import type { Profile, StaffRole } from "@/types/database";

const NAV_SECTIONS = [
  {
    label: "Operations",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/shifts", label: "Shifts", icon: Clock },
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
    label: INVENTORY_ENABLED ? "Stock & catalog" : "Catalog",
    items: [
      ...(INVENTORY_ENABLED
        ? [
            { href: "/inventory", label: "Inventory", icon: Package },
            { href: "/inventory/wastage", label: "Wastage", icon: Trash2 },
            { href: "/recipes", label: "Recipes", icon: BookOpen },
          ]
        : []),
      { href: "/menu", label: "Menu", icon: ScrollText },
      ...(INVENTORY_ENABLED
        ? [
            { href: "/purchases", label: "Purchases", icon: ShoppingCart },
            { href: "/suppliers", label: "Suppliers", icon: Store },
          ]
        : []),
    ],
  },
  {
    label: "Management",
    items: [
      { href: "/expenses", label: "Expenses", icon: Receipt },
      { href: "/reports", label: "Reports", icon: BarChart3 },
      { href: "/staff", label: "Staff", icon: Users },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

const MOBILE_NAV = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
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
        if (p.is_active && (p.role === "admin" || p.role === "cashier")) {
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

  const role = profile?.is_active && isStaffRole(profile.role) ? profile.role : null;

  const refreshActiveShift = useCallback(async () => {
    if (!isConfigured || (role !== "admin" && role !== "cashier")) {
      setActiveShiftLabel(null);
      return;
    }
    const supabase = createClient();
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
    } else {
      setActiveShiftLabel(null);
    }
  }, [isConfigured, role]);

  useEffect(() => {
    refreshActiveShift();
  }, [refreshActiveShift, pathname]);

  useRealtimeRefresh(["staff_shifts"], refreshActiveShift, {
    enabled: isConfigured && (role === "admin" || role === "cashier"),
  });

  const homeHref = getDefaultRouteForRole(role);
  const routeAllowed = !isConfigured || (roleLoaded && Boolean(role) && canAccessRoute(role, pathname));

  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => {
      // Admins can reach wastage from the Inventory tabs.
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
    if (href === "/dashboard") return pathname === "/dashboard";
    if (href === "/riders") return pathname === "/riders";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const renderSidebarContent = (collapsed: boolean, inDrawer = false) => (
    <div className="bb-sidebar-bg flex h-full min-h-0 flex-col overflow-y-auto text-white">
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
                  Kodine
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
          className={`${inDrawer ? "hidden" : "inline-flex"} h-8 w-8 items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/15 hover:text-white`}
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
          className={`${inDrawer ? "flex" : "hidden"} size-11 shrink-0 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-white/15`}
          aria-label="Close menu"
        >
          <X className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>

      {/* Blink-style staff profile + shift badge card */}
      {!collapsed && (
        <div className="mx-3 mb-3 flex items-center gap-2.5 rounded-xl bg-white/10 p-2.5 ring-1 ring-white/10">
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
            {role === "admin" || role === "cashier" ? (
              <Link
                href="/shifts"
                className="flex items-center gap-1.5 text-[11px] text-white/80 hover:text-white"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    activeShiftLabel ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                <span className="truncate">
                  {getRoleDisplayLabel(role)}
                  {activeShiftLabel ? " · Shift open" : " · No shift (Open)"}
                </span>
              </Link>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-white/75">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white/40" />
                <span className="truncate">{role ? getRoleDisplayLabel(role) : "Staff"}</span>
              </div>
            )}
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
            className={`flex h-10 items-center justify-center rounded-xl bg-white text-[13px] font-semibold text-navy shadow-sm transition-colors hover:bg-white/95 ${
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

      <nav aria-label="Portal pages" className={`min-h-32 flex-1 overflow-y-auto overscroll-contain pb-4 ${collapsed ? "px-2" : "px-3"}`}>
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
                <div className="mb-2 mt-5 px-2.5 text-[11px] font-medium text-white/55 first:mt-1">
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
                      className={`group relative flex h-11 items-center rounded-xl text-[13px] transition-colors xl:h-9 ${
                        collapsed ? "mx-auto w-9 justify-center" : "gap-2.5 px-3"
                      } ${
                        active
                          ? "bg-white font-semibold text-navy shadow-xs"
                          : "font-normal text-white/82 hover:bg-white/12 hover:text-white"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-brand" : "text-white/75"
                        }`}
                        strokeWidth={active ? 2 : 1.6}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {collapsed && (
                        <span className="pointer-events-none absolute left-full z-50 ml-2.5 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-[12px] font-medium text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 group-focus:opacity-100">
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
    <div className="flex min-h-dvh bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print sticky top-0 hidden h-dvh shrink-0 transition-[width] duration-150 xl:block ${
          sidebarCollapsed ? "w-[68px]" : "w-[248px]"
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      <DialogFrame open={mobileOpen} onClose={() => setMobileOpen(false)} label="Navigation">
        <aside className="bb-sidebar-bg h-full w-[min(18rem,90%)] pt-[var(--bb-safe-top)] pb-[var(--bb-safe-bottom)] pl-[var(--bb-safe-left)] shadow-2xl">
          {renderSidebarContent(false, true)}
        </aside>
      </DialogFrame>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bb-app-header no-print sticky top-0 z-30 flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] bg-white/95 px-3 pt-[calc(0.5rem+var(--bb-safe-top))] pb-2 backdrop-blur sm:gap-3 sm:px-6 xl:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-black/[0.1] bg-white text-foreground xl:hidden"
              aria-label="Open menu"
              aria-haspopup="dialog"
              aria-expanded={mobileOpen}
            >
              <Menu className="h-4 w-4" strokeWidth={1.6} />
            </button>
            <div className="min-w-0 wrap-anywhere">
              <h1 className="text-base font-semibold leading-tight tracking-tight text-foreground sm:text-lg">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-0.5 text-[13px] text-ink-muted">{subtitle}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <OfflineSyncBar />
            <button
              type="button"
              onClick={() => setJumpOpen(true)}
              className="inline-flex size-11 items-center justify-center rounded-lg border border-black/[0.1] bg-white text-ink-secondary transition-colors hover:bg-subtle xl:hidden"
              aria-label="Quick search"
              aria-haspopup="dialog"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>
          {routeAllowed && actions && (
            <div className="bb-app-actions flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">{actions}</div>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-3 pt-4 pb-[calc(var(--bb-mobile-nav-height)+1.5rem)] sm:px-6 sm:pt-6 xl:px-8 xl:pt-8 xl:pb-8">
          {isConfigured && !roleLoaded ? (
            <div className="flex min-h-[240px] items-center justify-center text-[13px] text-ink-muted">
              Verifying staff session...
            </div>
          ) : !routeAllowed ? (
            <div className="mx-auto mt-12 max-w-md rounded-2xl border border-black/[0.08] bg-white p-8 text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand">
                <Lock className="h-5 w-5" strokeWidth={1.6} />
              </div>
              <h2 className="text-[17px] font-semibold text-foreground">
                Access restricted
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-secondary">
                Your account role (<strong>{getRoleDisplayLabel(role)}</strong>) does not have permission to view this page.
              </p>
              <Link
                href={homeHref}
                className="mt-5 inline-flex h-9 items-center justify-center rounded-lg bg-brand px-4 text-[13px] font-medium text-white hover:bg-brand-hover"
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
          aria-label="Quick navigation"
          className="no-print fixed inset-x-0 bottom-0 z-40 grid h-[var(--bb-mobile-nav-height)] border-t border-black/[0.08] bg-white/95 pt-1 pb-[calc(0.25rem+var(--bb-safe-bottom))] pr-[max(0.25rem,var(--bb-safe-right))] pl-[max(0.25rem,var(--bb-safe-left))] backdrop-blur xl:hidden"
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
                aria-current={pathname === item.href ? "page" : undefined}
                className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 text-center text-[11px] leading-tight font-medium transition-colors ${
                  isNew ? "text-brand" : active ? "text-foreground" : "text-ink-muted"
                }`}
              >
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-full ${
                    isNew ? "bg-brand text-white" : ""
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
