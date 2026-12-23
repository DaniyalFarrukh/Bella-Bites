"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import type { Ingredient } from "@/types/database";

export default function PhysicalStockCountsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [physicalMap, setPhysicalMap] = useState<Record<string, string>>({});
  const [reasonMap, setReasonMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(isConfigured);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkNotes, setBulkNotes] = useState("Opening stock entry");
  const [confirmIng, setConfirmIng] = useState<Ingredient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.from("ingredients").select("*").eq("is_active", true).order("name");
      if (err) throw err;
      setIngredients((data || []) as Ingredient[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load ingredients");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const requestAdjustment = (ing: Ingredient) => {
    const raw = physicalMap[ing.id];
    if (raw === undefined || raw === "") return;
    const reason = (reasonMap[ing.id] || "").trim();
    if (!reason) {
      setError(`Please enter a reason before adjusting stock for ${ing.name}.`);
      return;
    }
    setError(null);
    setConfirmIng(ing);
  };

  const applyAdjustment = async (ing: Ingredient) => {
    const raw = physicalMap[ing.id];
    if (raw === undefined || raw === "") return;
    const physicalQty = Number(raw);
    const reason = (reasonMap[ing.id] || "").trim();
    setBusyId(ing.id);
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const diff = physicalQty - Number(ing.current_quantity);
      if (diff === 0) {
        setConfirmIng(null);
        setNotice(`No discrepancy for ${ing.name}.`);
        return;
      }

      const countNumber = `CNT-${Date.now().toString().slice(-6)}`;
      const { data: countRow, error: cErr } = await supabase
        .from("stock_counts")
        .insert({
          count_number: countNumber,
          status: "draft",
          notes: reason,
          counted_by: user?.id || null,
        })
        .select("*")
        .single();
      if (cErr) throw cErr;

      const { error: itemErr } = await supabase.from("stock_count_items").insert({
        stock_count_id: countRow.id,
        ingredient_id: ing.id,
        system_quantity: ing.current_quantity,
        physical_quantity: physicalQty,
        discrepancy: diff,
        reason,
      });
      if (itemErr) throw itemErr;

      const { error: rpcErr } = await supabase.rpc("approve_stock_count", {
        p_stock_count_id: countRow.id,
      });
      if (rpcErr) throw rpcErr;

      setConfirmIng(null);
      setNotice(`Adjusted ${ing.name}: ${ing.current_quantity} → ${physicalQty} ${ing.base_unit_code}.`);
      loadData();
    } catch (e) {
      setConfirmIng(null);
      setError(e instanceof Error ? e.message : "Adjustment failed");
    } finally {
      setBusyId(null);
    }
  };

  const changedEntries = ingredients
    .filter((ing) => {
      const raw = physicalMap[ing.id];
      return raw !== undefined && raw !== "" && Number(raw) !== Number(ing.current_quantity);
    })
    .map((ing) => ({
      ingredient_id: ing.id,
      physical_quantity: Number(physicalMap[ing.id]),
      reason: (reasonMap[ing.id] || "").trim() || bulkNotes.trim() || "Bulk stock count",
    }));

  const handleBulkSave = async () => {
    if (changedEntries.length === 0 || bulkSaving) return;
    if (
      !window.confirm(
        `Update stock quantities for ${changedEntries.length} ingredient(s) in one batch?`
      )
    ) {
      return;
    }
    setBulkSaving(true);
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { data, error: rpcErr } = await supabase.rpc("bulk_stock_count_atomic", {
        p_entries: changedEntries,
        p_notes: bulkNotes.trim() || "Bulk physical stock count",
      });
      if (rpcErr) throw rpcErr;
      setPhysicalMap({});
      setReasonMap({});
      setNotice(
        `Saved ${data?.adjustments_created ?? changedEntries.length} item(s) (${data?.count_number || "stock count"}).`
      );
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Bulk save failed");
    } finally {
      setBulkSaving(false);
    }
  };

  return (
    <AppShell
      title="Count stock"
      actions={
        changedEntries.length > 0 ? (
          <button
            type="button"
            disabled={bulkSaving}
            onClick={handleBulkSave}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
          >
            <ClipboardCheck className="h-4 w-4" />
            {bulkSaving ? "Saving..." : `Save all changed (${changedEntries.length})`}
          </button>
        ) : undefined
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.08] bg-white px-4 py-2.5 text-[13px]">
        <span className="text-[#595753]">
          Enter opening or physical quantities below, then tap <strong>Save all changed</strong> to update all 125 items in one step.
        </span>
        <input
          value={bulkNotes}
          onChange={(e) => setBulkNotes(e.target.value)}
          placeholder="Batch reason (e.g. Opening stock)"
          className="h-8 w-full rounded-lg border border-black/[0.1] px-2.5 text-[12px] sm:w-64"
        />
      </div>
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{notice}</div>}

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
              <tr>
                <th className="px-4 py-3 font-semibold">Ingredient</th>
                <th className="px-4 py-3 font-semibold">System Qty</th>
                <th className="px-4 py-3 font-semibold">Physical Qty</th>
                <th className="px-4 py-3 font-semibold">Discrepancy</th>
                <th className="px-4 py-3 font-semibold">Reason (Required)</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {ingredients.map((ing) => {
                const physStr = physicalMap[ing.id] ?? "";
                const diff = physStr !== "" ? Number(physStr) - Number(ing.current_quantity) : 0;
                return (
                  <tr key={ing.id}>
                    <td className="px-4 py-3 font-semibold text-[#181817]">{ing.name}</td>
                    <td className="px-4 py-3">{Number(ing.current_quantity)} {ing.base_unit_code}</td>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder={String(ing.current_quantity)}
                        value={physStr}
                        onChange={(e) => setPhysicalMap((p) => ({ ...p, [ing.id]: e.target.value }))}
                        className="w-28 rounded-lg border border-black/[0.08] px-2 py-1"
                      />
                    </td>
                    <td className={`px-4 py-3 font-semibold ${diff < 0 ? "text-rose-700" : diff > 0 ? "text-emerald-700" : "text-[#84817B]"}`}>
                      {physStr === "" ? "—" : `${diff > 0 ? "+" : ""}${diff.toFixed(2)} ${ing.base_unit_code}`}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        placeholder="e.g. Scale check variance"
                        value={reasonMap[ing.id] ?? ""}
                        onChange={(e) => setReasonMap((p) => ({ ...p, [ing.id]: e.target.value }))}
                        className="w-full min-w-[160px] rounded-lg border border-black/[0.08] px-2 py-1"
                      />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyId === ing.id}
                        onClick={() => requestAdjustment(ing)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#C9331A] px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
                      >
                        <ClipboardCheck className="h-3 w-3" /> Adjust
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(confirmIng)}
        title={`Confirm stock adjustment — ${confirmIng?.name || ""}`}
        onClose={() => setConfirmIng(null)}
      >
        {confirmIng && (
          <div className="space-y-4 text-[13px]">
            <p className="text-[#595753]">
              Update <strong>{confirmIng.name}</strong> from{" "}
              <strong>
                {Number(confirmIng.current_quantity)} {confirmIng.base_unit_code}
              </strong>{" "}
              to{" "}
              <strong>
                {physicalMap[confirmIng.id]} {confirmIng.base_unit_code}
              </strong>
              ? Reason: <em>{reasonMap[confirmIng.id]}</em>
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmIng(null)}
                className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmIng.id}
                onClick={() => applyAdjustment(confirmIng)}
                className="h-9 rounded-lg bg-[#C9331A] px-4 font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
              >
                {busyId === confirmIng.id ? "Adjusting..." : "Confirm adjustment"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
