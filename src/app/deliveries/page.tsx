"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Phone, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { RIDER_TABS, SectionTabs } from "@/components/SectionTabs";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, Rider, StaffRole } from "@/types/database";

interface DeliveryAssignmentInfo {
  id: string;
  order_id: string;
  is_current: boolean;
  cash_expected: number;
  cash_collected: number;
  cash_settled: boolean;
}

interface DeliveryPaymentInfo {
  id: string;
  order_id: string;
  payment_method: string;
  amount: number;
  status: string;
}

function getShortArea(address: string | null): string {
  if (!address) return "Mansehra";
  return address.split(",")[0].trim() || "Mansehra";
}

function getTopLine(
  order: Order,
  opts?: { isOrderComplete?: boolean }
): string {
  const rider = order.riders?.full_name;
  if (opts?.isOrderComplete) {
    return rider ? `Order complete · Rider: ${rider}` : "Order complete";
  }
  switch (order.delivery_status) {
    case "awaiting_preparation":
      return rider ? `Waiting for food · Rider: ${rider}` : "Waiting for food";
    case "ready_for_dispatch":
      return rider ? `Ready · Rider: ${rider}` : "Ready for rider";
    case "rider_assigned":
      return rider ? `Rider assigned · ${rider}` : "Rider assigned";
    case "dispatched":
      return rider ? `Out for delivery · Rider: ${rider}` : "Out for delivery";
    case "delivered":
      return rider ? `Delivered · Rider: ${rider}` : "Delivered";
    case "failed_delivery":
      return rider ? `Failed · Rider: ${rider}` : "Failed delivery";
    case "cancelled":
      return "Cancelled";
    default:
      return "Delivery";
  }
}

function getAccountName(method: string | null | undefined): string {
  if (method === "easypaisa") return "Easypaisa";
  if (method === "jazzcash") return "JazzCash";
  if (method === "bank_transfer") return "bank";
  if (method === "card") return "Card";
  return "online";
}

