"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell, useStaffAuth } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { fetchAllRows } from "@/lib/supabase/pagination";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import { INVENTORY_ENABLED } from "@/lib/features";
import type { Ingredient, Order, Payment, StaffShift } from "@/types/database";

type PeriodKey = "shift" | "today" | "yesterday" | "7days";

const TIME_ZONE = "Asia/Karachi";
const LATE_MINUTES_THRESHOLD = 35;

function toKarachiDateKey(input: Date | string): string {
  const d = typeof input === "string" ? new Date(input) : input;
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function formatWholeNumber(value: number): string {
  return Math.round(Number(value || 0)).toLocaleString("en-PK");
}

function formatShortDay(date: Date): string {
  return new Intl.DateTimeFormat("en-PK", {
    timeZone: TIME_ZONE,
    weekday: "short",
    day: "numeric",
  }).format(date);
}

function SalesTileLink({
  label,
  value,
  subtext,
  tone,
}: {
  label: string;
  value: string;
  subtext: string;
  tone: "green" | "amber" | "red" | "neutral";
}) {
  const { role } = useStaffAuth();
  return (
    <KpiTile
      href={role === "admin" ? "/reports" : "/shifts"}
      label={label}
      value={value}
      subtext={subtext}
      tone={tone}
    />
  );
}

export default function DashboardPage() {
  const { isConfigured } = getSupabaseEnv();

  const [period, setPeriod] = useState<PeriodKey>("shift");
  const [loading, setLoading] = useState(isConfigured);

  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [activeShift, setActiveShift] = useState<StaffShift | null>(null);

  // Per-tile error tracking so failed data shows "Not available", never 0
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [paymentsFailed, setPaymentsFailed] = useState(false);
  const [ingredientsFailed, setIngredientsFailed] = useState(false);

  const [nowMs, setNowMs] = useState<number | null>(null);
  const [todayKey, setTodayKey] = useState("");
  const [yesterdayKey, setYesterdayKey] = useState("");
  const [last7Days, setLast7Days] = useState<Array<{ key: string; label: string }>>([]);

  useEffect(() => {
    const computeDates = () => {
      const now = new Date();
      setNowMs(now.getTime());
      setTodayKey(toKarachiDateKey(now));

      const yest = new Date(now.getTime() - 86400000);
      setYesterdayKey(toKarachiDateKey(yest));

      setLast7Days(
        Array.from({ length: 7 }, (_, idx) => {
          const d = new Date(now.getTime() - (6 - idx) * 86400000);
          return {
            key: toKarachiDateKey(d),
            label: formatShortDay(d),
          };
        })
      );
    };
    computeDates();
    const timer = window.setInterval(computeDates, 60000);
    return () => window.clearInterval(timer);
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      // Fetch 8 days of orders (covers full 7-day Asia/Karachi window + timezone buffer) without silent 300-row truncation
      const eightDaysAgoIso = new Date(Date.now() - 8 * 86400000).toISOString();
      const [shiftRes, ordersOutcome, paymentsOutcome, ingredientsRes] = await Promise.all([
        supabase
          .from("staff_shifts")
          .select("*")
          .eq("status", "open")
          .order("opened_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        fetchAllRows<Order>((from, to) =>
          supabase
            .from("orders")
            .select(
              "id, order_number, order_type, status, kitchen_status, delivery_status, payment_status, total_amount, paid_amount, refunded_amount, balance_due, created_at"
            )
            .gte("created_at", eightDaysAgoIso)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        )
          .then((data) => ({ data, error: null as unknown }))
          .catch((error) => ({ data: null as Order[] | null, error })),
        fetchAllRows<Payment>((from, to) =>
          supabase
            .from("payments")
            .select("id, status, amount, payment_method, paid_at, orders(order_type)")
            .eq("status", "pending_verification")
            .neq("payment_method", "cash")
            .order("paid_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        )
          .then((data) => ({ data, error: null as unknown }))
          .catch((error) => ({ data: null as Payment[] | null, error })),
        supabase
          .from("ingredients")
          .select("id, current_quantity, minimum_stock_level")
          .eq("is_active", true),
      ]);

      if (!shiftRes.error) {
        setActiveShift((shiftRes.data as StaffShift | null) || null);
      }

      if (ordersOutcome.error) {
        setOrdersFailed(true);
      } else {
        setOrdersFailed(false);
        setOrders(ordersOutcome.data || []);
      }

      if (paymentsOutcome.error) {
        setPaymentsFailed(true);
      } else {
        setPaymentsFailed(false);
        setPayments(paymentsOutcome.data || []);
      }

      if (ingredientsRes.error) {
        setIngredientsFailed(true);
      } else {
        setIngredientsFailed(false);
        setIngredients((ingredientsRes.data || []) as Ingredient[]);
      }
    } catch {
      setOrdersFailed(true);
      setPaymentsFailed(true);
      setIngredientsFailed(true);
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useRealtimeRefresh(
    ["staff_shifts", "orders", "payments", "ingredients"],
    loadDashboard,
    { enabled: isConfigured }
  );

  // Filter orders for selected period:
  // "shift" strictly tracks from activeShift.opened_at until the client manually closes the shift (NEVER resets at 11:59 PM!)
  const last7Keys = new Set(last7Days.map((d) => d.key));
  const matchesPeriod = (iso: string) => {
    if (period === "shift") {
      if (activeShift?.opened_at) {
        return new Date(iso).getTime() >= new Date(activeShift.opened_at).getTime();
      }
      // If no shift is open, fall back to showing 0 so a closed shift starts fresh at zero
      return false;
    }
    const key = toKarachiDateKey(iso);
    if (!key) return false;
    if (period === "today") return Boolean(todayKey) && key === todayKey;
    if (period === "yesterday") return Boolean(yesterdayKey) && key === yesterdayKey;
    return last7Keys.has(key);
  };

  const periodAllOrders = orders.filter((o) => matchesPeriod(o.created_at));
  const periodOrders = periodAllOrders.filter((o) => o.status !== "cancelled");
  // Sales ONLY counts verified money actually received (paid_amount - refunded_amount), never unpaid orders
  const getReceivedSaleAmount = (o: Order) =>
    Math.max(0, Number(o.paid_amount || 0) - Number(o.refunded_amount || 0));

  const periodPaidOrders = periodAllOrders.filter((o) => getReceivedSaleAmount(o) > 0);
  const periodUnpaidOrders = periodOrders.filter(
    (o) => o.payment_status !== "refunded" && Number(o.balance_due || 0) >= 1
  );
  const periodSales = periodAllOrders.reduce((s, o) => s + getReceivedSaleAmount(o), 0);

  // Money to collect: balance_due across non-cancelled, non-refunded orders in selected period (ignoring sub-rupee dust)
  const moneyToCollect = periodOrders.reduce(
    (s, o) => {
      if (o.payment_status === "refunded") return s;
      const due = Number(o.balance_due || 0);
      return s + (due >= 1 ? due : 0);
    },
    0
  );
  const pendingPaymentsCount = payments.filter(
    (p) =>
      p.status === "pending_verification" &&
      p.payment_method !== "cash" &&
      p.orders?.order_type === "delivery"
  ).length;

  // Late orders: active non-completed, non-cancelled, non-delivered orders waiting >= 35 min
  const lateOrdersCount = orders.filter((o) => {
    if (["completed", "cancelled"].includes(o.status)) return false;
    if (o.delivery_status === "delivered") return false;
    if (!nowMs) return false;
    const mins = Math.floor((nowMs - new Date(o.created_at).getTime()) / 60000);
    return mins >= LATE_MINUTES_THRESHOLD;
  }).length;

  // Low stock count
  const lowStockCount = ingredients.filter(
    (i) => Number(i.current_quantity) <= Number(i.minimum_stock_level)
  ).length;

  // Bar chart data: Verified received sales, last 7 days (Asia/Karachi)
  const chartData = last7Days.map(({ key, label }) => {
    const sales = orders
      .filter((o) => toKarachiDateKey(o.created_at) === key)
      .reduce((s, o) => s + getReceivedSaleAmount(o), 0);
    return { key, label, sales: Math.round(sales), isToday: key === todayKey };
  });

  const shiftStartLabel = activeShift?.opened_at
    ? new Date(activeShift.opened_at).toLocaleTimeString("en-PK", {
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

  const periodLabel =
    period === "shift"
      ? activeShift
        ? `Current shift (since ${shiftStartLabel})`
        : "No shift open — starts fresh at 0 when opened"
      : period === "today"
      ? "Today"
      : period === "yesterday"
      ? "Yesterday"
      : "Last 7 days";
  const salesTileLabel =
    period === "shift"
      ? "Sales this shift"
      : period === "today"
      ? "Sales today"
      : period === "yesterday"
      ? "Sales yesterday"
      : "Sales, 7 days";

  return (
    <AppShell
      title="Dashboard"
      subtitle={`${periodLabel} · updated just now`}
      actions={
        <div className="inline-flex rounded-lg bg-subtle p-1">
          {([
            { key: "shift", label: "Current shift" },
            { key: "today", label: "Today" },
            { key: "yesterday", label: "Yesterday" },
            { key: "7days", label: "7 days" },
          ] as const).map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setPeriod(opt.key)}
              className={`h-8 rounded-md px-3 text-[12px] font-medium transition-colors ${
                period === opt.key
                  ? "bg-white text-foreground shadow-xs"
                  : "text-ink-secondary hover:text-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}

      <div className="space-y-5">
        {/* 4 Large Tinted KPI Tiles (no borders, no icons) */}
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          <SalesTileLink
            label={salesTileLabel}
            value={
              loading
                ? "…"
                : ordersFailed
                ? "Not available"
                : formatWholeNumber(periodSales)
            }
            subtext={
              loading || ordersFailed
                ? "Check orders"
                : `${periodPaidOrders.length} paid order${
                    periodPaidOrders.length === 1 ? "" : "s"
                  }${periodUnpaidOrders.length > 0 ? ` · ${periodUnpaidOrders.length} unpaid` : ""}`
            }
            tone={ordersFailed ? "neutral" : "green"}
          />

          <KpiTile
            href={pendingPaymentsCount > 0 ? "/payments" : "/orders"}
            label="Money to collect"
            value={
              loading
                ? "…"
                : ordersFailed
                ? "Not available"
                : formatWholeNumber(moneyToCollect)
            }
            subtext={
              loading || paymentsFailed
                ? "Check payments"
                : `${pendingPaymentsCount} payment${
                    pendingPaymentsCount === 1 ? "" : "s"
                  } to check`
            }
            tone={
              ordersFailed
                ? "neutral"
                : moneyToCollect > 0
                ? "amber"
                : "green"
            }
          />

          <KpiTile
            href="/orders?filter=late"
            label="Late orders"
            value={
              loading
                ? "…"
                : ordersFailed
                ? "Not available"
                : formatWholeNumber(lateOrdersCount)
            }
            subtext="Open orders"
            tone={
              ordersFailed
                ? "neutral"
                : lateOrdersCount > 0
                ? "red"
                : "green"
            }
          />

          {INVENTORY_ENABLED ? (
            <KpiTile
              href="/inventory?filter=low"
              label="Low stock"
              value={
                loading
                  ? "…"
                  : ingredientsFailed
                  ? "Not available"
                  : formatWholeNumber(lowStockCount)
              }
              subtext={
                ingredientsFailed
                  ? "Check inventory"
                  : lowStockCount > 0
                  ? "Reorder today"
                  : "All stocked"
              }
              tone={
                ingredientsFailed
                  ? "neutral"
                  : lowStockCount > 0
                  ? "red"
                  : "green"
              }
            />
          ) : (
            <KpiTile
              href="/orders"
              label={
                period === "today"
                  ? "Orders today"
                  : period === "yesterday"
                  ? "Orders yesterday"
                  : "Orders, 7 days"
              }
              value={
                loading
                  ? "…"
                  : ordersFailed
                  ? "Not available"
                  : formatWholeNumber(periodOrders.length)
              }
              subtext={
                ordersFailed
                  ? "Check orders"
                  : `${periodPaidOrders.length} paid · ${periodUnpaidOrders.length} unpaid`
              }
              tone={ordersFailed ? "neutral" : "green"}
            />
          )}
        </div>

        {/* One clean bar chart: Sales, last 7 days */}
        <section className="rounded-2xl bg-white p-5">
          <h2 className="mb-4 text-[15px] font-semibold text-foreground">
            Sales, last 7 days
          </h2>

          {ordersFailed ? (
            <div className="flex h-[240px] items-center justify-center text-[13px] text-ink-muted">
              Not available
            </div>
          ) : (
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} barCategoryGap="24%">
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 12, fill: "#84817B" }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={54}
                    tickFormatter={(v) =>
                      Number(v) >= 1000
                        ? `${Math.round(Number(v) / 1000)}k`
                        : String(v)
                    }
                    tick={{ fontSize: 11, fill: "#A4A19B" }}
                  />
                  <Tooltip
                    cursor={{ fill: "rgba(24,24,23,0.03)" }}
                    formatter={(val) => [`PKR ${formatWholeNumber(Number(val))}`, "Sales"]}
                    contentStyle={{
                      borderRadius: 10,
                      border: "none",
                      boxShadow: "0 6px 20px rgba(0,0,0,0.08)",
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="sales" radius={[6, 6, 0, 0]}>
                    {chartData.map((entry) => (
                      <Cell
                        key={entry.key}
                        fill={entry.isToday ? "var(--bb-accent)" : "var(--bb-border)"}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* One-line legend */}
        <div className="text-[12px] text-ink-secondary">
          Green = fine, Amber = check soon, Red = act now
        </div>
      </div>
    </AppShell>
  );
}

function KpiTile({
  href,
  label,
  value,
  subtext,
  tone,
}: {
  href: string;
  label: string;
  value: string;
  subtext: string;
  tone: "green" | "amber" | "red" | "neutral";
}) {
  const styles =
    tone === "green"
      ? "bg-emerald-50 text-emerald-900 hover:bg-emerald-100/70"
      : tone === "amber"
      ? "bg-amber-50 text-amber-900 hover:bg-amber-100/70"
      : tone === "red"
      ? "bg-rose-50 text-rose-900 hover:bg-rose-100/70"
      : "bg-subtle text-ink-secondary hover:bg-divider";

  const isUnavailable = value === "Not available";

  return (
    <Link
      href={href}
      className={`block rounded-2xl p-5 transition-colors ${styles}`}
    >
      <div className="text-[13px] font-medium opacity-85">{label}</div>
      <div
        className={`mt-2 font-semibold leading-none tracking-tight tabular-nums ${
          isUnavailable ? "text-[18px]" : "text-[32px]"
        }`}
      >
        {value}
      </div>
      <div className="mt-2.5 text-[12px] opacity-80">{subtext}</div>
    </Link>
  );
}
