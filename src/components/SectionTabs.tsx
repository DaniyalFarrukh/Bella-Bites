"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface SectionTab {
  href: string;
  label: string;
}

export function SectionTabs({ tabs }: { tabs: SectionTab[] }) {
  const pathname = usePathname();
  return (
    <div className="mb-5 flex flex-wrap items-center gap-1 border-b border-black/[0.08]">
      {tabs.map((tab) => {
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
  { href: "/inventory", label: "Stock levels" },
  { href: "/inventory/receiving", label: "Receive stock" },
  { href: "/inventory/movements", label: "Stock ledger" },
  { href: "/inventory/wastage", label: "Wastage" },
  { href: "/inventory/counts", label: "Physical count" },
];

export const PAYMENT_TABS: SectionTab[] = [
  { href: "/payments", label: "Reconciliation queue" },
  { href: "/payments/followups", label: "Follow-up reminders" },
];

export const RIDER_TABS: SectionTab[] = [
  { href: "/deliveries", label: "Delivery board" },
  { href: "/riders", label: "Riders" },
  { href: "/riders/settlements", label: "Cash settlements" },
];
