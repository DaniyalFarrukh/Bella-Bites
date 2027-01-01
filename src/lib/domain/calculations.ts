import type { PaymentStatus, SettlementStatus, UnitCode } from "@/types/database";
import { convertQuantity } from "./units";

export function formatPKR(amount: number | string | null | undefined): string {
  const value = Number(amount ?? 0);
  const safe = Number.isFinite(value) ? value : 0;
  return `PKR ${safe.toLocaleString("en-PK", {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export interface OrderLineCalcInput {
  unitPrice: number;
  quantity: number;
  addons?: Array<{ unitPrice: number; quantity: number }>;
}

export interface OrderTotalsResult {
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  deliveryFee: number;
  totalAmount: number;
}

export function calculateOrderTotals(params: {
  lines: OrderLineCalcInput[];
  discountAmount?: number;
  taxRatePercent?: number;
  deliveryFee?: number;
}): OrderTotalsResult {
  const subtotal = roundMoney(
    params.lines.reduce((sum, line) => {
      const itemTotal = line.unitPrice * line.quantity;
      const addonsTotal = (line.addons ?? []).reduce(
        (aSum, addon) => aSum + addon.unitPrice * addon.quantity * line.quantity,
        0
      );
      return sum + itemTotal + addonsTotal;
    }, 0)
  );

  const discountAmount = roundMoney(Math.max(0, Math.min(params.discountAmount ?? 0, subtotal)));
  const taxableAmount = roundMoney(Math.max(0, subtotal - discountAmount));
  // Menu prices are tax-inclusive; never add extra GST/tax on top
  const taxAmount = 0;
  const deliveryFee = Math.round(Math.max(0, params.deliveryFee ?? 0));
  const totalAmount = Math.round(taxableAmount + deliveryFee);

  return { subtotal, discountAmount, taxableAmount, taxAmount, deliveryFee, totalAmount };
}

export interface RecipeIngredientCostInput {
  quantity: number;
  unitCode: UnitCode;
  ingredientBaseUnit: UnitCode;
  costPerBaseUnit: number;
}

export function calculateRecipeCost(items: RecipeIngredientCostInput[]): number {
  const total = items.reduce((sum, item) => {
    const baseQty = convertQuantity(item.quantity, item.unitCode, item.ingredientBaseUnit);
    return sum + baseQty * item.costPerBaseUnit;
  }, 0);
  return roundMoney(total);
}

export function calculateGrossProfit(sellingPrice: number, ingredientCost: number) {
  const profit = roundMoney(sellingPrice - ingredientCost);
  const marginPercent = sellingPrice > 0 ? roundMoney((profit / sellingPrice) * 100) : 0;
  return { profit, marginPercent };
}

export function calculatePaymentStatus(params: {
  totalAmount: number;
  verifiedPaidAmount: number;
  pendingPaidAmount: number;
  refundedAmount: number;
}): { status: PaymentStatus; balanceDue: number } {
  const total = roundMoney(Math.max(0, params.totalAmount));
  const verified = roundMoney(Math.max(0, params.verifiedPaidAmount));
  const pending = roundMoney(Math.max(0, params.pendingPaidAmount));
  const refunded = roundMoney(Math.max(0, params.refundedAmount));

  // Matches Postgres recalculate_order_totals: refunds never recreate an unpaid balance due
  if (refunded > 0 && refunded >= verified && verified > 0) {
    return { status: "refunded", balanceDue: 0 };
  }

  let balanceDue = roundMoney(Math.max(0, total - verified));
  if (verified > 0 && balanceDue > 0 && balanceDue < 1) {
    balanceDue = 0;
  }

  if (total > 0 && balanceDue === 0 && verified > 0) {
    return { status: "verified", balanceDue: 0 };
  }
  if (verified > 0 && balanceDue > 0) {
    return { status: "partially_paid", balanceDue };
  }
  if (pending > 0) {
    return { status: "pending_verification", balanceDue };
  }
  return { status: "unpaid", balanceDue };
}

export function evaluateRiderSettlement(params: {
  expectedCash: number;
  reportedCash: number;
  receivedCash: number;
}): { discrepancy: number; status: SettlementStatus; needsReview: boolean } {
  const expected = roundMoney(Math.max(0, params.expectedCash));
  const reported = roundMoney(Math.max(0, params.reportedCash));
  const received = roundMoney(Math.max(0, params.receivedCash));
  const discrepancy = roundMoney(received - expected);

  if (received === 0 && expected > 0) {
    return { discrepancy, status: "pending", needsReview: reported !== expected };
  }
  if (discrepancy < 0 && received < expected) {
    const status: SettlementStatus = reported > received ? "discrepancy" : "partial";
    return { discrepancy, status, needsReview: true };
  }
  if (discrepancy > 0) {
    return { discrepancy, status: "discrepancy", needsReview: true };
  }
  return { discrepancy: 0, status: "settled", needsReview: false };
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
