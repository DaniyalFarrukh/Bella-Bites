import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  BookOpen,
  ChefHat,
  CreditCard,
  Package,
  ShieldCheck,
  Truck,
  Utensils,
  WifiOff,
} from "lucide-react";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { RestaurantPreview } from "@/components/marketing/RestaurantPreview";

export const metadata: Metadata = {
  title: "Features — Kodine Restaurant Management",
  description:
    "Explore POS ordering, kitchen board routing, offline KOT printing, recipe costing, stock ledger, delivery dispatch, and shift cash reports.",
};

const RESTAURANT_MODULES = [
  {
    icon: Utensils,
    title: "Dine-in, takeaway & delivery POS",
    body: "Manage floor tables, variants, add-ons, combo deals, and order sources (Walk-in, Phone, WhatsApp, Foodpanda). Totals and discounts are always verified on the server.",
  },
  {
    icon: ChefHat,
    title: "Kitchen board & station routing",
    body: "New, Preparing, and Ready columns with station filters for fast food, Chinese, drinks, and desserts. Print clean 80mm/58mm kitchen slips straight from the board.",
  },
  {
    icon: WifiOff,
    title: "Offline order queue & KOT printing",
    body: "If internet drops while taking orders on the POS screen, orders save safely in local storage and immediately print a kitchen slip — then sync without duplicates when online.",
  },
  {
    icon: BookOpen,
    title: "Recipes & food costing",
    body: "Connect every dish, variant, and add-on to raw ingredients with unit conversion (g/kg, ml/l, pcs). Track ingredient cost and gross margin before changing menu prices.",
  },
  {
    icon: Package,
    title: "Inventory, receiving & stock counts",
    body: "Every prepared item deducts stock through an immutable ledger. Receive supplier deliveries, log kitchen wastage, spot low-stock items, and run atomic physical counts.",
  },
  {
    icon: Truck,
    title: "Delivery dispatch & rider settlements",
    body: "Assign available riders with busy-state protection. Follow Out for delivery, Delivered, and Back at restaurant states, then reconcile cash on delivery in Settlements.",
  },
  {
    icon: CreditCard,
    title: "Payments, refunds & shift Z-reports",
    body: "Track Cash, EasyPaisa, JazzCash, and bank transfers with manual verification queues, refund tracking, and opening/closing cash drawer counts.",
  },
  {
    icon: ShieldCheck,
    title: "Roles, permissions & audit trail",
    body: "Dedicated Admin, Cashier, Kitchen, and Rider access enforced in route middleware, API endpoints, and Postgres Row Level Security policies.",
  },
] as const;

const ROLE_MATRIX = [
  ["Overview dashboard & reports", "Full", "Overview", "—", "—"],
  ["POS & order management", "Full", "Create & view", "—", "Assigned only"],
  ["Tables & reservations", "Full", "Manage", "—", "—"],
  ["Kitchen board & prep tickets", "Full", "—", "Full", "—"],
  ["Deliveries & rider dispatch", "Full", "Assign", "—", "Own trips"],
  ["Rider COD settlements", "Full", "Collect cash", "—", "—"],
  ["Payment verification & refunds", "Full", "Record / pending", "—", "—"],
  ["Menu, recipes, stock & purchases", "Full", "—", "Wastage only", "—"],
  ["Staff accounts & settings", "Full", "—", "—", "—"],
] as const;

export default function FeaturesPage() {
  return (
    <MarketingShell>
      <section className="mx-auto max-w-6xl space-y-12 px-6 py-16">
        <div className="max-w-2xl space-y-3">
          <p className="text-sm font-medium text-[#245fa5]">
            Built for daily restaurant service
          </p>
          <h1 className="text-4xl font-semibold tracking-[-0.03em] text-[#1d2530]">
            Features
          </h1>
          <p className="text-base leading-relaxed text-[#64748b]">
            Every screen follows the way a real restaurant moves — from taking an
            order at the counter or phone, to cooking on the line, dispatching a
            rider, and closing the cash drawer at night.
          </p>
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-5">
          <div className="grid gap-4 md:grid-cols-2 lg:col-span-3">
            {RESTAURANT_MODULES.map(({ icon: Icon, title, body }, index) => (
              <div
                key={title}
                className="ks-rise rounded-xl border border-[#e2e8f0] bg-white p-5"
                style={{ animationDelay: `${index * 60}ms` }}
              >
                <Icon className="h-5 w-5 text-[#245fa5]" strokeWidth={1.75} />
                <h2 className="mt-3 text-base font-semibold text-[#1d2530]">
                  {title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#64748b]">
                  {body}
                </p>
              </div>
            ))}
          </div>

          <div className="lg:sticky lg:top-24 lg:col-span-2">
            <RestaurantPreview />
            <div className="mt-4 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-5 text-sm text-[#475569]">
              <p className="font-semibold text-[#1d2530]">
                Built by KODNOD
              </p>
              <p className="mt-1.5 leading-relaxed">
                Kodine keeps every number honest: server-calculated totals,
                role-scoped menus, and a single source of truth across orders,
                stock, and cash.
              </p>
              <Link
                href="/login"
                className="mt-4 inline-flex h-9 items-center justify-center rounded-lg bg-[#245fa5] px-4 text-xs font-medium text-white transition-colors hover:bg-[#194d88]"
              >
                Open workspace
              </Link>
            </div>
          </div>
        </div>

        {/* Role Access Matrix */}
        <div className="space-y-4 pt-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-[#1d2530]">
              Who sees what
            </h2>
            <p className="mt-1 text-sm text-[#64748b]">
              Menus and database permissions automatically follow each signed-in
              staff member&apos;s role.
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#e2e8f0] bg-white">
            <table className="w-full min-w-[600px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-xs font-medium text-[#64748b]">
                  <th className="px-5 py-3">Module</th>
                  <th className="px-4 py-3">Admin</th>
                  <th className="px-4 py-3">Cashier</th>
                  <th className="px-4 py-3">Kitchen</th>
                  <th className="px-4 py-3">Rider</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2e8f0]">
                {ROLE_MATRIX.map(([moduleName, admin, cashier, kitchen, rider]) => (
                  <tr key={moduleName} className="text-[#334155]">
                    <td className="px-5 py-3 font-medium text-[#1d2530]">
                      {moduleName}
                    </td>
                    <td className="px-4 py-3">{admin}</td>
                    <td className="px-4 py-3">{cashier}</td>
                    <td className="px-4 py-3">{kitchen}</td>
                    <td className="px-4 py-3">{rider}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
