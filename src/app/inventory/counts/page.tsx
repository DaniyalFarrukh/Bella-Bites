"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import type { Ingredient } from "@/types/database";

export default function PhysicalStockCountsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [physicalMap, setPhysicalMap] = useState<Record<string, string>>({});
  const [reasonMap, setReasonMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(isConfigured);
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

  const applyAdjustment = async (ing: Ingredient) => {
    const raw = physicalMap[ing.id];
    if (raw === undefined || raw === "") return;
    const physicalQty = Number(raw);
    const reason = (reasonMap[ing.id] || "").trim();
    if (!reason) {
      setError(`Please enter a reason before adjusting stock for ${ing.name}.`);
      return;
    }
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const diff = physicalQty - Number(ing.current_quantity);
      if (diff === 0) {
        setNotice(`No discrepancy for ${ing.name}.`);
        return;
      }

      await supabase.from("ingredients").update({ current_quantity: physicalQty }).eq("id", ing.id);
      await supabase.from("stock_movements").insert({
        ingredient_id: ing.id,
        movement_type: "stock_count",
        previous_quantity: ing.current_quantity,
        movement_quantity: diff,
        resulting_quantity: physicalQty,
        unit_code: ing.base_unit_code,
        unit_cost: ing.cost_per_base_unit,
        total_cost: Math.abs(diff) * Number(ing.cost_per_base_unit),
        reference_type: "stock_count",
        reason: `Physical stock count: ${reason}`,
        performed_by: user?.id || null,
      });

      setNotice(`Adjusted ${ing.name}: ${ing.current_quantity} → ${physicalQty} ${ing.base_unit_code}.`);
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Adjustment failed");
    }
  };

  return (
    <AppShell
      title="Physical Stock Counts"
      subtitle="Compare actual kitchen counts with system quantities and record approved adjustments with reasons"
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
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
                        onClick={() => applyAdjustment(ing)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#C9331A] px-2.5 py-1.5 text-[11px] font-semibold text-white"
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
    </AppShell>
  );
}
