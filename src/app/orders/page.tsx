"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Eye, MoreHorizontal, Plus, Printer, ShoppingBag, Truck, Utensils } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, OrderType, StaffRole } from "@/types/database";

type TabKey = "active" | "all" | OrderType;

interface OrderRiderAssignmentInfo {
  order_id: string;
  cash_collected: number;
}

interface OrderPaymentInfo {
  order_id: string;
  payment_method: string;
  status: string;
}

function getAccountName(method: string | null | undefined): string {
  if (method === "easypaisa") return "Easypaisa";
  if (method === "jazzcash") return "JazzCash";
  if (method === "bank_transfer") return "bank";
  return "online";
}

function isFinishedAndPaid(order: Order): boolean {
  if (order.status === "cancelled") return true;
  if (order.status === "completed" && Number(order.balance_due) <= 0) return true;
  if (order.delivery_status === "delivered" && Number(order.balance_due) <= 0) return true;
  return false;
}

function getSimpleStatus(
  order: Order,
  opts?: { riderCashCollected?: boolean; hasPendingDigital?: boolean }
): { label: string; className: string } {
  if (order.status === "cancelled") {
    return { label: "Cancelled", className: "bg-rose-50 text-rose-700" };
  }
  if (order.order_type === "delivery") {
    if (order.delivery_status === "dispatched") {
      return { label: "Out for delivery", className: "bg-sky-50 text-sky-700" };
    }
    if (order.delivery_status === "delivered") {
      if (
        Number(order.balance_due) <= 0 ||
        opts?.riderCashCollected ||
        opts?.hasPendingDigital ||
        order.payment_status === "pending_verification"
      ) {
        return { label: "Order complete", className: "bg-emerald-50 text-emerald-700" };
      }
      return { label: "Delivered", className: "bg-[#F1F0EC] text-[#595753]" };
    }
    if (order.delivery_status === "rider_assigned") {
      return { label: "Rider assigned", className: "bg-sky-50 text-sky-700" };
    }
  }
  if (order.status === "completed") {
    return { label: "Done", className: "bg-emerald-50 text-emerald-700" };
  }
  if (order.status === "ready" || order.kitchen_status === "ready") {
    return { label: "Ready", className: "bg-emerald-50 text-emerald-700" };
  }
  if (order.status === "preparing" || order.kitchen_status === "preparing") {
    return { label: "Cooking", className: "bg-amber-50 text-amber-800" };
  }
  return { label: "New", className: "bg-sky-50 text-sky-700" };
}

function getWhereLabel(order: Order): string {
  if (order.order_type === "dine_in") {
    return order.restaurant_tables?.table_number
      ? `Table ${order.restaurant_tables.table_number}`
      : "Dine-in";
  }
  if (order.order_type === "takeaway") return "Takeaway";
  return "Delivery";
}

