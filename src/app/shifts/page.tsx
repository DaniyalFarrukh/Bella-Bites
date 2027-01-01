"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Clock, Lock, Play, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { EmptyState, ErrorBanner, LoadingState, Modal, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { StaffShift } from "@/types/database";

interface LiveStats {
  orders: number;
  sales: number;
  grossCash: number;
  cashRefunds: number;
  digital: number;
}

export default function ShiftsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [shifts, setShifts] = useState<StaffShift[]>([]);
  const [liveStats, setLiveStats] = useState<LiveStats>({
    orders: 0,
    sales: 0,
    grossCash: 0,
    cashRefunds: 0,
    digital: 0,
  });
  const [loading, setLoading] = useState(isConfigured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [openModal, setOpenModal] = useState(false);
  const [openingCash, setOpeningCash] = useState("5000");
  const [openNotes, setOpenNotes] = useState("");

  const [closeModal, setCloseModal] = useState(false);
  const [countedCash, setCountedCash] = useState("");
  const [closeNotes, setCloseNotes] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("staff_shifts")
        .select("*")
        .order("opened_at", { ascending: false })
        .limit(50);
      if (err) throw err;
      const rows = (data || []) as StaffShift[];
      setShifts(rows);

      const active = rows.find((s) => s.status === "open");
      if (active) {
        const [oRes, pRes, rRes] = await Promise.all([
          supabase
            .from("orders")
            .select("total_amount")
            .gte("created_at", active.opened_at)
            .neq("status", "cancelled"),
          supabase
            .from("payments")
            .select("payment_method, amount")
            .eq("status", "verified")
            .gte("verified_at", active.opened_at),
          supabase
            .from("refunds")
            .select("amount, refund_method")
            .gte("processed_at", active.opened_at),
        ]);
        if (oRes.error) throw oRes.error;
        if (pRes.error) throw pRes.error;
        if (rRes.error) throw rRes.error;
        const cash = (pRes.data || [])
          .filter((p) => p.payment_method === "cash")
          .reduce((s, p) => s + Number(p.amount || 0), 0);
        const digital = (pRes.data || [])
          .filter((p) => p.payment_method !== "cash")
          .reduce((s, p) => s + Number(p.amount || 0), 0);
        const cashRefunds = (rRes.data || [])
          .filter((r) => r.refund_method === "cash")
          .reduce((s, r) => s + Number(r.amount || 0), 0);
        const totalRefunds = (rRes.data || []).reduce((s, r) => s + Number(r.amount || 0), 0);
        const verifiedSales = Math.max(0, cash + digital - totalRefunds);
        setLiveStats({
          orders: (oRes.data || []).length,
          sales: verifiedSales,
          grossCash: cash,
          cashRefunds,
          digital,
        });
      }
    } catch (e) {
      setError(getErrorMessage(e, "Could not load shifts."));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["staff_shifts", "orders", "payments", "refunds"], loadData, {
    enabled: isConfigured,
  });

  const activeShift = shifts.find((s) => s.status === "open") || null;
  const closedShifts = shifts.filter((s) => s.status === "closed");
  // Exact match with close_shift_atomic: opening_cash + verified cash - cash refunds
  const expectedDrawerCash = activeShift
    ? Math.round((Number(activeShift.opening_cash || 0) + liveStats.grossCash - liveStats.cashRefunds) * 100) / 100
    : 0;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.rpc("open_shift_atomic", {
        p_opening_cash: Number(openingCash || 0),
        p_notes: openNotes.trim() || null,
      });
      if (err) throw err;
      setOpenModal(false);
      setOpenNotes("");
      setNotice(`Shift ${data?.shift_number || ""} opened with ${formatPKR(openingCash)}.`);
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not open shift."));
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.rpc("close_shift_atomic", {
        p_shift_id: activeShift.id,
        p_counted_cash: Number(countedCash || 0),
        p_notes: closeNotes.trim() || null,
      });
      if (err) throw err;
      setCloseModal(false);
      setCloseNotes("");
      setCountedCash("");
      const diff = Number(data?.cash_difference || 0);
      setNotice(
        diff === 0
          ? `Shift ${data?.shift_number} closed — cash drawer balanced perfectly.`
          : `Shift ${data?.shift_number} closed — cash difference: ${formatPKR(diff)}.`
      );
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not close shift."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Shifts & Cash Drawer"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-subtle"
          >
            <RefreshCw className="h-3.5 w-3.5 text-ink-secondary" strokeWidth={1.6} /> Refresh
          </button>
          {!activeShift ? (
            <button
              type="button"
              onClick={() => setOpenModal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:bg-brand-hover"
            >
              <Play className="h-3.5 w-3.5" strokeWidth={2} /> Open shift
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCountedCash(String(expectedDrawerCash));
                setCloseModal(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-[13px] font-medium text-white hover:bg-navy"
            >
              <Lock className="h-3.5 w-3.5" strokeWidth={1.8} /> Close shift (Z-Report)
            </button>
          )}
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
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
        <LoadingState label="Loading shifts..." />
      ) : (
        <div className="space-y-6">
          {/* Live Active Shift Card */}
          {activeShift ? (
            <section className="rounded-2xl border border-emerald-200 bg-white p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                    <Clock className="h-4 w-4" strokeWidth={1.8} />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-foreground">
                        {activeShift.shift_number}
                      </h2>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                        Open
                      </span>
                    </div>
                    <p className="text-[12px] text-ink-muted">
                      Started {new Date(activeShift.opened_at).toLocaleString("en-PK")}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[12px] text-ink-muted">Expected in drawer</div>
                  <div className="text-[24px] font-semibold tabular-nums text-emerald-800">
                    {formatPKR(expectedDrawerCash)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatBox label="Opening float" value={formatPKR(activeShift.opening_cash)} />
                <StatBox
                  label={
                    liveStats.cashRefunds > 0
                      ? `Cash (${formatPKR(liveStats.cashRefunds)} refunded)`
                      : "Verified cash sales"
                  }
                  value={formatPKR(liveStats.grossCash - liveStats.cashRefunds)}
                />
                <StatBox label="Verified digital" value={formatPKR(liveStats.digital)} />
                <StatBox label={`Net sales (${liveStats.orders} orders)`} value={formatPKR(liveStats.sales)} />
              </div>
            </section>
          ) : (
            <EmptyState
              title="No active shift open"
              description="Open a shift at the start of the day with your opening cash float so closing cash balances accurately."
              action={
                <button
                  type="button"
                  onClick={() => setOpenModal(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-medium text-white"
                >
                  <Play className="h-3.5 w-3.5" /> Open shift
                </button>
              }
            />
          )}

          {/* Closed Shift History (Z-Reports) */}
          {closedShifts.length > 0 && (
            <section className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
              <div className="border-b border-black/[0.08] bg-background px-4 py-3">
                <h2 className="text-[14px] font-semibold text-foreground">
                  Shift history (Z-Reports)
                </h2>
              </div>
              <TableScroll label="Shift history">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-black/[0.08] text-[12px] text-ink-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Shift #</th>
                      <th className="px-4 py-2.5 font-medium">Opened / Closed</th>
                      <th className="px-4 py-2.5 text-right font-medium">Orders</th>
                      <th className="px-4 py-2.5 text-right font-medium">Sales</th>
                      <th className="px-4 py-2.5 text-right font-medium">Expected Cash</th>
                      <th className="px-4 py-2.5 text-right font-medium">Counted Cash</th>
                      <th className="px-4 py-2.5 text-right font-medium">Difference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06]">
                    {closedShifts.map((s) => {
                      const diff = Number(s.cash_difference || 0);
                      return (
                        <tr key={s.id}>
                          <td className="px-4 py-3 font-semibold text-foreground">
                            {s.shift_number}
                          </td>
                          <td className="px-4 py-3 text-[12px] text-ink-secondary">
                            <div>{new Date(s.opened_at).toLocaleString("en-PK")}</div>
                            <div className="text-ink-muted">
                              {s.closed_at ? new Date(s.closed_at).toLocaleString("en-PK") : "—"}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">{s.total_orders}</td>
                          <td className="px-4 py-3 text-right font-medium tabular-nums">
                            {formatPKR(s.total_sales)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {formatPKR(s.expected_cash)}
                          </td>
                          <td className="px-4 py-3 text-right font-medium tabular-nums">
                            {formatPKR(s.counted_cash)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-semibold tabular-nums ${
                              diff === 0 ? "text-emerald-700" : "text-rose-700"
                            }`}
                          >
                            {diff === 0 ? "Balanced" : formatPKR(diff)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableScroll>
            </section>
          )}
        </div>
      )}

      {/* Open Shift Modal */}
      <Modal
        open={openModal}
        title="Open shift"
        subtitle="Enter the starting cash float inside the counter drawer."
        onClose={() => setOpenModal(false)}
      >
        <form onSubmit={handleOpenShift} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Opening cash float (PKR)</label>
            <input
              type="number"
              min="0"
              required
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Notes (optional)</label>
            <input
              value={openNotes}
              onChange={(e) => setOpenNotes(e.target.value)}
              placeholder="e.g. Morning shift opening"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setOpenModal(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {busy ? "Opening..." : "Open shift"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Close Shift Modal */}
      <Modal
        open={closeModal}
        title="Close shift & Z-Report"
        subtitle={`Expected cash in drawer: ${formatPKR(expectedDrawerCash)} (Opening float + verified cash sales)`}
        onClose={() => setCloseModal(false)}
      >
        <form onSubmit={handleCloseShift} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Actual cash counted (PKR)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Closing notes (optional)</label>
            <input
              value={closeNotes}
              onChange={(e) => setCloseNotes(e.target.value)}
              placeholder="Explain any shortage or excess cash"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCloseModal(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-foreground px-4 font-medium text-white hover:bg-navy disabled:opacity-50"
            >
              {busy ? "Closing..." : "Confirm & close shift"}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-background px-3.5 py-3">
      <div className="text-[12px] text-ink-muted">{label}</div>
      <div className="mt-1 text-[16px] font-semibold tabular-nums text-foreground">{value}</div>
    </div>
  );
}
