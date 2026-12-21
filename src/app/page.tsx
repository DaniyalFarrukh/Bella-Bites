"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, RefreshCw } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type {
  Ingredient,
  Order,
  Payment,
  RestaurantTable,
  RiderSettlement,
  StockMovement,
  UnitCode,
} from "@/types/database";

function formatSingleUnit(qty: number, baseUnit: UnitCode): string {
  const n = Number(qty || 0);
  if (baseUnit === "g" && Math.abs(n) >= 1000) {
    return `${Number((n / 1000).toFixed(2))} kg`;
  }
  if (baseUnit === "ml" && Math.abs(n) >= 1000) {
    return `${Number((n / 1000).toFixed(2))} L`;
  }
  return `${Number(n.toFixed(2)).toLocaleString("en-PK")} ${baseUnit}`;
}

function getOrderPlaceLabel(order: Order): string {
  if (order.order_type === "dine_in") {
    return order.restaurant_tables?.table_number
      ? `Table ${order.restaurant_tables.table_number}`
      : "Dine-in";
  }
  if (order.order_type === "takeaway") return "Takeaway";
  return "Delivery";
}

function getSimpleStatus(order: Order): { label: string; dot: string } {
  if (order.status === "cancelled") {
    return { label: "Cancelled", dot: "bg-rose-600" };
  }
  if (order.delivery_status === "delivered" && Number(order.balance_due) > 0) {
    return { label: "Delivered", dot: "bg-[#84817B]" };
  }
  if (order.status === "completed") {
    return { label: "Done", dot: "bg-emerald-600" };
  }
  if (order.status === "ready" || order.kitchen_status === "ready") {
    return { label: "Ready", dot: "bg-emerald-600" };
  }
  if (order.status === "preparing" || order.kitchen_status === "preparing") {
    return { label: "Cooking", dot: "bg-amber-500" };
  }
  return { label: "New", dot: "bg-sky-600" };
}

function getSimplePayment(order: Order): { label: string; className: string } {
  if (order.status === "cancelled") {
    return { label: "Cancelled", className: "text-[#84817B]" };
  }
  if (order.payment_status === "pending_verification") {
    return { label: "To verify", className: "font-medium text-amber-700" };
  }
  if (order.payment_status === "verified" || Number(order.balance_due) <= 0) {
    return { label: "Paid", className: "text-[#595753]" };
  }
  if (order.payment_status === "partially_paid") {
    return { label: "Partly paid", className: "text-[#595753]" };
  }
  if (order.payment_status === "refunded") {
    return { label: "Refunded", className: "text-[#84817B]" };
  }
  return { label: "Unpaid", className: "font-medium text-rose-700" };
}

