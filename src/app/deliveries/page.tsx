"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { RIDER_TABS, SectionTabs } from "@/components/SectionTabs";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { DeliveryStatus, Order, Rider } from "@/types/database";

function shortArea(address: string | null): string {
  if (!address) return "Mansehra";
  return address.split(",")[0].trim() || "Mansehra";
}

function getTopLine(order: Order): string {
  const rider = order.riders?.full_name;
  switch (order.delivery_status) {
    case "awaiting_preparation":
      return rider ? `Waiting for food · Rider: ${rider}` : "Waiting for food";
    case "ready_for_dispatch":
      return rider ? `Ready · Rider: ${rider}` : "Ready for rider";
    case "rider_assigned":
      return rider ? `Ready · Rider: ${rider}` : "Rider assigned";
    case "dispatched":
      return rider ? `On the way · Rider: ${rider}` : "On the way";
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

function getPaymentNote(order: Order): { text: string; urgent: boolean } {
  const due = Number(order.balance_due || 0);
  const total = Number(order.total_amount || 0);
  const method = order.preferred_payment_method;

  if (order.status === "cancelled") {
    return { text: `${formatPKR(total)} cancelled`, urgent: false };
  }
  if (order.payment_status === "pending_verification") {
    const label =
      method === "easypaisa"
        ? "check Easypaisa"
        : method === "jazzcash"
        ? "check JazzCash"
        : method === "bank_transfer"
        ? "check bank transfer"
        : "verify payment";
    return { text: `${formatPKR(due > 0 ? due : total)} · ${label}`, urgent: true };
  }
  if (due > 0 && order.payment_status === "partially_paid") {
    return { text: `${formatPKR(due)} cash still due`, urgent: true };
  }
  if (due > 0) {
    return { text: `${formatPKR(due)} cash due`, urgent: true };
  }
  return { text: `${formatPKR(total)} paid`, urgent: false };
}

export default function DeliveriesPage() {
  const router = useRouter();
  const { isConfigured } = getSupabaseEnv();

  const [orders, setOrders] = useState<Order[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [assignModalOrder, setAssignModalOrder] = useState<Order | null>(null);
  const [selectedRiderId, setSelectedRiderId] = useState("");
  const [deliverModalOrder, setDeliverModalOrder] = useState<Order | null>(null);
  const [collectedMethod, setCollectedMethod] = useState<"cash" | "easypaisa" | "jazzcash" | "none">("cash");
  const [collectedAmount, setCollectedAmount] = useState("");
  const [collectedRef, setCollectedRef] = useState("");
  const [showFinished, setShowFinished] = useState(false);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [oRes, rRes] = await Promise.all([
        supabase
          .from("orders")
          .select("*, riders(full_name, phone)")
          .eq("order_type", "delivery")
          .order("created_at", { ascending: false }),
        supabase.from("riders").select("*").eq("is_active", true).order("full_name"),
      ]);
      if (oRes.error) throw oRes.error;
      setOrders((oRes.data || []) as Order[]);
      setRiders((rRes.data || []) as Rider[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load deliveries");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["orders", "rider_assignments"], loadData, { enabled: isConfigured });

  const confirmAssignRider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalOrder || !selectedRiderId) return;
    setBusyId(assignModalOrder.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      await supabase
        .from("rider_assignments")
        .update({ is_current: false, unassigned_at: new Date().toISOString() })
        .eq("order_id", assignModalOrder.id)
        .eq("is_current", true);

      const cashExpected =
        assignModalOrder.preferred_payment_method === "cash"
          ? Number(assignModalOrder.total_amount)
          : 0;

      await supabase.from("rider_assignments").insert({
        order_id: assignModalOrder.id,
        rider_id: selectedRiderId,
        is_current: true,
        delivery_status: "rider_assigned",
        assigned_by: user?.id || null,
        cash_expected: cashExpected,
        notes:
          cashExpected === 0
            ? `Digital payment (${assignModalOrder.preferred_payment_method}) — do not collect cash`
            : "Cash on Delivery (COD)",
      });

      const { error: err } = await supabase
        .from("orders")
        .update({ rider_id: selectedRiderId, delivery_status: "rider_assigned" })
        .eq("id", assignModalOrder.id);
      if (err) throw err;

      const riderName = riders.find((r) => r.id === selectedRiderId)?.full_name || "Rider";
      setNotice(`${riderName} assigned to #${assignModalOrder.order_number}.`);
      setAssignModalOrder(null);
      setSelectedRiderId("");
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to assign rider");
    } finally {
      setBusyId(null);
    }
  };

  const openDeliverModal = (order: Order) => {
    setDeliverModalOrder(order);
    const pref = order.preferred_payment_method;
    setCollectedMethod(
      pref === "easypaisa" ? "easypaisa" : pref === "jazzcash" ? "jazzcash" : "cash"
    );
    setCollectedAmount(String(Number(order.balance_due) > 0 ? order.balance_due : order.total_amount));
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
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const amt = Number(collectedAmount || 0);
      const nowIso = new Date().toISOString();

      // 1. Mark delivery completed (delivered_at timestamp)
      const { error: oErr } = await supabase
        .from("orders")
        .update({
          delivery_status: "delivered",
          delivered_at: deliverModalOrder.delivered_at || nowIso,
          payment_status:
            collectedMethod !== "none" && amt > 0
              ? "pending_verification"
              : deliverModalOrder.payment_status,
        })
        .eq("id", deliverModalOrder.id);
      if (oErr) throw oErr;

      // 2. Update rider assignment cash_collected (NOT settled until restaurant receives it!)
      if (collectedMethod === "cash" && amt > 0) {
        await supabase
          .from("rider_assignments")
          .update({
            delivery_status: "delivered",
            delivered_at: nowIso,
            cash_collected: amt,
            notes: `Rider collected PKR ${amt} cash at door — awaiting handover at restaurant`,
          })
          .eq("order_id", deliverModalOrder.id)
          .eq("is_current", true);
      } else {
        await supabase
          .from("rider_assignments")
          .update({ delivery_status: "delivered", delivered_at: nowIso })
          .eq("order_id", deliverModalOrder.id)
          .eq("is_current", true);
      }

      // 3. Record payment entry strictly as pending_verification
      if (collectedMethod !== "none" && amt > 0) {
        const { error: pErr } = await supabase.from("payments").insert({
          order_id: deliverModalOrder.id,
          payment_method: collectedMethod,
          amount: amt,
          transaction_reference: collectedRef.trim() || null,
          collected_by_rider_id: deliverModalOrder.rider_id,
          received_by_staff_id: user?.id || null,
          status: "pending_verification",
          notes:
            collectedMethod === "cash"
              ? `Cash collected by rider at door — waiting to be handed over in Cash settlements`
              : `${collectedMethod} reported at door — manager must verify in merchant app`,
        });
        if (pErr) throw pErr;
      }

      setNotice(
        collectedMethod === "cash" && amt > 0
          ? `Delivered! Recorded ${formatPKR(amt)} cash collected by rider (pending handover in Cash settlements).`
          : collectedMethod !== "none" && amt > 0
          ? `Delivered! ${collectedMethod.toUpperCase()} payment of ${formatPKR(amt)} sent to Payments for manager verification.`
          : `Order #${deliverModalOrder.order_number} marked delivered (payment still unpaid).`
      );
      setDeliverModalOrder(null);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to confirm delivery");
    } finally {
      setBusyId(null);
    }
  };

  const updateDeliveryStatus = async (order: Order, status: DeliveryStatus, message: string) => {
    setBusyId(order.id);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const patch: Record<string, unknown> = { delivery_status: status };
      if (status === "dispatched") patch.dispatched_at = new Date().toISOString();
      if (status === "delivered") patch.delivered_at = new Date().toISOString();
      const { error: err } = await supabase.from("orders").update(patch).eq("id", order.id);
      if (err) throw err;
      setNotice(message);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update delivery status");
    } finally {
      setBusyId(null);
    }
  };

  const isDone = (o: Order) =>
    o.status === "cancelled" ||
    o.delivery_status === "cancelled" ||
    (o.delivery_status === "delivered" && Number(o.balance_due) <= 0);

  const activeDeliveries = orders.filter((o) => !isDone(o));
  const finishedDeliveries = orders.filter((o) => isDone(o));

  const renderCard = (order: Order) => {
    const payNote = getPaymentNote(order);
    const isBusy = busyId === order.id;

    let btnLabel = "View order";
    let btnClass =
      "border border-black/[0.1] bg-white text-[#181817] hover:bg-[#F1F0EC]";
    let onAction = () => router.push(`/orders/${order.id}`);

    if (!order.rider_id && !["delivered", "cancelled"].includes(order.delivery_status)) {
      btnLabel = "Assign rider";
      btnClass = "bg-[#B83B1F] text-white hover:bg-[#9E3118]";
      onAction = () => {
        setAssignModalOrder(order);
        setSelectedRiderId(riders[0]?.id || "");
      };
    } else if (
      order.rider_id &&
      ["awaiting_preparation", "ready_for_dispatch", "rider_assigned"].includes(
        order.delivery_status
      )
    ) {
      btnLabel = "Send rider";
      btnClass = "bg-[#165A8E] text-white hover:bg-[#114873]";
      onAction = () =>
        updateDeliveryStatus(
          order,
          "dispatched",
          `Rider dispatched for #${order.order_number}.`
        );
    } else if (order.delivery_status === "dispatched") {
      btnLabel = "Delivered & paid";
      btnClass = "bg-[#165A8E] text-white hover:bg-[#114873]";
      onAction = () => openDeliverModal(order);
    } else if (order.delivery_status === "delivered" && Number(order.balance_due) > 0) {
      btnLabel = "Collect cash";
      btnClass = "bg-[#14532D] text-white hover:bg-[#0F4022]";
      onAction = () => openDeliverModal(order);
    }

    return (
      <div
        key={order.id}
        className="flex flex-col justify-between rounded-2xl border border-black/[0.08] bg-white p-5 transition-colors hover:border-black/[0.14]"
      >
        <Link href={`/orders/${order.id}`} className="block">
          <div className="text-[13px] font-semibold text-[#181817]">
            {getTopLine(order)}
          </div>
          <div className="mt-2.5 text-[22px] font-semibold leading-tight tracking-tight text-[#181817]">
            {order.customer_name || "Customer"}
          </div>
          <div className="mt-1 text-[13px] text-[#84817B]">
            {shortArea(order.delivery_address)} &middot; #{order.order_number}
          </div>
          <div
            className={`mt-3 text-[14px] font-semibold tabular-nums ${
              payNote.urgent ? "text-[#8C2312]" : "text-emerald-700"
            }`}
          >
            {payNote.text}
          </div>
        </Link>

        <button
          type="button"
          disabled={isBusy}
          onClick={onAction}
          className={`mt-5 flex h-11 w-full items-center justify-center rounded-xl text-[14px] font-semibold transition-colors disabled:opacity-60 ${btnClass}`}
        >
          {isBusy ? "Updating..." : btnLabel}
        </button>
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
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-[#181817] hover:bg-[#F1F0EC]"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#595753]" strokeWidth={1.6} />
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

      {loading ? (
        <LoadingState />
      ) : activeDeliveries.length === 0 ? (
        <EmptyState
          title="No active deliveries"
          description="Create a delivery order to assign a rider and dispatch it here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {activeDeliveries.map(renderCard)}
        </div>
      )}

      {finishedDeliveries.length > 0 && (
        <div className="mt-5">
          <button
            type="button"
            onClick={() => setShowFinished((p) => !p)}
            className="flex h-11 w-full items-center justify-center rounded-xl border border-dashed border-black/[0.15] text-[13px] font-medium text-[#595753] transition-colors hover:bg-white hover:text-[#181817]"
          >
            {showFinished ? "Hide" : "Show"} {finishedDeliveries.length} finished deliver
            {finishedDeliveries.length === 1 ? "y" : "ies"}
          </button>
          {showFinished && (
            <div className="mt-4 grid grid-cols-1 gap-4 opacity-85 md:grid-cols-2 xl:grid-cols-3">
              {finishedDeliveries.map(renderCard)}
            </div>
          )}
        </div>
      )}

      <Modal
        open={Boolean(assignModalOrder)}
        title={`Assign rider — #${assignModalOrder?.order_number || ""}`}
        subtitle={
          assignModalOrder
            ? `${assignModalOrder.customer_name || "Customer"} · ${assignModalOrder.delivery_address || ""}`
            : ""
        }
        onClose={() => setAssignModalOrder(null)}
      >
        <form onSubmit={confirmAssignRider} className="space-y-4">
          <div className="space-y-2">
            {riders.map((r) => {
              const selected = selectedRiderId === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRiderId(r.id)}
                  className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${
                    selected
                      ? "border-[#B83B1F] bg-[#FDF2F0]"
                      : "border-black/[0.08] bg-white hover:bg-[#F7F7F5]"
                  }`}
                >
                  <div>
                    <div className="text-[14px] font-semibold text-[#181817]">
                      {r.full_name}
                    </div>
                    <div className="text-[12px] text-[#84817B]">
                      {r.phone} {r.vehicle_info ? `· ${r.vehicle_info}` : ""}
                    </div>
                  </div>
                  <span className="rounded-full bg-[#F1F0EC] px-2.5 py-0.5 text-[11px] font-medium capitalize text-[#595753]">
                    {r.availability}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAssignModalOrder(null)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 text-[13px] font-medium text-[#181817]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedRiderId || busyId !== null}
              className="h-9 rounded-lg bg-[#B83B1F] px-4 text-[13px] font-medium text-white hover:bg-[#9E3118] disabled:opacity-50"
            >
              Confirm rider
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
          <div className="grid grid-cols-2 gap-2">
            {([
              { id: "cash", label: "Cash received" },
              { id: "easypaisa", label: "Easypaisa" },
              { id: "jazzcash", label: "JazzCash" },
              { id: "none", label: "Not paid yet" },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCollectedMethod(opt.id)}
                className={`h-11 rounded-xl border font-medium transition-colors ${
                  collectedMethod === opt.id
                    ? "border-[#14532D] bg-[#14532D] text-white"
                    : "border-black/[0.1] bg-white text-[#181817] hover:bg-[#F7F7F5]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {collectedMethod !== "none" && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-[#181817]">
                  Amount received (PKR)
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={collectedAmount}
                  onChange={(e) => setCollectedAmount(e.target.value)}
                  className="h-10 w-full rounded-lg border border-black/[0.12] px-3 tabular-nums outline-none focus:border-[#C9331A]"
                />
              </div>

              {(collectedMethod === "easypaisa" || collectedMethod === "jazzcash") && (
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[#181817]">
                    Transaction reference (for manager to check)
                  </label>
                  <input
                    value={collectedRef}
                    onChange={(e) => setCollectedRef(e.target.value)}
                    placeholder="e.g. JC-994812034 or EP-..."
                    className="h-10 w-full rounded-lg border border-black/[0.12] px-3 outline-none focus:border-[#C9331A]"
                  />
                </div>
              )}

              <div className="rounded-xl bg-[#F7F7F5] p-3 text-[12px] text-[#595753]">
                {collectedMethod === "cash"
                  ? "This marks cash as collected by the rider. The manager confirms receiving the actual cash later in Cash settlements."
                  : "This keeps the payment in Pending verification until the manager checks the merchant app."}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDeliverModalOrder(null)}
              className="h-10 rounded-lg border border-black/[0.1] px-4 font-medium text-[#181817]"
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
