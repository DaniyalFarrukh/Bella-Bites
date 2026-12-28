import React from "react";
import type { Metadata } from "next";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export const metadata: Metadata = {
  title: "About — Kodine Restaurant Management",
  description:
    "About Kodine by KODNOD Digital Systems — calm, dependable restaurant operations software.",
};

const PRINCIPLES = [
  [
    "One workspace",
    "Floor tables, kitchen tickets, stock movements, rider cash, and payments stay connected instead of living in separate spreadsheets.",
  ],
  [
    "Role-based access",
    "Admin, Cashier, Kitchen, and Rider logins each open directly into the screens needed for their shift.",
  ],
  [
    "Server-verified math",
    "Order prices, discounts, tax, recipe deductions, and shift drawer totals are calculated atomically in Postgres.",
  ],
  [
    "Built for real outages",
    "Offline order queueing and instant thermal KOT printing keep service moving when restaurant Wi-Fi drops.",
  ],
] as const;

export default function AboutPage() {
  return (
    <MarketingShell>
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 lg:grid-cols-2 lg:py-24">
        <div className="space-y-5">
          <p className="text-sm font-medium text-[#245fa5]">
            KODNOD Digital Systems
          </p>
          <h1 className="text-4xl font-semibold tracking-[-0.03em] text-[#1d2530]">
            About Kodine
          </h1>
          <p className="text-base leading-relaxed text-[#64748b]">
            Kodine is KODNOD&apos;s restaurant management workspace — built to give
            busy restaurants calm, dependable control over daily service.
          </p>
          <p className="text-base leading-relaxed text-[#64748b]">
            Instead of piecing together a separate POS app, WhatsApp notes for
            riders, and end-of-night Excel sheets for stock, every order updates the
            kitchen, ingredient ledger, and shift cash drawer together.
          </p>
          <p className="text-base leading-relaxed text-[#64748b]">
            Admins manage staff accounts, menu pricing, recipes, verification
            queues, and settings. Everyone else works inside focused, distraction-free
            screens built for speed during peak hours.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {PRINCIPLES.map(([title, body]) => (
            <div
              key={title}
              className="rounded-xl border border-[#e2e8f0] bg-white p-5"
            >
              <h2 className="text-base font-semibold text-[#1d2530]">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#64748b]">
                {body}
              </p>
            </div>
          ))}
        </div>
      </section>
    </MarketingShell>
  );
}
