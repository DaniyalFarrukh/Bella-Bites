"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { RIDER_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { evaluateRiderSettlement, formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Rider, RiderSettlement } from "@/types/database";

export default function RiderSettlementsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [settlements, setSettlements] = useState<RiderSettlement[]>([]);
  const [riders, setRiders] = useState<Rider[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [riderId, setRiderId] = useState("");
  const [ordersCount, setOrdersCount] = useState("1");
  const [expectedCash, setExpectedCash] = useState("0");
  const [reportedCash, setReportedCash] = useState("0");
  const [receivedCash, setReceivedCash] = useState("0");
  const [notes, setNotes] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [sRes, rRes] = await Promise.all([
        supabase.from("rider_settlements").select("*, riders(full_name, phone)").order("created_at", { ascending: false }),
        supabase.from("riders").select("*").eq("is_active", true).order("full_name"),
      ]);
      if (sRes.error) throw sRes.error;
      setSettlements((sRes.data || []) as RiderSettlement[]);
      setRiders((rRes.data || []) as Rider[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settlements");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["rider_settlements", "rider_assignments"], loadData, {
    enabled: isConfigured,
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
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
      const number = `STL-${Math.floor(200 + Math.random() * 799)}`;
      const { error: err } = await supabase.from("rider_settlements").insert({
        settlement_number: number,
        rider_id: riderId,
        orders_count: Number(ordersCount),
        expected_cash: Number(expectedCash),
        reported_cash: Number(reportedCash),
        received_cash: Number(receivedCash),
        status: evaluation.status,
        notes: notes.trim() || (evaluation.needsManagerReview ? "Flagged for manager discrepancy review" : null),
        settled_by: user?.id || null,
      });
      if (err) throw err;

      setOpen(false);
      setNotice(
        evaluation.needsManagerReview
          ? `Settlement ${number} saved as ${evaluation.status.toUpperCase()} (discrepancy ${formatPKR(evaluation.discrepancy)} flagged for manager review).`
          : `Settlement ${number} marked SETTLED.`
      );
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to record settlement");
    }
  };

  return (
    <AppShell
      title="Rider Cash Settlements"
      subtitle="COD cash reconciliation only — digital payments (Easypaisa/JazzCash) remain separate"
      actions={
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3.5 py-2 text-xs font-semibold text-white">
          <Plus className="h-4 w-4" /> Record Settlement
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={RIDER_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{notice}</div>}

      {loading ? (
        <LoadingState />
      ) : settlements.length === 0 ? (
        <EmptyState title="No rider settlements recorded" description="Record cash handed over by riders to track partial settlements and discrepancies." />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
              <tr>
                <th className="px-4 py-3 font-semibold">Settlement #</th>
                <th className="px-4 py-3 font-semibold">Rider</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 text-right font-semibold">Expected</th>
                <th className="px-4 py-3 text-right font-semibold">Reported</th>
                <th className="px-4 py-3 text-right font-semibold">Received</th>
                <th className="px-4 py-3 text-right font-semibold">Difference</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {settlements.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 font-semibold text-[#C9331A]">{s.settlement_number}</td>
                  <td className="px-4 py-3 font-semibold">{s.riders?.full_name || "—"}</td>
                  <td className="px-4 py-3">{s.settlement_date}</td>
                  <td className="px-4 py-3 text-right">{formatPKR(s.expected_cash)}</td>
                  <td className="px-4 py-3 text-right">{formatPKR(s.reported_cash)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-emerald-700">{formatPKR(s.received_cash)}</td>
                  <td className={`px-4 py-3 text-right font-semibold ${Number(s.discrepancy_amount) !== 0 ? "text-rose-700" : "text-[#84817B]"}`}>
                    {formatPKR(s.discrepancy_amount)}
                  </td>
                  <td className="px-4 py-3"><StatusBadge status={s.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={open}
        title="Record Rider Cash Settlement"
        subtitle="Cash is marked settled only when the restaurant records actually receiving it."
        onClose={() => setOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Rider *</label>
              <select required value={riderId} onChange={(e) => setRiderId(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                <option value="">Select rider...</option>
                {riders.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Orders Delivered</label>
              <input type="number" min="0" value={ordersCount} onChange={(e) => setOrdersCount(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Expected Cash (PKR)</label>
              <input type="number" min="0" required value={expectedCash} onChange={(e) => setExpectedCash(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Reported Cash</label>
              <input type="number" min="0" required value={reportedCash} onChange={(e) => setReportedCash(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Actually Received</label>
              <input type="number" min="0" required value={receivedCash} onChange={(e) => setReceivedCash(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Explain partial handover or shortage..." className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white">Save Settlement</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
