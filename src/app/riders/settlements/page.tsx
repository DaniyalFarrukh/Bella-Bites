"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { RIDER_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, Modal, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import { evaluateRiderSettlement, formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Rider, RiderSettlement } from "@/types/database";

interface UnsettledAssignmentRow {
  id: string;
  order_id: string;
  rider_id: string;
  cash_expected: number;
  cash_collected: number;
  cash_settled: boolean;
  delivered_at: string | null;
  orders?: {
    id: string;
    order_number: string;
    order_type: string;
    customer_name: string | null;
    total_amount: number;
    paid_amount: number;
    balance_due: number;
    payment_status: string;
  } | null;
  riders?: {
    full_name: string;
  } | null;
}

export default function RiderSettlementsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [settlements, setSettlements] = useState<RiderSettlement[]>([]);
  const [unsettledAssignments, setUnsettledAssignments] = useState<UnsettledAssignmentRow[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New settlement modal
  const [open, setOpen] = useState(false);
  const [riderId, setRiderId] = useState("");
  const [ordersCount, setOrdersCount] = useState("1");
  const [expectedCash, setExpectedCash] = useState("0");
  const [reportedCash, setReportedCash] = useState("0");
  const [receivedCash, setReceivedCash] = useState("0");
  const [notes, setNotes] = useState("");

  // Receive cash on existing settlement row modal
  const [receiveSettlement, setReceiveSettlement] = useState<RiderSettlement | null>(null);
  const [additionalCash, setAdditionalCash] = useState("");
  const [receiveNotes, setReceiveNotes] = useState("");

  // Collect cash from rider for a delivered order
  const [collectAssignment, setCollectAssignment] = useState<UnsettledAssignmentRow | null>(null);
  const [collectAmount, setCollectAmount] = useState("");
  const [collectNotes, setCollectNotes] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [sRes, rRes, aRes] = await Promise.all([
        supabase
          .from("rider_settlements")
          .select("*, riders(full_name, phone)")
          .order("created_at", { ascending: false }),
        supabase.from("riders").select("*").eq("is_active", true).order("full_name"),
        supabase
          .from("rider_assignments")
          .select(
            "id, order_id, rider_id, cash_expected, cash_collected, cash_settled, delivered_at, orders(id, order_number, order_type, customer_name, total_amount, paid_amount, balance_due, payment_status), riders(full_name)"
          )
          .eq("is_current", true)
          .eq("cash_settled", false)
          .gt("cash_collected", 0)
          .order("delivered_at", { ascending: false }),
      ]);
      if (sRes.error) throw sRes.error;
      if (rRes.error) throw rRes.error;
      if (aRes.error) throw aRes.error;
      setSettlements((sRes.data || []) as RiderSettlement[]);
      setRiders((rRes.data || []) as Rider[]);
      // Strictly delivery orders only, ignoring sub-rupee rounding dust (< PKR 1)
      const deliveryOnly = ((aRes.data || []) as unknown as UnsettledAssignmentRow[]).filter(
        (a) => a.orders?.order_type === "delivery" && Number(a.orders?.balance_due ?? 0) >= 1
      );
      setUnsettledAssignments(deliveryOnly);
    } catch (e) {
      setError(getErrorMessage(e, "Could not load settlements."));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["rider_settlements", "rider_assignments", "orders", "payments"], loadData, {
    enabled: isConfigured,
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setError(null);
      const evaluation = evaluateRiderSettlement({
        expectedCash: Number(expectedCash),
        reportedCash: Number(reportedCash),
        receivedCash: Number(receivedCash),
      });
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const number = `STL-${Date.now().toString().slice(-6)}`;
      const { error: err } = await supabase.from("rider_settlements").insert({
        settlement_number: number,
        rider_id: riderId,
        orders_count: Number(ordersCount),
        expected_cash: Number(expectedCash),
        reported_cash: Number(reportedCash),
        received_cash: Number(receivedCash),
        status: evaluation.status,
        notes:
          notes.trim() ||
          (evaluation.needsReview ? "Flagged for discrepancy review" : null),
        settled_by: user?.id || null,
      });
      if (err) throw err;

      setOpen(false);
      setNotice(
        evaluation.needsReview
          ? `Settlement ${number} saved (${evaluation.status}) — difference ${formatPKR(evaluation.discrepancy)}.`
          : `Settlement ${number} marked settled.`
      );
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not record settlement."));
    } finally {
      setBusy(false);
    }
  };

  const handleReceiveExistingSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveSettlement) return;
    setBusy(true);
    try {
      setError(null);
      const addAmt = Number(additionalCash || 0);
      if (addAmt <= 0) throw new Error("Enter an amount greater than 0.");

      const supabase = createClient();
      const { data: updated, error: err } = await supabase.rpc(
        "receive_settlement_cash_atomic",
        {
          p_settlement_id: receiveSettlement.id,
          p_additional_amount: addAmt,
          p_notes: receiveNotes.trim() || null,
        }
      );
      if (err) throw err;

      const expected = Number(receiveSettlement.expected_cash || 0);
      const newReceived = Number(updated?.received_cash ?? Number(receiveSettlement.received_cash || 0) + addAmt);
      setNotice(
        updated?.status === "settled"
          ? `Received ${formatPKR(addAmt)} from ${receiveSettlement.riders?.full_name || "rider"} — ${receiveSettlement.settlement_number} is now Settled.`
          : `Received ${formatPKR(addAmt)} from ${receiveSettlement.riders?.full_name || "rider"} — remaining ${formatPKR(Math.max(0, expected - newReceived))}.`
      );
      setReceiveSettlement(null);
      setAdditionalCash("");
      setReceiveNotes("");
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not update settlement."));
    } finally {
      setBusy(false);
    }
  };

  const handleCollectOrderCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectAssignment || !collectAssignment.orders) return;
    setBusy(true);
    try {
      setError(null);
      const amt = Number(collectAmount || 0);
      if (amt <= 0) throw new Error("Enter an amount greater than 0.");

      const order = collectAssignment.orders;
      const riderName = collectAssignment.riders?.full_name || "Rider";
      const supabase = createClient();
      const { data, error: err } = await supabase.rpc("collect_rider_cash_atomic", {
        p_assignment_id: collectAssignment.id,
        p_received_amount: amt,
        p_notes: collectNotes.trim() || null,
      });
      if (err) throw err;

      const newDue = Number(data?.balance_due ?? 0);
      setNotice(
        `Received ${formatPKR(amt)} from ${riderName} for #${order.order_number}. ${
          newDue < 1 ? "Order is now Paid." : `Remaining balance: ${formatPKR(newDue)}.`
        }`
      );
      setCollectAssignment(null);
      setCollectAmount("");
      setCollectNotes("");
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not collect cash from rider."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Cash settlements"
      actions={
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:bg-brand-hover"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} /> Record settlement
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
      ) : (
        <div className="space-y-6">
          {/* Unsettled delivered COD orders waiting for rider to hand over cash */}
          {unsettledAssignments.length > 0 && (
            <section className="overflow-hidden rounded-2xl border border-amber-200 bg-white">
              <div className="border-b border-amber-200 bg-amber-50/70 px-4 py-3">
                <h2 className="text-[14px] font-semibold text-amber-950">
                  Cash waiting from riders ({unsettledAssignments.length})
                </h2>
              </div>
              <div className="divide-y divide-black/[0.06]">
                {unsettledAssignments.map((a) => {
                  const due = Number(a.orders?.balance_due || a.cash_collected || 0);
                  return (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground">
                          {a.riders?.full_name || "Rider"} · #{a.orders?.order_number}
                        </div>
                        <div className="text-[12px] text-ink-muted">
                          {a.orders?.customer_name || "Customer"} · Collected{" "}
                          {formatPKR(a.cash_collected)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCollectAssignment(a);
                          setCollectAmount(String(due));
                          setCollectNotes("");
                        }}
                        className="inline-flex h-9 items-center rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:bg-brand-hover"
                      >
                        Collect {formatPKR(due)}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Recorded Settlements History */}
          {settlements.length === 0 ? (
            <EmptyState
              title="No rider settlements recorded"
              description="Record cash handed over by riders to track partial settlements and discrepancies."
            />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
              <TableScroll label="Rider settlements">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-black/[0.08] bg-background text-[12px] text-ink-muted">
                    <tr>
                      <th className="px-4 py-3 font-medium">Settlement #</th>
                      <th className="px-4 py-3 font-medium">Rider</th>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 text-right font-medium">Expected</th>
                      <th className="px-4 py-3 text-right font-medium">Reported</th>
                      <th className="px-4 py-3 text-right font-medium">Received</th>
                      <th className="px-4 py-3 text-right font-medium">Difference</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {settlements.map((s) => {
                      const remaining = Math.max(
                        0,
                        Number(s.expected_cash || 0) - Number(s.received_cash || 0)
                      );
                      return (
                        <tr key={s.id}>
                          <td className="px-4 py-3 font-semibold text-brand">
                            {s.settlement_number}
                          </td>
                          <td className="px-4 py-3 font-semibold">
                            {s.riders?.full_name || "—"}
                          </td>
                          <td className="px-4 py-3 text-ink-secondary">{s.settlement_date}</td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {formatPKR(s.expected_cash)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {formatPKR(s.reported_cash)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">
                            {formatPKR(s.received_cash)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-semibold tabular-nums ${
                              Number(s.discrepancy_amount) !== 0
                                ? "text-rose-700"
                                : "text-ink-muted"
                            }`}
                          >
                            {formatPKR(s.discrepancy_amount)}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge status={s.status} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            {s.status !== "settled" && remaining > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setReceiveSettlement(s);
                                  setAdditionalCash(String(remaining));
                                  setReceiveNotes("");
                                }}
                                className="inline-flex h-8 items-center rounded-lg bg-brand px-3 text-[12px] font-medium text-white hover:bg-brand-hover"
                              >
                                Receive cash
                              </button>
                            ) : (
                              <span className="text-[12px] text-ink-muted">Done</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            </div>
          )}
        </div>
      )}

      {/* Collect cash from rider for a delivered order */}
      <Modal
        open={Boolean(collectAssignment)}
        title={`Collect cash — ${collectAssignment?.riders?.full_name || "Rider"}`}
        subtitle={
          collectAssignment?.orders
            ? `Order #${collectAssignment.orders.order_number} · ${collectAssignment.orders.customer_name || "Customer"}`
            : ""
        }
        onClose={() => setCollectAssignment(null)}
      >
        <form onSubmit={handleCollectOrderCash} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Cash received from rider (PKR)</label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={collectAmount}
              onChange={(e) => setCollectAmount(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 tabular-nums outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Note (optional)</label>
            <input
              value={collectNotes}
              onChange={(e) => setCollectNotes(e.target.value)}
              placeholder="e.g. Received in full at counter"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCollectAssignment(null)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {busy ? "Saving..." : "Confirm cash received"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Receive remaining cash on an existing settlement row */}
      <Modal
        open={Boolean(receiveSettlement)}
        title={`Receive cash — ${receiveSettlement?.settlement_number || ""}`}
        subtitle={
          receiveSettlement
            ? `${receiveSettlement.riders?.full_name || "Rider"} · Expected ${formatPKR(receiveSettlement.expected_cash)}, already received ${formatPKR(receiveSettlement.received_cash)}`
            : ""
        }
        onClose={() => setReceiveSettlement(null)}
      >
        <form onSubmit={handleReceiveExistingSettlement} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Cash received now (PKR)</label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={additionalCash}
              onChange={(e) => setAdditionalCash(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 tabular-nums outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Note (optional)</label>
            <input
              value={receiveNotes}
              onChange={(e) => setReceiveNotes(e.target.value)}
              placeholder="Remaining balance handed over"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReceiveSettlement(null)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {busy ? "Saving..." : "Confirm cash received"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Manual new settlement modal */}
      <Modal
        open={open}
        title="Record rider cash settlement"
        subtitle="Cash is marked settled only when the restaurant records actually receiving it."
        onClose={() => setOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-3 text-[13px]">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-medium">Rider</label>
              <select
                required
                value={riderId}
                onChange={(e) => setRiderId(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3"
              >
                <option value="">Select rider...</option>
                {riders.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Orders delivered</label>
              <input
                type="number"
                min="0"
                value={ordersCount}
                onChange={(e) => setOrdersCount(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-medium">Expected</label>
              <input
                type="number"
                min="0"
                required
                value={expectedCash}
                onChange={(e) => setExpectedCash(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Reported</label>
              <input
                type="number"
                min="0"
                required
                value={reportedCash}
                onChange={(e) => setReportedCash(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Received</label>
              <input
                type="number"
                min="0"
                required
                value={receivedCash}
                onChange={(e) => setReceivedCash(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Notes</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Explain partial handover or shortage..."
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {busy ? "Saving..." : "Save settlement"}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
