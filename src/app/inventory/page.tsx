"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDownToLine, ClipboardCheck, History, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { ALL_UNIT_OPTIONS, convertQuantity, formatQuantity } from "@/lib/domain/units";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Ingredient, Supplier, UnitCode } from "@/types/database";

export default function InventoryPage() {
  const { isConfigured } = getSupabaseEnv();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [filterLow, setFilterLow] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Meat & Poultry");
  const [baseUnit, setBaseUnit] = useState<UnitCode>("g");
  const [purchaseUnit, setPurchaseUnit] = useState<UnitCode>("kg");
  const [purchaseCost, setPurchaseCost] = useState("0");
  const [initialQty, setInitialQty] = useState("0");
  const [minStock, setMinStock] = useState("1000");
  const [supplierId, setSupplierId] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [iRes, sRes] = await Promise.all([
        supabase.from("ingredients").select("*, suppliers(name)").eq("is_active", true).order("name"),
        supabase.from("suppliers").select("*").eq("is_active", true).order("name"),
      ]);
      if (iRes.error) throw iRes.error;
      setIngredients((iRes.data || []) as Ingredient[]);
      setSuppliers((sRes.data || []) as Supplier[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load inventory");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["ingredients"], loadData, { enabled: isConfigured });

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError(null);
      const supabase = createClient();
      const qtyBase = convertQuantity(Number(initialQty || 0), purchaseUnit, baseUnit);
      const unitFactor = convertQuantity(1, purchaseUnit, baseUnit);
      const costPerBase = unitFactor > 0 ? Number(purchaseCost || 0) / unitFactor : 0;

      const { error: err } = await supabase.from("ingredients").insert({
        name: name.trim(),
        category,
        base_unit_code: baseUnit,
        purchase_unit_code: purchaseUnit,
        current_quantity: qtyBase,
        cost_per_base_unit: costPerBase,
        last_purchase_cost: Number(purchaseCost || 0),
        minimum_stock_level: Number(minStock || 0),
        supplier_id: supplierId || null,
      });
      if (err) throw err;
      setAddOpen(false);
      setName("");
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add ingredient");
    }
  };

  const lowStockCount = ingredients.filter(
    (i) => Number(i.current_quantity) <= Number(i.minimum_stock_level)
  ).length;
  const displayed = filterLow
    ? ingredients.filter((i) => Number(i.current_quantity) <= Number(i.minimum_stock_level))
    : ingredients;

  return (
    <AppShell
      title="Ingredient Inventory"
      subtitle="Automatic unit conversion (kg ↔ g, l ↔ ml), low-stock alerts, and live cost tracking"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/inventory/receiving" className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]">
            <ArrowDownToLine className="h-3.5 w-3.5" /> Receive Stock
          </Link>
          <Link href="/inventory/movements" className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]">
            <History className="h-3.5 w-3.5" /> Ledger
          </Link>
          <Link href="/inventory/wastage" className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]">
            <Trash2 className="h-3.5 w-3.5" /> Wastage
          </Link>
          <Link href="/inventory/counts" className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]">
            <ClipboardCheck className="h-3.5 w-3.5" /> Stock Count
          </Link>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" /> Add Ingredient
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={loadData} /></div>}

      {lowStockCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            {lowStockCount} ingredient(s) are at or below minimum stock level!
          </div>
          <button
            type="button"
            onClick={() => setFilterLow(!filterLow)}
            className="rounded-lg bg-rose-700 px-3 py-1 font-semibold text-white"
          >
            {filterLow ? "Show All Ingredients" : "View Low Stock Only"}
          </button>
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : displayed.length === 0 ? (
        <EmptyState
          title="No ingredients found"
          description="Add ingredients with base and purchase units (e.g. store in grams, purchase in kg)."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Ingredient</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Current Stock</th>
                  <th className="px-4 py-3 font-semibold">Min Level</th>
                  <th className="px-4 py-3 font-semibold">Last Purchase Cost</th>
                  <th className="px-4 py-3 font-semibold">Supplier</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {displayed.map((ing) => {
                  const isLow = Number(ing.current_quantity) <= Number(ing.minimum_stock_level);
                  return (
                    <tr key={ing.id} className="hover:bg-[#F7F7F5]/50">
                      <td className="px-4 py-3 font-semibold text-[#181817]">
                        {ing.name}
                        {ing.sku && <div className="text-[10px] font-normal text-[#84817B]">{ing.sku}</div>}
                      </td>
                      <td className="px-4 py-3 text-[#84817B]">{ing.category}</td>
                      <td className={`px-4 py-3 font-semibold ${isLow ? "text-rose-700" : "text-[#181817]"}`}>
                        {formatQuantity(ing.current_quantity, ing.base_unit_code)}
                      </td>
                      <td className="px-4 py-3 text-[#84817B]">
                        {formatQuantity(ing.minimum_stock_level, ing.base_unit_code)}
                      </td>
                      <td className="px-4 py-3">
                        {formatPKR(ing.last_purchase_cost)} / {ing.purchase_unit_code}
                      </td>
                      <td className="px-4 py-3 text-[#84817B]">{ing.suppliers?.name || "—"}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={isLow ? "low_stock" : "in_stock"} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={addOpen} title="Add Ingredient" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAddIngredient} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Ingredient Name *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chicken Fillet" className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Category</label>
              <input value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Supplier</label>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                <option value="">None</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Base Storage Unit</label>
              <select value={baseUnit} onChange={(e) => setBaseUnit(e.target.value as UnitCode)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                {ALL_UNIT_OPTIONS.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Purchase Unit</label>
              <select value={purchaseUnit} onChange={(e) => setPurchaseUnit(e.target.value as UnitCode)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                {ALL_UNIT_OPTIONS.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Opening Qty ({purchaseUnit})</label>
              <input type="number" step="0.01" min="0" value={initialQty} onChange={(e) => setInitialQty(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Cost / {purchaseUnit} (PKR)</label>
              <input type="number" step="0.01" min="0" value={purchaseCost} onChange={(e) => setPurchaseCost(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Min Stock ({baseUnit})</label>
              <input type="number" step="0.01" min="0" value={minStock} onChange={(e) => setMinStock(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white">Save Ingredient</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