export default function DashboardPage() {
  const router = useRouter();
  const { isConfigured } = getSupabaseEnv();
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const [orders, setOrders] = useState<Order[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [settlements, setSettlements] = useState<RiderSettlement[]>([]);

  const [todayStr, setTodayStr] = useState("");
  const [last7Days, setLast7Days] = useState<Array<{ key: string; label: string }>>([]);

  useEffect(() => {
    const now = new Date();
    setTodayStr(now.toISOString().slice(0, 10));
    setLast7Days(
      Array.from({ length: 7 }, (_, idx) => {
        const d = new Date(now);
        d.setDate(d.getDate() - (6 - idx));
        return {
          key: d.toISOString().slice(0, 10),
          label: d.toLocaleDateString("en-PK", { weekday: "short", day: "numeric" }),
        };
      })
    );
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();

      const [
        ordersRes,
        tablesRes,
        paymentsRes,
        ingredientsRes,
        movementsRes,
        settlementsRes,
      ] = await Promise.all([
        supabase
          .from("orders")
          .select("*, restaurant_tables(table_number, section), riders(full_name, phone)")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase.from("restaurant_tables").select("*").eq("is_active", true),
        supabase
          .from("payments")
          .select("*, orders(order_number, order_type, customer_name, customer_phone, total_amount, balance_due)")
          .order("paid_at", { ascending: false })
          .limit(200),
        supabase
          .from("ingredients")
          .select("*, suppliers(name)")
          .eq("is_active", true)
          .order("name"),
        supabase
          .from("stock_movements")
          .select("*, ingredients(name, sku)")
          .order("created_at", { ascending: false })
          .limit(100),
        supabase
          .from("rider_settlements")
          .select("*, riders(full_name, phone)")
          .order("created_at", { ascending: false }),
      ]);

      const firstErr =
        ordersRes.error ||
        tablesRes.error ||
        paymentsRes.error ||
        ingredientsRes.error ||
        movementsRes.error ||
        settlementsRes.error;
      if (firstErr) throw firstErr;

      setOrders((ordersRes.data || []) as Order[]);
      setTables((tablesRes.data || []) as RestaurantTable[]);
      setPayments((paymentsRes.data || []) as Payment[]);
      setIngredients((ingredientsRes.data || []) as Ingredient[]);
      setMovements((movementsRes.data || []) as StockMovement[]);
      setSettlements((settlementsRes.data || []) as RiderSettlement[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard data");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const rtState = useRealtimeRefresh(
    ["orders", "restaurant_tables", "payments", "ingredients", "rider_assignments"],
    loadDashboard,
    { enabled: isConfigured }
  );

  // Live metrics strictly from Supabase
  const todayOrders = orders.filter(
    (o) => todayStr && o.created_at.slice(0, 10) === todayStr && o.status !== "cancelled"
  );
  const todaySales = todayOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  const activeOrders = orders.filter(
    (o) => !["completed", "cancelled"].includes(o.status)
  );
  const dineInCount = orders.filter((o) => o.order_type === "dine_in").length;
  const takeawayCount = orders.filter((o) => o.order_type === "takeaway").length;
  const deliveryCount = orders.filter((o) => o.order_type === "delivery").length;

  const availableTables = tables.filter((t) => t.status === "available").length;
  const occupiedTables = tables.filter((t) => t.status === "occupied").length;
  const reservedTables = tables.filter((t) => t.status === "reserved").length;

  const pendingPayments = payments.filter((p) => p.status === "pending_verification");
  const unverifiedEasypaisa = pendingPayments.filter((p) => p.payment_method === "easypaisa");
  const unverifiedJazzCash = pendingPayments.filter((p) => p.payment_method === "jazzcash");
  const unverifiedEasypaisaAmt = unverifiedEasypaisa.reduce((s, p) => s + Number(p.amount), 0);
  const unverifiedJazzCashAmt = unverifiedJazzCash.reduce((s, p) => s + Number(p.amount), 0);

  const outstandingSettlements = settlements.filter((s) => s.status !== "settled");
  const outstandingRiderCash = outstandingSettlements.reduce(
    (sum, s) => sum + Math.max(0, Number(s.expected_cash) - Number(s.received_cash)),
    0
  );

  const lowStockIngredients = ingredients.filter(
    (i) => Number(i.current_quantity) <= Number(i.minimum_stock_level)
  );

  const salesTrendData = last7Days.map(({ key, label }) => {
    const dayTotal = orders
      .filter((o) => o.created_at.slice(0, 10) === key && o.status !== "cancelled")
      .reduce((s, o) => s + Number(o.total_amount || 0), 0);
    return { date: label, sales: dayTotal };
  });

  return (
    <AppShell
      title="Overview"
      subtitle="Mall of Mansehra"
      actions={
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#595753]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                rtState === "live"
                  ? "bg-emerald-600"
                  : rtState === "fallback"
                  ? "bg-amber-600"
                  : "bg-[#84817B]"
              }`}
            />
            {rtState === "live" ? "Live" : rtState === "fallback" ? "Polling" : "Offline"}
          </span>
          <button
            type="button"
            onClick={loadDashboard}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[12px] font-medium text-[#181817] transition-colors hover:bg-[#F1F0EC]"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#595753]" strokeWidth={1.6} />
            Refresh
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && (
        <div className="mb-6">
          <ErrorBanner message={error} onRetry={loadDashboard} />
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-6">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { href: "/orders/new?type=dine_in", label: "New dine-in order" },
              { href: "/orders/new?type=takeaway", label: "New takeaway" },
              { href: "/orders/new?type=delivery", label: "New delivery" },
              { href: "/kitchen", label: "Kitchen board" },
              { href: "/inventory/receiving", label: "Receive stock" },
              { href: "/payments", label: "Check payments" },
            ].map((qa) => (
              <Link
                key={qa.href}
                href={qa.href}
                className="inline-flex h-8 items-center rounded-lg border border-black/[0.08] bg-white px-3 text-[12px] font-medium text-[#181817] transition-colors hover:border-black/[0.16] hover:bg-[#F1F0EC]"
              >
                {qa.label}
              </Link>
            ))}
          </div>

          {/* Stat Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Today's sales"
              value={formatPKR(todaySales)}
              meta={`${todayOrders.length} orders today`}
            />
            <StatCard
              label="Active orders"
              value={String(activeOrders.length)}
              meta={`${dineInCount} dine-in · ${takeawayCount} takeaway · ${deliveryCount} delivery`}
            />
            <StatCard
              label="Available tables"
              value={`${availableTables} / ${tables.length || 0}`}
              meta={`${occupiedTables} occupied, ${reservedTables} reserved`}
            />
            <StatCard
              label="Low stock"
              value={String(lowStockIngredients.length)}
              meta={
                lowStockIngredients.length > 0
                  ? "Below minimum level"
                  : "All stock levels healthy"
              }
              alert={lowStockIngredients.length > 0}
            />
          </div>

          {/* Chart + Reconciliation Queue */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            {/* Sales Trend */}
            <div className="rounded-xl border border-black/[0.08] bg-white p-6 xl:col-span-2">
              <div className="mb-6 flex items-baseline justify-between gap-4">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#181817]">
                    Sales trend
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[#84817B]">
                    Last 7 days in PKR
                  </p>
                </div>
                <Link
                  href="/reports"
                  className="text-[12px] font-medium text-[#595753] transition-colors hover:text-[#181817]"
                >
                  Open reports
                </Link>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={salesTrendData}>
                    <defs>
                      <linearGradient id="bbEmberFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#C9331A" stopOpacity={0.14} />
                        <stop offset="100%" stopColor="#C9331A" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(24,24,23,0.06)" vertical={false} />
                    <XAxis
                      dataKey="date"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: "#84817B" }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      width={52}
                      tick={{ fontSize: 11, fill: "#84817B" }}
                    />
                    <Tooltip
                      formatter={(val) => [formatPKR(Number(val)), "Sales"]}
                      contentStyle={{
                        borderRadius: 10,
                        borderColor: "rgba(24,24,23,0.1)",
                        fontSize: 12,
                        boxShadow: "0 4px 12px rgba(0,0,0,0.06)",
                      }}
                    />
                    <Area
                      type="linear"
                      dataKey="sales"
                      stroke="#C9331A"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#bbEmberFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Simple single line of order counts */}
              <div className="mt-5 border-t border-black/[0.06] pt-4 text-[13px] text-[#595753]">
                Dine-in{" "}
                <span className="font-semibold tabular-nums text-[#181817]">
                  {dineInCount}
                </span>{" "}
                · Takeaway{" "}
                <span className="font-semibold tabular-nums text-[#181817]">
                  {takeawayCount}
                </span>{" "}
                · Delivery{" "}
                <span className="font-semibold tabular-nums text-[#181817]">
                  {deliveryCount}
                </span>
              </div>
            </div>

            {/* Needs Attention Panel */}
            <div className="flex flex-col justify-between rounded-xl border border-black/[0.08] bg-white p-6">
              <div>
                <h2 className="text-[15px] font-semibold text-[#181817]">
                  Reconciliation queue
                </h2>
                <p className="mt-0.5 text-[12px] text-[#84817B]">
                  Items awaiting manual verification
                </p>

                <div className="mt-5 divide-y divide-black/[0.06]">
                  <QueueRow
                    href="/payments?method=easypaisa&status=pending_verification"
                    label="Pending Easypaisa"
                    count={unverifiedEasypaisa.length}
                    amount={formatPKR(unverifiedEasypaisaAmt)}
                  />
                  <QueueRow
                    href="/payments?method=jazzcash&status=pending_verification"
                    label="Pending JazzCash"
                    count={unverifiedJazzCash.length}
                    amount={formatPKR(unverifiedJazzCashAmt)}
                  />
                  <QueueRow
                    href="/riders/settlements"
                    label="Rider cash pending"
                    count={outstandingSettlements.length}
                    amount={formatPKR(outstandingRiderCash)}
                  />
                </div>
              </div>

              <div className="mt-6 border-t border-black/[0.06] pt-4">
                <Link
                  href="/payments"
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#C9331A] transition-colors hover:text-[#AE2912]"
                >
                  Check payments
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                </Link>
              </div>
            </div>
          </div>

          {/* Bottom Split: Recent Orders Table + Low Stock */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="rounded-xl border border-black/[0.08] bg-white p-6 xl:col-span-2">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[#181817]">
                  Recent orders
                </h2>
                <Link
                  href="/orders"
                  className="text-[12px] font-medium text-[#595753] transition-colors hover:text-[#181817]"
                >
                  View all
                </Link>
              </div>
              {orders.length === 0 ? (
                <p className="py-10 text-center text-[13px] text-[#84817B]">
                  {isConfigured
                    ? "No orders recorded yet"
                    : "Connect Supabase to view live orders"}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead className="border-b border-black/[0.08] text-[12px] text-[#84817B]">
                      <tr>
                        <th className="pb-2.5 font-medium">Order</th>
                        <th className="pb-2.5 font-medium">Status</th>
                        <th className="pb-2.5 font-medium">Payment</th>
                        <th className="pb-2.5 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {orders.slice(0, 5).map((o) => {
                        const status = getSimpleStatus(o);
                        const payment = getSimplePayment(o);
                        return (
                          <tr
                            key={o.id}
                            onClick={() => router.push(`/orders/${o.id}`)}
                            className="cursor-pointer transition-colors hover:bg-[#F7F7F5]/70"
                          >
                            <td className="py-3">
                              <div className="font-semibold text-[#181817]">
                                {getOrderPlaceLabel(o)}
                              </div>
                              <div className="text-[12px] text-[#84817B]">
                                #{o.order_number}
                              </div>
                            </td>
                            <td className="py-3">
                              <span className="inline-flex items-center gap-2 text-[#181817]">
                                <span className={`h-2 w-2 rounded-full ${status.dot}`} />
                                {status.label}
                              </span>
                            </td>
                            <td className={`py-3 ${payment.className}`}>
                              {payment.label}
                            </td>
                            <td className="py-3 text-right font-medium tabular-nums text-[#181817]">
                              {formatPKR(o.total_amount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-black/[0.08] bg-white p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[#181817]">
                  Low stock
                </h2>
                <Link
                  href="/inventory"
                  className="text-[12px] font-medium text-[#595753] transition-colors hover:text-[#181817]"
                >
                  Inventory
                </Link>
              </div>
              {lowStockIngredients.length === 0 ? (
                <div className="divide-y divide-black/[0.05]">
                  {movements.length === 0 ? (
                    <p className="py-10 text-center text-[13px] text-[#84817B]">
                      {isConfigured
                        ? "All ingredients above minimum"
                        : "Connect Supabase to monitor stock"}
                    </p>
                  ) : (
                    movements.slice(0, 5).map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 py-2.5 text-[12px]">
                        <span className="truncate text-[#181817]">
                          {m.ingredients?.name || "Ingredient"}
                        </span>
                        <span
                          className={`shrink-0 font-mono tabular-nums ${
                            Number(m.movement_quantity) < 0 ? "text-rose-700" : "text-emerald-700"
                          }`}
                        >
                          {Number(m.movement_quantity) > 0 ? "+" : ""}
                          {Number(m.movement_quantity)} {m.unit_code}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="divide-y divide-black/[0.05]">
                  {lowStockIngredients.slice(0, 6).map((ing) => (
                    <div key={ing.id} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#181817]">
                          {ing.name}
                        </div>
                        <div className="text-[12px] text-[#84817B]">
                          Min {formatSingleUnit(ing.minimum_stock_level, ing.base_unit_code)}
                        </div>
                      </div>
                      <span className="shrink-0 font-medium tabular-nums text-rose-700">
                        {formatSingleUnit(ing.current_quantity, ing.base_unit_code)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

function StatCard({
  label,
  value,
  meta,
  alert = false,
}: {
  label: string;
  value: string;
  meta: string;
  alert?: boolean;
}) {
  return (
    <div className="rounded-xl border border-black/[0.08] bg-white p-5">
      <div className="text-[12px] font-medium text-[#84817B]">{label}</div>
      <div
        className={`mt-2 text-[26px] font-semibold leading-none tracking-tight tabular-nums ${
          alert ? "text-[#C9331A]" : "text-[#181817]"
        }`}
      >
        {value}
      </div>
      <div className="mt-2.5 text-[12px] text-[#595753]">{meta}</div>
    </div>
  );
}

function QueueRow({
  href,
  label,
  count,
  amount,
}: {
  href: string;
  label: string;
  count: number;
  amount: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center justify-between gap-3 py-3.5 transition-colors hover:bg-[#F7F7F5]/70"
    >
      <div>
        <div className="text-[13px] font-medium text-[#181817]">{label}</div>
        <div className="mt-0.5 text-[12px] text-[#84817B] tabular-nums">
          {count} item{count === 1 ? "" : "s"}
        </div>
      </div>
      <div className="font-mono text-[13px] font-medium tabular-nums text-[#181817]">
        {amount}
      </div>
    </Link>
  );
}
