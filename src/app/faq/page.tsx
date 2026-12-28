import React from "react";
import type { Metadata } from "next";
import { ChevronDown } from "lucide-react";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export const metadata: Metadata = {
  title: "FAQ — Kodine Restaurant Management",
  description:
    "Straight answers about offline orders, kitchen printing, staff roles, stock deduction, rider settlements, and shift closing.",
};

const FAQS = [
  [
    "What happens if the restaurant internet drops during service?",
    "If /orders/new is already open on the POS tablet or PC, new orders save safely in local storage and immediately open a thermal-friendly KOT print dialog so the kitchen can start cooking. Once internet returns, orders sync automatically with duplicate protection.",
  ],
  [
    "Do riders and kitchen staff see sales reports or settings?",
    "No. Each account is assigned one role (Admin, Cashier, Kitchen, or Rider). Routes, API endpoints, and Postgres Row Level Security enforce what each role can view or change.",
  ],
  [
    "How does recipe stock deduction work?",
    "Each menu item, variant, and add-on can be linked to ingredients with unit conversion (for example grams to kilograms). When the kitchen marks items as prepared, Kodine writes immutable ledger entries in stock_movements.",
  ],
  [
    "How are EasyPaisa, JazzCash, and bank transfers verified?",
    "Digital orders enter as pending verification with the customer's transaction reference. An Admin reviews the transfer against the bank or wallet app and verifies it in Payments before it counts toward verified digital sales.",
  ],
  [
    "How do rider cash-on-delivery settlements stay accurate?",
    "When a rider finishes a COD delivery and returns to the restaurant, the cashier records cash collected against the expected order totals inside Settlements. Discrepancies are flagged instead of silently erased.",
  ],
  [
    "Can two cashiers open two shifts at the same time?",
    "No. A database constraint ensures only one cash drawer shift can be open at once. Closing a shift reconciles opening cash, verified cash sales, and cash refunds against the counted drawer amount.",
  ],
  [
    "Do staff need separate usernames?",
    "Staff sign in with their email address, password, and assigned role. Admins create and deactivate staff or rider logins directly inside the Staff screen.",
  ],
  [
    "Who builds and maintains Kodine?",
    "Kodine is built by KODNOD Digital Systems — designed with role-based access, database-backed totals, and practical workflows tailored for daily restaurant service.",
  ],
] as const;

export default function FaqPage() {
  return (
    <MarketingShell>
      <section className="mx-auto max-w-3xl space-y-8 px-6 py-16">
        <div className="space-y-3">
          <h1 className="text-4xl font-semibold tracking-[-0.03em] text-[#1d2530]">
            FAQ
          </h1>
          <p className="text-base text-[#64748b]">
            Short answers about offline orders, roles, stock, payments, and shifts.
          </p>
        </div>

        <div className="divide-y divide-[#e2e8f0] border-y border-[#e2e8f0]">
          {FAQS.map(([question, answer]) => (
            <details key={question} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-left text-base font-medium text-[#1d2530] marker:content-none hover:text-[#245fa5]">
                <span>{question}</span>
                <ChevronDown
                  className="h-4 w-4 shrink-0 text-[#64748b] transition-transform duration-200 group-open:rotate-180"
                  strokeWidth={1.75}
                />
              </summary>
              <p className="pb-5 pr-8 text-sm leading-relaxed text-[#64748b]">
                {answer}
              </p>
            </details>
          ))}
        </div>
      </section>
    </MarketingShell>
  );
}
