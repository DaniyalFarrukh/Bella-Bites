"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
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
  MessageSquare,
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
} from "lucide-react";
import { canAccessRoute } from "@/lib/auth/permissions";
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
  { label: "Receive purchased stock", group: "Quick actions", href: "/inventory/receiving", keywords: "purchase grn kg g add stock", icon: ArrowDownToLine },
  { label: "Record wastage", group: "Quick actions", href: "/inventory/wastage", keywords: "expired damaged discard loss", icon: Trash2 },
  { label: "Physical stock count", group: "Quick actions", href: "/inventory/counts", keywords: "audit variance adjust", icon: ClipboardCheck },
  { label: "Payment follow-up queue", group: "Quick actions", href: "/payments/followups", keywords: "whatsapp reminder pending", icon: MessageSquare },

  { label: "Overview dashboard", group: "Pages", href: "/", keywords: "home sales kpi summary", icon: LayoutDashboard },
  { label: "Orders", group: "Pages", href: "/orders", keywords: "list active bills invoices", icon: ClipboardList },
  { label: "Tables floor view", group: "Pages", href: "/tables", keywords: "dine in seats cleaning", icon: Utensils },
  { label: "Reservations", group: "Pages", href: "/reservations", keywords: "booking schedule guest", icon: CalendarClock },
  { label: "Kitchen board", group: "Pages", href: "/kitchen", keywords: "kds cooking prep ready", icon: ChefHat },
  { label: "Deliveries", group: "Pages", href: "/deliveries", keywords: "dispatch assign rider", icon: Truck },
  { label: "Riders", group: "Pages", href: "/riders", keywords: "drivers phone vehicle", icon: Bike },
  { label: "Rider cash settlements", group: "Pages", href: "/riders/settlements", keywords: "cod handover discrepancy", icon: Wallet },
  { label: "Payments & verification", group: "Pages", href: "/payments", keywords: "easypaisa jazzcash verify bank", icon: CreditCard },
  { label: "Inventory", group: "Pages", href: "/inventory", keywords: "ingredients low stock", icon: Package },
  { label: "Stock ledger", group: "Pages", href: "/inventory/movements", keywords: "movements history audit", icon: Package },
  { label: "Recipes & costing", group: "Pages", href: "/recipes", keywords: "ingredients cost profit", icon: BookOpen },
  { label: "Menu management", group: "Pages", href: "/menu", keywords: "items prices addons variants", icon: Utensils },
  { label: "Purchases", group: "Pages", href: "/purchases", keywords: "orders po spend", icon: ShoppingCart },
  { label: "Suppliers", group: "Pages", href: "/suppliers", keywords: "vendors contact phone", icon: Store },
  { label: "Reports & CSV export", group: "Pages", href: "/reports", keywords: "sales analytics export", icon: BarChart3 },
  { label: "Staff & roles", group: "Pages", href: "/staff", keywords: "users admin manager cashier", icon: Users },
  { label: "Settings", group: "Pages", href: "/settings", keywords: "tax gst delivery fee address", icon: Settings },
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
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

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

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[12vh]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-black/[0.1] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-black/[0.08] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[#84817B]" strokeWidth={1.6} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && filtered[0]) go(filtered[0].href);
            }}
            placeholder="Jump to a page or action..."
            className="w-full bg-transparent text-[13px] text-[#181817] outline-none placeholder:text-[#A4A19B]"
          />
          <kbd className="hidden rounded border border-black/[0.1] bg-[#F7F7F5] px-1.5 py-0.5 font-mono text-[10px] text-[#84817B] sm:inline">
            Esc
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-[#84817B]">
              No matching page or action for your role
            </div>
          ) : (
            groups.map((group) => (
              <div key={group} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-[#84817B]">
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
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#181817] transition-colors hover:bg-[#FDF2F0] hover:text-[#A82712]"
                      >
                        <Icon className="h-4 w-4 shrink-0 text-[#84817B]" strokeWidth={1.6} />
                        <span className="flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
