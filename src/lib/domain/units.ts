import type { UnitCode } from "@/types/database";

export interface UnitDefinition {
  code: UnitCode;
  label: string;
  dimension: "weight" | "volume" | "count";
  baseUnit: UnitCode;
  toBaseFactor: number;
}

export const UNIT_DEFINITIONS: Record<UnitCode, UnitDefinition> = {
  g: { code: "g", label: "Grams (g)", dimension: "weight", baseUnit: "g", toBaseFactor: 1 },
  kg: { code: "kg", label: "Kilograms (kg)", dimension: "weight", baseUnit: "g", toBaseFactor: 1000 },
  ml: { code: "ml", label: "Milliliters (ml)", dimension: "volume", baseUnit: "ml", toBaseFactor: 1 },
  l: { code: "l", label: "Liters (l)", dimension: "volume", baseUnit: "ml", toBaseFactor: 1000 },
  pcs: { code: "pcs", label: "Pieces (pcs)", dimension: "count", baseUnit: "pcs", toBaseFactor: 1 },
  slice: { code: "slice", label: "Slices", dimension: "count", baseUnit: "slice", toBaseFactor: 1 },
  pack: { code: "pack", label: "Packs", dimension: "count", baseUnit: "pack", toBaseFactor: 1 },
};

export const ALL_UNIT_OPTIONS = Object.values(UNIT_DEFINITIONS);

export function areUnitsCompatible(from: UnitCode, to: UnitCode): boolean {
  return UNIT_DEFINITIONS[from].baseUnit === UNIT_DEFINITIONS[to].baseUnit;
}

export function getCompatibleUnits(baseUnit: UnitCode): UnitDefinition[] {
  const targetBase = UNIT_DEFINITIONS[baseUnit].baseUnit;
  return ALL_UNIT_OPTIONS.filter((u) => u.baseUnit === targetBase);
}

/**
 * Automatically converts compatible measurement units (e.g. 10 kg -> 10000 g).
 * Throws if units belong to incompatible dimensions/bases.
 */
export function convertQuantity(
  quantity: number,
  fromUnit: UnitCode,
  toUnit: UnitCode
): number {
  if (!Number.isFinite(quantity)) {
    throw new Error("Quantity must be a finite number");
  }
  if (fromUnit === toUnit) return quantity;

  const from = UNIT_DEFINITIONS[fromUnit];
  const to = UNIT_DEFINITIONS[toUnit];
  if (!from || !to) {
    throw new Error(`Unknown unit conversion: ${fromUnit} -> ${toUnit}`);
  }
  if (from.baseUnit !== to.baseUnit) {
    throw new Error(`Incompatible units: cannot convert ${fromUnit} to ${toUnit}`);
  }

  return (quantity * from.toBaseFactor) / to.toBaseFactor;
}

export function formatQuantity(quantity: number, unit: UnitCode): string {
  const num = Number(quantity || 0);
  if (unit === "g" && Math.abs(num) >= 1000) {
    return `${(num / 1000).toFixed(num % 1000 === 0 ? 0 : 2)} kg (${num.toLocaleString("en-PK")} g)`;
  }
  if (unit === "ml" && Math.abs(num) >= 1000) {
    return `${(num / 1000).toFixed(num % 1000 === 0 ? 0 : 2)} l (${num.toLocaleString("en-PK")} ml)`;
  }
  const formatted = Number.isInteger(num)
    ? num.toLocaleString("en-PK")
    : num.toLocaleString("en-PK", { maximumFractionDigits: 2 });
  return `${formatted} ${unit}`;
}
