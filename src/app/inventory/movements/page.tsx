"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { buildCsvContent, downloadCsvFile } from "@/lib/domain/workflows";
import type { StockMovement, StockMovementType } from "@/types/database";

export default function StockMovementsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [typeFilter, setTypeFilter] = useState<"all" | StockMovementType>("all");
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("stock_movements")
        .select("*, ingredients(name, sku), profiles(full_name)")
        .order("created_at", { ascending: false })
        .limit(300);
      if (err) throw err;
      setMovements((data || []) as StockMovement[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load stock ledger");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filtered =
    typeFilter === "all" ? movements : movements.filter((m) => m.movement_type === typeFilter);

  const exportCsv = () => {
    const csv = buildCsvContent(
      ["Date", "Ingredient", "Type", "Previous Qty", "Movement Qty", "Resulting Qty", "Unit", "Total Cost (PKR)", "Reason", "Staff"],
      filtered.map((m) => [
        m.created_at,
        m.ingredients?.name || "",
        m.movement_type,
        m.previous_quantity,
        m.movement_quantity,
        m.resulting_quantity,
        m.unit_code,
        m.total_cost || 0,
        m.reason,
        m.profiles?.full_name || "System",
      ])
    );
    downloadCsvFile("bella-bites-stock-ledger.csv", csv);
  };

  return (
    <AppShell
      title="Stock Movements Ledger"
      subtitle="Complete audit trail for purchases, recipe consumption, add-ons, wastage, and adjustments"
      actions={
        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]"
        >
          <Download className="h-3.5 w-3.5" /> Export CSV
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <div className="mb-4 flex flex-wrap gap-2">
        {(["all", "purchase", "recipe_consumption", "addon_consumption", "wastage", "stock_count", "manual_adjustment"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTypeFilter(t)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold capitalize ${
              typeFilter === t ? "bg-[#C9331A] text-white" : "border border-black/[0.08] bg-white text-[#181817]"
            }`}
          >
            {t.replace("_", " ")}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingState />
      ) : filtered.length === 0 ? (
        <EmptyState title="No stock movements recorded" description="Receive stock or prepare an order in the kitchen to generate ledger rows." />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Ingredient</th>
                  <th className="px-4 py-3 font-semibold">Type</th>
                  <th className="px-4 py-3 text-right font-semibold">Previous</th>
                  <th className="px-4 py-3 text-right font-semibold">Change</th>
                  <th className="px-4 py-3 text-right font-semibold">Resulting</th>
                  <th className="px-4 py-3 text-right font-semibold">Cost</th>
                  <th className="px-4 py-3 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-[#F7F7F5]/50">
                    <td className="px-4 py-3 text-[#84817B]">
                      {new Date(m.created_at).toLocaleString("en-PK", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#181817]">{m.ingredients?.name || "—"}</td>
                    <td className="px-4 py-3"><StatusBadge status={m.movement_type} /></td>
                    <td className="px-4 py-3 text-right text-[#84817B]">{Number(m.previous_quantity)} {m.unit_code}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${Number(m.movement_quantity) < 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {Number(m.movement_quantity) > 0 ? "+" : ""}{Number(m.movement_quantity)} {m.unit_code}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold">{Number(m.resulting_quantity)} {m.unit_code}</td>
                    <td className="px-4 py-3 text-right">{formatPKR(m.total_cost)}</td>
                    <td className="px-4 py-3 text-[#595753]">{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
