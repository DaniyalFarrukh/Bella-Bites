"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import type { Addon, MenuCategory, MenuItem } from "@/types/database";

export default function MenuPage() {
  const { isConfigured } = getSupabaseEnv();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [price, setPrice] = useState("850");
  const [desc, setDesc] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [cRes, iRes, aRes] = await Promise.all([
        supabase.from("menu_categories").select("*").order("sort_order"),
        supabase.from("menu_items").select("*, menu_categories(name, slug), menu_variants(*)").order("sort_order"),
        supabase.from("addons").select("*").order("name"),
      ]);
      setCategories((cRes.data || []) as MenuCategory[]);
      setItems((iRes.data || []) as MenuItem[]);
      setAddons((aRes.data || []) as Addon[]);
      if (cRes.data?.[0] && !categoryId) setCategoryId(cRes.data[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load menu");
    } finally {
      setLoading(false);
    }
  }, [isConfigured, categoryId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const toggleAvailability = async (item: MenuItem) => {
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase
        .from("menu_items")
        .update({ is_available: !item.is_available })
        .eq("id", item.id);
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update menu item");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase.from("menu_items").insert({
        name: name.trim(),
        category_id: categoryId,
        base_price: Number(price),
        description: desc.trim() || null,
        is_available: true,
      });
      if (err) throw err;
      setAddOpen(false);
      setName("");
      setDesc("");
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add menu item");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Menu Management"
      subtitle="Manage Bella Bite categories, items, variations, add-ons, and availability"
      actions={
        <div className="flex gap-2">
          <Link href="/recipes" className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]">
            <BookOpen className="h-3.5 w-3.5" /> Recipe Builder
          </Link>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" /> Add Menu Item
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-6">
          <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Item</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Variants</th>
                  <th className="px-4 py-3 text-right font-semibold">Base Price</th>
                  <th className="px-4 py-3 font-semibold">Availability</th>
                  <th className="px-4 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#181817]">{item.name}</div>
                      <div className="text-[11px] text-[#84817B]">{item.description}</div>
                    </td>
                    <td className="px-4 py-3">{item.menu_categories?.name || "—"}</td>
                    <td className="px-4 py-3 text-[#84817B]">
                      {item.menu_variants?.length
                        ? item.menu_variants.map((v) => `${v.name} (${formatPKR(v.price)})`).join(", ")
                        : "Standard"}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold">{formatPKR(item.base_price)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.is_available ? "available" : "cancelled"} label={item.is_available ? "Available" : "Hidden"} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleAvailability(item)}
                        className="rounded-lg border border-black/[0.08] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#F1F0EC]"
                      >
                        {item.is_available ? "Mark Unavailable" : "Enable"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold text-[#181817]">Add-ons</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {addons.map((a) => (
                <div key={a.id} className="flex items-center justify-between rounded-xl border border-[#ECEBE7] bg-[#F7F7F5]/50 p-3 text-xs">
                  <div>
                    <div className="font-semibold text-[#181817]">{a.name}</div>
                    <div className="text-[#84817B]">{a.description}</div>
                  </div>
                  <div className="font-semibold text-[#C9331A]">{formatPKR(a.price)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <Modal open={addOpen} title="Add Menu Item" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Item Name *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Category</label>
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Selling Price (PKR)</label>
              <input type="number" min="0" required value={price} onChange={(e) => setPrice(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Description</label>
            <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={submitting} className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white disabled:opacity-50">{submitting ? "Saving..." : "Save Item"}</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
