"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Beef,
  CakeSlice,
  ChevronDown,
  ChevronRight,
  CupSoda,
  Flame,
  ImagePlus,
  Milk,
  Package,
  Plus,
  Trash2,
  Utensils,
  Wheat,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { INVENTORY_TABS, SectionTabs } from "@/components/SectionTabs";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { ItemThumbnail, resolveItemPhoto } from "@/components/ui/ItemThumbnail";
import { ImageLightbox } from "@/components/ui/ImageLightbox";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import {
  ALL_UNIT_OPTIONS,
  areUnitsCompatible,
  convertQuantity,
  getCompatibleUnits,
} from "@/lib/domain/units";
import { getKarachiDateKey } from "@/lib/domain/workflows";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Ingredient, Supplier, UnitCode } from "@/types/database";

function formatSingleUnit(qty: number, baseUnit: UnitCode): string {
  const n = Number(qty || 0);
  if (baseUnit === "g" && Math.abs(n) >= 1000) {
    return `${Number((n / 1000).toFixed(2))} kg`;
  }
  if (baseUnit === "ml" && Math.abs(n) >= 1000) {
    return `${Number((n / 1000).toFixed(2))} L`;
  }
  return `${Number(n.toFixed(2)).toLocaleString("en-PK")} ${baseUnit}`;
}

interface CategoryTheme {
  icon: typeof Package;
  cardBorder: string;
  headerBg: string;
  iconBg: string;
  dot: string;
}

function getCategoryTheme(categoryName: string): CategoryTheme {
  const c = categoryName.toLowerCase();
  if (c.includes("bakery") || c.includes("bun") || c.includes("bread")) {
    return {
      icon: Wheat,
      cardBorder: "border-l-amber-500",
      headerBg: "bg-amber-50/75 hover:bg-amber-100/60",
      iconBg: "bg-amber-100 text-amber-800",
      dot: "bg-amber-500",
    };
  }
  if (c.includes("dairy") || c.includes("cheese") || c.includes("milk") || c.includes("cream")) {
    return {
      icon: Milk,
      cardBorder: "border-l-sky-500",
      headerBg: "bg-sky-50/70 hover:bg-sky-100/60",
      iconBg: "bg-sky-100 text-sky-800",
      dot: "bg-sky-500",
    };
  }
  if (c.includes("dessert") || c.includes("sweet") || c.includes("cake") || c.includes("brownie")) {
    return {
      icon: CakeSlice,
      cardBorder: "border-l-violet-500",
      headerBg: "bg-violet-50/70 hover:bg-violet-100/60",
      iconBg: "bg-violet-100 text-violet-800",
      dot: "bg-violet-500",
    };
  }
  if (c.includes("meat") || c.includes("poultry") || c.includes("chicken") || c.includes("beef")) {
    return {
      icon: Beef,
      cardBorder: "border-l-orange-500",
      headerBg: "bg-orange-50/70 hover:bg-orange-100/60",
      iconBg: "bg-orange-100 text-orange-800",
      dot: "bg-orange-500",
    };
  }
  if (c.includes("drink") || c.includes("beverage") || c.includes("cola")) {
    return {
      icon: CupSoda,
      cardBorder: "border-l-teal-500",
      headerBg: "bg-teal-50/70 hover:bg-teal-100/60",
      iconBg: "bg-teal-100 text-teal-800",
      dot: "bg-teal-500",
    };
  }
  if (c.includes("sauce") || c.includes("spice") || c.includes("condiment")) {
    return {
      icon: Flame,
      cardBorder: "border-l-yellow-500",
      headerBg: "bg-yellow-50/70 hover:bg-yellow-100/60",
      iconBg: "bg-yellow-100 text-yellow-800",
      dot: "bg-yellow-500",
    };
  }
  if (c.includes("pasta") || c.includes("grain") || c.includes("dry") || c.includes("fries")) {
    return {
      icon: Utensils,
      cardBorder: "border-l-indigo-500",
      headerBg: "bg-indigo-50/70 hover:bg-indigo-100/60",
      iconBg: "bg-indigo-100 text-indigo-800",
      dot: "bg-indigo-500",
    };
  }
  return {
    icon: Package,
    cardBorder: "border-l-stone-400",
    headerBg: "bg-stone-100/75 hover:bg-stone-200/60",
    iconBg: "bg-stone-200/80 text-stone-700",
    dot: "bg-stone-400",
  };
}

