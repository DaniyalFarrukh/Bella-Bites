import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export const metadata: Metadata = {
  title: "Pricing — Kodine Restaurant Management",
  description:
    "Product rollout tiers for single-location kitchens, full-service delivery restaurants, and multi-branch teams.",
};

const PLANS = [
  {
    name: "Starter",
    tagline: "Counter POS, kitchen board, and daily orders.",
    features: [
      "Dine-in tables, takeaway, and delivery POS",
      "Kitchen board with thermal KOT printing",
      "Offline order queue with automatic sync",
      "Admin and cashier staff logins",
    ],
    highlighted: false,
  },
  {
    name: "Restaurant",
    tagline: "Full floor, recipe stock, riders, and cash control.",
    features: [
      "Everything in Starter",
      "Recipe builder & automatic stock deduction",
      "Suppliers, purchase receiving & bulk stock counts",
      "Rider dispatch, COD settlements & shift Z-reports",
      "EasyPaisa / JazzCash / bank verification queue",
    ],
    highlighted: true,
  },
  {
    name: "Multi-Branch",
    tagline: "Central setup and rollout across multiple outlets.",
    features: [
      "Everything in Restaurant",
      "Dedicated branch onboarding with your team",
      "Tailored branch configuration & multi-outlet rollout",
      "Priority support for kitchen & POS hardware",
    ],
    highlighted: false,
  },
] as const;

export default function PricingPage() {
  return (
    <MarketingShell>
      <section className="mx-auto max-w-6xl space-y-10 px-6 py-16">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-4xl font-semibold tracking-[-0.03em] text-[#1d2530]">
            Pricing
          </h1>
          <p className="text-base leading-relaxed text-[#64748b]">
            These plans describe the product direction and are not charged inside
            the app yet. Contact KODNOD for rollout pricing based on your outlets
            and hardware.
          </p>
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-6 ${
                plan.highlighted
                  ? "border-[#245fa5] shadow-[0_18px_36px_-14px_rgba(36,95,165,0.22)] md:-translate-y-1.5"
                  : "border-[#e2e8f0]"
              }`}
            >
              <div>
                {plan.highlighted && (
                  <p className="mb-2 text-xs font-medium text-[#245fa5]">
                    Most restaurants
                  </p>
                )}
                <h2 className="text-xl font-semibold text-[#1d2530]">
                  {plan.name}
                </h2>
                <p className="mt-1.5 text-sm text-[#64748b]">{plan.tagline}</p>

                <ul className="mt-6 space-y-2.5 text-sm text-[#334155]">
                  {plan.features.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#245fa5]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-8">
                <Link
                  href={plan.name === "Multi-Branch" ? "/contact" : "/login"}
                  className={`inline-flex h-10 w-full items-center justify-center rounded-lg text-sm font-medium transition-colors ${
                    plan.highlighted
                      ? "bg-[#245fa5] text-white hover:bg-[#194d88]"
                      : "border border-[#cbd5e1] bg-white text-[#1d2530] hover:bg-[#f8fafc]"
                  }`}
                >
                  {plan.name === "Multi-Branch" ? "Contact us" : "Get started"}
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>
    </MarketingShell>
  );
}