function formatElapsed(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatRs(amount: number): string {
  return `Rs ${Number(amount).toLocaleString("en-PK")}`;
}

function getAmountLabel(
  order: Order,
  opts?: {
    riderCashCollected?: boolean;
    hasPendingDigital?: boolean;
    digitalMethod?: string | null;
  }
): { amount: string; state: string; warn: boolean } {
  const total = Number(order.total_amount || 0);
  const due = Number(order.balance_due || 0);
  const riderName = order.riders?.full_name || "rider";

  if (order.status === "cancelled") {
    return { amount: formatPKR(total), state: "Cancelled", warn: false };
  }
  if (due <= 0) {
    return { amount: formatPKR(total), state: "Paid", warn: false };
  }
  if (order.order_type === "delivery" && order.delivery_status === "delivered") {
    if (opts?.riderCashCollected) {
      return {
        amount: formatPKR(due > 0 ? due : total),
        state: `Payment to receive from ${riderName}`,
        warn: true,
      };
    }
    if (opts?.hasPendingDigital || order.payment_status === "pending_verification") {
      const acc = getAccountName(opts?.digitalMethod || order.preferred_payment_method);
      return {
        amount: formatPKR(due > 0 ? due : total),
        state: `Check ${acc} account`,
        warn: true,
      };
    }
  }
  if (order.payment_status === "pending_verification") {
    const acc = getAccountName(opts?.digitalMethod || order.preferred_payment_method);
    return {
      amount: formatPKR(due > 0 ? due : total),
      state: `Check ${acc} account`,
      warn: true,
    };
  }
  if (order.payment_status === "partially_paid") {
    return { amount: `${formatRs(due)} left`, state: "Partly paid", warn: true };
  }
  return { amount: formatPKR(due), state: "Unpaid", warn: true };
}

const ORDER_ROW_GRID =
  "grid min-h-[64px] grid-cols-1 items-center gap-2 px-3 py-2.5 transition-colors hover:bg-[#F7F7F5]/60 sm:px-4 md:grid-cols-[minmax(0,1.6fr)_130px_minmax(0,1fr)_auto] md:gap-4 md:py-2";

const CATEGORY_META: Record<
  OrderType,
  {
    title: string;
    icon: typeof Utensils;
    cardBorder: string;
    headerBg: string;
    iconBg: string;
    dot: string;
  }
> = {
  dine_in: {
    title: "Dine-in",
    icon: Utensils,
    cardBorder: "border-l-amber-500",
    headerBg: "bg-amber-50/75 hover:bg-amber-100/60",
    iconBg: "bg-amber-100 text-amber-800",
    dot: "bg-amber-500",
  },
  takeaway: {
    title: "Takeaway",
    icon: ShoppingBag,
    cardBorder: "border-l-teal-500",
    headerBg: "bg-teal-50/70 hover:bg-teal-100/60",
    iconBg: "bg-teal-100 text-teal-800",
    dot: "bg-teal-500",
  },
  delivery: {
    title: "Delivery",
    icon: Truck,
    cardBorder: "border-l-sky-500",
    headerBg: "bg-sky-50/70 hover:bg-sky-100/60",
    iconBg: "bg-sky-100 text-sky-800",
    dot: "bg-sky-500",
  },
};

export default function OrdersPage() {
  const router = useRouter();
  const { isConfigured } = getSupabaseEnv();

  const [orders, setOrders] = useState<Order[]>([]);
  const [riderCashByOrder, setRiderCashByOrder] = useState<Record<string, number>>({});
  const [paymentsByOrder, setPaymentsByOrder] = useState<Record<string, OrderPaymentInfo[]>>({});
  const [role, setRole] = useState<StaffRole | null>(null);
  const [loading, setLoading] = useState(isConfigured);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>("active");
  const [lateOnly, setLateOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [showFinished, setShowFinished] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Only Admin and Manager can verify payments
  const canVerifyPayments = role === "admin" || role === "manager";

  useEffect(() => {
    setNowMs(Date.now());
    const params = new URLSearchParams(window.location.search);
    if (params.get("filter") === "late") {
      setLateOnly(true);
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isConfigured) return;
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      const { data } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();
      if (data?.role) setRole(data.role as StaffRole);
    });
  }, [isConfigured]);

  useEffect(() => {
    if (!openMenuId) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [openMenuId]);

  const loadOrders = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const oRes = await supabase
        .from("orders")
        .select("*, restaurant_tables(table_number, section), riders(full_name, phone)")
        .order("created_at", { ascending: false })
        .limit(200);
      if (oRes.error) throw oRes.error;
      const loadedOrders = (oRes.data || []) as Order[];
      setOrders(loadedOrders);

      const orderIds = loadedOrders.map((o) => o.id);
      if (orderIds.length === 0) {
        setRiderCashByOrder({});
        setPaymentsByOrder({});
        return;
      }

      const [aRes, pRes] = await Promise.all([
        supabase
          .from("rider_assignments")
          .select("order_id, cash_collected")
          .eq("is_current", true)
          .in("order_id", orderIds),
        supabase
          .from("payments")
          .select("order_id, payment_method, status")
          .in("order_id", orderIds),
      ]);

      const cMap: Record<string, number> = {};
      for (const a of (aRes.data || []) as OrderRiderAssignmentInfo[]) {
        cMap[a.order_id] = Number(a.cash_collected || 0);
      }
      setRiderCashByOrder(cMap);

      const pMap: Record<string, OrderPaymentInfo[]> = {};
      for (const p of (pRes.data || []) as OrderPaymentInfo[]) {
        if (!pMap[p.order_id]) pMap[p.order_id] = [];
        pMap[p.order_id].push(p);
      }
      setPaymentsByOrder(pMap);
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message}. Check your connection and tap Retry.`
          : "Could not load orders. Check your connection and tap Retry."
      );
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useRealtimeRefresh(["orders", "payments", "rider_assignments"], loadOrders, {
    enabled: isConfigured,
  });

  const getDeliveryPaymentFlags = (order: Order) => {
    const orderPayments = paymentsByOrder[order.id] || [];
    const cashCol = Number(riderCashByOrder[order.id] || 0);
    const hasPendingCash = orderPayments.some(
      (p) => p.payment_method === "cash" && p.status === "pending_verification"
    );
    const pendingDigital = orderPayments.find(
      (p) => p.payment_method !== "cash" && p.status === "pending_verification"
    );
    const riderCashCollected =
      cashCol > 0 &&
      (cashCol >= Number(order.total_amount || 0) ||
        Number(order.paid_amount || 0) + cashCol >= Number(order.total_amount || 0)) ||
      hasPendingCash;
    return {
      riderCashCollected,
      hasPendingDigital: Boolean(pendingDigital),
      digitalMethod: pendingDigital?.payment_method || order.preferred_payment_method,
    };
  };

  // Live counts for tabs (Dine-in/Takeaway/Delivery counts reflect active orders so numbers match)
  const activeOrdersAll = orders.filter((o) => !isFinishedAndPaid(o));
  const finishedOrdersAll = orders.filter((o) => isFinishedAndPaid(o));
  const dineInCount = activeOrdersAll.filter((o) => o.order_type === "dine_in").length;
  const takeawayCount = activeOrdersAll.filter((o) => o.order_type === "takeaway").length;
  const deliveryCount = activeOrdersAll.filter((o) => o.order_type === "delivery").length;

  const matchesSearch = (o: Order) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      o.order_number.toLowerCase().includes(q) ||
      (o.customer_name || "").toLowerCase().includes(q) ||
      (o.customer_phone || "").toLowerCase().includes(q) ||
      (o.restaurant_tables?.table_number || "").toLowerCase().includes(q)
    );
  };

  // Sort by longest waiting first (oldest created_at first)
  const tabOrders = orders
    .filter((o) => {
      if (!matchesSearch(o)) return false;
      if (lateOnly) {
        if (isFinishedAndPaid(o) || !nowMs) return false;
        const mins = Math.floor((nowMs - new Date(o.created_at).getTime()) / 60000);
        return mins >= 35;
      }
      if (activeTab === "active") return !isFinishedAndPaid(o);
      if (activeTab === "all") return true;
      return o.order_type === activeTab && !isFinishedAndPaid(o);
    })
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  const finishedMatching = finishedOrdersAll.filter(matchesSearch);

  const getWaitingInfo = (order: Order): { text: string; urgent: boolean } => {
    if (order.status === "cancelled") return { text: "Cancelled", urgent: false };
    if (
      (order.delivery_status === "delivered" || order.status === "completed") &&
      Number(order.balance_due) > 0
    ) {
      return { text: "Money due", urgent: true };
    }
    if (isFinishedAndPaid(order)) return { text: "Paid", urgent: false };
    if (!nowMs) return { text: "Just now", urgent: false };
    const mins = Math.max(1, Math.floor((nowMs - new Date(order.created_at).getTime()) / 60000));
    if (mins >= 35) {
      return { text: `${formatElapsed(mins)} late`, urgent: true };
    }
    return { text: `${formatElapsed(mins)} waiting`, urgent: false };
  };

  const handleStartCooking = async (order: Order) => {
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.rpc("record_kitchen_preparation", {
        p_order_id: order.id,
        p_order_item_ids: null,
        p_notes: "Started from Orders screen",
      });
      if (err) throw err;
      setNotice(`Started cooking #${order.order_number}. Recipe stock was updated once.`);
      await loadOrders();
    } catch (e) {
      setError(
        e instanceof Error
          ? `Could not start cooking: ${e.message}`
          : "Could not start cooking. Please try again."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkReady = async (order: Order) => {
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      await supabase
        .from("order_items")
        .update({ kitchen_status: "ready", ready_at: new Date().toISOString() })
        .eq("order_id", order.id);

      const patch: Record<string, unknown> = {
        status: "ready",
        kitchen_status: "ready",
        ready_at: new Date().toISOString(),
      };
      if (order.order_type === "delivery" && order.delivery_status === "awaiting_preparation") {
        patch.delivery_status = "ready_for_dispatch";
      }
      const { error: err } = await supabase.from("orders").update(patch).eq("id", order.id);
      if (err) throw err;
      setNotice(`Order #${order.order_number} is now ready.`);
      await loadOrders();
    } catch (e) {
      setError(
        e instanceof Error
          ? `Could not mark order ready: ${e.message}`
          : "Could not mark order ready. Please try again."
      );
    } finally {
      setBusyId(null);
    }
  };

  type NextStep =
    | { kind: "button"; label: string; onClick: () => void; style: "solid" | "outlined" }
    | { kind: "label"; label: string };

  const getNextStep = (order: Order): NextStep => {
    const isAlreadyOutOrDelivered =
      order.order_type === "delivery" &&
      (order.delivery_status === "rider_assigned" ||
        order.delivery_status === "dispatched" ||
        order.delivery_status === "delivered");

    const isUnstarted =
      order.status === "draft" ||
      order.status === "confirmed" ||
      order.kitchen_status === "new" ||
      order.kitchen_status === "pending";

    if (
      !isAlreadyOutOrDelivered &&
      order.status !== "cancelled" &&
      order.status !== "completed" &&
      order.kitchen_status !== "ready" &&
      order.kitchen_status !== "preparing" &&
      isUnstarted
    ) {
      return {
        kind: "button",
        label: "Start cooking",
        onClick: () => handleStartCooking(order),
        style: "solid",
      };
    }

    if (
      !isAlreadyOutOrDelivered &&
      order.status !== "cancelled" &&
      order.status !== "completed" &&
      (order.status === "preparing" || order.kitchen_status === "preparing")
    ) {
      return {
        kind: "button",
        label: "Mark ready",
        onClick: () => handleMarkReady(order),
        style: "solid",
      };
    }

    const flags = getDeliveryPaymentFlags(order);

    if (
      order.order_type === "delivery" &&
      order.delivery_status === "delivered" &&
      flags.riderCashCollected &&
      Number(order.balance_due) > 0
    ) {
      return {
        kind: "button",
        label: "Rider cash",
        onClick: () => router.push("/riders/settlements"),
        style: "outlined",
      };
    }

    if (order.payment_status === "pending_verification" || flags.hasPendingDigital) {
      if (canVerifyPayments) {
        return {
          kind: "button",
          label: "Verify payment",
          onClick: () => router.push("/payments"),
          style: "solid",
        };
      }
      return {
        kind: "label",
        label: "Waiting for manager",
      };
    }

    if (Number(order.balance_due) > 0 && order.status !== "cancelled") {
      return {
        kind: "button",
        label: "Take payment",
        onClick: () => router.push(`/orders/${order.id}?pay=1`),
        style: "outlined",
      };
    }

    return {
      kind: "button",
      label: "View order",
      onClick: () => router.push(`/orders/${order.id}`),
      style: "outlined",
    };
  };

  const renderOrderRow = (order: Order) => {
    const flags = getDeliveryPaymentFlags(order);
    const status = getSimpleStatus(order, flags);
    const waiting = getWaitingInfo(order);
    const payment = getAmountLabel(order, flags);
    const nextStep = getNextStep(order);
    const isBusy = busyId === order.id;
    const isMenuOpen = openMenuId === order.id;

    return (
      <div
        key={order.id}
        className={`${ORDER_ROW_GRID} border-b border-black/[0.07] last:border-b-0`}
      >
        {/* Column 1: Table / Customer (bold place, then name; phone small grey underneath) */}
        <Link href={`/orders/${order.id}`} className="min-w-0">
          <div className="truncate text-[14px] hover:text-[#C9331A]">
            <span className="font-semibold text-[#181817]">{getWhereLabel(order)}</span>{" "}
            <span className="text-[#595753]">{order.customer_name?.trim() || "Walk-in"}</span>
          </div>
          {order.customer_phone && (
            <div className="mt-0.5 truncate text-[12px] text-[#84817B]">
              {order.customer_phone}
            </div>
          )}
        </Link>

        {/* Column 2: Status + waiting time underneath */}
        <div className="flex items-center gap-2 md:flex-col md:items-start md:gap-0.5">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium ${status.className}`}
          >
            {status.label}
          </span>
          <span
            className={`text-[12px] tabular-nums ${
              waiting.urgent ? "font-medium text-[#C9331A]" : "text-[#84817B]"
            }`}
          >
            {waiting.text}
          </span>
        </div>

        {/* Column 3: Amount with payment state */}
        <div className="flex items-baseline gap-1.5 text-[14px] tabular-nums md:flex-col md:gap-0.5">
          <span className="font-medium text-[#181817]">{payment.amount}</span>
          <span
            className={`text-[12px] ${
              payment.warn ? "font-medium text-amber-800" : "text-[#84817B]"
            }`}
          >
            {payment.state}
          </span>
        </div>

        {/* Column 4: Compact next-step button + ⋯ menu */}
        <div className="flex items-center gap-1.5 pt-1 md:justify-end md:pt-0">
          {nextStep.kind === "button" ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={nextStep.onClick}
              className={`inline-flex h-9 flex-1 items-center justify-center rounded-lg px-3 text-[12px] font-medium transition-colors disabled:opacity-60 md:h-8 md:min-w-[104px] md:flex-none ${
                nextStep.style === "solid"
                  ? "bg-[#C9331A] text-white hover:bg-[#AE2912]"
                  : "border border-black/[0.15] bg-white text-[#181817] hover:bg-[#F1F0EC]"
              }`}
            >
              {isBusy ? "Working..." : nextStep.label}
            </button>
          ) : (
            <span className="inline-flex h-9 flex-1 items-center justify-center px-2 text-[12px] font-medium text-[#595753] md:h-8 md:min-w-[104px] md:flex-none">
              {nextStep.label}
            </span>
          )}

          <div
            className="relative"
            ref={isMenuOpen ? menuContainerRef : undefined}
          >
            <button
              type="button"
              onClick={() => setOpenMenuId(isMenuOpen ? null : order.id)}
              aria-label={`More actions for order ${order.order_number}`}
              aria-expanded={isMenuOpen}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#595753] transition-colors hover:bg-[#F1F0EC] hover:text-[#181817] md:h-8 md:w-8"
            >
              <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
            </button>

            {isMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-black/[0.08] bg-white py-1 shadow-lg"
              >
                <Link
                  href={`/orders/${order.id}/receipt`}
                  role="menuitem"
                  onClick={() => setOpenMenuId(null)}
                  className="flex h-10 items-center gap-2.5 px-3 text-[13px] text-[#181817] transition-colors hover:bg-[#F7F7F5]"
                >
                  <Printer className="h-4 w-4 text-[#84817B]" strokeWidth={1.6} />
                  Print bill
                </Link>
                <Link
                  href={`/orders/${order.id}`}
                  role="menuitem"
                  onClick={() => setOpenMenuId(null)}
                  className="flex h-10 items-center gap-2.5 px-3 text-[13px] text-[#181817] transition-colors hover:bg-[#F7F7F5]"
                >
                  <Eye className="h-4 w-4 text-[#84817B]" strokeWidth={1.6} />
                  View details
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <AppShell
      title="Orders"
      actions={
        /* Hidden on desktop where the sidebar already shows "New order"; visible on phones/tablets */
        <Link
          href="/orders/new"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#AE2912] lg:hidden"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} />
          New order
        </Link>
      }
    >
      {!isConfigured && <SetupBanner />}

      {/* Filter tabs + search on one row (search on right) */}
      <div className="mb-3 flex flex-col gap-2.5 border-b border-black/[0.08] pb-2.5 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-1">
          {([
            { key: "active", label: "Active", count: activeOrdersAll.length, dot: null },
            { key: "all", label: "All", count: orders.length, dot: null },
            { key: "dine_in", label: "Dine-in", count: dineInCount, dot: CATEGORY_META.dine_in.dot },
            { key: "takeaway", label: "Takeaway", count: takeawayCount, dot: CATEGORY_META.takeaway.dot },
            { key: "delivery", label: "Delivery", count: deliveryCount, dot: CATEGORY_META.delivery.dot },
          ] as const).map((tab) => {
            const active = !lateOnly && activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setLateOnly(false);
                  setActiveTab(tab.key);
                }}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors ${
                  active
                    ? "bg-[#181817] text-white"
                    : "text-[#595753] hover:bg-[#ECEBE7] hover:text-[#181817]"
                }`}
              >
                {tab.dot && (
                  <span
                    className={`h-2 w-2 rounded-full ${active ? "bg-white/80" : tab.dot}`}
                  />
                )}
                <span>{tab.label}</span>
                <span
                  className={`tabular-nums text-[12px] ${
                    active ? "text-white/75" : "text-[#84817B]"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
          {lateOnly && (
            <button
              type="button"
              onClick={() => setLateOnly(false)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-100 px-2.5 text-[12px] font-medium text-rose-800 hover:bg-rose-200/80"
            >
              Late only ×
            </button>
          )}
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone, table or #"
          className="h-9 w-full rounded-lg border border-black/[0.08] bg-white px-3 text-[13px] text-[#181817] outline-none transition-colors placeholder:text-[#84817B] focus:border-[#C9331A] focus:ring-2 focus:ring-[#C9331A]/10 md:w-64 lg:w-72"
        />
      </div>

      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} onRetry={loadOrders} />
        </div>
      )}
      {notice && (
        <div className="mb-3 rounded-lg bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading orders..." />
      ) : tabOrders.length === 0 ? (
        <EmptyState
          title="No orders here right now"
          description={
            search.trim()
              ? "Try clearing your search or switching to the All tab."
              : "Tap New order to take a dine-in, takeaway, or delivery order."
          }
          action={
            search.trim() ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="inline-flex h-9 items-center rounded-lg border border-black/[0.1] bg-white px-4 text-[13px] font-medium text-[#181817]"
              >
                Clear search
              </button>
            ) : (
              <Link
                href="/orders/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-4 text-[13px] font-medium text-white"
              >
                <Plus className="h-4 w-4" /> New order
              </Link>
            )
          }
        />
      ) : (
        <div>
          {/* Sticky column labels once at top, aligned with every category card */}
          <div className="sticky top-16 z-10 mb-2 hidden grid-cols-[minmax(0,1.6fr)_130px_minmax(0,1fr)_auto] items-center gap-4 border-b border-black/[0.08] bg-[#F7F7F5]/95 px-4 py-2 text-[12px] font-medium text-[#84817B] backdrop-blur md:grid">
            <div>Table / Customer</div>
            <div>Status</div>
            <div>Amount</div>
            <div className="w-[144px]" />
          </div>

          <div className="space-y-5">
            {(["dine_in", "takeaway", "delivery"] as OrderType[]).map((typeKey) => {
              const groupOrders = tabOrders.filter((o) => o.order_type === typeKey);
              if (groupOrders.length === 0) return null;
              const meta = CATEGORY_META[typeKey];
              const Icon = meta.icon;
              const isOpen = !closedGroups[typeKey];
              const urgentCount = groupOrders.filter((o) => getWaitingInfo(o).urgent).length;

              return (
                <section
                  key={typeKey}
                  className={`rounded-xl border border-black/[0.08] border-l-[3px] bg-white shadow-xs ${meta.cardBorder}`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setClosedGroups((prev) => ({ ...prev, [typeKey]: isOpen }))
                    }
                    aria-expanded={isOpen}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${meta.headerBg} ${
                      isOpen
                        ? "rounded-tr-[11px] border-b border-black/[0.08]"
                        : "rounded-r-[11px]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-[#595753]" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-[#595753]" strokeWidth={1.75} />
                      )}
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.iconBg}`}
                      >
                        <Icon className="h-4 w-4" strokeWidth={1.8} />
                      </span>
                      <div className="flex items-baseline gap-2.5">
                        <h2 className="text-[17px] font-semibold leading-tight text-[#181817]">
                          {meta.title}
                        </h2>
                        <span className="text-[13px] text-[#84817B]">
                          {groupOrders.length} order{groupOrders.length === 1 ? "" : "s"}
                        </span>
                      </div>
                    </div>

                    {urgentCount > 0 && (
                      <span className="shrink-0 rounded-full bg-rose-100 px-2.5 py-0.5 text-[12px] font-semibold text-rose-800">
                        {urgentCount} urgent
                      </span>
                    )}
                  </button>

                  {isOpen && <div>{groupOrders.map(renderOrderRow)}</div>}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* Collapsible finished orders bar */}
      {activeTab === "active" && finishedMatching.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowFinished((prev) => !prev)}
            className="flex h-11 w-full items-center justify-center border-y border-black/[0.08] text-[13px] font-medium text-[#595753] transition-colors hover:bg-white hover:text-[#181817]"
          >
            {showFinished ? "Hide" : "Show"} {finishedMatching.length} finished order
            {finishedMatching.length === 1 ? "" : "s"} (paid)
          </button>

          {showFinished && (
            <div className="bg-white opacity-85">
              {finishedMatching.map(renderOrderRow)}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
