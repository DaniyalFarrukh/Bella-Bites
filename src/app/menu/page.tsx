"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Beef,
  BookOpen,
  CakeSlice,
  ChevronDown,
  ChevronRight,
  CupSoda,
  Flame,
  ImagePlus,
  Pizza,
  Plus,
  Sandwich,
  Soup,
  Tag,
  Trash2,
  Utensils,
  UtensilsCrossed,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { ItemThumbnail, resolveItemPhoto } from "@/components/ui/ItemThumbnail";
import { ImageLightbox } from "@/components/ui/ImageLightbox";
import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { INVENTORY_ENABLED } from "@/lib/features";
import type { Addon, Deal, MenuCategory, MenuItem, MenuVariant } from "@/types/database";

function getCategoryIcon(slug: string, name: string) {
  const key = `${slug} ${name}`.toLowerCase();
  if (key.includes("pizza")) return Pizza;
  if (key.includes("burger")) return Beef;
  if (key.includes("sandwich") || key.includes("wrap")) return Sandwich;
  if (key.includes("soup")) return Soup;
  if (key.includes("drink")) return CupSoda;
  if (key.includes("dessert")) return CakeSlice;
  if (key.includes("korean") || key.includes("gravy") || key.includes("gravies") || key.includes("thai")) return Flame;
  if (key.includes("pasta") || key.includes("chow") || key.includes("rice")) return Utensils;
  return UtensilsCrossed;
}

function getCategoryAccent(slug: string, name: string) {
  const key = `${slug} ${name}`.toLowerCase();
  if (key.includes("pizza")) return { border: "border-l-orange-500", bg: "bg-orange-50/70 hover:bg-orange-100/60", icon: "bg-orange-100 text-orange-800", dot: "bg-orange-500" };
  if (key.includes("burger")) return { border: "border-l-amber-500", bg: "bg-amber-50/70 hover:bg-amber-100/60", icon: "bg-amber-100 text-amber-800", dot: "bg-amber-500" };
  if (key.includes("wrap") || key.includes("chicken")) return { border: "border-l-yellow-500", bg: "bg-yellow-50/70 hover:bg-yellow-100/60", icon: "bg-yellow-100 text-yellow-800", dot: "bg-yellow-500" };
  if (key.includes("starter") || key.includes("side")) return { border: "border-l-lime-600", bg: "bg-lime-50/70 hover:bg-lime-100/60", icon: "bg-lime-100 text-lime-800", dot: "bg-lime-600" };
  if (key.includes("soup")) return { border: "border-l-rose-500", bg: "bg-rose-50/60 hover:bg-rose-100/60", icon: "bg-rose-100 text-rose-800", dot: "bg-rose-500" };
  if (key.includes("gravy") || key.includes("gravies") || key.includes("thai")) return { border: "border-l-red-500", bg: "bg-red-50/60 hover:bg-red-100/60", icon: "bg-red-100 text-red-800", dot: "bg-red-500" };
  if (key.includes("korean")) return { border: "border-l-fuchsia-500", bg: "bg-fuchsia-50/60 hover:bg-fuchsia-100/60", icon: "bg-fuchsia-100 text-fuchsia-800", dot: "bg-fuchsia-500" };
  if (key.includes("chow") || key.includes("rice") || key.includes("pasta")) return { border: "border-l-indigo-500", bg: "bg-indigo-50/60 hover:bg-indigo-100/60", icon: "bg-indigo-100 text-indigo-800", dot: "bg-indigo-500" };
  if (key.includes("drink")) return { border: "border-l-teal-500", bg: "bg-teal-50/60 hover:bg-teal-100/60", icon: "bg-teal-100 text-teal-800", dot: "bg-teal-500" };
  if (key.includes("dessert")) return { border: "border-l-violet-500", bg: "bg-violet-50/60 hover:bg-violet-100/60", icon: "bg-violet-100 text-violet-800", dot: "bg-violet-500" };
  return { border: "border-l-stone-400", bg: "bg-stone-100/70 hover:bg-stone-200/60", icon: "bg-stone-200/80 text-stone-700", dot: "bg-stone-400" };
}

function formatCompactPrice(amount: number): string {
  return Number(amount || 0).toLocaleString("en-PK");
}