export default function DeliveriesPage() {
  const router = useRouter();
  const { isConfigured } = getSupabaseEnv();

  const [orders, setOrders] = useState<Order[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [assignmentsByOrder, setAssignmentsByOrder] = useState<Record<string, DeliveryAssignmentInfo>>({});
  const [paymentsByOrder, setPaymentsByOrder] = useState<Record<string, DeliveryPaymentInfo[]>>({});
  const [role, setRole] = useState<StaffRole | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  const [loading, setLoading] = useState(isConfigured);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assigningBatch, setAssigningBatch] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Multi-select unassigned orders for batch rider assignment
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  // Modal targets one or more orders
  const [assignModalOrders, setAssignModalOrders] = useState<Order[]>([]);
  const [selectedRiderId, setSelectedRiderId] = useState("");

  const [deliverModalOrder, setDeliverModalOrder] = useState<Order | null>(null);
  const [collectedMethod, setCollectedMethod] = useState<
    "cash" | "easypaisa" | "jazzcash" | "bank_transfer" | "card" | "none"
  >("cash");
  const [collectedAmount, setCollectedAmount] = useState("");
  const [collectedRef, setCollectedRef] = useState("");
  const [showFinished, setShowFinished] = useState(false);
  const [riderTab, setRiderTab] = useState<"active" | "history">("active");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        setCurrentUserId(user.id);
        const { data: prof } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", user.id)
          .maybeSingle();
        if (prof?.role) setRole(prof.role as StaffRole);
      }

      const [oRes, rRes] = await Promise.all([
        supabase
          .from("orders")
          .select("*, riders(full_name, phone)")
          .eq("order_type", "delivery")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase.from("riders").select("*").eq("is_active", true).order("full_name"),
      ]);

      if (oRes.error) throw oRes.error;
      if (rRes.error) throw rRes.error;
      const loadedOrders = (oRes.data || []) as Order[];
      setOrders(loadedOrders);
      setRiders((rRes.data || []) as Rider[]);

      const orderIds = loadedOrders.map((o) => o.id);
      if (orderIds.length === 0) {
        setAssignmentsByOrder({});
        setPaymentsByOrder({});
        return;
      }

      const [aRes, pRes] = await Promise.all([
        supabase
          .from("rider_assignments")
          .select("id, order_id, is_current, cash_expected, cash_collected, cash_settled")
          .eq("is_current", true)
          .in("order_id", orderIds),
        supabase
          .from("payments")
          .select("id, order_id, payment_method, amount, status")
          .in("order_id", orderIds),
      ]);
      if (aRes.error) throw aRes.error;
      if (pRes.error) throw pRes.error;

      const aMap: Record<string, DeliveryAssignmentInfo> = {};
      for (const a of (aRes.data || []) as DeliveryAssignmentInfo[]) {
        aMap[a.order_id] = a;
      }
      setAssignmentsByOrder(aMap);

      const pMap: Record<string, DeliveryPaymentInfo[]> = {};
      for (const p of (pRes.data || []) as DeliveryPaymentInfo[]) {
        if (!pMap[p.order_id]) pMap[p.order_id] = [];
        pMap[p.order_id].push(p);
      }
      setPaymentsByOrder(pMap);
    } catch (e) {
      setError(getErrorMessage(e, "Could not load deliveries."));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["orders", "rider_assignments", "payments", "riders"], loadData, {
    enabled: isConfigured,
  });

  // Compute strict real-world rider state:
  // - Riders who are OUT FOR DELIVERY (dispatched) or RETURNING (availability='busy') CANNOT be assigned new orders.
  // - Riders who are AT THE SHOP (available) CAN be given multiple orders before they leave.
  const getRiderStatus = (rider: Rider) => {
    const dispatched = orders.filter(
      (o) =>
        o.rider_id === rider.id &&
        o.delivery_status === "dispatched" &&
        o.status !== "cancelled"
    );
    const waitingAtShop = orders.filter(
      (o) =>
        o.rider_id === rider.id &&
        ["awaiting_preparation", "ready_for_dispatch", "rider_assigned"].includes(
          o.delivery_status
        ) &&
        o.status !== "cancelled"
    );

    if (rider.availability === "offline") {
      return {
        state: "offline" as const,
        canAssign: false,
        label: "Off duty",
        dispatched,
        waitingAtShop,
      };
    }
    if (dispatched.length > 0) {
      const areas = Array.from(
        new Set(dispatched.map((o) => getShortArea(o.delivery_address)))
      ).join(", ");
      return {
        state: "out" as const,
        canAssign: false,
        label: `Out for delivery (${dispatched.length}) · ${areas}`,
        dispatched,
        waitingAtShop,
      };
    }
    if (rider.availability === "busy") {
      return {
        state: "returning" as const,
        canAssign: false,
        label: "Returning to shop — can't assign",
        dispatched,
        waitingAtShop,
      };
    }
    if (waitingAtShop.length > 0) {
      return {
        state: "ready_at_shop" as const,
        canAssign: true,
        label: `At shop · ${waitingAtShop.length} assigned`,
        dispatched,
        waitingAtShop,
      };
    }
    return {
      state: "free" as const,
      canAssign: true,
      label: "Free · at shop",
      dispatched,
      waitingAtShop,
    };
  };

  const sortedRidersForModal = [...riders].sort((a, b) => {
    const sa = getRiderStatus(a);
    const sb = getRiderStatus(b);
    if (sa.canAssign !== sb.canAssign) return sa.canAssign ? -1 : 1;
    if (sa.waitingAtShop.length !== sb.waitingAtShop.length) {
      return sa.waitingAtShop.length - sb.waitingAtShop.length;
    }
    return a.full_name.localeCompare(b.full_name);
  });

  const openAssignModal = (targetOrders: Order[]) => {
    setAssignModalOrders(targetOrders);
    const firstAssignable = sortedRidersForModal.find((r) => getRiderStatus(r).canAssign);
    setSelectedRiderId(firstAssignable?.id || "");
  };

  const markRiderBackAtShop = async (rider: Rider) => {
    setBusyId(rider.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.rpc("set_rider_availability_atomic", {
        p_rider_id: rider.id,
        p_availability: "available",
      });
      if (err) throw err;
      setNotice(`${rider.full_name} is back at the restaurant and free for the next order.`);
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not mark rider as back."));
    } finally {
      setBusyId(null);
    }
  };

  // Assign one or more orders to the selected rider using the exact existing per-order action
  const confirmAssignRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (assignModalOrders.length === 0 || !selectedRiderId) return;
    setAssigningBatch(true);
    setError(null);
    setNotice(null);

    const riderName = riders.find((r) => r.id === selectedRiderId)?.full_name || "Rider";
    const succeeded: string[] = [];
    const failed: string[] = [];

    try {
      const supabase = createClient();

      for (const targetOrder of assignModalOrders) {
        try {
          const { error: assignErr } = await supabase.rpc(
            "assign_rider_to_order_atomic",
            {
              p_order_id: targetOrder.id,
              p_rider_id: selectedRiderId,
            }
          );
          if (assignErr) throw assignErr;

          succeeded.push(`#${targetOrder.order_number}`);
        } catch (err) {
          const reason = getErrorMessage(err, "unknown error");
          failed.push(`#${targetOrder.order_number} (${reason})`);
        }
      }

      if (succeeded.length > 0) {
        setNotice(
          `Assigned ${succeeded.length} order${succeeded.length === 1 ? "" : "s"} (${succeeded.join(", ")}) to ${riderName}.`
        );
      }
      if (failed.length > 0) {
        setError(`Could not assign: ${failed.join(", ")}.`);
      }

      setAssignModalOrders([]);
      setSelectedOrderIds([]);
      setSelectedRiderId("");
      await loadData();
    } finally {
      setAssigningBatch(false);
    }
  };

  const openDeliverModal = (order: Order) => {
    setDeliverModalOrder(order);
    const due = Number(order.balance_due || 0);
    const alreadyPaid = order.payment_status === "verified" || due < 1;
    if (alreadyPaid) {
      setCollectedMethod("none");
      setCollectedAmount("0");
    } else {
      const pref = order.preferred_payment_method;
      setCollectedMethod(
        pref === "easypaisa"
          ? "easypaisa"
          : pref === "jazzcash"
          ? "jazzcash"
          : pref === "bank_transfer"
          ? "bank_transfer"
          : pref === "card"
          ? "card"
          : "cash"
      );
      setCollectedAmount(String(due));
    }
    setCollectedRef("");
  };

  const confirmDoorstepDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deliverModalOrder) return;
    setBusyId(deliverModalOrder.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const amt = Number(collectedAmount || 0);

      const { error: err } = await supabase.rpc("record_rider_delivery_atomic", {
        p_order_id: deliverModalOrder.id,
        p_collected_method: collectedMethod,
        p_collected_amount: amt,
        p_tx_ref: collectedRef.trim() || null,
      });
      if (err) throw err;

      const riderLabel =
        deliverModalOrder.riders?.full_name ||
        riders.find((r) => r.id === deliverModalOrder.rider_id)?.full_name ||
        "rider";

      const alreadyPaid =
        deliverModalOrder.payment_status === "verified" ||
        Number(deliverModalOrder.balance_due || 0) < 1;
      setNotice(
        collectedMethod === "cash" && amt > 0
          ? `Order complete! Payment (${formatPKR(amt)}) to be received from ${riderLabel}.`
          : collectedMethod !== "none" && amt > 0
          ? `Order complete! Check ${getAccountName(collectedMethod)} account to confirm ${formatPKR(amt)}.`
          : alreadyPaid
          ? `Order #${deliverModalOrder.order_number} delivered (already paid in full).`
          : `Order #${deliverModalOrder.order_number} marked delivered (unpaid).`
      );
      setDeliverModalOrder(null);
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not confirm delivery."));
    } finally {
      setBusyId(null);
    }
  };

  const updateDeliveryStatus = async (order: Order, status: "dispatched", message: string) => {
    if (status === "dispatched" && order.kitchen_status !== "ready" && order.status !== "ready") {
      setError(`Cannot send rider yet — kitchen hasn't marked #${order.order_number} ready.`);
      return;
    }
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("orders")
        .update({ delivery_status: status, dispatched_at: new Date().toISOString() })
        .eq("id", order.id);
      if (err) throw err;
      if (status === "dispatched" && order.rider_id) {
        const { error: rErr } = await supabase.rpc("set_rider_availability_atomic", {
          p_rider_id: order.rider_id,
          p_availability: "busy",
        });
        if (rErr) throw rErr;
      }
      setNotice(message);
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not update delivery status."));
    } finally {
      setBusyId(null);
    }
  };

  const getOrderPaymentState = (order: Order) => {
    const assign = assignmentsByOrder[order.id];
    const orderPayments = paymentsByOrder[order.id] || [];
    const total = Number(order.total_amount || 0);
    const due = Number(order.balance_due || 0);
    const verifiedPaid = Number(order.paid_amount || 0);
    const riderCashCollected = Number(assign?.cash_collected || 0);

    const hasPendingCash = orderPayments.some(
      (p) => p.payment_method === "cash" && p.status === "pending_verification"
    );
    const pendingDigitalPayment = orderPayments.find(
      (p) => p.payment_method !== "cash" && p.status === "pending_verification"
    );
    const hasPendingDigital = Boolean(pendingDigitalPayment);
    const digitalMethod =
      pendingDigitalPayment?.payment_method || order.preferred_payment_method;

    const isFullyVerified =
      order.payment_status === "verified" || due < 1 || Boolean(assign?.cash_settled);

    const riderAlreadyCollectedAllCash =
      !isFullyVerified &&
      (riderCashCollected >= total ||
        verifiedPaid + riderCashCollected >= total ||
        hasPendingCash);

    const isPendingDigital =
      hasPendingDigital ||
      (order.payment_status === "pending_verification" &&
        ["easypaisa", "jazzcash", "bank_transfer"].includes(
          order.preferred_payment_method || ""
        ));

    return {
      assign,
      riderCashCollected,
      riderAlreadyCollectedAllCash,
      isPendingDigital,
      digitalMethod,
      isFullyVerified,
      due,
      total,
    };
  };

  const isDone = (o: Order) =>
    o.status === "cancelled" ||
    o.delivery_status === "cancelled" ||
    (o.delivery_status === "delivered" && Number(o.balance_due) < 1);

  const isUnassignedSelectable = (o: Order) =>
    !o.rider_id && !["delivered", "cancelled"].includes(o.delivery_status) && o.status !== "cancelled";

  const activeDeliveries = orders.filter((o) => !isDone(o));
  const finishedDeliveries = orders.filter((o) => isDone(o));
  const canDispatch = role === "admin" || role === "cashier";

  // Split active deliveries: "On the way" grouped by rider vs other active deliveries
  const onTheWayOrders = activeDeliveries.filter(
    (o) => o.delivery_status === "dispatched" && Boolean(o.rider_id)
  );
  const otherActiveOrders = activeDeliveries.filter(
    (o) => !(o.delivery_status === "dispatched" && Boolean(o.rider_id))
  );

  const onTheWayByRider = Array.from(
    onTheWayOrders.reduce((map, o) => {
      const rid = o.rider_id as string;
      const list = map.get(rid) || [];
      list.push(o);
      map.set(rid, list);
      return map;
    }, new Map<string, Order[]>())
  ).map(([riderId, list]) => {
    const riderName =
      list[0]?.riders?.full_name ||
      riders.find((r) => r.id === riderId)?.full_name ||
      "Rider";
    const unpaidCashToCollect = list.reduce((sum, o) => {
      const ps = getOrderPaymentState(o);
      if (
        o.preferred_payment_method === "cash" &&
        !ps.isFullyVerified &&
        !ps.riderAlreadyCollectedAllCash &&
        ps.due > 0
      ) {
        return sum + ps.due;
      }
      return sum;
    }, 0);
    return { riderId, riderName, orders: list, unpaidCashToCollect };
  });

  const toggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const selectedOrders = activeDeliveries.filter(
    (o) => selectedOrderIds.includes(o.id) && isUnassignedSelectable(o)
  );

  const renderCard = (order: Order, showCheckbox = false) => {
    const ps = getOrderPaymentState(order);
    const isBusy = busyId === order.id;
    const checked = selectedOrderIds.includes(order.id);
    const riderName = order.riders?.full_name || "rider";
    const accountLabel = getAccountName(ps.digitalMethod);

    const isDeliveredAndReported =
      order.delivery_status === "delivered" &&
      (ps.isFullyVerified || ps.riderAlreadyCollectedAllCash || ps.isPendingDigital);

    let payText = `${formatPKR(ps.total)} paid`;
    let payUrgent = false;
    if (order.status === "cancelled") {
      payText = `${formatPKR(ps.total)} cancelled`;
    } else if (ps.isFullyVerified) {
      payText = `Order complete · ${formatPKR(ps.total)} paid`;
    } else if (order.delivery_status === "delivered" && ps.riderAlreadyCollectedAllCash) {
      payText = `${formatPKR(ps.riderCashCollected || ps.due)} · Payment to be received from ${riderName}`;
      payUrgent = true;
    } else if (order.delivery_status === "delivered" && ps.isPendingDigital) {
      payText = `${formatPKR(ps.due > 0 ? ps.due : ps.total)} · Order complete, check ${accountLabel} account`;
      payUrgent = true;
    } else if (ps.riderAlreadyCollectedAllCash) {
      payText = `${formatPKR(ps.riderCashCollected || ps.due)} · Payment to be received from ${riderName}`;
      payUrgent = true;
    } else if (ps.isPendingDigital) {
      payText = `${formatPKR(ps.due > 0 ? ps.due : ps.total)} · check ${accountLabel} account`;
      payUrgent = true;
    } else if (ps.due > 0) {
      payText = `${formatPKR(ps.due)} cash due`;
      payUrgent = true;
    }

    let actionEl: React.ReactNode = null;

    if (isUnassignedSelectable(order)) {
      actionEl = (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => openAssignModal([order])}
          className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-brand text-[14px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
        >
          {isBusy ? "Updating..." : "Assign rider"}
        </button>
      );
    } else if (
      order.rider_id &&
      ["awaiting_preparation", "ready_for_dispatch", "rider_assigned"].includes(
        order.delivery_status
      )
    ) {
      const foodReady = order.kitchen_status === "ready" || order.status === "ready";
      if (!foodReady) {
        const kitchenNote =
          order.kitchen_status === "preparing"
            ? "Kitchen is cooking this order"
            : "Waiting for kitchen to start";
        actionEl = (
          <div className="mt-5">
            <button
              type="button"
              disabled
              className="flex h-11 w-full cursor-not-allowed items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-[13px] font-semibold text-amber-800"
            >
              Waiting for kitchen
            </button>
            <p className="mt-1.5 text-center text-[11px] text-ink-muted">
              {kitchenNote} — Send rider unlocks once marked Ready
            </p>
          </div>
        );
      } else {
        actionEl = (
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              updateDeliveryStatus(
                order,
                "dispatched",
                `#${order.order_number} is now out for delivery.`
              )
            }
            className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-[#165A8E] text-[14px] font-semibold text-white transition-colors hover:bg-[#114873] disabled:opacity-60"
          >
            {isBusy ? "Updating..." : "Send rider"}
          </button>
        );
      }
    } else if (order.delivery_status === "dispatched") {
      if (role === "rider") {
        actionEl = (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => openDeliverModal(order)}
            className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-[#165A8E] text-[14px] font-semibold text-white transition-colors hover:bg-[#114873] disabled:opacity-60"
          >
            {isBusy ? "Updating..." : "Delivered"}
          </button>
        );
      } else {
        actionEl = (
          <div className="mt-5 space-y-1.5">
            <div className="flex h-11 w-full items-center justify-center rounded-xl border border-sky-200 bg-sky-50 text-[13px] font-semibold text-sky-800">
              Out for delivery · waiting for rider
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => openDeliverModal(order)}
              className="w-full text-center text-[12px] font-medium text-ink-muted hover:text-foreground hover:underline"
            >
              Mark delivered manually
            </button>
          </div>
        );
      }
    } else if (order.delivery_status === "delivered") {
      if (ps.isFullyVerified) {
        actionEl = (
          <div className="mt-5 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-[13px] font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4" strokeWidth={1.7} />
            Completed &amp; paid
          </div>
        );
      } else if (ps.riderAlreadyCollectedAllCash) {
        actionEl = canDispatch ? (
          <button
            type="button"
            onClick={() => router.push("/riders/settlements")}
            className="mt-5 flex h-11 w-full items-center justify-center rounded-xl border border-black/[0.12] bg-background text-[13px] font-semibold text-foreground transition-colors hover:bg-subtle"
          >
            Receive cash from {riderName}
          </button>
        ) : (
          <div className="mt-5 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-center text-[13px] font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.7} />
            Order complete &middot; hand cash to counter
          </div>
        );
      } else if (ps.isPendingDigital) {
        actionEl =
          role === "admin" ? (
            <button
              type="button"
              onClick={() => router.push("/payments")}
              className="mt-5 flex h-11 w-full items-center justify-center rounded-xl border border-black/[0.12] bg-background text-[13px] font-semibold text-foreground transition-colors hover:bg-subtle"
            >
              Check {accountLabel} account
            </button>
          ) : (
            <div className="mt-5 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-center text-[13px] font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.7} />
              Order complete &middot; check {accountLabel} account
            </div>
          );
      } else if (ps.due > 0) {
        actionEl = (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => openDeliverModal(order)}
            className="mt-5 flex h-11 w-full items-center justify-center rounded-xl bg-[#14532D] text-[14px] font-semibold text-white transition-colors hover:bg-[#0F4022] disabled:opacity-60"
          >
            Collect cash
          </button>
        );
      }
    }

    return (
      <div
        key={order.id}
        className={`flex flex-col justify-between rounded-2xl border bg-white p-5 transition-colors ${
          checked
            ? "border-brand ring-1 ring-brand/20"
            : "border-black/[0.08] hover:border-black/[0.14]"
        }`}
      >
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[12px] font-medium text-ink-secondary">
              {getTopLine(order, { isOrderComplete: isDeliveredAndReported })}
            </div>
            {showCheckbox && (
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleSelectOrder(order.id)}
                aria-label={`Select order #${order.order_number}`}
                className="h-4 w-4 shrink-0 cursor-pointer accent-brand"
              />
            )}
          </div>
          <Link href={`/orders/${order.id}`} className="block">
            <div className="mt-1 text-[20px] font-semibold leading-tight tracking-tight text-foreground hover:text-brand">
              {order.customer_name || "Customer"}
            </div>
            <div className="mt-1 text-[13px] leading-snug text-ink-secondary">
              {order.delivery_address || "Address not set"} · #{order.order_number}
            </div>
          </Link>
          {order.customer_phone && (
            <a
              href={`tel:${order.customer_phone.replace(/\s+/g, "")}`}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground hover:text-brand"
            >
              <Phone className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.6} />
              {order.customer_phone}
            </a>
          )}
          <div
            className={`pt-1 text-[14px] font-semibold tabular-nums ${
              payUrgent ? "text-rose-700" : "text-emerald-700"
            }`}
          >
            {payText}
          </div>
        </div>

        {actionEl}
      </div>
    );
  };

  return (
    <AppShell
      title="Deliveries"
      actions={
        <button
          type="button"
          onClick={loadData}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-subtle"
        >
          <RefreshCw className="h-3.5 w-3.5 text-ink-secondary" strokeWidth={1.6} />
          Refresh
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={RIDER_TABS} />
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Rider "Back at restaurant" button when finished delivering all orders */}
      {(() => {
        const returningRiders = riders.filter(
          (r) => getRiderStatus(r).state === "returning"
        );
        const myReturningRider =
          role === "rider"
            ? returningRiders.find((r) => r.profile_id === currentUserId)
            : null;

        if (myReturningRider) {
          return (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4">
              <div>
                <div className="text-[14px] font-semibold text-amber-950">
                  Returning to restaurant
                </div>
                <div className="text-[12px] text-amber-900/80">
                  Tap when you arrive back at Bella Bite so the counter knows you are free.
                </div>
              </div>
              <button
                type="button"
                disabled={busyId === myReturningRider.id}
                onClick={() => markRiderBackAtShop(myReturningRider)}
                className="inline-flex h-11 items-center justify-center rounded-xl bg-emerald-700 px-5 text-[14px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                {busyId === myReturningRider.id ? "Updating..." : "Back at restaurant"}
              </button>
            </div>
          );
        }

        if (canDispatch && returningRiders.length > 0) {
          return (
            <div className="mb-5 space-y-2 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="text-[13px] font-semibold text-amber-950">
                Returning to shop (cannot be assigned)
              </div>
              <div className="divide-y divide-amber-200/60">
                {returningRiders.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span className="text-[14px] font-medium text-foreground">
                      {r.full_name}
                    </span>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => markRiderBackAtShop(r)}
                      className="inline-flex h-9 items-center rounded-lg bg-emerald-700 px-3.5 text-[13px] font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                    >
                      Mark back at shop
                    </button>
                  </div>
                ))}
              </div>
            </div>
          );
        }
        return null;
      })()}

      {/* Batch assignment bar when unassigned orders are selected */}
      {selectedOrders.length > 0 && canDispatch && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3">
          <div className="text-[13px] font-medium text-foreground">
            {selectedOrders.length} order{selectedOrders.length === 1 ? "" : "s"} selected
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedOrderIds([])}
              className="h-9 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-ink-secondary"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => openAssignModal(selectedOrders)}
              className="h-9 rounded-lg bg-brand px-4 text-[13px] font-semibold text-white hover:bg-brand-hover"
            >
              Assign {selectedOrders.length} order{selectedOrders.length === 1 ? "" : "s"} to one rider
            </button>
          </div>
        </div>
      )}

      {/* Rider Mobile-Friendly Tabs: Active vs Delivered History */}
      {role === "rider" && !loading && (
        <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl bg-subtle p-1">
          <button
            type="button"
            onClick={() => setRiderTab("active")}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors ${
              riderTab === "active"
                ? "bg-white text-foreground shadow-xs"
                : "text-ink-secondary hover:text-foreground"
            }`}
          >
            Active ({activeDeliveries.length})
          </button>
          <button
            type="button"
            onClick={() => setRiderTab("history")}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors ${
              riderTab === "history"
                ? "bg-white text-foreground shadow-xs"
                : "text-ink-secondary hover:text-foreground"
            }`}
          >
            Delivered ({finishedDeliveries.length})
          </button>
        </div>
      )}

      {role === "rider" && !loading && riderTab === "history" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="text-[12px] font-medium text-emerald-800">Total delivered</div>
              <div className="mt-1 text-[26px] font-bold tabular-nums text-emerald-950">
                {finishedDeliveries.length}
              </div>
            </div>
            <div className="rounded-xl border border-black/[0.08] bg-white p-4">
              <div className="text-[12px] font-medium text-ink-muted">Total collected</div>
              <div className="mt-1 truncate text-[22px] font-bold tabular-nums text-navy sm:text-[26px]">
                {formatPKR(
                  finishedDeliveries.reduce(
                    (sum, o) =>
                      sum +
                      Math.max(
                        Number(assignmentsByOrder[o.id]?.cash_collected || 0),
                        Number(o.paid_amount || 0)
                      ),
                    0
                  )
                )}
              </div>
            </div>
          </div>

          {finishedDeliveries.length === 0 ? (
            <EmptyState
              title="No delivered orders yet"
              description="Orders you deliver will appear here with total count and cash collected."
            />
          ) : (
            <div className="space-y-2.5">
              {finishedDeliveries.map((order) => {
                const deliveredAt = order.delivered_at || order.updated_at || order.created_at;
                return (
                  <div
                    key={order.id}
                    className="rounded-xl border border-black/[0.08] bg-white p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[14px] font-semibold tabular-nums text-foreground">
                            #{order.order_number}
                          </span>
                          <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                            Delivered
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[14px] font-medium text-foreground">
                          {order.customer_name || "Customer"}
                        </div>
                        <div className="truncate text-[12px] text-ink-muted">
                          {getShortArea(order.delivery_address)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[15px] font-bold tabular-nums text-foreground">
                          {formatPKR(order.total_amount)}
                        </div>
                        <div className="mt-1 text-[11px] text-ink-muted">
                          {new Date(deliveredAt).toLocaleString("en-PK", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : loading ? (
        <LoadingState />
      ) : activeDeliveries.length === 0 ? (
        <EmptyState
          title="No active deliveries"
          description={
            role === "rider"
              ? "New orders assigned to you will appear here."
              : "Create a delivery order to assign a rider and dispatch it here."
          }
        />
      ) : (
        <div className="space-y-8">
          {/* Active orders not yet dispatched (waiting / ready / assigned / delivered pending cash) */}
          {otherActiveOrders.length > 0 && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {otherActiveOrders.map((order) =>
                renderCard(order, canDispatch && isUnassignedSelectable(order))
              )}
            </div>
          )}

          {/* Out for delivery — grouped by rider */}
          {onTheWayByRider.length > 0 && (
            <div className="space-y-5">
              <h2 className="text-[15px] font-semibold text-foreground">Out for delivery</h2>
              {onTheWayByRider.map((group) => (
                <section
                  key={group.riderId}
                  className="space-y-3 rounded-2xl border border-black/[0.08] bg-background/60 p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-black/[0.08] pb-2.5">
                    <div className="flex items-baseline gap-2.5">
                      <h3 className="text-[16px] font-semibold text-foreground">
                        {group.riderName}
                      </h3>
                      <span className="text-[13px] text-ink-secondary">
                        {group.orders.length} order{group.orders.length === 1 ? "" : "s"} out
                      </span>
                    </div>
                    <div className="text-[13px] font-semibold tabular-nums text-navy">
                      Cash to collect: {formatPKR(group.unpaidCashToCollect)}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {group.orders.map((order) => renderCard(order, false))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {role !== "rider" && finishedDeliveries.length > 0 && (
        <div className="mt-6">
          <button
            type="button"
            onClick={() => setShowFinished((p) => !p)}
            className="flex h-11 w-full items-center justify-center rounded-xl border border-dashed border-black/[0.15] text-[13px] font-medium text-ink-secondary transition-colors hover:bg-white hover:text-foreground"
          >
            {showFinished ? "Hide" : "Show"} {finishedDeliveries.length} finished deliver
            {finishedDeliveries.length === 1 ? "y" : "ies"}
          </button>
          {showFinished && (
            <div className="mt-4 grid grid-cols-1 gap-4 opacity-85 md:grid-cols-2 xl:grid-cols-3">
              {finishedDeliveries.map((order) => renderCard(order, false))}
            </div>
          )}
        </div>
      )}

      {/* Assign Rider Modal (supports single or multiple orders) */}
      <Modal
        open={assignModalOrders.length > 0}
        title={
          assignModalOrders.length === 1
            ? `Assign rider — #${assignModalOrders[0].order_number}`
            : `Assign ${assignModalOrders.length} orders to one rider`
        }
        subtitle={
          assignModalOrders.length === 1
            ? `${assignModalOrders[0].customer_name || "Customer"} · ${assignModalOrders[0].delivery_address || ""}`
            : assignModalOrders.map((o) => `#${o.order_number}`).join(", ")
        }
        onClose={() => setAssignModalOrders([])}
      >
        <form onSubmit={confirmAssignRider} className="space-y-4">
          <div className="space-y-2">
            {sortedRidersForModal.map((r) => {
              const info = getRiderStatus(r);
              const selected = selectedRiderId === r.id;

              return (
                <button
                  key={r.id}
                  type="button"
                  disabled={!info.canAssign}
                  onClick={() => setSelectedRiderId(r.id)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    !info.canAssign
                      ? "cursor-not-allowed border-black/[0.06] bg-background opacity-60"
                      : selected
                      ? "border-brand bg-brand-soft"
                      : "border-black/[0.08] bg-white hover:bg-background"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-foreground">
                      {r.full_name}
                    </div>
                    <div className="text-[12px] text-ink-muted">
                      {r.phone} {r.vehicle_info ? `· ${r.vehicle_info}` : ""}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-right text-[12px] font-medium ${
                      info.state === "free"
                        ? "text-emerald-700"
                        : info.state === "ready_at_shop"
                        ? "text-sky-700"
                        : info.state === "offline"
                        ? "text-ink-muted"
                        : "text-rose-700"
                    }`}
                  >
                    {info.label}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAssignModalOrders([])}
              className="h-9 rounded-lg border border-black/[0.1] px-4 text-[13px] font-medium text-foreground"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedRiderId || assigningBatch}
              className="h-9 rounded-lg bg-brand px-4 text-[13px] font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {assigningBatch
                ? "Assigning..."
                : assignModalOrders.length === 1
                ? "Confirm rider"
                : `Assign ${assignModalOrders.length} orders`}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deliverModalOrder)}
        title={`Confirm delivery — #${deliverModalOrder?.order_number || ""}`}
        subtitle="Record what the customer paid at the door. Rider cash stays pending until handed over at the restaurant."
        onClose={() => setDeliverModalOrder(null)}
      >
        <form onSubmit={confirmDoorstepDelivery} className="space-y-4 text-[13px]">
          {deliverModalOrder &&
            (deliverModalOrder.payment_status === "verified" ||
              Number(deliverModalOrder.balance_due || 0) < 1) && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] font-medium text-emerald-800">
                This order is already paid in full — no payment needs to be collected.
              </div>
            )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {([
              { id: "cash", label: "Cash received" },
              { id: "easypaisa", label: "Easypaisa" },
              { id: "jazzcash", label: "JazzCash" },
              { id: "bank_transfer", label: "Bank transfer" },
              { id: "card", label: "Card" },
              {
                id: "none",
                label:
                  deliverModalOrder &&
                  (deliverModalOrder.payment_status === "verified" ||
                    Number(deliverModalOrder.balance_due || 0) < 1)
                    ? "Already paid"
                    : "Not paid yet",
              },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setCollectedMethod(opt.id);
                  if (opt.id === "none") {
                    setCollectedAmount("0");
                  } else if (
                    deliverModalOrder &&
                    Number(collectedAmount || 0) <= 0 &&
                    Number(deliverModalOrder.balance_due || 0) >= 1
                  ) {
                    setCollectedAmount(String(deliverModalOrder.balance_due));
                  }
                }}
                className={`h-11 rounded-xl border px-2 font-medium transition-colors ${
                  collectedMethod === opt.id
                    ? "border-[#14532D] bg-[#14532D] text-white"
                    : "border-black/[0.1] bg-white text-foreground hover:bg-background"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {collectedMethod !== "none" && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-foreground">
                  Amount received (PKR)
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={collectedAmount}
                  onChange={(e) => setCollectedAmount(e.target.value)}
                  className="h-10 w-full rounded-lg border border-black/[0.12] px-3 tabular-nums outline-none focus:border-brand"
                />
              </div>

              {collectedMethod !== "cash" && (
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground">
                    Transaction reference (for verification)
                  </label>
                  <input
                    value={collectedRef}
                    onChange={(e) => setCollectedRef(e.target.value)}
                    placeholder="Enter transaction reference"
                    className="h-10 w-full rounded-lg border border-black/[0.12] px-3 outline-none focus:border-brand"
                  />
                </div>
              )}

              <div className="rounded-xl bg-background p-3 text-[12px] text-ink-secondary">
                {collectedMethod === "cash"
                  ? "This marks cash as collected by the rider. Staff confirm receipt in Cash settlements."
                  : "The payment stays pending until an admin verifies it in the merchant app."}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDeliverModalOrder(null)}
              className="h-10 rounded-lg border border-black/[0.1] px-4 font-medium text-foreground"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="h-10 rounded-lg bg-[#14532D] px-5 font-semibold text-white hover:bg-[#0F4022] disabled:opacity-60"
            >
              Confirm &amp; save
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
