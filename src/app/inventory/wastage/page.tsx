"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState, Modal, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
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
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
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
      if (wRes.error) throw wRes.error;
      if (iRes.error) throw iRes.error;
      if (mRes.error) throw mRes.error;
      setRecords((wRes.data || []) as WastageRow[]);
      setIngredients((iRes.data || []) as Ingredient[]);
      setMenuItems((mRes.data || []) as MenuItem[]);
    } catch (e) {
      setError(getErrorMessage(e, "Failed to load wastage records"));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetId) return;
    setConfirmOpen(true);
  };

  const executeRecord = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const quantity = Number(qty);

      const { error: rpcErr } = await supabase.rpc("record_wastage_atomic", {
        p_source_type: sourceType,
        p_ingredient_id: sourceType === "ingredient" ? targetId : null,
        p_menu_item_id: sourceType === "prepared_item" ? targetId : null,
        p_quantity: quantity,
        p_reason: reason,
        p_notes: notes.trim() || null,
      });
      if (rpcErr) throw rpcErr;

      if (sourceType === "ingredient") {
        const ing = ingredients.find((i) => i.id === targetId);
        setNotice(
          `Recorded ${quantity} ${ing?.base_unit_code || ""} ingredient wastage and deducted from stock.`
        );
      } else {
        const item = menuItems.find((m) => m.id === targetId);
        setNotice(
          `Recorded ${quantity}x ${item?.name || "item"} prepared food wastage (no duplicate stock deduction).`
        );
      }
      setConfirmOpen(false);
      setNotes("");
      loadData();
    } catch (e) {
      setConfirmOpen(false);
      setError(getErrorMessage(e, "Failed to record wastage"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell title="Wastage">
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
          <button type="submit" className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-brand px-3 py-2 font-semibold text-white">
            <Trash2 className="h-3.5 w-3.5" /> Record
          </button>
        </div>
      </form>

      {loading ? (
        <LoadingState />
      ) : (
        <TableScroll label="Wastage records" className="rounded-2xl border border-black/[0.08] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.08] bg-background text-ink-muted">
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
        </TableScroll>
      )}

      <Modal
        open={confirmOpen}
        title="Confirm wastage entry?"
        onClose={() => setConfirmOpen(false)}
      >
        <div className="space-y-4 text-[13px]">
          <p className="text-ink-secondary">
            {sourceType === "ingredient"
              ? `This will deduct ${qty} ${
                  ingredients.find((i) => i.id === targetId)?.base_unit_code || ""
                } of ${
                  ingredients.find((i) => i.id === targetId)?.name || "this ingredient"
                } from live stock and log a wastage movement.`
              : `This will log ${qty}× ${
                  menuItems.find((m) => m.id === targetId)?.name || "this item"
                } as prepared food wastage without deducting raw ingredients twice.`}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={executeRecord}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Confirm wastage"}
            </button>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}
