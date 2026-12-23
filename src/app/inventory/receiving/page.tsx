"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDownToLine, Check, Plus, Search, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { ItemThumbnail } from "@/components/ui/ItemThumbnail";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { areUnitsCompatible, convertQuantity, getCompatibleUnits } from "@/lib/domain/units";
import { formatPKR } from "@/lib/domain/calculations";
import { getKarachiDateKey } from "@/lib/domain/workflows";
import type { Ingredient, Supplier, UnitCode } from "@/types/database";

interface ReceiveLine {
  ingredient: Ingredient;
  qty: string;
  unitCode: UnitCode;
  unitCost: string;
}

function getSafePurchaseUnit(ing: Ingredient): UnitCode {
  return areUnitsCompatible(
    ing.purchase_unit_code as UnitCode,
    ing.base_unit_code as UnitCode
  )
    ? (ing.purchase_unit_code as UnitCode)
    : (ing.base_unit_code as UnitCode);
}

function StockReceivingContent() {
  const searchParams = useSearchParams();
  const presetIngredientId = searchParams.get("ingredientId") || "";
  const { isConfigured } = getSupabaseEnv();

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Delivery header (entered once for all items)
  const [supplierId, setSupplierId] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [notes, setNotes] = useState("");

  // Search & multi-item receipt list
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("all");
  const [lines, setLines] = useState<ReceiveLine[]>([]);
  const [presetApplied, setPresetApplied] = useState(false);

  useEffect(() => {
    setPurchaseDate(getKarachiDateKey());
  }, []);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [iRes, sRes] = await Promise.all([
        supabase.from("ingredients").select("*").eq("is_active", true).order("name"),
        supabase.from("suppliers").select("*").eq("is_active", true).order("name"),
      ]);
      if (iRes.error) throw iRes.error;
      setIngredients((iRes.data || []) as Ingredient[]);
      setSuppliers((sRes.data || []) as Supplier[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load ingredients.");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Pre-add ingredient when jumping from /inventory?ingredientId=...
  useEffect(() => {
    if (loading || presetApplied || !presetIngredientId || ingredients.length === 0) return;
    setPresetApplied(true);
    const found = ingredients.find((i) => i.id === presetIngredientId);
    if (found) {
      setLines([
        {
          ingredient: found,
          qty: "",
          unitCode: getSafePurchaseUnit(found),
          unitCost: String(found.last_purchase_cost || 0),
        },
      ]);
      if (found.supplier_id) setSupplierId(found.supplier_id);
    }
  }, [loading, presetApplied, presetIngredientId, ingredients]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const i of ingredients) set.add(i.category?.trim() || "Other");
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [ingredients]);

  const selectedIds = useMemo(
    () => new Set(lines.map((l) => l.ingredient.id)),
    [lines]
  );

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ingredients.filter((i) => {
      if (selectedIds.has(i.id)) return false;
      const cat = i.category?.trim() || "Other";
      if (catFilter !== "all" && cat !== catFilter) return false;
      if (!q) return true;
      return i.name.toLowerCase().includes(q) || cat.toLowerCase().includes(q);
    });
  }, [ingredients, selectedIds, search, catFilter]);

  const addLine = (ing: Ingredient) => {
    if (selectedIds.has(ing.id)) return;
    setLines((prev) => [
      ...prev,
      {
        ingredient: ing,
        qty: "",
        unitCode: getSafePurchaseUnit(ing),
        unitCost: String(ing.last_purchase_cost || 0),
      },
    ]);
    if (!supplierId && ing.supplier_id) {
      setSupplierId(ing.supplier_id);
    }
  };

  const updateLine = (ingId: string, patch: Partial<ReceiveLine>) => {
    setLines((prev) =>
      prev.map((l) => (l.ingredient.id === ingId ? { ...l, ...patch } : l))
    );
  };

  const removeLine = (ingId: string) => {
    setLines((prev) => prev.filter((l) => l.ingredient.id !== ingId));
  };

  const grandTotal = useMemo(
    () =>
      lines.reduce(
        (sum, l) => sum + Math.max(0, Number(l.qty || 0)) * Math.max(0, Number(l.unitCost || 0)),
        0
      ),
    [lines]
  );

  const validLines = lines.filter((l) => Number(l.qty) > 0);

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validLines.length === 0) {
      setError("Add at least one item and enter a quantity greater than 0.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const poNumber = `PO-${Date.now().toString().slice(-6)}`;
      const totalAmount = Math.round(
        validLines.reduce((s, l) => s + Number(l.qty) * Math.max(0, Number(l.unitCost || 0)), 0) *
          100
      ) / 100;

      const { data: purchase, error: pErr } = await supabase
        .from("purchases")
        .insert({
          purchase_number: poNumber,
          supplier_id: supplierId || null,
          reference_no: referenceNo.trim() || null,
          status: "draft",
          purchase_date: purchaseDate || getKarachiDateKey(),
          total_amount: totalAmount,
          notes: notes.trim() || null,
          created_by: user?.id || null,
        })
        .select("id")
        .single();
      if (pErr) throw pErr;

      const itemRows = validLines.map((l) => {
        const qtyNum = Number(l.qty);
        const costNum = Math.max(0, Number(l.unitCost || 0));
        return {
          purchase_id: purchase.id,
          ingredient_id: l.ingredient.id,
          ordered_quantity: qtyNum,
          received_quantity: 0,
          unit_code: l.unitCode,
          unit_cost: costNum,
          total_cost: Math.round(qtyNum * costNum * 100) / 100,
        };
      });

      const { error: iErr } = await supabase.from("purchase_items").insert(itemRows);
      if (iErr) throw iErr;

      const { error: rpcErr } = await supabase.rpc("receive_purchase", {
        p_purchase_id: purchase.id,
        p_notes: notes.trim() || null,
      });
      if (rpcErr) throw rpcErr;

      setNotice(
        `Received ${validLines.length} item${validLines.length === 1 ? "" : "s"} (${poNumber}) — Total: ${formatPKR(totalAmount)}.`
      );
      setLines([]);
      setReferenceNo("");
      setNotes("");
      setSearch("");
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not receive stock.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell title="Receive stock">
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}
      {notice && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-medium text-emerald-800">
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading ingredients..." />
      ) : (
        <form onSubmit={handleReceive} className="space-y-5">
          {/* 1. Delivery details (once for the whole bill) */}
          <section className="grid grid-cols-1 gap-3 rounded-2xl border border-black/[0.08] bg-white p-4 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#595753]">
                Supplier (optional)
              </label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3 outline-none focus:border-[#C9331A]"
              >
                <option value="">No supplier selected</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#595753]">
                Invoice / bill # (optional)
              </label>
              <input
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="e.g. INV-102"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-[#C9331A]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#595753]">
                Date
              </label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-[#C9331A]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[#595753]">
                Note (optional)
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Morning delivery"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-[#C9331A]"
              />
            </div>
          </section>

          {/* 2. Search & tap to add items */}
          <section className="rounded-2xl border border-black/[0.08] bg-white p-4">
            <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#84817B]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search to add items (e.g. bun, milk, pepsi, chicken)..."
                  className="h-11 w-full rounded-xl border border-black/[0.1] bg-[#F7F7F5] pl-9 pr-3 text-[14px] text-[#181817] outline-none placeholder:text-[#84817B] focus:border-[#C9331A] focus:bg-white"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                aria-label="Filter by category"
                className="h-11 rounded-xl border border-black/[0.1] bg-white px-3 text-[13px] text-[#181817]"
              >
                <option value="all">All categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {searchResults.length === 0 ? (
              <p className="py-3 text-center text-[13px] text-[#84817B]">
                No more matching items to add.
              </p>
            ) : (
              <>
                <div className="mb-2 text-[12px] text-[#84817B]">
                  Showing {searchResults.length} item{searchResults.length === 1 ? "" : "s"}
                </div>
                <div className="grid max-h-[340px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {searchResults.map((ing) => (
                  <button
                    key={ing.id}
                    type="button"
                    onClick={() => addLine(ing)}
                    className="flex min-h-[50px] items-center justify-between gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-left transition-colors hover:border-[#C9331A]/40 hover:bg-[#FDF2F0]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ItemThumbnail
                        name={ing.name}
                        category={ing.category}
                        imageUrl={ing.image_url}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#181817]">
                          {ing.name}
                        </div>
                        <div className="truncate text-[11px] text-[#84817B]">
                          {ing.category} · {ing.base_unit_code}
                        </div>
                      </div>
                    </div>
                    <Plus className="h-4 w-4 shrink-0 text-[#C9331A]" strokeWidth={2} />
                  </button>
                ))}
                </div>
              </>
            )}
          </section>

          {/* 3. Items to receive list */}
          <section className="rounded-2xl border border-black/[0.08] bg-white">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3">
              <h2 className="text-[14px] font-semibold text-[#181817]">
                Items in this delivery ({lines.length})
              </h2>
              {lines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLines([])}
                  className="text-[12px] font-medium text-[#84817B] hover:text-rose-700"
                >
                  Clear all
                </button>
              )}
            </div>

            {lines.length === 0 ? (
              <p className="px-4 py-10 text-center text-[13px] text-[#84817B]">
                Tap any item above to add it to this delivery bill.
              </p>
            ) : (
              <div className="divide-y divide-black/[0.06]">
                {lines.map((line) => {
                  const ing = line.ingredient;
                  const compat = getCompatibleUnits(ing.base_unit_code);
                  const qtyNum = Number(line.qty || 0);
                  const costNum = Math.max(0, Number(line.unitCost || 0));
                  const lineTotal = qtyNum > 0 ? qtyNum * costNum : 0;
                  const baseAdded =
                    qtyNum > 0 && areUnitsCompatible(line.unitCode, ing.base_unit_code)
                      ? convertQuantity(qtyNum, line.unitCode, ing.base_unit_code)
                      : 0;

                  return (
                    <div
                      key={ing.id}
                      className="grid grid-cols-1 items-center gap-3 px-4 py-3 md:grid-cols-[minmax(0,1.5fr)_110px_100px_120px_110px_36px]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ItemThumbnail
                          name={ing.name}
                          category={ing.category}
                          imageUrl={ing.image_url}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-medium text-[#181817]">
                            {ing.name}
                          </div>
                          <div className="text-[11px] text-[#84817B]">
                            {baseAdded > 0
                              ? `Adds +${baseAdded.toLocaleString("en-PK")} ${ing.base_unit_code}`
                              : `In stock: ${Number(ing.current_quantity).toLocaleString("en-PK")} ${ing.base_unit_code}`}
                          </div>
                        </div>
                      </div>

                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="Qty"
                        aria-label={`Quantity for ${ing.name}`}
                        value={line.qty}
                        onChange={(e) => updateLine(ing.id, { qty: e.target.value })}
                        className="h-10 w-full rounded-lg border border-black/[0.12] px-3 text-[14px] font-semibold tabular-nums outline-none focus:border-[#C9331A]"
                      />

                      <select
                        value={line.unitCode}
                        aria-label={`Unit for ${ing.name}`}
                        onChange={(e) =>
                          updateLine(ing.id, { unitCode: e.target.value as UnitCode })
                        }
                        className="h-10 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[13px]"
                      >
                        {compat.map((u) => (
                          <option key={u.code} value={u.code}>
                            {u.code}
                          </option>
                        ))}
                      </select>

                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="Cost / unit"
                        aria-label={`Unit cost for ${ing.name}`}
                        value={line.unitCost}
                        onChange={(e) => updateLine(ing.id, { unitCost: e.target.value })}
                        className="h-10 w-full rounded-lg border border-black/[0.12] px-3 text-[13px] tabular-nums outline-none focus:border-[#C9331A]"
                      />

                      <div className="text-right text-[13px] font-semibold tabular-nums text-[#181817]">
                        {formatPKR(lineTotal)}
                      </div>

                      <button
                        type="button"
                        onClick={() => removeLine(ing.id)}
                        aria-label={`Remove ${ing.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#84817B] hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Summary & Submit */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.08] bg-[#FBFBF9] px-4 py-3.5 rounded-b-2xl">
              <div className="text-[14px] text-[#595753]">
                Total:{" "}
                <span className="text-[16px] font-bold tabular-nums text-[#181817]">
                  {formatPKR(grandTotal)}
                </span>
              </div>
              <button
                type="submit"
                disabled={submitting || validLines.length === 0}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#C9331A] px-6 text-[14px] font-semibold text-white hover:bg-[#AE2912] disabled:opacity-50"
              >
                <ArrowDownToLine className="h-4 w-4" />
                {submitting
                  ? "Saving..."
                  : `Receive ${validLines.length} item${validLines.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </section>
        </form>
      )}
    </AppShell>
  );
}

export default function StockReceivingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F6F9]" />}>
      <StockReceivingContent />
    </Suspense>
  );
}
