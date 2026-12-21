"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStaffAuth } from "@/components/AppShell";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { canAccessRoute } from "@/lib/auth/permissions";

export interface SectionTab {
  href: string;
  label: string;
}

export function SectionTabs({ tabs }: { tabs: SectionTab[] }) {
  const pathname = usePathname();
  const { isConfigured } = getSupabaseEnv();
  const { role, roleLoaded } = useStaffAuth();

  if (isConfigured && !roleLoaded) return null;

  const visibleTabs = role
    ? tabs.filter((tab) => canAccessRoute(role, tab.href))
    : isConfigured
    ? []
    : tabs;

  if (visibleTabs.length <= 1) return null;

  return (
    <div className="mb-5 flex flex-wrap items-center gap-1 border-b border-black/[0.08]">
      {visibleTabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`-mb-px border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition-colors ${
              active
                ? "border-[#C9331A] text-[#181817]"
                : "border-transparent text-[#84817B] hover:text-[#181817]"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}

export const INVENTORY_TABS: SectionTab[] = [
  { href: "/inventory", label: "In stock now" },
  { href: "/inventory/receiving", label: "Receive stock" },
  { href: "/inventory/movements", label: "Stock history" },
  { href: "/inventory/wastage", label: "Wastage" },
  { href: "/inventory/counts", label: "Count stock" },
];

export const PAYMENT_TABS: SectionTab[] = [
  { href: "/payments", label: "Reconciliation queue" },
];

export const RIDER_TABS: SectionTab[] = [
  { href: "/deliveries", label: "Delivery board" },
  { href: "/riders", label: "Riders" },
  { href: "/riders/settlements", label: "Cash settlements" },
];
