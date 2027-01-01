"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  BarChart3,
  Bike,
  BookOpen,
  CalendarClock,
  ChefHat,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  LayoutDashboard,
  Package,
  Plus,
  Receipt,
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
import { DialogFrame } from "@/components/ui/DialogFrame";
import { canAccessRoute } from "@/lib/auth/permissions";
import { INVENTORY_ENABLED } from "@/lib/features";
import type { StaffRole } from "@/types/database";

interface QuickItem {
  label: string;
  group: string;
  href: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const QUICK_ITEMS: QuickItem[] = [
  { label: "New dine-in order", group: "Quick actions", href: "/orders/new?type=dine_in", keywords: "create table order pos bill", icon: Plus },
  { label: "New takeaway order", group: "Quick actions", href: "/orders/new?type=takeaway", keywords: "create pickup parcel", icon: Plus },
  { label: "New delivery order", group: "Quick actions", href: "/orders/new?type=delivery", keywords: "create rider address cod", icon: Plus },
  ...(INVENTORY_ENABLED
    ? [
        { label: "Receive purchased stock", group: "Quick actions" as const, href: "/inventory/receiving", keywords: "purchase grn kg g add stock", icon: ArrowDownToLine },
        { label: "Record wastage", group: "Quick actions" as const, href: "/inventory/wastage", keywords: "expired damaged discard loss", icon: Trash2 },
        { label: "Physical stock count", group: "Quick actions" as const, href: "/inventory/counts", keywords: "audit variance adjust", icon: ClipboardCheck },
      ]
    : []),

  { label: "Overview dashboard", group: "Pages", href: "/dashboard", keywords: "home sales kpi summary", icon: LayoutDashboard },
  { label: "Orders", group: "Pages", href: "/orders", keywords: "list active bills invoices", icon: ClipboardList },
  { label: "Tables floor view", group: "Pages", href: "/tables", keywords: "dine in seats cleaning", icon: Utensils },
  { label: "Reservations", group: "Pages", href: "/reservations", keywords: "booking schedule guest", icon: CalendarClock },
  { label: "Kitchen board", group: "Pages", href: "/kitchen", keywords: "kds cooking prep ready", icon: ChefHat },
  { label: "Deliveries", group: "Pages", href: "/deliveries", keywords: "dispatch assign rider", icon: Truck },
  { label: "Riders", group: "Pages", href: "/riders", keywords: "drivers phone vehicle", icon: Bike },
  { label: "Rider cash settlements", group: "Pages", href: "/riders/settlements", keywords: "cod handover discrepancy", icon: Wallet },
  { label: "Payments & verification", group: "Pages", href: "/payments", keywords: "easypaisa jazzcash verify bank", icon: CreditCard },
  ...(INVENTORY_ENABLED
    ? [
        { label: "Inventory", group: "Pages" as const, href: "/inventory", keywords: "ingredients low stock", icon: Package },
        { label: "Stock ledger", group: "Pages" as const, href: "/inventory/movements", keywords: "movements history audit", icon: Package },
        { label: "Recipes & costing", group: "Pages" as const, href: "/recipes", keywords: "ingredients cost profit", icon: BookOpen },
      ]
    : []),
  { label: "Menu management", group: "Pages", href: "/menu", keywords: "items prices addons variants", icon: Utensils },
  ...(INVENTORY_ENABLED
    ? [
        { label: "Purchases", group: "Pages" as const, href: "/purchases", keywords: "orders po spend", icon: ShoppingCart },
        { label: "Suppliers", group: "Pages" as const, href: "/suppliers", keywords: "vendors contact phone", icon: Store },
      ]
    : []),
  { label: "Expenses", group: "Pages", href: "/expenses", keywords: "staff roti tea daily spend cost", icon: Receipt },
  { label: "Reports & CSV export", group: "Pages", href: "/reports", keywords: "sales analytics export", icon: BarChart3 },
  { label: "Staff & roles", group: "Pages", href: "/staff", keywords: "users admin cashier", icon: Users },
  { label: "Settings", group: "Pages", href: "/settings", keywords: "delivery fee address branding", icon: Settings },
];

export function QuickJumpModal({
  open,
  onClose,
  role,
}: {
  open: boolean;
  onClose: () => void;
  role: StaffRole | null;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const allowedItems = role
      ? QUICK_ITEMS.filter((i) => canAccessRoute(role, i.href.split("?")[0]))
      : [];
    const q = query.trim().toLowerCase();
    if (!q) return allowedItems;
    return allowedItems.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.keywords.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q)
    );
  }, [query, role]);

  if (!open) return null;

  const groups = Array.from(new Set(filtered.map((i) => i.group)));

  const dismiss = () => {
    setQuery("");
    onClose();
  };

  const go = (href: string) => {
    dismiss();
    router.push(href);
  };

  return (
    <DialogFrame
      open={open}
      label="Quick search"
      onClose={dismiss}
      className="items-start justify-center pt-[max(0.75rem,var(--bb-safe-top))] pr-[max(0.75rem,var(--bb-safe-right))] pb-[max(0.75rem,var(--bb-safe-bottom))] pl-[max(0.75rem,var(--bb-safe-left))] sm:pt-[min(8dvh,4rem)]"
    >
      <div className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-black/[0.1] bg-white shadow-xl">
        <div className="flex shrink-0 items-center gap-3 border-b border-black/[0.08] px-3 py-1.5 sm:px-4">
          <Search className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.6} />
          <input
            aria-label="Search pages and actions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filtered[0]) go(filtered[0].href);
            }}
            placeholder="Jump to a page or action..."
            className="min-h-11 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-ink-muted"
          />
          <button
            type="button"
            onClick={dismiss}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-subtle"
            aria-label="Close quick search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 max-h-[360px] flex-1 overflow-y-auto overscroll-contain p-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-ink-muted">
              No matching page or action for your role
            </div>
          ) : (
            groups.map((group) => (
              <div key={group} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-ink-muted">
                  {group}
                </div>
                {filtered
                  .filter((i) => i.group === group)
                  .map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.href}
                        type="button"
                        onClick={() => go(item.href)}
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-brand-soft hover:text-brand-hover"
                      >
                        <Icon className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.6} />
                        <span className="flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </div>
            ))
          )}
        </div>
      </div>
    </DialogFrame>
  );
}
