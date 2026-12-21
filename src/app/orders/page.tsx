"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, OrderType } from "@/types/database";

type TabKey = "active" | "all" | OrderType;

function isFinishedAndPaid(order: Order): boolean {
  if (order.status === "cancelled") return true;
  if (order.status === "completed" && Number(order.balance_due) <= 0) return true;
  return false;
}

function getSimpleStatus(order: Order): { label: string; className: string } {
  if (order.status === "cancelled") {
    return { label: "Cancelled", className: "bg-rose-50 text-rose-700" };
  }
  if (order.delivery_status === "delivered" && Number(order.balance_due) > 0) {
    return { label: "Delivered", className: "bg-[#F1F0EC] text-[#595753]" };
  }
  if (order.status === "completed") {
    return { label: "Done", className: "bg-emerald-50 text-emerald-700" };
  }
  if (order.status === "ready" || order.kitchen_status === "ready") {
    return { label: "Ready", className: "bg-emerald-50 text-emerald-700" };
  }
  if (order.status === "preparing" || order.kitchen_status === "preparing") {
    return { label: "Cooking", className: "bg-orange-50 text-orange-700" };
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

function getPaymentLabel(order: Order): string {
  const total = Number(order.total_amount || 0);
  const due = Number(order.balance_due || 0);
  if (order.status === "cancelled") return `${formatPKR(total)} cancelled`;
  if (order.payment_status === "pending_verification") {
    return `${formatPKR(due > 0 ? due : total)} to verify`;
  }
  if (order.payment_status === "verified" || due <= 0) {
    return `${formatPKR(total)} paid`;
  }
  if (order.payment_status === "partially_paid") {
    return `${formatPKR(due)} left`;
  }
  return `${formatPKR(due)} unpaid`;
}

export default function OrdersPage() {
  const router = useRouter();
  const { isConfigured } = getSupabaseEnv();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>("active");
  const [search, setSearch] = useState("");
  const [showFinished, setShowFinished] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const loadOrders = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("orders")
        .select("*, restaurant_tables(table_number, section), riders(full_name, phone)")
        .order("created_at", { ascending: false })
        .limit(200);
      if (err) throw err;
      setOrders((data || []) as Order[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useRealtimeRefresh(["orders", "payments"], loadOrders, { enabled: isConfigured });

  // Live counts for tabs
  const activeOrdersAll = orders.filter((o) => !isFinishedAndPaid(o));
  const finishedOrdersAll = orders.filter((o) => isFinishedAndPaid(o));
  const dineInCount = orders.filter((o) => o.order_type === "dine_in").length;
  const takeawayCount = orders.filter((o) => o.order_type === "takeaway").length;
  const deliveryCount = orders.filter((o) => o.order_type === "delivery").length;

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

  const tabOrders = orders.filter((o) => {
    if (!matchesSearch(o)) return false;
    if (activeTab === "active") return !isFinishedAndPaid(o);
    if (activeTab === "all") return true;
    return o.order_type === activeTab;
  });

  const finishedMatching = finishedOrdersAll.filter(matchesSearch);

  const getWaitingInfo = (order: Order): { text: string; urgent: boolean } => {
    if (order.status === "cancelled") return { text: "—", urgent: false };
    if (
      (order.delivery_status === "delivered" || order.status === "completed") &&
      Number(order.balance_due) > 0
    ) {
      return { text: "Money due", urgent: true };
    }
    if (isFinishedAndPaid(order)) return { text: "Paid", urgent: false };
    if (!nowMs) return { text: "—", urgent: false };
    const mins = Math.max(1, Math.floor((nowMs - new Date(order.created_at).getTime()) / 60000));
    if (mins >= 35) {
      return { text: `${mins} min late`, urgent: true };
    }
    return { text: `${mins} min`, urgent: false };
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
      setNotice(`Started cooking #${order.order_number} and deducted recipe ingredients once.`);
      await loadOrders();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start cooking");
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
      setNotice(`Order #${order.order_number} marked Ready.`);
      await loadOrders();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark order ready");
    } finally {
      setBusyId(null);
    }
  };

  const getNextStep = (
    order: Order
  ): { label: string; onClick: () => void; primary: boolean } => {
    const isUnstarted =
      order.status === "draft" ||
      order.status === "confirmed" ||
      (order.kitchen_status === "new" || order.kitchen_status === "pending");

    if (
      order.status !== "cancelled" &&
      order.status !== "completed" &&
      order.kitchen_status !== "ready" &&
      order.kitchen_status !== "preparing" &&
      isUnstarted
    ) {
      return {
        label: "Start cooking",
        onClick: () => handleStartCooking(order),
        primary: true,
      };
    }

    if (
      order.status !== "cancelled" &&
      order.status !== "completed" &&
      (order.status === "preparing" || order.kitchen_status === "preparing")
    ) {
      return {
        label: "Mark ready",
        onClick: () => handleMarkReady(order),
        primary: true,
      };
    }

    if (order.payment_status === "pending_verification") {
      return {
        label: "Verify payment",
        onClick: () => router.push("/payments?status=pending_verification"),
        primary: true,
      };
    }

    if (Number(order.balance_due) > 0 && order.status !== "cancelled") {
      return {
        label: "Collect cash",
        onClick: () => router.push(`/orders/${order.id}`),
        primary: true,
      };
    }

    return {
      label: "View order",
      onClick: () => router.push(`/orders/${order.id}`),
      primary: false,
    };
  };

  const renderOrderRow = (order: Order) => {
    const status = getSimpleStatus(order);
    const waiting = getWaitingInfo(order);
    const nextStep = getNextStep(order);
    const isBusy = busyId === order.id;

    return (
      <div
        key={order.id}
        className="grid grid-cols-1 items-center gap-3 border-b border-black/[0.06] px-4 py-3.5 transition-colors last:border-b-0 hover:bg-[#F7F7F5]/60 md:grid-cols-[1.5fr_0.9fr_0.9fr_1.4fr_auto] md:gap-4"
      >
        {/* Where / who */}
        <Link href={`/orders/${order.id}`} className="min-w-0">
          <div className="truncate text-[14px] font-semibold text-[#181817] hover:text-[#C9331A]">
            {getWhereLabel(order)}
          </div>
          <div className="mt-0.5 truncate text-[12px] text-[#84817B]">
            {order.customer_name || "Walk-in"} &middot; #{order.order_number}
          </div>
        </Link>

        {/* Status (single soft pill) */}
        <div>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium ${status.className}`}
          >
            {status.label}
          </span>
        </div>

        {/* Waiting */}
        <div
          className={`text-[13px] font-medium tabular-nums ${
            waiting.urgent ? "text-[#C9331A]" : "text-[#181817]"
          }`}
        >
          {waiting.text}
        </div>

        {/* Payment */}
        <div className="text-[13px] font-medium tabular-nums text-[#181817]">
          {getPaymentLabel(order)}
        </div>

        {/* Next step + Print */}
        <div className="flex items-center gap-2 md:justify-end">
          <button
            type="button"
            disabled={isBusy}
            onClick={nextStep.onClick}
            className={`inline-flex h-9 min-w-[122px] items-center justify-center rounded-lg px-3.5 text-[13px] font-medium transition-colors disabled:opacity-60 ${
              nextStep.primary
                ? "bg-[#C9331A] text-white hover:bg-[#AE2912]"
                : "border border-black/[0.1] bg-white text-[#181817] hover:bg-[#F1F0EC]"
            }`}
          >
            {isBusy ? "Working..." : nextStep.label}
          </button>
          <Link
            href={`/orders/${order.id}/receipt`}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-[#181817] transition-colors hover:bg-[#F1F0EC]"
          >
            Print
          </Link>
        </div>
      </div>
    );
  };

  return (
    <AppShell
      title="Orders"
      actions={
        <Link
          href="/orders/new"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#AE2912]"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} />
          New order
        </Link>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadOrders} />
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Tabs with counts */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {([
          { key: "active", label: "Active", count: activeOrdersAll.length },
          { key: "all", label: "All", count: orders.length },
          { key: "dine_in", label: "Dine-in", count: dineInCount },
          { key: "takeaway", label: "Takeaway", count: takeawayCount },
          { key: "delivery", label: "Delivery", count: deliveryCount },
        ] as const).map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-[#181817] text-white"
                  : "border border-black/[0.08] bg-[#F1F0EC]/70 text-[#595753] hover:bg-[#F1F0EC] hover:text-[#181817]"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`tabular-nums ${
                  active ? "text-white/80" : "text-[#84817B]"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Full-width search */}
      <div className="mb-4">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone, table or order number"
          className="h-10 w-full rounded-xl border border-black/[0.08] bg-white px-4 text-[13px] text-[#181817] outline-none transition-colors placeholder:text-[#A4A19B] focus:border-[#C9331A] focus:ring-2 focus:ring-[#C9331A]/10"
        />
      </div>

      {loading ? (
        <LoadingState />
      ) : tabOrders.length === 0 ? (
        <EmptyState
          title="No active orders"
          description="Create a new dine-in, takeaway, or delivery order to get started."
          action={
            <Link
              href="/orders/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-4 text-[13px] font-medium text-white"
            >
              <Plus className="h-4 w-4" /> New order
            </Link>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-black/[0.08] bg-white">
          {/* Desktop column headers */}
          <div className="hidden grid-cols-[1.5fr_0.9fr_0.9fr_1.4fr_auto] items-center gap-4 border-b border-black/[0.08] px-4 py-2.5 text-[12px] font-medium text-[#84817B] md:grid">
            <div>Where / who</div>
            <div>Status</div>
            <div>Waiting</div>
            <div>Payment</div>
            <div className="w-[190px] text-right">Next step</div>
          </div>

          <div>{tabOrders.map(renderOrderRow)}</div>
        </div>
      )}

      {/* Collapsible finished orders bar */}
      {activeTab === "active" && finishedMatching.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowFinished((prev) => !prev)}
            className="flex h-11 w-full items-center justify-center rounded-xl border border-dashed border-black/[0.15] bg-transparent text-[13px] font-medium text-[#595753] transition-colors hover:bg-white hover:text-[#181817]"
          >
            {showFinished ? "Hide" : "Show"} {finishedMatching.length} finished order
            {finishedMatching.length === 1 ? "" : "s"} (paid)
          </button>

          {showFinished && (
            <div className="mt-3 overflow-hidden rounded-xl border border-black/[0.08] bg-white opacity-90">
              {finishedMatching.map(renderOrderRow)}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
