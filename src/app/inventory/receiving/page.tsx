"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDownToLine, Check, Plus, Search, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { ItemThumbnail } from "@/components/ui/ItemThumbnail";
import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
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
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [supName, setSupName] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [supAddress, setSupAddress] = useState("");
  const [supNotes, setSupNotes] = useState("");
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
      const itemsPayload = validLines.map((l) => ({
        ingredient_id: l.ingredient.id,
        quantity: Number(l.qty),
        unit_code: l.unitCode,
        unit_cost: Math.max(0, Number(l.unitCost || 0)),
      }));

      const { data: res, error: rpcErr } = await supabase.rpc(
        "create_and_receive_purchase_atomic",
        {
          p_supplier_id: supplierId || null,
          p_reference_no: referenceNo.trim() || null,
          p_purchase_date: purchaseDate || getKarachiDateKey(),
          p_notes: notes.trim() || null,
          p_items: itemsPayload,
        }
      );
      if (rpcErr) throw rpcErr;

      const poNumber = res?.purchase_number || "PO";
      const totalAmount = Number(res?.total_amount ?? grandTotal);

      setNotice(
        `Received ${validLines.length} item${validLines.length === 1 ? "" : "s"} (${poNumber}) — Total: ${formatPKR(totalAmount)}.`
      );
      setLines([]);
      setReferenceNo("");
      setNotes("");
      setSearch("");
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not receive stock."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim() || !supPhone.trim()) {
      setError("Supplier name and phone number are required.");
      return;
    }
    setSavingSupplier(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { data: created, error: err } = await supabase
        .from("suppliers")
        .insert({
          name: supName.trim(),
          contact_person: supContact.trim() || null,
          phone: supPhone.trim(),
          email: supEmail.trim() || null,
          address: supAddress.trim() || null,
          notes: supNotes.trim() || null,
          is_active: true,
        })
        .select("*")
        .single();
      if (err) throw err;

      setSuppliers((prev) =>
        [...prev, created as Supplier].sort((a, b) => a.name.localeCompare(b.name))
      );
      setSupplierId(created.id);
      setSupName("");
      setSupContact("");
      setSupPhone("");
      setSupEmail("");
      setSupAddress("");
      setSupNotes("");
      setSupplierModalOpen(false);
      setNotice(`Added and selected supplier "${created.name}".`);
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
          ? String((e as { message?: unknown }).message || "")
          : "";
      setError(msg || "Could not add supplier.");
    } finally {
      setSavingSupplier(false);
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
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="block text-[12px] font-medium text-ink-secondary">
                  Supplier (optional)
                </label>
                <button
                  type="button"
                  onClick={() => setSupplierModalOpen(true)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand hover:underline"
                >
                  <Plus className="h-3 w-3" /> New supplier
                </button>
              </div>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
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
              <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                Invoice / bill # (optional)
              </label>
              <input
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="e.g. INV-102"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                Date
              </label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                Note (optional)
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Morning delivery"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
              />
            </div>
          </section>

          {/* 2. Search & tap to add items */}
          <section className="rounded-2xl border border-black/[0.08] bg-white p-4">
            <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search to add items (e.g. bun, milk, pepsi, chicken)..."
                  className="h-11 w-full rounded-xl border border-black/[0.1] bg-background pl-9 pr-3 text-[14px] text-foreground outline-none placeholder:text-ink-muted focus:border-brand focus:bg-white"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                aria-label="Filter by category"
                className="h-11 rounded-xl border border-black/[0.1] bg-white px-3 text-[13px] text-foreground"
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
              <p className="py-3 text-center text-[13px] text-ink-muted">
                No more matching items to add.
              </p>
            ) : (
              <>
                <div className="mb-2 text-[12px] text-ink-muted">
                  Showing {searchResults.length} item{searchResults.length === 1 ? "" : "s"}
                </div>
                <div className="grid max-h-[340px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {searchResults.map((ing) => (
                  <button
                    key={ing.id}
                    type="button"
                    onClick={() => addLine(ing)}
                    className="flex min-h-[50px] items-center justify-between gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-left transition-colors hover:border-brand/40 hover:bg-brand-soft"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ItemThumbnail
                        name={ing.name}
                        category={ing.category}
                        imageUrl={ing.image_url}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {ing.name}
                        </div>
                        <div className="truncate text-[11px] text-ink-muted">
                          {ing.category} · {ing.base_unit_code}
                        </div>
                      </div>
                    </div>
                    <Plus className="h-4 w-4 shrink-0 text-brand" strokeWidth={2} />
                  </button>
                ))}
                </div>
              </>
            )}
          </section>

          {/* 3. Items to receive list */}
          <section className="rounded-2xl border border-black/[0.08] bg-white">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3">
              <h2 className="text-[14px] font-semibold text-foreground">
                Items in this delivery ({lines.length})
              </h2>
              {lines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLines([])}
                  className="text-[12px] font-medium text-ink-muted hover:text-rose-700"
                >
                  Clear all
                </button>
              )}
            </div>

            {lines.length === 0 ? (
              <p className="px-4 py-10 text-center text-[13px] text-ink-muted">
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
                          <div className="truncate text-[14px] font-medium text-foreground">
                            {ing.name}
                          </div>
                          <div className="text-[11px] text-ink-muted">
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
                        className="h-10 w-full rounded-lg border border-black/[0.12] px-3 text-[14px] font-semibold tabular-nums outline-none focus:border-brand"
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
                        className="h-10 w-full rounded-lg border border-black/[0.12] px-3 text-[13px] tabular-nums outline-none focus:border-brand"
                      />

                      <div className="text-right text-[13px] font-semibold tabular-nums text-foreground">
                        {formatPKR(lineTotal)}
                      </div>

                      <button
                        type="button"
                        onClick={() => removeLine(ing.id)}
                        aria-label={`Remove ${ing.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-rose-50 hover:text-rose-700"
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
              <div className="text-[14px] text-ink-secondary">
                Total:{" "}
                <span className="text-[16px] font-bold tabular-nums text-foreground">
                  {formatPKR(grandTotal)}
                </span>
              </div>
              <button
                type="submit"
                disabled={submitting || validLines.length === 0}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand px-6 text-[14px] font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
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

      {/* Add Custom Supplier Modal */}
      <Modal
        open={supplierModalOpen}
        onClose={() => setSupplierModalOpen(false)}
        title="Add supplier"
        subtitle="Save supplier details once and reuse them on future stock deliveries."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAddSupplier} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium text-ink-secondary">
              Supplier / business name *
            </label>
            <input
              required
              autoFocus
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="e.g. Fresh Dairy Traders"
              className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-ink-secondary">
                Phone *
              </label>
              <input
                required
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                placeholder="0300-1234567"
                className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-ink-secondary">
                Contact person
              </label>
              <input
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
                placeholder="e.g. Ahmed Khan"
                className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-ink-secondary">
              Email (optional)
            </label>
            <input
              type="email"
              value={supEmail}
              onChange={(e) => setSupEmail(e.target.value)}
              placeholder="supplier@example.com"
              className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-ink-secondary">
              Address (optional)
            </label>
            <input
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              placeholder="Shop / market address"
              className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-ink-secondary">
              Notes (optional)
            </label>
            <input
              value={supNotes}
              onChange={(e) => setSupNotes(e.target.value)}
              placeholder="e.g. Delivers Tue & Fri morning"
              className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSupplierModalOpen(false)}
              className="h-10 rounded-xl border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSupplier}
              className="h-10 rounded-xl bg-brand px-5 font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {savingSupplier ? "Saving..." : "Save & select"}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}

export default function StockReceivingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <StockReceivingContent />
    </Suspense>
  );
}
