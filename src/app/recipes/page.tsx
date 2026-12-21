"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { calculateGrossProfit, calculateRecipeCost, formatPKR } from "@/lib/domain/calculations";
import { ALL_UNIT_OPTIONS } from "@/lib/domain/units";
import type { Ingredient, UnitCode } from "@/types/database";

interface RecipeRow {
  id: string;
  name: string;
  menu_item_id: string;
  menu_items?: { name: string; base_price: number } | null;
  menu_variants?: { name: string; price: number } | null;
  recipe_ingredients?: Array<{
    id: string;
    quantity: number;
    unit_code: UnitCode;
    ingredient_id: string;
    ingredients?: { name: string; base_unit_code: UnitCode; cost_per_base_unit: number } | null;
  }>;
}

export default function RecipesPage() {
  const { isConfigured } = getSupabaseEnv();
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const [selectedRecipeId, setSelectedRecipeId] = useState("");
  const [ingId, setIngId] = useState("");
  const [qty, setQty] = useState("100");
  const [unitCode, setUnitCode] = useState<UnitCode>("g");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [rRes, iRes] = await Promise.all([
        supabase
          .from("recipes")
          .select("*, menu_items(name, base_price), menu_variants(name, price), recipe_ingredients(*, ingredients(name, base_unit_code, cost_per_base_unit))")
          .order("name"),
        supabase.from("ingredients").select("*").eq("is_active", true).order("name"),
      ]);
      if (rRes.error) throw rRes.error;
      setRecipes((rRes.data || []) as RecipeRow[]);
      setIngredients((iRes.data || []) as Ingredient[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load recipes");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddIngredientLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecipeId || !ingId) return;
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase.from("recipe_ingredients").insert({
        recipe_id: selectedRecipeId,
        ingredient_id: ingId,
        quantity: Number(qty),
        unit_code: unitCode,
      });
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add ingredient to recipe");
    }
  };

  const removeLine = async (lineId: string) => {
    if (!window.confirm("Remove this ingredient from the recipe?")) return;
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase.from("recipe_ingredients").delete().eq("id", lineId);
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to remove ingredient");
    }
  };

  return (
    <AppShell
      title="Recipe Builder & Item Costing"
      subtitle="Map exact ingredient quantities to menu items and track estimated gross profit"
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      <form onSubmit={handleAddIngredientLine} className="mb-6 grid grid-cols-1 gap-3 rounded-2xl border border-black/[0.08] bg-white p-4 text-xs md:grid-cols-5">
        <select required value={selectedRecipeId} onChange={(e) => setSelectedRecipeId(e.target.value)} className="rounded-xl border border-black/[0.08] px-3 py-2">
          <option value="">Select recipe...</option>
          {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <select required value={ingId} onChange={(e) => { setIngId(e.target.value); const f = ingredients.find((i) => i.id === e.target.value); if (f) setUnitCode(f.base_unit_code); }} className="rounded-xl border border-black/[0.08] px-3 py-2">
          <option value="">Select ingredient...</option>
          {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.base_unit_code})</option>)}
        </select>
        <input type="number" step="0.01" min="0.01" required value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty" className="rounded-xl border border-black/[0.08] px-3 py-2" />
        <select value={unitCode} onChange={(e) => setUnitCode(e.target.value as UnitCode)} className="rounded-xl border border-black/[0.08] px-3 py-2">
          {ALL_UNIT_OPTIONS.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}
        </select>
        <button type="submit" className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#C9331A] px-3 py-2 font-semibold text-white">
          <Plus className="h-3.5 w-3.5" /> Add Ingredient
        </button>
      </form>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {recipes.map((recipe) => {
            const sellingPrice = Number(recipe.menu_variants?.price ?? recipe.menu_items?.base_price ?? 0);
            const lines = (recipe.recipe_ingredients || []).filter((l) => l.ingredients);
            const estCost = calculateRecipeCost(
              lines.map((l) => ({
                quantity: Number(l.quantity),
                unitCode: l.unit_code,
                ingredientBaseUnit: l.ingredients!.base_unit_code,
                costPerBaseUnit: Number(l.ingredients!.cost_per_base_unit),
              }))
            );
            const { profit, marginPercent } = calculateGrossProfit(sellingPrice, estCost);

            return (
              <div key={recipe.id} className="rounded-2xl border border-black/[0.08] bg-white p-5">
                <div className="flex items-start justify-between gap-2 border-b border-[#F1F0EC] pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#181817]">{recipe.name}</h3>
                    <p className="text-xs text-[#84817B]">
                      Selling Price: <strong>{formatPKR(sellingPrice)}</strong>
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-semibold text-[#84817B]">Est. Cost: {formatPKR(estCost)}</div>
                    <div className="font-semibold text-emerald-700">
                      Profit: {formatPKR(profit)} ({marginPercent}%)
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5 text-xs">
                  {lines.length === 0 ? (
                    <p className="text-[#84817B]">No ingredients linked yet.</p>
                  ) : (
                    lines.map((l) => (
                      <div key={l.id} className="flex items-center justify-between rounded-lg bg-[#F7F7F5] px-3 py-1.5">
                        <span className="font-medium text-[#181817]">{l.ingredients?.name}</span>
                        <div className="flex items-center gap-3">
                          <span className="font-semibold text-[#C9331A]">{Number(l.quantity)} {l.unit_code}</span>
                          <button type="button" onClick={() => removeLine(l.id)} className="text-rose-600 hover:text-rose-800">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