function shortVariantName(name: string): string {
  return name
    .replace("Single (with Rice/Fries)", "Single")
    .replace("Family Serving", "Family")
    .replace("Medium", "Med")
    .replace("Small", "Sm")
    .replace("Large", "Lg")
    .replace(/"/g, "″")
    .trim();
}

function sortedVariants(variants?: MenuVariant[]): MenuVariant[] {
  if (!variants || variants.length === 0) return [];
  return [...variants].sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
}

function isRedundantDesc(desc: string | null | undefined, hasVariants: boolean): boolean {
  if (!desc || !desc.trim()) return true;
  if (hasVariants && desc.includes("/")) return true;
  return false;
}

export default function MenuPage() {
  const { isConfigured } = getSupabaseEnv();
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [recipeCountsByItem, setRecipeCountsByItem] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);
  const [lightboxItem, setLightboxItem] = useState<{ item: MenuItem; src: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [menuTab, setMenuTab] = useState<"items" | "deals" | "addons">("items");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "deals" || tab === "addons" || tab === "items") {
      setMenuTab(tab);
    }
  }, []);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [soldOutOnly, setSoldOutOnly] = useState(false);
  const [noRecipeOnly, setNoRecipeOnly] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [price, setPrice] = useState("850");
  const [desc, setDesc] = useState("");

  // Create / Edit Add-on modal
  const [addonOpen, setAddonOpen] = useState(false);
  const [editingAddon, setEditingAddon] = useState<Addon | null>(null);
  const [addonName, setAddonName] = useState("");
  const [addonPrice, setAddonPrice] = useState("150");
  const [addonDesc, setAddonDesc] = useState("");

  // Create Deal modal
  const [dealOpen, setDealOpen] = useState(false);
  const [dealName, setDealName] = useState("");
  const [dealDesc, setDealDesc] = useState("");
  const [dealPrice, setDealPrice] = useState("1999");
  const [dealLines, setDealLines] = useState<Array<{ menu_item_id: string; quantity: number }>>([]);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [cRes, iRes, aRes, dRes, recRes] = await Promise.all([
        supabase.from("menu_categories").select("*").eq("is_active", true).order("sort_order"),
        supabase
          .from("menu_items")
          .select("*, menu_categories(name, slug), menu_variants(*)")
          .eq("is_active", true)
          .order("sort_order")
          .order("name"),
        supabase.from("addons").select("*").eq("is_active", true).order("name"),
        supabase
          .from("deals")
          .select("*, deal_items(*, menu_items(id, name, base_price), menu_variants(id, name, price))")
          .eq("is_active", true)
          .order("sort_order")
          .order("name"),
        supabase.from("recipes").select("menu_item_id, recipe_ingredients(id)"),
      ]);
      if (cRes.error) throw cRes.error;
      if (iRes.error) throw iRes.error;
      setCategories((cRes.data || []) as MenuCategory[]);
      setItems((iRes.data || []) as MenuItem[]);
      setAddons((aRes.data || []) as Addon[]);
      setDeals((dRes.data || []) as Deal[]);
      const rcMap: Record<string, number> = {};
      for (const r of (recRes.data || []) as Array<{
        menu_item_id: string;
        recipe_ingredients?: Array<{ id: string }>;
      }>) {
        const c = r.recipe_ingredients?.length || 0;
        rcMap[r.menu_item_id] = Math.max(rcMap[r.menu_item_id] || 0, c);
      }
      setRecipeCountsByItem(rcMap);
      if (cRes.data?.[0] && !categoryId) setCategoryId(cRes.data[0].id);
    } catch (e) {
      setError(getErrorMessage(e, "Failed to load menu"));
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
      setError(getErrorMessage(e, "Failed to update menu item"));
    }
  };

  const extractStoragePath = (url: string | null | undefined): string | null => {
    if (!url) return null;
    const marker = "/menu-images/";
    const idx = url.indexOf(marker);
    if (idx === -1) return null;
    const raw = url.slice(idx + marker.length).split("?")[0];
    return raw ? decodeURIComponent(raw) : null;
  };

  const handleUploadPhoto = async (item: MenuItem, file: File) => {
    setUploadingItemId(item.id);
    setError(null);
    setNotice(null);
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error("Image must be 5 MB or smaller.");
      }
      const hadPhoto = Boolean(item.image_url);
      const oldPath = extractStoragePath(item.image_url);
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const filePath = `items/${item.id}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from("menu-images")
        .upload(filePath, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from("menu-images").getPublicUrl(filePath);
      const { error: dbErr } = await supabase
        .from("menu_items")
        .update({ image_url: pub.publicUrl })
        .eq("id", item.id);
      if (dbErr) throw dbErr;
      if (oldPath && oldPath !== filePath) {
        await supabase.storage.from("menu-images").remove([oldPath]);
      }
      setNotice(`${hadPhoto ? "Updated" : "Uploaded"} photo for ${item.name}.`);
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not upload image."));
    } finally {
      setUploadingItemId(null);
    }
  };

  const handleRemoveMenuItem = async (item: MenuItem) => {
    if (
      !window.confirm(
        `Remove "${item.name}" from the menu? Past orders will stay safe, and it will no longer appear when taking new orders.`
      )
    ) {
      return;
    }
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { error: err } = await supabase
        .from("menu_items")
        .update({ is_active: false, is_available: false })
        .eq("id", item.id);
      if (err) throw err;
      setNotice(`Removed "${item.name}" from the menu.`);
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to remove menu item."));
    }
  };

  const handleRemovePhoto = async (item: MenuItem) => {
    if (!item.image_url) return;
    if (!window.confirm(`Remove photo for "${item.name}"?`)) return;
    setUploadingItemId(item.id);
    setError(null);
    setNotice(null);
    try {
      const oldPath = extractStoragePath(item.image_url);
      const supabase = createClient();
      const { error: dbErr } = await supabase
        .from("menu_items")
        .update({ image_url: null })
        .eq("id", item.id);
      if (dbErr) throw dbErr;
      if (oldPath) {
        await supabase.storage.from("menu-images").remove([oldPath]);
      }
      setNotice(`Removed photo for ${item.name}.`);
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not remove image."));
    } finally {
      setUploadingItemId(null);
    }
  };

  const handleCreateDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dealName.trim() || dealLines.length === 0) {
      setError("Enter a deal name and add at least one menu item.");
      return;
    }
    setSubmitting(true);
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const originalPrice = dealLines.reduce((sum, line) => {
        const mi = items.find((i) => i.id === line.menu_item_id);
        return sum + Number(mi?.base_price || 0) * line.quantity;
      }, 0);
      const { data: dealRow, error: dErr } = await supabase
        .from("deals")
        .insert({
          name: dealName.trim(),
          description: dealDesc.trim() || null,
          deal_price: Number(dealPrice),
          original_price: originalPrice,
          is_available: true,
          is_active: true,
        })
        .select("*")
        .single();
      if (dErr) throw dErr;

      const { error: diErr } = await supabase.from("deal_items").insert(
        dealLines.map((l) => ({
          deal_id: dealRow.id,
          menu_item_id: l.menu_item_id,
          quantity: l.quantity,
        }))
      );
      if (diErr) throw diErr;

      setDealOpen(false);
      setDealName("");
      setDealDesc("");
      setDealLines([]);
      setNotice(`Deal "${dealName.trim()}" created.`);
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not create deal."));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleDealAvailability = async (deal: Deal) => {
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase
        .from("deals")
        .update({ is_available: !deal.is_available })
        .eq("id", deal.id);
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to update deal."));
    }
  };

  const handleRemoveDeal = async (deal: Deal) => {
    if (!window.confirm(`Remove deal "${deal.name}"?`)) return;
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { error: err } = await supabase
        .from("deals")
        .update({ is_active: false, is_available: false })
        .eq("id", deal.id);
      if (err) throw err;
      setNotice(`Removed deal "${deal.name}".`);
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to remove deal."));
    }
  };

  const handleCreateCategory = async (): Promise<string | null> => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setError("Enter a category name.");
      return null;
    }
    const existing = categories.find(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      setCategoryId(existing.id);
      setAddingCategory(false);
      setNewCategoryName("");
      return existing.id;
    }
    setCreatingCategory(true);
    try {
      setError(null);
      const supabase = createClient();
      const baseSlug =
        trimmed
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "category";
      const slug = categories.some((c) => c.slug === baseSlug)
        ? `${baseSlug}-${Date.now().toString().slice(-4)}`
        : baseSlug;
      const nextSort =
        categories.reduce((max, c) => Math.max(max, Number(c.sort_order || 0)), 0) + 1;
      const { data: created, error: err } = await supabase
        .from("menu_categories")
        .insert({
          name: trimmed,
          slug,
          sort_order: nextSort,
          is_active: true,
        })
        .select("*")
        .single();
      if (err) throw err;
      const cat = created as MenuCategory;
      setCategories((prev) => [...prev, cat]);
      setCategoryId(cat.id);
      setAddingCategory(false);
      setNewCategoryName("");
      setNotice(`Category "${cat.name}" created.`);
      return cat.id;
    } catch (e) {
      setError(getErrorMessage(e, "Failed to create category."));
      return null;
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      setError(null);
      let targetCategoryId = categoryId;
      if (addingCategory) {
        const createdId = await handleCreateCategory();
        if (!createdId) return;
        targetCategoryId = createdId;
      }
      if (!targetCategoryId) {
        throw new Error("Please select or create a category.");
      }
      const supabase = createClient();
      const { error: err } = await supabase.from("menu_items").insert({
        name: name.trim(),
        category_id: targetCategoryId,
        base_price: Number(price),
        description: desc.trim() || null,
        is_available: true,
      });
      if (err) throw err;
      setAddOpen(false);
      setName("");
      setDesc("");
      setAddingCategory(false);
      setNewCategoryName("");
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to add menu item"));
    } finally {
      setSubmitting(false);
    }
  };

  const soldOutCount = useMemo(
    () => items.filter((i) => !i.is_available).length,
    [items]
  );

  const noRecipeCount = useMemo(
    () => items.filter((i) => (recipeCountsByItem[i.id] || 0) === 0).length,
    [items, recipeCountsByItem]
  );

  const groupedCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .filter((cat) => selectedCategory === "all" || cat.id === selectedCategory)
      .map((cat) => {
        const catItems = items
          .filter((i) => {
            if (i.category_id !== cat.id) return false;
            if (soldOutOnly && i.is_available) return false;
            if (noRecipeOnly && (recipeCountsByItem[i.id] || 0) > 0) return false;
            if (q) {
              const matchesName = i.name.toLowerCase().includes(q);
              const matchesCat = cat.name.toLowerCase().includes(q);
              const matchesDesc = (i.description || "").toLowerCase().includes(q);
              if (!matchesName && !matchesCat && !matchesDesc) return false;
            }
            return true;
          })
          .sort((a, b) => a.name.localeCompare(b.name));

        return {
          category: cat,
          items: catItems,
          soldOut: catItems.filter((i) => !i.is_available).length,
        };
      })
      .filter((g) => g.items.length > 0);
  }, [categories, items, search, selectedCategory, soldOutOnly, noRecipeOnly, recipeCountsByItem]);

  const isGroupOpen = (catId: string, index: number) => {
    if (search.trim() || selectedCategory !== "all" || soldOutOnly || noRecipeOnly) return true;
    if (openGroups[catId] !== undefined) return openGroups[catId];
    return index < 3;
  };

  const anyOpen = groupedCategories.some((g, idx) => isGroupOpen(g.category.id, idx));

  const openNewAddonModal = () => {
    setEditingAddon(null);
    setAddonName("");
    setAddonPrice("150");
    setAddonDesc("");
    setAddonOpen(true);
  };

  const openEditAddonModal = (addon: Addon) => {
    setEditingAddon(addon);
    setAddonName(addon.name);
    setAddonPrice(String(addon.price));
    setAddonDesc(addon.description || "");
    setAddonOpen(true);
  };

  const handleSaveAddon = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = Number(addonPrice);
    if (!addonName.trim()) {
      setError("Enter an add-on name.");
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      setError("Price must be 0 or greater.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      if (editingAddon) {
        const { error: err } = await supabase
          .from("addons")
          .update({
            name: addonName.trim(),
            price: numericPrice,
            description: addonDesc.trim() || null,
          })
          .eq("id", editingAddon.id);
        if (err) throw err;
        setNotice(`Updated "${addonName.trim()}" to ${formatPKR(numericPrice)}.`);
      } else {
        const { error: err } = await supabase.from("addons").insert({
          name: addonName.trim(),
          price: numericPrice,
          description: addonDesc.trim() || null,
          is_available: true,
          is_active: true,
        });
        if (err) throw err;
        setNotice(`Added "${addonName.trim()}" (${formatPKR(numericPrice)}).`);
      }
      setAddonOpen(false);
      setEditingAddon(null);
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not save add-on."));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleAddonAvailability = async (addon: Addon) => {
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase
        .from("addons")
        .update({ is_available: !addon.is_available })
        .eq("id", addon.id);
      if (err) throw err;
      setNotice(
        `${addon.name} marked ${!addon.is_available ? "available" : "unavailable"}.`
      );
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not update add-on."));
    }
  };

  const deactivateAddon = async (addon: Addon) => {
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase
        .from("addons")
        .update({ is_active: false, is_available: false })
        .eq("id", addon.id);
      if (err) throw err;
      setNotice(`Removed "${addon.name}" from add-ons.`);
      await loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Could not remove add-on."));
    }
  };

  const toggleAllGroups = () => {
    const next: Record<string, boolean> = {};
    for (const g of groupedCategories) {
      next[g.category.id] = !anyOpen;
    }
    setOpenGroups(next);
  };

  return (
    <AppShell
      title="Menu"
      actions={
        <div className="flex items-center gap-2">
          {INVENTORY_ENABLED && (
            <Link
              href="/recipes"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-subtle"
            >
              <BookOpen className="h-3.5 w-3.5 text-ink-secondary" strokeWidth={1.6} />
              <span className="hidden sm:inline">Recipes</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() =>
              menuTab === "deals"
                ? setDealOpen(true)
                : menuTab === "addons"
                ? openNewAddonModal()
                : setAddOpen(true)
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:bg-brand-hover"
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} />
            {menuTab === "deals"
              ? "Create deal"
              : menuTab === "addons"
              ? "Add extra"
              : "Add item"}
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}
      {notice && (
        <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Items / Deals Switch */}
      <div className="mb-4 flex items-center gap-1 border-b border-black/[0.08]">
        <button
          type="button"
          onClick={() => setMenuTab("items")}
          className={`-mb-px border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition-colors ${
            menuTab === "items"
              ? "border-brand text-foreground"
              : "border-transparent text-ink-muted hover:text-foreground"
          }`}
        >
          Menu items ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setMenuTab("deals")}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition-colors ${
            menuTab === "deals"
              ? "border-brand text-foreground"
              : "border-transparent text-ink-muted hover:text-foreground"
          }`}
        >
          <Tag className="h-3.5 w-3.5" strokeWidth={1.7} />
          Deals &amp; Combos ({deals.length})
        </button>
        <button
          type="button"
          onClick={() => setMenuTab("addons")}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition-colors ${
            menuTab === "addons"
              ? "border-brand text-foreground"
              : "border-transparent text-ink-muted hover:text-foreground"
          }`}
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.7} />
          Add-ons &amp; Extras ({addons.length})
        </button>
      </div>

      {menuTab === "addons" ? (
        loading ? (
          <LoadingState label="Loading add-ons..." />
        ) : addons.length === 0 ? (
          <EmptyState
            title="No add-ons yet"
            description="Set fixed prices for extras like Extra Cheese, Extra Chicken, or sauces so cashiers can tap them quickly during checkout."
            action={
              <button
                type="button"
                onClick={openNewAddonModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-medium text-white hover:bg-brand-hover"
              >
                <Plus className="h-4 w-4" /> Add first extra
              </button>
            }
          />
        ) : (
          <div className="space-y-3">
            <p className="text-[13px] text-ink-muted">
              Set fixed prices for extras like cheese, sauces, chicken, or fries. Changes apply immediately on the New Order screen.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {addons.map((a) => (
                <div
                  key={a.id}
                  className={`flex flex-col justify-between rounded-xl border bg-white p-4 transition-colors ${
                    a.is_available ? "border-black/[0.08]" : "border-amber-200 bg-amber-50/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-semibold text-foreground">
                        {a.name}
                      </div>
                      {a.description && (
                        <div className="mt-0.5 line-clamp-2 text-[12px] text-ink-muted">
                          {a.description}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 text-[15px] font-semibold tabular-nums text-brand">
                      {formatPKR(a.price)}
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-black/[0.06] pt-3">
                    <button
                      type="button"
                      onClick={() => toggleAddonAvailability(a)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        a.is_available
                          ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          : "bg-amber-100 text-amber-800 hover:bg-amber-200"
                      }`}
                    >
                      {a.is_available ? "Available" : "Sold out"}
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditAddonModal(a)}
                        className="h-8 rounded-lg border border-black/[0.1] bg-white px-3 text-[12px] font-medium text-foreground hover:bg-subtle"
                      >
                        Edit price
                      </button>
                      <button
                        type="button"
                        onClick={() => deactivateAddon(a)}
                        className="h-8 rounded-lg px-2.5 text-[12px] font-medium text-rose-600 hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      ) : menuTab === "deals" ? (
        loading ? (
          <LoadingState label="Loading deals..." />
        ) : deals.length === 0 ? (
          <EmptyState
            title="No deals or combos yet"
            description="Bundle items (e.g. 2 Burgers + Fries + 1.5L Drink) at a special deal price — they appear instantly under Deals on New Order."
            action={
              <button
                type="button"
                onClick={() => setDealOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-[13px] font-medium text-white"
              >
                <Plus className="h-4 w-4" /> Create first deal
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {deals.map((deal) => (
              <div
                key={deal.id}
                className="flex flex-col justify-between rounded-xl border border-black/[0.08] bg-white p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-[15px] font-semibold text-foreground">{deal.name}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        deal.is_available ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {deal.is_available ? "Active" : "Sold out"}
                    </span>
                  </div>
                  {deal.description && (
                    <p className="mt-1 text-[12px] text-ink-muted">{deal.description}</p>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {(deal.deal_items || []).map((di) => (
                      <span
                        key={di.id}
                        className="rounded-md bg-background px-2 py-0.5 text-[11px] text-ink-secondary"
                      >
                        {di.quantity}× {di.menu_items?.name || "Item"}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-black/[0.06] pt-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[16px] font-bold tabular-nums text-brand">
                      {formatPKR(deal.deal_price)}
                    </span>
                    {Number(deal.original_price) > Number(deal.deal_price) && (
                      <span className="text-[12px] tabular-nums text-ink-muted line-through">
                        {formatPKR(deal.original_price)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleDealAvailability(deal)}
                      className={`h-8 rounded-lg px-3 text-[12px] font-medium ${
                        deal.is_available
                          ? "border border-black/[0.12] bg-white text-foreground hover:bg-subtle"
                          : "bg-emerald-700 text-white hover:bg-emerald-800"
                      }`}
                    >
                      {deal.is_available ? "Mark sold out" : "Make available"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveDeal(deal)}
                      className="h-8 rounded-lg px-2.5 text-[12px] font-medium text-rose-600 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <>

      {/* Search + Collapse / Expand */}
      <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search dish or category"
          className="h-9 w-full rounded-lg border border-black/[0.08] bg-white px-3 text-[13px] text-foreground outline-none placeholder:text-ink-muted focus:border-brand sm:max-w-xs"
        />

        {groupedCategories.length > 0 && (
          <button
            type="button"
            onClick={toggleAllGroups}
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-ink-secondary hover:bg-subtle hover:text-foreground"
          >
            {anyOpen ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {/* Category chips */}
      <div className="mb-5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setSelectedCategory("all");
            setSoldOutOnly(false);
            setNoRecipeOnly(false);
          }}
          className={`inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition-colors ${
            selectedCategory === "all" && !soldOutOnly && !noRecipeOnly
              ? "bg-foreground text-white"
              : "text-ink-secondary hover:bg-subtle"
          }`}
        >
          All ({items.length})
        </button>

        {INVENTORY_ENABLED && noRecipeCount > 0 && (
          <button
            type="button"
            onClick={() => setNoRecipeOnly((p) => !p)}
            className={`inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition-colors ${
              noRecipeOnly
                ? "bg-amber-700 text-white"
                : "bg-amber-50 text-amber-800 hover:bg-amber-100"
            }`}
          >
            No recipe ({noRecipeCount})
          </button>
        )}

        {soldOutCount > 0 && (
          <button
            type="button"
            onClick={() => setSoldOutOnly((p) => !p)}
            className={`inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition-colors ${
              soldOutOnly
                ? "bg-brand text-white"
                : "bg-rose-50 text-rose-700 hover:bg-rose-100"
            }`}
          >
            Sold out ({soldOutCount})
          </button>
        )}

        {categories.length > 0 && (
          <span className="mx-1 h-4 w-px bg-black/[0.1]" aria-hidden="true" />
        )}

        {categories.map((cat) => {
          const count = items.filter((i) => i.category_id === cat.id).length;
          if (count === 0) return null;
          const active = selectedCategory === cat.id;
          const accent = getCategoryAccent(cat.slug, cat.name);
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(active ? "all" : cat.id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors ${
                active ? "bg-foreground text-white" : "text-ink-secondary hover:bg-subtle"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${active ? "bg-white/80" : accent.dot}`} />
              <span>{cat.name}</span>
              <span className={`tabular-nums text-[12px] ${active ? "text-white/75" : "text-ink-muted"}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingState label="Loading menu..." />
      ) : groupedCategories.length === 0 ? (
        <EmptyState
          title="No menu items match"
          description="Try clearing your search or selecting another category."
          action={
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setSelectedCategory("all");
                setSoldOutOnly(false);
                setNoRecipeOnly(false);
              }}
              className="inline-flex h-9 items-center rounded-lg border border-black/[0.1] bg-white px-4 text-[13px] font-medium text-foreground"
            >
              Reset filters
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          {groupedCategories.map(({ category, items: catItems, soldOut }, idx) => {
            const open = isGroupOpen(category.id, idx);
            const Icon = getCategoryIcon(category.slug, category.name);
            const accent = getCategoryAccent(category.slug, category.name);

            return (
              <section
                key={category.id}
                className={`overflow-hidden rounded-xl border border-black/[0.08] border-l-[3px] bg-white shadow-xs ${accent.border}`}
              >
                <button
                  type="button"
                  onClick={() => setOpenGroups((prev) => ({ ...prev, [category.id]: !open }))}
                  aria-expanded={open}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${accent.bg} ${
                    open ? "border-b border-black/[0.08]" : ""
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {open ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
                    )}
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${accent.icon}`}>
                      <Icon className="h-4 w-4" strokeWidth={1.8} />
                    </span>
                    <div className="flex min-w-0 items-baseline gap-2.5">
                      <h2 className="truncate text-[17px] font-semibold leading-tight text-foreground">
                        {category.name}
                      </h2>
                      <span className="shrink-0 text-[13px] text-ink-muted">
                        {catItems.length} item{catItems.length === 1 ? "" : "s"}
                      </span>
                    </div>
                  </div>
                  {soldOut > 0 && (
                    <span className="shrink-0 rounded-full bg-rose-100 px-2.5 py-0.5 text-[12px] font-semibold text-rose-800">
                      {soldOut} sold out
                    </span>
                  )}
                </button>

                {open && (
                  <div className="divide-y divide-black/[0.06]">
                    {catItems.map((item) => {
                      const variants = sortedVariants(item.menu_variants);
                      const showDesc = !isRedundantDesc(item.description, variants.length > 0);
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-background/60 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3 pl-0 sm:pl-7">
                            {(() => {
                              const resolvedSrc = resolveItemPhoto(
                                item.name,
                                category.name,
                                item.image_url
                              );
                              if (resolvedSrc) {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setLightboxItem({ item, src: resolvedSrc })}
                                    title="Open & rotate photo"
                                    className="shrink-0 rounded-xl transition-[box-shadow,opacity] duration-150 hover:opacity-90 hover:ring-2 hover:ring-brand/30 focus:outline-none focus:ring-2 focus:ring-brand/40"
                                  >
                                    <ItemThumbnail
                                      name={item.name}
                                      category={category.name}
                                      imageUrl={item.image_url}
                                      size="md"
                                    />
                                  </button>
                                );
                              }
                              return (
                                <ItemThumbnail
                                  name={item.name}
                                  category={category.name}
                                  imageUrl={item.image_url}
                                  size="md"
                                />
                              );
                            })()}
                            <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-[14px] font-medium ${
                                  item.is_available ? "text-foreground" : "text-ink-muted line-through"
                                }`}
                              >
                                {item.name}
                              </span>
                              {!item.is_available && (
                                <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                                  Sold out
                                </span>
                              )}
                              {INVENTORY_ENABLED && (
                                <Link
                                  href={`/recipes?menuItemId=${item.id}`}
                                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                    (recipeCountsByItem[item.id] || 0) > 0
                                      ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                      : "bg-amber-50 text-amber-800 hover:bg-amber-100"
                                  }`}
                                >
                                  {(recipeCountsByItem[item.id] || 0) > 0
                                    ? `${recipeCountsByItem[item.id]} ing.`
                                    : "No recipe"}
                                </Link>
                              )}
                            </div>

                            {showDesc && (
                              <p className="mt-0.5 truncate text-[12px] text-ink-muted">
                                {item.description}
                              </p>
                            )}

                            {variants.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {variants.map((v) => (
                                  <span
                                    key={v.id}
                                    className="inline-flex items-center rounded-md bg-background px-2 py-0.5 text-[12px] tabular-nums text-ink-secondary"
                                  >
                                    <span className="font-medium">{shortVariantName(v.name)}</span>
                                    <span className="mx-1 text-ink-muted">·</span>
                                    <span>{formatCompactPrice(v.price)}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
                            <label
                              title={item.image_url ? "Change photo (max 5 MB)" : "Add photo (max 5 MB)"}
                              className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-black/[0.1] bg-white text-ink-secondary transition-colors hover:bg-subtle hover:text-foreground ${
                                item.image_url ? "px-2.5 text-[12px] font-medium" : "w-8"
                              } ${uploadingItemId === item.id ? "opacity-50 pointer-events-none" : ""}`}
                            >
                              <ImagePlus className="h-3.5 w-3.5" strokeWidth={1.7} />
                              {item.image_url && <span>Change</span>}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                disabled={uploadingItemId === item.id}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleUploadPhoto(item, f);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                            {item.image_url && (
                              <button
                                type="button"
                                title="Remove photo"
                                aria-label={`Remove photo for ${item.name}`}
                                disabled={uploadingItemId === item.id}
                                onClick={() => handleRemovePhoto(item)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                              </button>
                            )}
                            {variants.length === 0 ? (
                              <span className="text-[14px] font-semibold tabular-nums text-foreground">
                                {formatPKR(item.base_price)}
                              </span>
                            ) : (
                              <span className="text-[12px] tabular-nums text-ink-muted">
                                From {formatPKR(variants[0].price)}
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => toggleAvailability(item)}
                              className={`inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-3 text-[12px] font-medium transition-colors ${
                                item.is_available
                                  ? "border border-black/[0.12] bg-white text-foreground hover:bg-subtle"
                                  : "bg-emerald-700 text-white hover:bg-emerald-800"
                              }`}
                            >
                              {item.is_available ? "Mark sold out" : "Make available"}
                            </button>
                            <button
                              type="button"
                              title={`Remove ${item.name} from menu`}
                              aria-label={`Remove ${item.name} from menu`}
                              onClick={() => handleRemoveMenuItem(item)}
                              className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg px-2.5 text-[12px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                              <span className="hidden sm:inline">Remove</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}

        </div>
      )}
        </>
      )}

      {/* Add / Edit Add-on Modal */}
      <Modal
        open={addonOpen}
        title={editingAddon ? `Edit ${editingAddon.name}` : "Add extra / add-on"}
        subtitle="Set the fixed price charged whenever cashiers add this extra to an order."
        onClose={() => {
          setAddonOpen(false);
          setEditingAddon(null);
        }}
      >
        <form onSubmit={handleSaveAddon} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Name *</label>
            <input
              required
              placeholder="e.g. Extra Cheese"
              value={addonName}
              onChange={(e) => setAddonName(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.12] px-3 outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Price (PKR) *</label>
            <input
              type="number"
              min="0"
              step="1"
              required
              value={addonPrice}
              onChange={(e) => setAddonPrice(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.12] px-3 tabular-nums outline-none focus:border-brand"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Description (optional)</label>
            <input
              placeholder="e.g. Single cheddar slice"
              value={addonDesc}
              onChange={(e) => setAddonDesc(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.12] px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setAddonOpen(false);
                setEditingAddon(null);
              }}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-60"
            >
              {submitting ? "Saving..." : editingAddon ? "Save changes" : "Add extra"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Deal Modal */}
      <Modal
        open={dealOpen}
        title="Create Deal / Combo"
        subtitle="Bundle multiple dishes at a special price — shows automatically under Deals on New Order."
        onClose={() => setDealOpen(false)}
      >
        <form onSubmit={handleCreateDeal} className="space-y-3 text-[13px]">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">Deal name *</label>
              <input
                required
                value={dealName}
                onChange={(e) => setDealName(e.target.value)}
                placeholder="e.g. Family Pizza Deal"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Deal price (PKR) *</label>
              <input
                type="number"
                min="0"
                required
                value={dealPrice}
                onChange={(e) => setDealPrice(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Short description</label>
            <input
              value={dealDesc}
              onChange={(e) => setDealDesc(e.target.value)}
              placeholder="e.g. 2 Burgers + Fries + 1.5L Drink"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
            />
          </div>
          <div className="space-y-2 rounded-xl border border-black/[0.08] bg-background p-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-foreground">Bundled items</span>
              <button
                type="button"
                onClick={() =>
                  items[0] &&
                  setDealLines((prev) => [...prev, { menu_item_id: items[0].id, quantity: 1 }])
                }
                className="text-[12px] font-medium text-brand hover:underline"
              >
                + Add dish
              </button>
            </div>
            {dealLines.length === 0 ? (
              <p className="text-[12px] text-ink-muted">Tap “+ Add dish” to pick items in this combo.</p>
            ) : (
              dealLines.map((line, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={line.menu_item_id}
                    onChange={(e) =>
                      setDealLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, menu_item_id: e.target.value } : l))
                      )
                    }
                    className="h-9 min-w-0 flex-1 rounded-lg border border-black/[0.1] bg-white px-2 text-[12px]"
                  >
                    {items.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({formatPKR(m.base_price)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    value={line.quantity}
                    onChange={(e) =>
                      setDealLines((prev) =>
                        prev.map((l, i) =>
                          i === idx ? { ...l, quantity: Math.max(1, Number(e.target.value)) } : l
                        )
                      )
                    }
                    className="h-9 w-16 rounded-lg border border-black/[0.1] bg-white px-2 text-center text-[12px] tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setDealLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDealOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save deal"}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={addOpen}
        title="Add menu item"
        onClose={() => {
          setAddOpen(false);
          setAddingCategory(false);
          setNewCategoryName("");
        }}
      >
        <form onSubmit={handleCreate} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Item name *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="block font-medium">Category</label>
                <button
                  type="button"
                  onClick={() => {
                    setAddingCategory((prev) => !prev);
                    setNewCategoryName("");
                  }}
                  className="text-[12px] font-medium text-brand hover:underline"
                >
                  {addingCategory ? "Use existing" : "+ New category"}
                </button>
              </div>
              {addingCategory ? (
                <div className="flex items-center gap-1.5">
                  <input
                    autoFocus
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="e.g. Shakes & Mojitos"
                    className="h-10 min-w-0 flex-1 rounded-lg border border-brand/50 px-3 outline-none focus:border-brand"
                  />
                  <button
                    type="button"
                    disabled={creatingCategory || !newCategoryName.trim()}
                    onClick={() => void handleCreateCategory()}
                    className="h-10 shrink-0 rounded-lg bg-foreground px-3 text-[12px] font-medium text-white hover:bg-navy disabled:opacity-50"
                  >
                    {creatingCategory ? "..." : "Add"}
                  </button>
                </div>
              ) : (
                <select
                  value={categoryId}
                  onChange={(e) => {
                    if (e.target.value === "__new__") {
                      setAddingCategory(true);
                      setNewCategoryName("");
                    } else {
                      setCategoryId(e.target.value);
                    }
                  }}
                  className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value="__new__">+ Add new category...</option>
                </select>
              )}
            </div>
            <div>
              <label className="mb-1 block font-medium">Selling price (PKR)</label>
              <input
                type="number"
                min="0"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3 tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Description (optional)</label>
            <textarea
              rows={2}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className="w-full rounded-lg border border-black/[0.1] px-3 py-2 outline-none focus:border-brand"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save item"}
            </button>
          </div>
        </form>
      </Modal>

      <ImageLightbox
        open={Boolean(lightboxItem)}
        src={lightboxItem?.src || null}
        alt={lightboxItem?.item.name || "Menu item photo"}
        onClose={() => setLightboxItem(null)}
        onSaveRotation={
          lightboxItem
            ? async (blob) => {
                const file = new File(
                  [blob],
                  `${lightboxItem.item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`,
                  { type: "image/jpeg" }
                );
                await handleUploadPhoto(lightboxItem.item, file);
              }
            : undefined
        }
      />
    </AppShell>
  );
}
