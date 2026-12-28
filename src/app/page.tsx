import React from "react";
import Link from "next/link";
import { ChefHat, Package, Truck, Utensils } from "lucide-react";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { RestaurantPreview } from "@/components/marketing/RestaurantPreview";

const STEPS = [
  [
    "01",
    "Set up the restaurant",
    "Tables, menu categories, recipes, tax rates, and delivery fees stay in one place.",
  ],
  [
    "02",
    "Add your staff",
    "Admin creates cashier, kitchen, and rider logins. Each person only sees their own screens.",
  ],
  [
    "03",
    "Run the day",
    "Orders hit the kitchen board, prep deducts stock by recipe, and shifts close against cash.",
  ],
] as const;

const CAPABILITIES = [
  {
    icon: Utensils,
    title: "Tables & POS",
    body: "Dine-in, takeaway, and delivery orders with offline queue safety and instant KOT printing.",
  },
  {
    icon: ChefHat,
    title: "Kitchen board",
    body: "Live station tickets across fast food, Chinese, drinks, and desserts with cooking notes.",
  },
  {
    icon: Package,
    title: "Stock & recipes",
    body: "Ingredients, suppliers, receiving, wastage, and automatic recipe-based stock deduction.",
  },
  {
    icon: Truck,
    title: "Riders & cash",
    body: "Dispatch riders, track COD handovers, verify digital transfers, and reconcile shifts.",
  },
] as const;

export default function HomePage() {
  return (
    <MarketingShell>
      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 lg:grid-cols-2 lg:py-24">
        <div className="ks-rise space-y-6">
          <p className="text-sm font-medium text-[#245fa5]">
            Restaurant management by KODNOD
          </p>
          <h1 className="text-4xl leading-[1.08] font-semibold tracking-[-0.03em] text-[#1d2530] md:text-5xl lg:text-[3.5rem]">
            Run the floor, kitchen, and cash from one screen.
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-[#64748b]">
            Kodine keeps dine-in tables, takeaway, delivery riders, kitchen tickets,
            recipes, stock, and shift cash inside one workspace. The preview on the
            right uses sample service data, not live records.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/login"
              className="inline-flex h-11 items-center justify-center rounded-lg bg-[#245fa5] px-6 text-sm font-medium text-white transition-colors hover:bg-[#194d88]"
            >
              Sign in
            </Link>
            <Link
              href="/features"
              className="inline-flex h-11 items-center justify-center rounded-lg border border-[#cbd5e1] bg-white px-6 text-sm font-medium text-[#1d2530] transition-colors hover:bg-[#f8fafc]"
            >
              See features
            </Link>
          </div>
        </div>

        <RestaurantPreview />
      </section>

      {/* 3-step onboarding rhythm */}
      <section className="mx-auto grid max-w-6xl gap-4 px-6 pb-8 sm:grid-cols-3">
        {STEPS.map(([num, title, body], index) => (
          <div
            key={num}
            className="ks-rise rounded-xl border border-[#e2e8f0] bg-white p-6"
            style={{ animationDelay: `${index * 110}ms` }}
          >
            <p className="tabular-nums text-sm font-medium text-[#245fa5]">
              {num}
            </p>
            <h2 className="mt-2 text-lg font-semibold text-[#1d2530]">
              {title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#64748b]">
              {body}
            </p>
          </div>
        ))}
      </section>

      {/* 4-column capabilities */}
      <section className="mx-auto grid max-w-6xl gap-4 px-6 py-12 md:grid-cols-2 lg:grid-cols-4">
        {CAPABILITIES.map(({ icon: Icon, title, body }) => (
          <div
            key={title}
            className="space-y-3 rounded-xl border border-[#e2e8f0] bg-white p-5 transition-transform duration-200 hover:-translate-y-0.5"
          >
            <Icon className="h-5 w-5 text-[#245fa5]" strokeWidth={1.75} />
            <h2 className="font-semibold text-[#1d2530]">{title}</h2>
            <p className="text-sm leading-relaxed text-[#64748b]">{body}</p>
          </div>
        ))}
      </section>

      {/* Dark slate closing CTA */}
      <section className="mx-auto max-w-6xl px-6 pb-8">
        <div className="flex flex-col justify-between gap-6 rounded-2xl bg-[#161e27] px-8 py-10 text-white md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">
              One restaurant. One workspace.
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/70">
              Built by KODNOD Digital Systems. Orders, kitchen prep, inventory,
              deliveries, and shift cash stay connected under one roof.
            </p>
          </div>
          <Link
            href="/login"
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg bg-white px-6 text-sm font-medium text-[#161e27] transition-colors hover:bg-slate-100"
          >
            Get started
          </Link>
        </div>
      </section>
    </MarketingShell>
  );
}
