"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import type { Ingredient, MenuItem, WastageReason } from "@/types/database";

interface WastageRow {
  id: string;
  source_type: "ingredient" | "prepared_item";
  quantity: number;
  unit_code: string | null;
  estimated_cost: number;
  reason: WastageReason;
  notes: string | null;
  inventory_deducted: boolean;
  wastage_date: string;
  ingredients?: { name: string } | null;
  menu_items?: { name: string } | null;
}

export default function WastagePage() {
  const { isConfigured } = getSupabaseEnv();
  const [records, setRecords] = useState<WastageRow[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [sourceType, setSourceType] = useState<"ingredient" | "prepared_item">("ingredient");
  const [targetId, setTargetId] = useState("");
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState<WastageReason>("expired");
  const [notes, setNotes] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [wRes, iRes, mRes] = await Promise.all([
        supabase.from("wastage_records").select("*, ingredients(name), menu_items(name)").order("created_at", { ascending: false }),
        supabase.from("ingredients").select("*").eq("is_active", true).order("name"),
        supabase.from("menu_items").select("*").eq("is_active", true).order("name"),
      ]);
      setRecords((wRes.data || []) as WastageRow[]);
      setIngredients((iRes.data || []) as Ingredient[]);
      setMenuItems((mRes.data || []) as MenuItem[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load wastage records");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const quantity = Number(qty);

      if (sourceType === "ingredient") {
        const ing = ingredients.find((i) => i.id === targetId);
        if (!ing) throw new Error("Select an ingredient");
        const estCost = quantity * Number(ing.cost_per_base_unit);
        const newQty = Math.max(0, Number(ing.current_quantity) - quantity);

        await supabase.from("wastage_records").insert({
          source_type: "ingredient",
          ingredient_id: ing.id,
          quantity,
          unit_code: ing.base_unit_code,
          estimated_cost: estCost,
          reason,
          notes: notes.trim() || null,
          inventory_deducted: true,
          recorded_by: user?.id || null,
        });

        await supabase.from("ingredients").update({ current_quantity: newQty }).eq("id", ing.id);
        await supabase.from("stock_movements").insert({
          ingredient_id: ing.id,
          movement_type: "wastage",
          previous_quantity: ing.current_quantity,
          movement_quantity: -quantity,
          resulting_quantity: newQty,
          unit_code: ing.base_unit_code,
          unit_cost: ing.cost_per_base_unit,
          total_cost: estCost,
          reference_type: "wastage",
          reason: `Wastage (${reason.replace("_", " ")}): ${notes || ing.name}`,
          performed_by: user?.id || null,
        });
        setNotice(`Recorded ${quantity} ${ing.base_unit_code} ingredient wastage and deducted from stock.`);
      } else {
        // Prepared item wastage: NEVER deducts raw ingredients twice!
        const item = menuItems.find((m) => m.id === targetId);
        if (!item) throw new Error("Select a prepared menu item");
        await supabase.from("wastage_records").insert({
          source_type: "prepared_item",
          menu_item_id: item.id,
          quantity,
          estimated_cost: quantity * Number(item.base_price) * 0.35,
          reason,
          notes: notes.trim() || "Prepared food discarded — raw ingredients already deducted during prep",
          inventory_deducted: false,
          recorded_by: user?.id || null,
        });
        setNotice(`Recorded ${quantity}x ${item.name} prepared food wastage (no duplicate stock deduction).`);
      }
      setNotes("");
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to record wastage");
    }
  };

  return (
    <AppShell
      title="Wastage Management"
      subtitle="Log expired, damaged, or cancelled prepared items without duplicating stock deductions"
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{notice}</div>}

      <form onSubmit={handleRecord} className="mb-6 grid grid-cols-1 gap-3 rounded-2xl border border-black/[0.08] bg-white p-5 text-xs md:grid-cols-6">
        <div>
          <label className="mb-1 block font-semibold">Type</label>
          <select value={sourceType} onChange={(e) => { setSourceType(e.target.value as "ingredient" | "prepared_item"); setTargetId(""); }} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
            <option value="ingredient">Raw Ingredient</option>
            <option value="prepared_item">Prepared Item (No double deduct)</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block font-semibold">Item *</label>
          <select required value={targetId} onChange={(e) => setTargetId(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
            <option value="">Select...</option>
            {sourceType === "ingredient"
              ? ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.base_unit_code})</option>)
              : menuItems.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block font-semibold">Qty</label>
          <input type="number" step="0.01" min="0.01" required value={qty} onChange={(e) => setQty(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
        </div>
        <div>
          <label className="mb-1 block font-semibold">Reason</label>
          <select value={reason} onChange={(e) => setReason(e.target.value as WastageReason)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
            <option value="expired">Expired Stock</option>
            <option value="damaged">Damaged Stock</option>
            <option value="preparation_error">Preparation Error</option>
            <option value="cancelled_prepared_order">Cancelled Prepared Order</option>
            <option value="spillage">Spillage</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="flex items-end">
          <button type="submit" className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#C9331A] px-3 py-2 font-semibold text-white">
            <Trash2 className="h-3.5 w-3.5" /> Record
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
              <tr>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Item</th>
                <th className="px-4 py-3 font-semibold">Source</th>
                <th className="px-4 py-3 font-semibold">Qty</th>
                <th className="px-4 py-3 font-semibold">Reason</th>
                <th className="px-4 py-3 text-right font-semibold">Est. Cost</th>
                <th className="px-4 py-3 font-semibold">Stock Impact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {records.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3">{r.wastage_date}</td>
                  <td className="px-4 py-3 font-semibold">{r.ingredients?.name || r.menu_items?.name || "—"}</td>
                  <td className="px-4 py-3"><StatusBadge status={r.source_type} /></td>
                  <td className="px-4 py-3">{r.quantity} {r.unit_code || "pcs"}</td>
                  <td className="px-4 py-3 capitalize">{r.reason.replace(/_/g, " ")}</td>
                  <td className="px-4 py-3 text-right font-semibold">{formatPKR(r.estimated_cost)}</td>
                  <td className="px-4 py-3 text-[11px] font-semibold">
                    {r.inventory_deducted ? (
                      <span className="text-rose-700">Deducted from stock</span>
                    ) : (
                      <span className="text-emerald-700">No duplicate deduction</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