const ROW_GRID =
  "grid grid-cols-[minmax(0,1.5fr)_84px_84px_64px] items-center gap-2 sm:grid-cols-[minmax(0,1.8fr)_120px_120px_90px] sm:gap-4";

export default function InventoryPage() {
  const { isConfigured } = getSupabaseEnv();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxIng, setLightboxIng] = useState<{ ing: Ingredient; src: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Quick inline "Add stock" state inside Ingredient Details modal
  const [quickQty, setQuickQty] = useState("");
  const [quickUnit, setQuickUnit] = useState<UnitCode>("pcs");
  const [quickCost, setQuickCost] = useState("0");
  const [quickBusy, setQuickBusy] = useState(false);

  const [filterLow, setFilterLow] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedIngredient, setSelectedIngredient] = useState<Ingredient | null>(null);
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});

  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Meat & Poultry");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [baseUnit, setBaseUnit] = useState<UnitCode>("g");
  const [purchaseUnit, setPurchaseUnit] = useState<UnitCode>("kg");
  const [purchaseCost, setPurchaseCost] = useState("0");
  const [initialQty, setInitialQty] = useState("0");
  const [minStock, setMinStock] = useState("1000");
  const [supplierId, setSupplierId] = useState("");
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierPhone, setNewSupplierPhone] = useState("");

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
      setError(e instanceof Error ? e.message : "Could not load inventory. Try again.");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("filter") === "low") {
      setFilterLow(true);
    }
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["ingredients"], loadData, { enabled: isConfigured });

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setError(null);
      setNotice(null);

      const finalCategory =
        category === "__new__" ? newCategoryName.trim() : category.trim();
      if (!finalCategory) {
        setError("Enter a name for the new category.");
        return;
      }

      const supabase = createClient();
      let finalSupplierId: string | null = supplierId || null;

      if (supplierId === "__new__") {
        if (!newSupplierName.trim() || !newSupplierPhone.trim()) {
          setError("Enter both supplier name and phone number.");
          return;
        }
        const { data: createdSupplier, error: supErr } = await supabase
          .from("suppliers")
          .insert({
            name: newSupplierName.trim(),
            phone: newSupplierPhone.trim(),
          })
          .select("id")
          .single();
        if (supErr) throw supErr;
        finalSupplierId = createdSupplier.id;
      }

      const safePurchaseUnit = areUnitsCompatible(purchaseUnit, baseUnit)
        ? purchaseUnit
        : baseUnit;
      const qtyBase = convertQuantity(Number(initialQty || 0), safePurchaseUnit, baseUnit);
      const unitFactor = convertQuantity(1, safePurchaseUnit, baseUnit);
      const costPerBase = unitFactor > 0 ? Number(purchaseCost || 0) / unitFactor : 0;

      const { error: err } = await supabase.from("ingredients").insert({
        name: name.trim(),
        category: finalCategory,
        base_unit_code: baseUnit,
        purchase_unit_code: safePurchaseUnit,
        current_quantity: qtyBase,
        cost_per_base_unit: costPerBase,
        last_purchase_cost: Number(purchaseCost || 0),
        minimum_stock_level: Number(minStock || 0),
        supplier_id: finalSupplierId,
      });
      if (err) throw err;

      setAddOpen(false);
      setName("");
      setCategory(finalCategory);
      setNewCategoryName("");
      setSupplierId("");
      setNewSupplierName("");
      setNewSupplierPhone("");
      setNotice(`Added "${name.trim()}" to ${finalCategory}.`);
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add ingredient. Try again.");
    }
  };

  const isLowStock = (ing: Ingredient) =>
    Number(ing.current_quantity) <= Number(ing.minimum_stock_level);

  const lowStockCount = ingredients.filter(isLowStock).length;

  // All distinct categories from existing data (alphabetical)
  const allCategories = useMemo(() => {
    const set = new Set<string>();
    for (const ing of ingredients) {
      set.add(ing.category?.trim() || "Other");
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [ingredients]);

  // Apply search, Low stock, and category chip filters together
  const displayed = ingredients
    .filter((ing) => {
      const catName = ing.category?.trim() || "Other";
      if (selectedCategory !== "all" && catName !== selectedCategory) return false;
      if (filterLow && !isLowStock(ing)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        if (!ing.name.toLowerCase().includes(q) && !catName.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      const aLow = isLowStock(a) ? 0 : 1;
      const bLow = isLowStock(b) ? 0 : 1;
      if (aLow !== bLow) return aLow - bLow;
      return a.name.localeCompare(b.name);
    });

  // Group into category cards: low-stock categories first, then alphabetically
  const groupedCategories = Array.from(
    displayed.reduce((map, ing) => {
      const cat = ing.category?.trim() || "Other";
      const list = map.get(cat) || [];
      list.push(ing);
      map.set(cat, list);
      return map;
    }, new Map<string, Ingredient[]>())
  )
    .map(([categoryName, items]) => ({
      categoryName,
      items,
      lowCount: items.filter(isLowStock).length,
    }))
    .sort((a, b) => {
      if (a.lowCount > 0 && b.lowCount === 0) return -1;
      if (a.lowCount === 0 && b.lowCount > 0) return 1;
      return a.categoryName.localeCompare(b.categoryName);
    });

  const handleUploadIngredientPhoto = async (ing: Ingredient, file: File) => {
    setUploadingPhoto(true);
    setError(null);
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error("Image must be 5 MB or smaller.");
      }
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const filePath = `ingredients/${ing.id}-${Date.now()}.${ext}`;
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from("menu-images")
        .upload(filePath, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from("menu-images").getPublicUrl(filePath);
      const { error: dbErr } = await supabase
        .from("ingredients")
        .update({ image_url: pub.publicUrl })
        .eq("id", ing.id);
      if (dbErr) throw dbErr;
      if (ing.image_url) {
        const marker = "/menu-images/";
        const idx = ing.image_url.indexOf(marker);
        if (idx !== -1) {
          const oldPath = decodeURIComponent(ing.image_url.slice(idx + marker.length).split("?")[0]);
          if (oldPath && oldPath !== filePath) {
            await supabase.storage.from("menu-images").remove([oldPath]);
          }
        }
      }
      setSelectedIngredient({ ...ing, image_url: pub.publicUrl });
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload photo.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemoveIngredientPhoto = async (ing: Ingredient) => {
    if (!ing.image_url) return;
    if (!window.confirm(`Remove photo for "${ing.name}"?`)) return;
    setUploadingPhoto(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: dbErr } = await supabase
        .from("ingredients")
        .update({ image_url: null })
        .eq("id", ing.id);
      if (dbErr) throw dbErr;
      const marker = "/menu-images/";
      const idx = ing.image_url.indexOf(marker);
      if (idx !== -1) {
        const oldPath = decodeURIComponent(ing.image_url.slice(idx + marker.length).split("?")[0]);
        if (oldPath) {
          await supabase.storage.from("menu-images").remove([oldPath]);
        }
      }
      setSelectedIngredient({ ...ing, image_url: null });
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove photo.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const openIngredientDetails = (ing: Ingredient) => {
    setSelectedIngredient(ing);
    setQuickQty("");
    const safeUnit = areUnitsCompatible(ing.purchase_unit_code, ing.base_unit_code)
      ? ing.purchase_unit_code
      : ing.base_unit_code;
    setQuickUnit(safeUnit);
    setQuickCost(String(ing.last_purchase_cost || 0));
  };

  const handleQuickAddStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIngredient) return;
    const qtyNum = Number(quickQty);
    const costNum = Math.max(0, Number(quickCost || 0));
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError("Enter a stock quantity greater than 0.");
      return;
    }
    setQuickBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const totalCost = Math.round(qtyNum * costNum * 100) / 100;
      const poNumber = `PO-${Date.now().toString().slice(-6)}`;
      const baseAdded = convertQuantity(qtyNum, quickUnit, selectedIngredient.base_unit_code);

      const { data: purchase, error: pErr } = await supabase
        .from("purchases")
        .insert({
          purchase_number: poNumber,
          supplier_id: selectedIngredient.supplier_id || null,
          status: "draft",
          purchase_date: getKarachiDateKey(),
          total_amount: totalCost,
          notes: "Quick stock add from Inventory",
          created_by: user?.id || null,
        })
        .select("id")
        .single();
      if (pErr) throw pErr;

      const { error: itemErr } = await supabase.from("purchase_items").insert({
        purchase_id: purchase.id,
        ingredient_id: selectedIngredient.id,
        ordered_quantity: qtyNum,
        received_quantity: 0,
        unit_code: quickUnit,
        unit_cost: costNum,
        total_cost: totalCost,
      });
      if (itemErr) throw itemErr;

      const { error: rpcErr } = await supabase.rpc("receive_purchase", {
        p_purchase_id: purchase.id,
        p_notes: "Quick stock add from Inventory",
      });
      if (rpcErr) throw rpcErr;

      setNotice(
        `Added ${qtyNum} ${quickUnit} to ${selectedIngredient.name} (+${baseAdded.toLocaleString("en-PK")} ${selectedIngredient.base_unit_code}).`
      );
      setQuickQty("");
      setSelectedIngredient({
        ...selectedIngredient,
        current_quantity: Number(selectedIngredient.current_quantity) + baseAdded,
        last_purchase_cost: costNum > 0 ? costNum : selectedIngredient.last_purchase_cost,
      });
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add stock.");
    } finally {
      setQuickBusy(false);
    }
  };

  const isCategoryOpen = (categoryName: string, lowCount: number) => {
    if (search.trim() || filterLow || selectedCategory !== "all") return true;
    if (openCategories[categoryName] !== undefined) return openCategories[categoryName];
    return lowCount > 0;
  };

  const toggleCategory = (categoryName: string, currentlyOpen: boolean) => {
    setOpenCategories((prev) => ({ ...prev, [categoryName]: !currentlyOpen }));
  };

  const anyOpen = groupedCategories.some((g) => isCategoryOpen(g.categoryName, g.lowCount));

  const handleToggleAll = () => {
    const nextState: Record<string, boolean> = {};
    for (const g of groupedCategories) {
      nextState[g.categoryName] = !anyOpen;
    }
    setOpenCategories(nextState);
  };

  return (
    <AppShell
      title="Inventory"
      actions={
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-[13px] font-medium text-white hover:bg-brand-hover"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} /> Add ingredient
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={INVENTORY_TABS} />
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

      {/* Search + Collapse all / Expand all */}
      <div className="mb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search ingredient or category"
          className="h-9 w-full rounded-lg border border-black/[0.08] bg-white px-3 text-[13px] text-foreground outline-none placeholder:text-ink-muted focus:border-brand sm:max-w-xs"
        />

        {groupedCategories.length > 0 && (
          <button
            type="button"
            onClick={handleToggleAll}
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-ink-secondary hover:bg-subtle hover:text-foreground"
          >
            {anyOpen ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {/* Filter chips: All, Low stock, and dynamic category chips */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setFilterLow(false);
            setSelectedCategory("all");
          }}
          className={`inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition-colors ${
            !filterLow && selectedCategory === "all"
              ? "bg-foreground text-white"
              : "text-ink-secondary hover:bg-subtle"
          }`}
        >
          All ({ingredients.length})
        </button>

        <button
          type="button"
          onClick={() => setFilterLow((prev) => !prev)}
          className={`inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition-colors ${
            filterLow
              ? "bg-brand text-white"
              : lowStockCount > 0
              ? "bg-rose-50 text-rose-700 hover:bg-rose-100"
              : "text-ink-secondary hover:bg-subtle"
          }`}
        >
          Low stock ({lowStockCount})
        </button>

        {allCategories.length > 0 && (
          <span className="mx-1 h-4 w-px bg-black/[0.1]" aria-hidden="true" />
        )}

        {allCategories.map((cat) => {
          const active = selectedCategory === cat;
          const theme = getCategoryTheme(cat);
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(active ? "all" : cat)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-foreground text-white"
                  : "text-ink-secondary hover:bg-subtle"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${active ? "bg-white/80" : theme.dot}`}
              />
              {cat}
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingState label="Loading inventory..." />
      ) : groupedCategories.length === 0 ? (
        <EmptyState
          title="No ingredients match"
          description="Try clearing your search or switching category and Low stock filters."
          action={
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterLow(false);
                setSelectedCategory("all");
              }}
              className="inline-flex h-9 items-center rounded-lg border border-black/[0.1] bg-white px-4 text-[13px] font-medium text-foreground"
            >
              Reset filters
            </button>
          }
        />
      ) : (
        <div>
          {/* Sticky column labels shown ONCE at top, aligned with every card */}
          <div
            className={`${ROW_GRID} sticky top-16 z-20 mb-2 border-b border-black/[0.08] bg-background/95 px-4 py-2 text-[12px] font-medium text-ink-muted backdrop-blur`}
          >
            <div>Ingredient</div>
            <div>In stock</div>
            <div>Minimum</div>
            <div className="text-right">Status</div>
          </div>

          {/* Separate white card per category with 24px gap */}
          <div className="space-y-6">
            {groupedCategories.map(({ categoryName, items, lowCount }) => {
              const open = isCategoryOpen(categoryName, lowCount);
              const theme = getCategoryTheme(categoryName);
              const Icon = theme.icon;

              return (
                <section
                  key={categoryName}
                  className={`overflow-hidden rounded-xl border border-black/[0.08] border-l-[3px] bg-white shadow-xs ${theme.cardBorder}`}
                >
                  {/* Distinct softly tinted category header with icon badge */}
                  <button
                    type="button"
                    onClick={() => toggleCategory(categoryName, open)}
                    aria-expanded={open}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${theme.headerBg} ${
                      open ? "border-b border-black/[0.08]" : ""
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      {open ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
                      )}
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${theme.iconBg}`}
                      >
                        <Icon className="h-4 w-4" strokeWidth={1.8} />
                      </span>
                      <div className="flex min-w-0 items-baseline gap-2.5">
                        <h2 className="truncate text-[18px] font-semibold leading-tight text-foreground">
                          {categoryName}
                        </h2>
                        <span className="shrink-0 text-[13px] font-normal text-ink-muted">
                          {items.length} item{items.length === 1 ? "" : "s"}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {lowCount > 0 && (
                        <span className="inline-flex items-center rounded-full bg-rose-100 px-2.5 py-0.5 text-[12px] font-semibold text-rose-800">
                          {lowCount} low
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Indented 48px ingredient rows with thin dividers */}
                  {open && (
                    <div className="divide-y divide-black/[0.06]">
                      {items.map((ing) => {
                        const isLow = isLowStock(ing);
                        return (
                          <button
                            key={ing.id}
                            type="button"
                            onClick={() => openIngredientDetails(ing)}
                            className={`${ROW_GRID} min-h-[52px] w-full px-4 py-1.5 text-left text-[13px] transition-colors hover:bg-background`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5 pl-4 font-normal text-foreground sm:pl-6">
                              <ItemThumbnail
                                name={ing.name}
                                category={ing.category}
                                imageUrl={ing.image_url}
                                size="sm"
                              />
                              <span className="truncate font-medium">{ing.name}</span>
                            </div>
                            <div
                              className={`tabular-nums ${
                                isLow
                                  ? "font-medium text-rose-700"
                                  : "font-normal text-foreground"
                              }`}
                            >
                              {formatSingleUnit(ing.current_quantity, ing.base_unit_code)}
                            </div>
                            <div className="font-normal tabular-nums text-ink-muted">
                              {formatSingleUnit(ing.minimum_stock_level, ing.base_unit_code)}
                            </div>
                            <div className="text-right">
                              {isLow && (
                                <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-[12px] font-medium text-rose-700">
                                  Low
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* Ingredient Details Modal */}
      <Modal
        open={Boolean(selectedIngredient)}
        title={selectedIngredient?.name || "Ingredient"}
        onClose={() => setSelectedIngredient(null)}
      >
        {selectedIngredient && (
          <div className="space-y-3 text-[13px]">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-background p-3">
              <div className="flex items-center gap-3">
                {(() => {
                  const resolved = resolveItemPhoto(
                    selectedIngredient.name,
                    selectedIngredient.category,
                    selectedIngredient.image_url
                  );
                  if (resolved) {
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxIng({ ing: selectedIngredient, src: resolved })
                        }
                        title="Open & rotate photo"
                        className="shrink-0 rounded-xl transition-[box-shadow,opacity] duration-150 hover:opacity-90 hover:ring-2 hover:ring-brand/30"
                      >
                        <ItemThumbnail
                          name={selectedIngredient.name}
                          category={selectedIngredient.category}
                          imageUrl={selectedIngredient.image_url}
                          size="lg"
                        />
                      </button>
                    );
                  }
                  return (
                    <ItemThumbnail
                      name={selectedIngredient.name}
                      category={selectedIngredient.category}
                      imageUrl={selectedIngredient.image_url}
                      size="lg"
                    />
                  );
                })()}
                <div className="text-[12px] text-ink-secondary">
                  {selectedIngredient.image_url ? "Tap photo to view or rotate" : "Default icon shown"}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <label
                  className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12px] font-medium text-foreground hover:bg-subtle ${
                    uploadingPhoto ? "pointer-events-none opacity-50" : ""
                  }`}
                >
                  <ImagePlus className="h-3.5 w-3.5 text-ink-secondary" />
                  {selectedIngredient.image_url ? "Change" : "Add photo"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    capture="environment"
                    className="hidden"
                    disabled={uploadingPhoto}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadIngredientPhoto(selectedIngredient, f);
                      e.target.value = "";
                    }}
                  />
                </label>
                {selectedIngredient.image_url && (
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => handleRemoveIngredientPhoto(selectedIngredient)}
                    aria-label="Remove photo"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 border-b border-black/[0.08] pb-3">
              <div>
                <div className="text-[12px] text-ink-muted">In stock (exact)</div>
                <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                  {Number(selectedIngredient.current_quantity).toLocaleString("en-PK")}{" "}
                  {selectedIngredient.base_unit_code}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-ink-muted">Minimum level</div>
                <div className="mt-0.5 font-medium tabular-nums text-foreground">
                  {Number(selectedIngredient.minimum_stock_level).toLocaleString("en-PK")}{" "}
                  {selectedIngredient.base_unit_code}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-ink-muted">Category</div>
                <div className="mt-0.5 font-medium text-foreground">
                  {selectedIngredient.category}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-ink-muted">Supplier</div>
                <div className="mt-0.5 font-medium text-foreground">
                  {selectedIngredient.suppliers?.name || "—"}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-ink-muted">Last purchase cost</div>
                <div className="mt-0.5 font-medium tabular-nums text-foreground">
                  {formatPKR(selectedIngredient.last_purchase_cost)} /{" "}
                  {selectedIngredient.purchase_unit_code}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-ink-muted">Item code</div>
                <div className="mt-0.5 font-mono text-[12px] text-ink-secondary">
                  {selectedIngredient.sku || "—"}
                </div>
              </div>
            </div>
            <form
              onSubmit={handleQuickAddStock}
              className="space-y-2.5 rounded-xl border border-black/[0.08] bg-background p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-foreground">
                  Add stock right here
                </div>
                <Link
                  href={`/inventory/receiving?ingredientId=${selectedIngredient.id}`}
                  onClick={() => setSelectedIngredient(null)}
                  className="text-[12px] font-medium text-ink-secondary hover:text-brand hover:underline"
                >
                  Full form
                </Link>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Quantity
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={quickQty}
                    onChange={(e) => setQuickQty(e.target.value)}
                    placeholder="e.g. 5"
                    className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[13px] tabular-nums outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Unit
                  </label>
                  <select
                    value={quickUnit}
                    onChange={(e) => setQuickUnit(e.target.value as UnitCode)}
                    className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2 text-[13px]"
                  >
                    {getCompatibleUnits(selectedIngredient.base_unit_code).map((u) => (
                      <option key={u.code} value={u.code}>
                        {u.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Cost / {quickUnit}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={quickCost}
                    onChange={(e) => setQuickCost(e.target.value)}
                    className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-2.5 text-[13px] tabular-nums outline-none focus:border-brand"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSelectedIngredient(null)}
                  className="h-9 rounded-lg border border-black/[0.1] bg-white px-4 font-medium"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={quickBusy}
                  className="inline-flex h-9 items-center rounded-lg bg-brand px-4 font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
                >
                  {quickBusy ? "Adding..." : "+ Add to stock"}
                </button>
              </div>
            </form>
          </div>
        )}
      </Modal>

      {/* Add Ingredient Modal */}
      <Modal open={addOpen} title="Add ingredient" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAddIngredient} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Ingredient name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Chicken Fillet"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-brand"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-medium">Category</label>
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  if (e.target.value !== "__new__") setNewCategoryName("");
                }}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
              >
                {allCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value="__new__">+ Add new category...</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Supplier</label>
              <select
                value={supplierId}
                onChange={(e) => {
                  setSupplierId(e.target.value);
                  if (e.target.value !== "__new__") {
                    setNewSupplierName("");
                    setNewSupplierPhone("");
                  }
                }}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3 outline-none focus:border-brand"
              >
                <option value="">None</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value="__new__">+ Add new supplier...</option>
              </select>
            </div>
          </div>

          {category === "__new__" && (
            <div className="rounded-lg border border-black/[0.08] bg-background p-2.5">
              <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                New category name
              </label>
              <input
                required
                autoFocus
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="e.g. Seafood, Frozen Items"
                className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] outline-none focus:border-brand"
              />
            </div>
          )}

          {supplierId === "__new__" && (
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-black/[0.08] bg-background p-2.5">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                  New supplier name
                </label>
                <input
                  required
                  value={newSupplierName}
                  onChange={(e) => setNewSupplierName(e.target.value)}
                  placeholder="e.g. Mansehra Farms"
                  className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] outline-none focus:border-brand"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-ink-secondary">
                  Phone number
                </label>
                <input
                  required
                  value={newSupplierPhone}
                  onChange={(e) => setNewSupplierPhone(e.target.value)}
                  placeholder="03xx-xxxxxxx"
                  className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] outline-none focus:border-brand"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-medium">Storage unit</label>
              <select
                value={baseUnit}
                onChange={(e) => {
                  const nextBase = e.target.value as UnitCode;
                  setBaseUnit(nextBase);
                  if (!areUnitsCompatible(purchaseUnit, nextBase)) {
                    setPurchaseUnit(nextBase);
                  }
                }}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3"
              >
                {ALL_UNIT_OPTIONS.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Purchase unit</label>
              <select
                value={areUnitsCompatible(purchaseUnit, baseUnit) ? purchaseUnit : baseUnit}
                onChange={(e) => setPurchaseUnit(e.target.value as UnitCode)}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3"
              >
                {getCompatibleUnits(baseUnit).map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-medium">Opening ({purchaseUnit})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={initialQty}
                onChange={(e) => setInitialQty(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Cost / {purchaseUnit}</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={purchaseCost}
                onChange={(e) => setPurchaseCost(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Min ({baseUnit})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={minStock}
                onChange={(e) => setMinStock(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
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
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover"
            >
              Save ingredient
            </button>
          </div>
        </form>
      </Modal>

      <ImageLightbox
        open={Boolean(lightboxIng)}
        src={lightboxIng?.src || null}
        alt={lightboxIng?.ing.name || "Ingredient photo"}
        onClose={() => setLightboxIng(null)}
        onSaveRotation={
          lightboxIng
            ? async (blob) => {
                const file = new File(
                  [blob],
                  `${lightboxIng.ing.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`,
                  { type: "image/jpeg" }
                );
                await handleUploadIngredientPhoto(lightboxIng.ing, file);
              }
            : undefined
        }
      />
    </AppShell>
  );
}
