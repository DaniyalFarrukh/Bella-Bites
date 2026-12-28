"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, Copy, Plus, Search, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { ItemThumbnail } from "@/components/ui/ItemThumbnail";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { calculateGrossProfit, calculateRecipeCost, formatPKR } from "@/lib/domain/calculations";
import { areUnitsCompatible, getCompatibleUnits } from "@/lib/domain/units";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Ingredient, MenuItem, UnitCode } from "@/types/database";

interface RecipeLine {
  id: string;
  quantity: number;
  unit_code: UnitCode;
  ingredient_id: string;
  ingredients?: {
    name: string;
    category?: string | null;
    image_url?: string | null;
    base_unit_code: UnitCode;
    cost_per_base_unit: number;
    current_quantity: number;
  } | null;
}

interface RecipeRow {
  id: string;
  name: string;
  menu_item_id: string;
  variant_id: string | null;
  recipe_ingredients?: RecipeLine[];
}

type DishFilter = "needs" | "ready" | "all";

function defaultQtyForUnit(unit: UnitCode): number {
  if (unit === "pcs" || unit === "slice" || unit === "pack") return 1;
  if (unit === "kg" || unit === "l") return 0.1;
  return 30;
}

function RecipesContent() {
  const searchParams = useSearchParams();
  const presetMenuItemId = searchParams.get("menuItemId") || "";
  const { isConfigured } = getSupabaseEnv();

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Left dish picker
  const [dishSearch, setDishSearch] = useState("");
  const [dishFilter, setDishFilter] = useState<DishFilter>("all");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [selectedVariantId, setSelectedVariantId] = useState<string>("");

  // Right ingredient picker
  const [ingSearch, setIngSearch] = useState("");
  const [showDrinksAndNonFood, setShowDrinksAndNonFood] = useState(false);
  const [copySourceId, setCopySourceId] = useState("");
  const [draftQtyByLine, setDraftQtyByLine] = useState<Record<string, string>>({});

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2500);
  }, []);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [mRes, rRes, iRes] = await Promise.all([
        supabase
          .from("menu_items")
          .select("*, menu_categories(name), menu_variants(*)")
          .eq("is_active", true)
          .order("name"),
        supabase
          .from("recipes")
          .select(
            "id, name, menu_item_id, variant_id, recipe_ingredients(id, quantity, unit_code, ingredient_id, ingredients(name, category, image_url, base_unit_code, cost_per_base_unit, current_quantity))"
          )
          .order("name"),
        supabase.from("ingredients").select("*").eq("is_active", true).order("name"),
      ]);
      if (mRes.error) throw mRes.error;
      if (rRes.error) throw rRes.error;
      if (iRes.error) throw iRes.error;

      const items = (mRes.data || []) as MenuItem[];
      setMenuItems(items);
      setRecipes((rRes.data || []) as unknown as RecipeRow[]);
      setIngredients((iRes.data || []) as Ingredient[]);

      setSelectedItemId((prev) => {
        if (prev && items.some((i) => i.id === prev)) return prev;
        if (presetMenuItemId && items.some((i) => i.id === presetMenuItemId)) {
          return presetMenuItemId;
        }
        return items[0]?.id || "";
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load recipes.");
    } finally {
      setLoading(false);
    }
  }, [isConfigured, presetMenuItemId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["recipes", "recipe_ingredients", "ingredients", "menu_items"], loadData, {
    enabled: isConfigured,
  });

  // Sync draft inline quantities whenever recipes refresh
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const r of recipes) {
      for (const l of r.recipe_ingredients || []) {
        next[l.id] = String(Number(l.quantity));
      }
    }
    setDraftQtyByLine(next);
  }, [recipes]);

  // Helper: count linked ingredients per menu item (max across base/variants)
  const linkedCountByItem = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of recipes) {
      const c = (r.recipe_ingredients || []).filter((l) => l.ingredients).length;
      map[r.menu_item_id] = Math.max(map[r.menu_item_id] || 0, c);
    }
    return map;
  }, [recipes]);

  const counts = useMemo(() => {
    const ready = menuItems.filter((m) => (linkedCountByItem[m.id] || 0) > 0).length;
    return {
      all: menuItems.length,
      ready,
      needs: menuItems.length - ready,
    };
  }, [menuItems, linkedCountByItem]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return menuItems.filter((m) => {
      const hasLines = (linkedCountByItem[m.id] || 0) > 0;
      if (dishFilter === "needs" && hasLines) return false;
      if (dishFilter === "ready" && !hasLines) return false;
      if (q) {
        const cat =
          (m as unknown as { menu_categories?: { name?: string } | null }).menu_categories?.name ||
          "";
        if (!m.name.toLowerCase().includes(q) && !cat.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [menuItems, linkedCountByItem, dishFilter, dishSearch]);

  const selectedItem = menuItems.find((m) => m.id === selectedItemId) || null;
  const selectedItemCategory =
    (selectedItem as unknown as { menu_categories?: { name?: string } | null })?.menu_categories
      ?.name || "";

  // Drinks are only allowed by default for beverage items or combos/deals/meals with drinks.
  const isDrinkOrComboDish = useMemo(() => {
    if (!selectedItem) return false;
    const text = `${selectedItem.name} ${selectedItemCategory}`.toLowerCase();
    return /\b(drink|drinks|beverage|cola|pepsi|7up|sprite|fanta|margarita|juice|shake|smoothie|coffee|tea|combo|deal|meal|box)\b/.test(
      text
    );
  }, [selectedItem, selectedItemCategory]);

  // Reset the manual override when switching dishes so food items stay protected.
  useEffect(() => {
    setShowDrinksAndNonFood(false);
  }, [selectedItemId]);

  const selectedVariants = useMemo(
    () =>
      [...(selectedItem?.menu_variants || [])].sort(
        (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)
      ),
    [selectedItem]
  );

  // Pick the active recipe row matching (selectedItemId, selectedVariantId || null)
  const activeRecipe = useMemo(() => {
    if (!selectedItemId) return null;
    return (
      recipes.find(
        (r) =>
          r.menu_item_id === selectedItemId &&
          (r.variant_id || "") === (selectedVariantId || "")
      ) || null
    );
  }, [recipes, selectedItemId, selectedVariantId]);

  const activeLines = useMemo(
    () => (activeRecipe?.recipe_ingredients || []).filter((l) => l.ingredients),
    [activeRecipe]
  );

  const activeIngredientIds = useMemo(
    () => new Set(activeLines.map((l) => l.ingredient_id)),
    [activeLines]
  );

  // Ingredients matching search box (hides ones already added, beverages on regular food, and cleaning items)
  const matchingIngredients = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    return ingredients
      .filter((i) => {
        if (activeIngredientIds.has(i.id)) return false;
        const cat = (i.category || "").toLowerCase();
        const isCleaning = cat.includes("cleaning") || cat.includes("hygiene");
        const isDrink = cat.includes("drink") || cat.includes("beverage");
        if (!showDrinksAndNonFood) {
          if (isCleaning) return false;
          if (isDrink && !isDrinkOrComboDish) return false;
        }
        if (!q) return true;
        return (
          i.name.toLowerCase().includes(q) ||
          cat.includes(q)
        );
      })
      .slice(0, q ? 30 : 21);
  }, [ingredients, activeIngredientIds, ingSearch, showDrinksAndNonFood, isDrinkOrComboDish]);

  // Recipes that have 1+ ingredients (for quick "Copy from...")
  const copyableRecipes = useMemo(
    () =>
      recipes.filter(
        (r) =>
          r.id !== activeRecipe?.id &&
          (r.recipe_ingredients || []).filter((l) => l.ingredients).length > 0
      ),
    [recipes, activeRecipe]
  );

  const ensureRecipeId = async (): Promise<string> => {
    if (activeRecipe) return activeRecipe.id;
    if (!selectedItem) throw new Error("Select a dish first.");
    const variantObj = selectedVariants.find((v) => v.id === selectedVariantId);
    const name = variantObj
      ? `${selectedItem.name} (${variantObj.name})`
      : `${selectedItem.name} Recipe`;

    const supabase = createClient();
    const { data, error: err } = await supabase
      .from("recipes")
      .insert({
        menu_item_id: selectedItem.id,
        variant_id: selectedVariantId || null,
        name,
        yield_quantity: 1,
      })
      .select("id")
      .single();
    if (err) throw err;
    return data.id;
  };

  const handleQuickAdd = async (ing: Ingredient) => {
    if (!selectedItem) return;
    setBusy(true);
    setError(null);
    try {
      const recipeId = await ensureRecipeId();
      const qty = defaultQtyForUnit(ing.base_unit_code);
      const supabase = createClient();
      const { error: err } = await supabase.from("recipe_ingredients").insert({
        recipe_id: recipeId,
        ingredient_id: ing.id,
        quantity: qty,
        unit_code: ing.base_unit_code,
      });
      if (err) throw err;
      flashToast(`Added ${ing.name} (${qty} ${ing.base_unit_code})`);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add ingredient.");
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateLine = async (line: RecipeLine, newQty: number, newUnit?: UnitCode) => {
    if (!Number.isFinite(newQty) || newQty <= 0) return;
    const targetUnit = newUnit || line.unit_code;
    if (line.ingredients && !areUnitsCompatible(targetUnit, line.ingredients.base_unit_code)) {
      setError(`Unit "${targetUnit}" is not compatible with ${line.ingredients.name}.`);
      return;
    }
    setError(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("recipe_ingredients")
        .update({ quantity: newQty, unit_code: targetUnit })
        .eq("id", line.id);
      if (err) throw err;
      flashToast(`Saved ${line.ingredients?.name || "ingredient"}`);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update quantity.");
    }
  };

  const handleRemoveLine = async (line: RecipeLine) => {
    setError(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from("recipe_ingredients").delete().eq("id", line.id);
      if (err) throw err;
      flashToast(`Removed ${line.ingredients?.name || "ingredient"}`);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove ingredient.");
    }
  };

  const handleCopyFrom = async () => {
    if (!copySourceId || !selectedItem) return;
    const source = recipes.find((r) => r.id === copySourceId);
    const sourceLines = (source?.recipe_ingredients || []).filter((l) => l.ingredients);
    if (sourceLines.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const recipeId = await ensureRecipeId();
      const toInsert = sourceLines
        .filter((l) => !activeIngredientIds.has(l.ingredient_id))
        .map((l) => ({
          recipe_id: recipeId,
          ingredient_id: l.ingredient_id,
          quantity: Number(l.quantity),
          unit_code: l.unit_code,
        }));
      if (toInsert.length === 0) {
        flashToast("All ingredients from that recipe are already here.");
        setCopySourceId("");
        return;
      }
      const supabase = createClient();
      const { error: err } = await supabase.from("recipe_ingredients").insert(toInsert);
      if (err) throw err;
      setCopySourceId("");
      flashToast(`Copied ${toInsert.length} ingredient${toInsert.length === 1 ? "" : "s"}`);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not copy recipe.");
    } finally {
      setBusy(false);
    }
  };

  const sellingPrice = useMemo(() => {
    if (!selectedItem) return 0;
    const v = selectedVariants.find((x) => x.id === selectedVariantId);
    return Number(v?.price ?? selectedItem.base_price ?? 0);
  }, [selectedItem, selectedVariants, selectedVariantId]);

  const estCost = useMemo(
    () =>
      calculateRecipeCost(
        activeLines
          .filter((l) => areUnitsCompatible(l.unit_code, l.ingredients!.base_unit_code))
          .map((l) => ({
            quantity: Number(l.quantity),
            unitCode: l.unit_code,
            ingredientBaseUnit: l.ingredients!.base_unit_code,
            costPerBaseUnit: Number(l.ingredients!.cost_per_base_unit),
          }))
      ),
    [activeLines]
  );

  const { profit, marginPercent } = calculateGrossProfit(sellingPrice, estCost);

  return (
    <AppShell title="Recipes">
      {!isConfigured && <SetupBanner />}
      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}
      {toast && (
        <div role="status" className="fixed inset-x-3 bottom-[calc(var(--bb-mobile-nav-height)+0.75rem)] z-50 inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2.5 text-[13px] font-medium text-white shadow-lg sm:right-[max(1rem,var(--bb-safe-right))] sm:left-auto sm:max-w-sm xl:bottom-5">
          <Check className="h-4 w-4 shrink-0 text-emerald-400" />
          {toast}
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading dishes and ingredients..." />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[310px_minmax(0,1fr)]">
          {/* LEFT: Calm searchable dish list */}
          <aside className="flex flex-col rounded-2xl border border-black/[0.08] bg-white lg:sticky lg:top-20 lg:h-[calc(100dvh-120px)]">
            <div className="space-y-2.5 border-b border-black/[0.06] p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <input
                  value={dishSearch}
                  onChange={(e) => setDishSearch(e.target.value)}
                  placeholder="Find a dish..."
                  className="h-10 w-full rounded-xl border border-black/[0.08] bg-background pl-9 pr-3 text-[14px] text-foreground outline-none placeholder:text-ink-muted focus:border-brand focus:bg-white"
                />
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-background p-1 text-[12px] font-medium">
                {(
                  [
                    { key: "all", label: `All ${counts.all}` },
                    { key: "needs", label: `Empty ${counts.needs}` },
                    { key: "ready", label: `Done ${counts.ready}` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setDishFilter(t.key)}
                    className={`h-8 rounded-lg transition-colors ${
                      dishFilter === t.key
                        ? "bg-white font-semibold text-foreground shadow-xs"
                        : "text-ink-secondary hover:text-foreground"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[340px] flex-1 divide-y divide-black/[0.05] overflow-y-auto lg:max-h-none">
              {filteredDishes.length === 0 ? (
                <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
                  No dishes match.
                </p>
              ) : (
                filteredDishes.map((item) => {
                  const count = linkedCountByItem[item.id] || 0;
                  const active = item.id === selectedItemId;
                  const catName =
                    (item as unknown as { menu_categories?: { name?: string } | null })
                      .menu_categories?.name || "";
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSelectedItemId(item.id);
                        setSelectedVariantId("");
                      }}
                      className={`flex min-h-[54px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors ${
                        active
                          ? "bg-brand-soft text-foreground"
                          : "bg-white text-foreground hover:bg-background"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ItemThumbnail
                          name={item.name}
                          category={catName}
                          imageUrl={item.image_url}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div
                            className={`truncate text-[14px] ${
                              active ? "font-semibold text-brand" : "font-medium"
                            }`}
                          >
                            {item.name}
                          </div>
                          {catName && (
                            <div className="truncate text-[12px] text-ink-muted">{catName}</div>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums ${
                          count > 0
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-background text-ink-muted"
                        }`}
                      >
                        {count > 0 ? `${count} ing.` : "Empty"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT: One calm dish editor */}
          <section className="rounded-2xl border border-black/[0.08] bg-white p-5 sm:p-6">
            {!selectedItem ? (
              <p className="py-12 text-center text-[14px] text-ink-muted">
                Pick a dish on the left to link its ingredients.
              </p>
            ) : (
              <div className="space-y-6">
                {/* Dish Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.06] pb-4">
                  <div className="flex items-center gap-3.5">
                    <ItemThumbnail
                      name={selectedItem.name}
                      category={selectedItemCategory}
                      imageUrl={selectedItem.image_url}
                      size="lg"
                    />
                    <div>
                      <h2 className="text-[22px] font-semibold leading-tight text-foreground">
                        {selectedItem.name}
                      </h2>
                      <p className="mt-1 text-[13px] text-ink-muted">
                        Selling price:{" "}
                        <span className="font-semibold text-foreground">
                          {formatPKR(sellingPrice)}
                        </span>
                      </p>
                    </div>
                  </div>

                  {activeLines.length > 0 && (
                    <div className="rounded-xl bg-background px-4 py-2 text-right text-[13px]">
                      <div className="text-ink-secondary">
                        Cost <span className="font-semibold text-foreground">{formatPKR(estCost)}</span>
                      </div>
                      <div className="font-semibold text-emerald-700">
                        Profit {formatPKR(profit)} ({marginPercent}%)
                      </div>
                    </div>
                  )}
                </div>

                {/* Size / variant tabs (only if dish has sizes) */}
                {selectedVariants.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedVariantId("")}
                      className={`h-9 rounded-lg px-3.5 text-[13px] font-medium transition-colors ${
                        selectedVariantId === ""
                          ? "bg-foreground text-white"
                          : "bg-background text-ink-secondary hover:text-foreground"
                      }`}
                    >
                      All sizes
                    </button>
                    {selectedVariants.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setSelectedVariantId(v.id)}
                        className={`h-9 rounded-lg px-3.5 text-[13px] font-medium transition-colors ${
                          selectedVariantId === v.id
                            ? "bg-foreground text-white"
                            : "bg-background text-ink-secondary hover:text-foreground"
                        }`}
                      >
                        {v.name} · {formatPKR(v.price)}
                      </button>
                    ))}
                  </div>
                )}

                {/* Linked ingredients (editable inline) */}
                <div>
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[14px] font-semibold text-foreground">
                      Ingredients used ({activeLines.length})
                    </h3>

                    {copyableRecipes.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <select
                          value={copySourceId}
                          onChange={(e) => setCopySourceId(e.target.value)}
                          aria-label="Copy ingredients from another recipe"
                          className="h-8 rounded-lg border border-black/[0.1] bg-white px-2.5 text-[12px] text-ink-secondary"
                        >
                          <option value="">Copy from another dish...</option>
                          {copyableRecipes.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                        {copySourceId && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleCopyFrom}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-foreground px-2.5 text-[12px] font-medium text-white hover:bg-navy disabled:opacity-50"
                          >
                            <Copy className="h-3 w-3" /> Copy
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {activeLines.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-black/[0.14] bg-[#FBFBF9] px-4 py-6 text-center text-[14px] text-ink-muted">
                      No ingredients yet. Tap any ingredient below to add it instantly.
                    </div>
                  ) : (
                    <div className="divide-y divide-black/[0.06] rounded-xl border border-black/[0.08]">
                      {activeLines.map((line) => {
                        const ing = line.ingredients!;
                        const units = getCompatibleUnits(ing.base_unit_code);
                        const draftVal = draftQtyByLine[line.id] ?? String(Number(line.quantity));

                        return (
                          <div
                            key={line.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <ItemThumbnail
                                name={ing.name}
                                category={ing.category}
                                imageUrl={ing.image_url}
                                size="sm"
                              />
                              <div className="truncate text-[14px] font-medium text-foreground">
                                {ing.name}
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                aria-label={`Quantity for ${ing.name}`}
                                value={draftVal}
                                onChange={(e) =>
                                  setDraftQtyByLine((prev) => ({
                                    ...prev,
                                    [line.id]: e.target.value,
                                  }))
                                }
                                onBlur={() => {
                                  const num = Number(draftVal);
                                  if (num > 0 && num !== Number(line.quantity)) {
                                    handleUpdateLine(line, num);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                className="h-9 w-20 rounded-lg border border-black/[0.12] px-2.5 text-right text-[14px] font-semibold tabular-nums text-foreground outline-none focus:border-brand"
                              />

                              <select
                                value={line.unit_code}
                                aria-label={`Unit for ${ing.name}`}
                                onChange={(e) =>
                                  handleUpdateLine(
                                    line,
                                    Number(draftVal) > 0 ? Number(draftVal) : Number(line.quantity),
                                    e.target.value as UnitCode
                                  )
                                }
                                className="h-9 rounded-lg border border-black/[0.12] bg-white px-2 text-[13px] text-ink-secondary"
                              >
                                {units.map((u) => (
                                  <option key={u.code} value={u.code}>
                                    {u.code}
                                  </option>
                                ))}
                              </select>

                              <button
                                type="button"
                                onClick={() => handleRemoveLine(line)}
                                aria-label={`Remove ${ing.name}`}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-rose-50 hover:text-rose-700"
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={1.7} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Tap-to-add ingredient picker */}
                <div className="border-t border-black/[0.06] pt-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-foreground">
                        Tap an ingredient to add
                      </h3>
                      {!isDrinkOrComboDish && !showDrinksAndNonFood && (
                        <p className="text-[12px] text-ink-muted">
                          Drinks &amp; cleaning items are hidden for regular food dishes.
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDrinksAndNonFood((prev) => !prev)}
                      className="rounded-lg border border-black/[0.1] bg-white px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-background hover:text-foreground"
                    >
                      {showDrinksAndNonFood ? "Hide drinks & non-food" : "Show drinks & non-food"}
                    </button>
                  </div>

                  <div className="relative mb-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    <input
                      value={ingSearch}
                      onChange={(e) => setIngSearch(e.target.value)}
                      placeholder="Search e.g. bun, mayo, sauce, cheese, chicken..."
                      className="h-11 w-full rounded-xl border border-black/[0.1] bg-background pl-9 pr-3 text-[14px] text-foreground outline-none placeholder:text-ink-muted focus:border-brand focus:bg-white"
                    />
                  </div>

                  {matchingIngredients.length === 0 ? (
                    <p className="py-4 text-center text-[13px] text-ink-muted">
                      No matching ingredient left to add.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {matchingIngredients.map((ing) => (
                        <button
                          key={ing.id}
                          type="button"
                          disabled={busy}
                          onClick={() => handleQuickAdd(ing)}
                          className="flex min-h-[48px] items-center justify-between gap-2 rounded-xl border border-black/[0.08] bg-white px-3.5 py-2 text-left transition-colors hover:border-brand/40 hover:bg-brand-soft disabled:opacity-50"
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
                              <div className="truncate text-[11px] text-ink-muted">
                                {ing.category} · {ing.base_unit_code}
                              </div>
                            </div>
                          </div>
                          <Plus className="h-4 w-4 shrink-0 text-brand" strokeWidth={2} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </AppShell>
  );
}

export default function RecipesPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <RecipesContent />
    </Suspense>
  );
}
