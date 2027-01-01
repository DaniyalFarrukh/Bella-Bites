"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import { fetchAllRows } from "@/lib/supabase/pagination";
import { formatPKR } from "@/lib/domain/calculations";
import { buildCsvContent, downloadCsvFile, getKarachiDateKey } from "@/lib/domain/workflows";
import { INVENTORY_ENABLED } from "@/lib/features";
import type { Ingredient, Order, Payment, RiderSettlement } from "@/types/database";

type DateRangeKey = "today" | "7days" | "30days" | "all";

export default function ReportsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [tab, setTab] = useState<"sales" | "payments" | "inventory" | "riders">("sales");
  const [range, setRange] = useState<DateRangeKey>("30days");
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderItems, setOrderItems] = useState<Array<{ item_name_snapshot: string; quantity: number; line_subtotal: number; order_id: string }>>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [refunds, setRefunds] = useState<Array<{ amount: number; refund_method: string; processed_at: string }>>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [settlements, setSettlements] = useState<RiderSettlement[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient();
      const now = new Date();
      let sinceIso: string | null = null;
      if (range === "today") {
        const todayStr = getKarachiDateKey(now);
        sinceIso = new Date(`${todayStr}T00:00:00+05:00`).toISOString();
      } else if (range === "7days") {
        sinceIso = new Date(now.getTime() - 7 * 86400000).toISOString();
      } else if (range === "30days") {
        sinceIso = new Date(now.getTime() - 30 * 86400000).toISOString();
      }

      const [ordersAll, orderItemsAll, paymentsAll, refundsAll, iRes, settlementsAll] =
        await Promise.all([
          fetchAllRows<Order>((from, to) => {
            let q = supabase
              .from("orders")
              .select("*")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to);
            if (sinceIso) q = q.gte("created_at", sinceIso);
            return q;
          }),
          fetchAllRows<{
            order_id: string;
            item_name_snapshot: string;
            quantity: number;
            line_subtotal: number;
          }>((from, to) => {
            let q = supabase
              .from("order_items")
              .select("order_id, item_name_snapshot, quantity, line_subtotal")
              .neq("kitchen_status", "cancelled")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to);
            if (sinceIso) q = q.gte("created_at", sinceIso);
            return q;
          }),
          fetchAllRows<Payment>((from, to) => {
            let q = supabase
              .from("payments")
              .select("*, orders(order_number)")
              .order("paid_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to);
            // Match shift reconciliation: verified payments use verified_at, unverified use paid_at
            if (sinceIso) {
              q = q.or(`verified_at.gte.${sinceIso},and(verified_at.is.null,paid_at.gte.${sinceIso})`);
            }
            return q;
          }),
          fetchAllRows<{ amount: number; refund_method: string; processed_at: string }>(
            (from, to) => {
              let q = supabase
                .from("refunds")
                .select("amount, refund_method, processed_at")
                .order("processed_at", { ascending: false })
                .order("id", { ascending: false })
                .range(from, to);
              if (sinceIso) q = q.gte("processed_at", sinceIso);
              return q;
            }
          ),
          supabase.from("ingredients").select("*").order("name"),
          fetchAllRows<RiderSettlement>((from, to) => {
            let q = supabase
              .from("rider_settlements")
              .select("*, riders(full_name)")
              .order("created_at", { ascending: false })
              .order("id", { ascending: false })
              .range(from, to);
            if (sinceIso) q = q.gte("created_at", sinceIso);
            return q;
          }),
        ]);
      if (iRes.error) throw iRes.error;
      setOrders(ordersAll);
      setOrderItems(orderItemsAll);
      setPayments(paymentsAll);
      setRefunds(refundsAll);
      setIngredients((iRes.data || []) as Ingredient[]);
      setSettlements(settlementsAll);
    } catch (e) {
      setError(getErrorMessage(e, "Failed to load reports"));
    } finally {
      setLoading(false);
    }
  }, [isConfigured, range]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Separate Sales Totals from Money Actually Verified/Received
  const validOrders = orders.filter((o) => o.status !== "cancelled");
  const cancelledOrders = orders.filter((o) => o.status === "cancelled");
  const grossSales = validOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const totalDiscounts = validOrders.reduce((s, o) => s + Number(o.discount_amount || 0), 0);
  // Sum directly from refunds table so refunded-and-cancelled orders are ALWAYS counted
  const totalRefunds = refunds.reduce((s, r) => s + Number(r.amount || 0), 0);
  const cancelledValue = cancelledOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);

  // Blink-style operational speed metrics
  const prepDurations = validOrders
    .filter((o) => o.ready_at && o.created_at)
    .map((o) => (new Date(o.ready_at!).getTime() - new Date(o.created_at).getTime()) / 60000)
    .filter((m) => m > 0 && m < 300);
  const avgPrepMins = prepDurations.length
    ? Math.round(prepDurations.reduce((a, b) => a + b, 0) / prepDurations.length)
    : null;

  const delivDurations = validOrders
    .filter((o) => o.order_type === "delivery" && o.delivered_at && o.created_at)
    .map((o) => (new Date(o.delivered_at!).getTime() - new Date(o.created_at).getTime()) / 60000)
    .filter((m) => m > 0 && m < 300);
  const avgDeliveryMins = delivDurations.length
    ? Math.round(delivDurations.reduce((a, b) => a + b, 0) / delivDurations.length)
    : null;

  // Top-selling items
  const validOrderIds = new Set(validOrders.map((o) => o.id));
  const itemAgg = new Map<string, { name: string; qty: number; revenue: number }>();
  for (const oi of orderItems) {
    if (!validOrderIds.has(oi.order_id)) continue;
    const prev = itemAgg.get(oi.item_name_snapshot) || { name: oi.item_name_snapshot, qty: 0, revenue: 0 };
    prev.qty += Number(oi.quantity || 0);
    prev.revenue += Number(oi.line_subtotal || 0);
    itemAgg.set(oi.item_name_snapshot, prev);
  }
  const topItems = Array.from(itemAgg.values()).sort((a, b) => b.qty - a.qty).slice(0, 10);

  const verifiedCash = payments.filter((p) => p.payment_method === "cash" && p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);
  const verifiedCard = payments.filter((p) => p.payment_method === "card" && p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);
  const verifiedEP = payments.filter((p) => p.payment_method === "easypaisa" && p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);
  const verifiedJC = payments.filter((p) => p.payment_method === "jazzcash" && p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);
  const verifiedBank = payments.filter((p) => p.payment_method === "bank_transfer" && p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);
  const pendingTotal = payments
    .filter((p) => p.status === "pending_verification" && p.payment_method !== "cash")
    .reduce((s, p) => s + Number(p.amount), 0);
  const totalVerifiedReceived = payments.filter((p) => p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);
  // Preserve negative net receipts in refund-heavy periods instead of flooring at 0
  const netVerifiedSales = Math.round((totalVerifiedReceived - totalRefunds) * 100) / 100;
  const getOrderNetPaid = (o: Order) =>
    Math.max(0, Number(o.paid_amount || 0) - Number(o.refunded_amount || 0));

  const exportCurrentTab = () => {
    if (tab === "sales") {
      downloadCsvFile(
        "bella-bites-sales-report.csv",
        buildCsvContent(
          ["Order #", "Date", "Type", "Status", "Subtotal", "Discount", "Delivery", "Total", "Verified Paid", "Balance Due"],
          orders.map((o) => [o.order_number, o.created_at, o.order_type, o.status, o.subtotal, o.discount_amount, o.delivery_fee, o.total_amount, o.paid_amount, o.balance_due])
        )
      );
    } else if (tab === "payments") {
      downloadCsvFile(
        "bella-bites-payments-report.csv",
        buildCsvContent(
          ["Paid At", "Verified At", "Order #", "Method", "Reference", "Amount", "Status"],
          payments.map((p) => [p.paid_at, p.verified_at || "", p.orders?.order_number || "", p.payment_method, p.transaction_reference || "", p.amount, p.status])
        )
      );
    } else if (tab === "inventory") {
      downloadCsvFile(
        "bella-bites-inventory-report.csv",
        buildCsvContent(
          ["Ingredient", "Category", "Current Qty", "Unit", "Min Level", "Cost/Unit"],
          ingredients.map((i) => [i.name, i.category, i.current_quantity, i.base_unit_code, i.minimum_stock_level, i.cost_per_base_unit])
        )
      );
    } else {
      downloadCsvFile(
        "bella-bites-rider-report.csv",
        buildCsvContent(
          ["Settlement #", "Rider", "Date", "Orders", "Expected Cash", "Reported Cash", "Received Cash", "Difference", "Status"],
          settlements.map((s) => [s.settlement_number, s.riders?.full_name || "", s.settlement_date, s.orders_count, s.expected_cash, s.reported_cash, s.received_cash, s.discrepancy_amount, s.status])
        )
      );
    }
  };

  return (
    <AppShell
      title="Reports & Analytics"
      subtitle="Generated strictly from live Supabase records — separates sales totals from verified money received"
      actions={
        <button
          type="button"
          onClick={exportCurrentTab}
          className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Download className="h-3.5 w-3.5" /> Export {tab.toUpperCase()} CSV
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(INVENTORY_ENABLED
            ? (["sales", "payments", "inventory", "riders"] as const)
            : (["sales", "payments", "riders"] as const)
          ).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold capitalize ${
                tab === t ? "bg-brand text-white" : "border border-black/[0.08] bg-white text-foreground"
              }`}
            >
              {t} Report
            </button>
          ))}
        </div>
        <select
          value={range}
          onChange={(e) => setRange(e.target.value as DateRangeKey)}
          aria-label="Report date range"
          className="h-9 rounded-xl border border-black/[0.08] bg-white px-3 text-xs font-medium text-foreground"
        >
          <option value="today">Today</option>
          <option value="7days">Last 7 days</option>
          <option value="30days">Last 30 days</option>
          <option value="all">All time (latest 1,000)</option>
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-4">
          {tab === "sales" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <SummaryBox label="Verified Net Sales" value={formatPKR(netVerifiedSales)} accent="emerald" />
                <SummaryBox label="Billed Order Value (incl. unpaid)" value={formatPKR(grossSales)} />
                <SummaryBox label="Discounts Given" value={formatPKR(totalDiscounts)} />
                <SummaryBox label="Refunds Issued" value={formatPKR(totalRefunds)} accent="rose" />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <SummaryBox label="Avg Kitchen Prep Time" value={avgPrepMins !== null ? `${avgPrepMins} min` : "—"} />
                <SummaryBox label="Avg Delivery Time" value={avgDeliveryMins !== null ? `${avgDeliveryMins} min` : "—"} />
                <SummaryBox label="Cancelled Orders" value={`${cancelledOrders.length}`} accent="rose" />
                <SummaryBox label="Cancelled Value" value={formatPKR(cancelledValue)} accent="rose" />
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
                  <h2 className="mb-3 text-sm font-semibold text-foreground">
                    Verified sales by order type
                  </h2>
                  <div className="divide-y divide-black/[0.06] text-[13px]">
                    {([
                      { key: "dine_in", label: "Dine-in" },
                      { key: "takeaway", label: "Takeaway" },
                      { key: "delivery", label: "Delivery" },
                    ] as const).map((t) => {
                      const group = validOrders.filter((o) => o.order_type === t.key);
                      const paidCount = group.filter((o) => getOrderNetPaid(o) > 0).length;
                      const total = group.reduce((s, o) => s + getOrderNetPaid(o), 0);
                      return (
                        <div key={t.key} className="flex items-center justify-between py-2.5">
                          <div>
                            <span className="font-medium text-foreground">{t.label}</span>
                            <span className="ml-2 text-xs text-ink-muted">
                              {paidCount} paid of {group.length}
                            </span>
                          </div>
                          <span className="font-semibold tabular-nums text-foreground">
                            {formatPKR(total)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
                  <h2 className="mb-3 text-sm font-semibold text-foreground">
                    Verified sales by order source
                  </h2>
                  <div className="divide-y divide-black/[0.06] text-[13px]">
                    {([
                      { key: "walk_in", label: "Walk-in / Counter" },
                      { key: "phone", label: "Phone call" },
                      { key: "whatsapp", label: "WhatsApp" },
                      { key: "foodpanda", label: "Foodpanda" },
                    ] as const).map((src) => {
                      const group = validOrders.filter((o) => (o.order_source || "walk_in") === src.key);
                      const paidCount = group.filter((o) => getOrderNetPaid(o) > 0).length;
                      const total = group.reduce((s, o) => s + getOrderNetPaid(o), 0);
                      return (
                        <div key={src.key} className="flex items-center justify-between py-2.5">
                          <div>
                            <span className="font-medium text-foreground">{src.label}</span>
                            <span className="ml-2 text-xs text-ink-muted">
                              {paidCount} paid of {group.length}
                            </span>
                          </div>
                          <span className="font-semibold tabular-nums text-foreground">
                            {formatPKR(total)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
                <h2 className="mb-3 text-sm font-semibold text-foreground">
                  Top-selling items
                </h2>
                {topItems.length === 0 ? (
                  <p className="text-xs text-ink-muted">No item sales in this date range.</p>
                ) : (
                  <div className="divide-y divide-black/[0.06] text-[13px]">
                    {topItems.map((it) => (
                      <div key={it.name} className="flex items-center justify-between py-2.5">
                        <div>
                          <span className="font-medium text-foreground">{it.name}</span>
                          <span className="ml-2 text-xs text-ink-muted">{it.qty} sold</span>
                        </div>
                        <span className="font-semibold tabular-nums text-foreground">
                          {formatPKR(it.revenue)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "payments" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <SummaryBox label="Verified Cash" value={formatPKR(verifiedCash)} accent="emerald" />
              <SummaryBox label="Verified Card" value={formatPKR(verifiedCard)} accent="emerald" />
              <SummaryBox label="Verified Easypaisa" value={formatPKR(verifiedEP)} accent="emerald" />
              <SummaryBox label="Verified JazzCash" value={formatPKR(verifiedJC)} accent="emerald" />
              <SummaryBox label="Verified Bank Transfer" value={formatPKR(verifiedBank)} accent="emerald" />
              <SummaryBox label="Pending Verification" value={formatPKR(pendingTotal)} accent="amber" />
            </div>
          )}

          {tab === "inventory" && (
            <TableScroll label="Inventory report" className="rounded-2xl border border-black/[0.08] bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-black/[0.08] bg-background">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Ingredient</th>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 text-right font-semibold">Current Stock</th>
                    <th className="px-4 py-3 text-right font-semibold">Min Level</th>
                    <th className="px-4 py-3 text-right font-semibold">Est. Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {ingredients.map((i) => (
                    <tr key={i.id}>
                      <td className="px-4 py-2.5 font-semibold">{i.name}</td>
                      <td className="px-4 py-2.5 text-ink-muted">{i.category}</td>
                      <td className="px-4 py-2.5 text-right">{Number(i.current_quantity)} {i.base_unit_code}</td>
                      <td className="px-4 py-2.5 text-right">{Number(i.minimum_stock_level)} {i.base_unit_code}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{formatPKR(Number(i.current_quantity) * Number(i.cost_per_base_unit))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}

          {tab === "riders" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <SummaryBox label="Expected COD Cash" value={formatPKR(settlements.reduce((s, x) => s + Number(x.expected_cash), 0))} />
              <SummaryBox label="Received by Restaurant" value={formatPKR(settlements.reduce((s, x) => s + Number(x.received_cash), 0))} accent="emerald" />
              <SummaryBox label="Discrepancies / Pending" value={formatPKR(settlements.reduce((s, x) => s + Number(x.discrepancy_amount), 0))} accent="rose" />
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}

function SummaryBox({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: "emerald" | "amber" | "rose";
}) {
  const color =
    accent === "emerald"
      ? "text-emerald-800"
      : accent === "amber"
      ? "text-amber-800"
      : accent === "rose"
      ? "text-rose-800"
      : "text-foreground";
  return (
    <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
      <div className="text-xs font-semibold text-ink-muted">{label}</div>
      <div className={`mt-2 text-2xl font-semibold ${color}`}>{value}</div>
    </div>
  );
}
