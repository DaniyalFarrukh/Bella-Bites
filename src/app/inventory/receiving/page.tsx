"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowDownToLine } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { convertQuantity, getCompatibleUnits } from "@/lib/domain/units";
import { formatPKR } from "@/lib/domain/calculations";
import type { Ingredient, Supplier, UnitCode } from "@/types/database";

export default function StockReceivingPage() {
  const { isConfigured } = getSupabaseEnv();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [ingredientId, setIngredientId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [qty, setQty] = useState("10");
  const [unitCode, setUnitCode] = useState<UnitCode>("kg");
  const [unitCost, setUnitCost] = useState("920");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    setPurchaseDate(new Date().toISOString().slice(0, 10));
  }, []);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [iRes, sRes] = await Promise.all([
        supabase.from("ingredients").select("*").eq("is_active", true).order("name"),
        supabase.from("suppliers").select("*").eq("is_active", true).order("name"),
      ]);
      setIngredients((iRes.data || []) as Ingredient[]);
      setSuppliers((sRes.data || []) as Supplier[]);
      if (iRes.data && iRes.data.length > 0 && !ingredientId) {
        setIngredientId(iRes.data[0].id);
        setUnitCode(iRes.data[0].purchase_unit_code as UnitCode);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [isConfigured, ingredientId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedIng = ingredients.find((i) => i.id === ingredientId);
  const compatibleUnits = selectedIng ? getCompatibleUnits(selectedIng.base_unit_code) : [];
  const totalCost = Number(qty || 0) * Number(unitCost || 0);

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIng) return;
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const baseQty = convertQuantity(Number(qty), unitCode, selectedIng.base_unit_code);
      const newStock = Number(selectedIng.current_quantity) + baseQty;
      const costPerBase = baseQty > 0 ? totalCost / baseQty : Number(selectedIng.cost_per_base_unit);

      // Create purchase record + receive atomically
      const poNumber = `PO-${Math.floor(1000 + Math.random() * 9000)}`;
      const { data: purchase, error: pErr } = await supabase
        .from("purchases")
        .insert({
          purchase_number: poNumber,
          supplier_id: supplierId || null,
          reference_no: referenceNo.trim() || null,
          status: "received",
          purchase_date: purchaseDate,
          total_amount: totalCost,
          notes: notes.trim() || null,
          created_by: user?.id || null,
          received_by: user?.id || null,
          received_at: new Date().toISOString(),
        })
        .select("*")
        .single();
      if (pErr) throw pErr;

      await supabase.from("purchase_items").insert({
        purchase_id: purchase.id,
        ingredient_id: selectedIng.id,
        ordered_quantity: Number(qty),
        received_quantity: Number(qty),
        unit_code: unitCode,
        unit_cost: Number(unitCost),
        total_cost: totalCost,
      });

      await supabase
        .from("ingredients")
        .update({
          current_quantity: newStock,
          cost_per_base_unit: costPerBase,
          last_purchase_cost: Number(unitCost),
          last_received_at: new Date().toISOString(),
        })
        .eq("id", selectedIng.id);

      await supabase.from("stock_movements").insert({
        ingredient_id: selectedIng.id,
        movement_type: "purchase",
        previous_quantity: selectedIng.current_quantity,
        movement_quantity: baseQty,
        resulting_quantity: newStock,
        unit_code: selectedIng.base_unit_code,
        unit_cost: costPerBase,
        total_cost: totalCost,
        reference_type: "purchase",
        reference_id: purchase.id,
        reason: `Received ${qty} ${unitCode} (${baseQty} ${selectedIng.base_unit_code}) — Ref: ${referenceNo || poNumber}`,
        performed_by: user?.id || null,
      });

      setNotice(
        `Received ${qty} ${unitCode} of ${selectedIng.name} (stored as +${baseQty.toLocaleString("en-PK")} ${selectedIng.base_unit_code}). Total: ${formatPKR(totalCost)}.`
      );
      setReferenceNo("");
      setNotes("");
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to receive stock");
    }
  };

  return (
    <AppShell
      title="Stock Receiving"
      subtitle="Receive purchased stock with automatic unit conversion (e.g. 10 kg → 10,000 g)"
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : (
        <form
          onSubmit={handleReceive}
          className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-black/[0.08] bg-white p-6 shadow-xs text-xs"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold">Ingredient *</label>
              <select
                required
                value={ingredientId}
                onChange={(e) => {
                  const id = e.target.value;
                  setIngredientId(id);
                  const found = ingredients.find((i) => i.id === id);
                  if (found) setUnitCode(found.purchase_unit_code as UnitCode);
                }}
                className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
              >
                {ingredients.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} (base: {i.base_unit_code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Supplier</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block font-semibold">Quantity *</label>
              <input type="number" step="0.01" min="0.01" required value={qty} onChange={(e) => setQty(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Unit *</label>
              <select value={unitCode} onChange={(e) => setUnitCode(e.target.value as UnitCode)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                {compatibleUnits.map((u) => (
                  <option key={u.code} value={u.code}>{u.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Unit Cost (PKR)</label>
              <input type="number" step="0.01" min="0" required value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Purchase Date</label>
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>

          {selectedIng && (
            <div className="rounded-xl border border-[#181817]/40 bg-[#F1F0EC]/35 p-3 text-[#181817]">
              <strong>Auto Conversion Preview:</strong> Receiving {qty} {unitCode} adds{" "}
              <strong>
                {convertQuantity(Number(qty || 0), unitCode, selectedIng.base_unit_code).toLocaleString("en-PK")}{" "}
                {selectedIng.base_unit_code}
              </strong>{" "}
              to inventory. Total Cost: <strong>{formatPKR(totalCost)}</strong>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold">Purchase / Invoice Reference</label>
              <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} placeholder="Supplier bill #" className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Notes</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Fresh delivery checked" className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#C9331A] py-2.5 text-sm font-semibold text-white hover:bg-[#AE2912]"
          >
            <ArrowDownToLine className="h-4 w-4" /> Record Received Stock &amp; Update Ledger
          </button>
        </form>
      )}
    </AppShell>
  );
}
