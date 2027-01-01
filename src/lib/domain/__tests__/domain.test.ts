import { describe, expect, it } from "vitest";
import { convertQuantity, areUnitsCompatible } from "@/lib/domain/units";
import {
  calculateGrossProfit,
  calculateOrderTotals,
  calculatePaymentStatus,
  calculateRecipeCost,
  evaluateRiderSettlement,
} from "@/lib/domain/calculations";
import {
  buildCsvContent,
  canTransitionOrderStatus,
  generatePaymentReminderMessage,
  getKarachiDateKey,
  hasOverlappingReservation,
} from "@/lib/domain/workflows";
import { getPaymentGatewayAdapter } from "@/lib/payments/gateway";

describe("Bella Bites Unit Conversion Engine", () => {
  it("converts 10 kg chicken to 10,000 grams", () => {
    expect(convertQuantity(10, "kg", "g")).toBe(10000);
  });

  it("converts liters to milliliters and back", () => {
    expect(convertQuantity(2.5, "l", "ml")).toBe(2500);
    expect(convertQuantity(500, "ml", "l")).toBe(0.5);
  });

  it("rejects incompatible units (kg -> pcs)", () => {
    expect(areUnitsCompatible("kg", "pcs")).toBe(false);
    expect(() => convertQuantity(1, "kg", "pcs")).toThrow(/Incompatible units/);
  });
});

describe("Order Totals, Recipe Costing & Gross Profit", () => {
  it("calculates the exact JazzCash delivery scenario totaling PKR 2,400", () => {
    // 2 Chicken Burgers (850 each) + 1 Extra Cheese (190) + 2 Drinks (180 each) + delivery 150 = 2400
    const totals = calculateOrderTotals({
      lines: [
        { unitPrice: 850, quantity: 2 },
        { unitPrice: 190, quantity: 1 },
        { unitPrice: 180, quantity: 2 },
      ],
      taxRatePercent: 0,
      deliveryFee: 150,
    });
    expect(totals.subtotal).toBe(2250);
    expect(totals.totalAmount).toBe(2400);
  });

  it("calculates Chicken Burger recipe cost and gross profit", () => {
    // 150g chicken @ 0.92/g + 1 bun @ 35 + 1 cheese @ 42 + 20g sauce @ 0.65/g
    const cost = calculateRecipeCost([
      { quantity: 150, unitCode: "g", ingredientBaseUnit: "g", costPerBaseUnit: 0.92 },
      { quantity: 1, unitCode: "pcs", ingredientBaseUnit: "pcs", costPerBaseUnit: 35 },
      { quantity: 1, unitCode: "slice", ingredientBaseUnit: "slice", costPerBaseUnit: 42 },
      { quantity: 20, unitCode: "g", ingredientBaseUnit: "g", costPerBaseUnit: 0.65 },
    ]);
    expect(cost).toBe(228);
    const gp = calculateGrossProfit(850, cost);
    expect(gp.profit).toBe(622);
    expect(gp.marginPercent).toBeGreaterThan(70);
  });
});

describe("Order Status Transitions & Reservation Overlap Guard", () => {
  it("enforces valid order workflow transitions", () => {
    expect(canTransitionOrderStatus("confirmed", "preparing")).toBe(true);
    expect(canTransitionOrderStatus("completed", "cancelled")).toBe(false);
    expect(canTransitionOrderStatus("cancelled", "ready")).toBe(false);
  });

  it("prevents overlapping confirmed reservations on the same table", () => {
    const existing = [
      {
        id: "r1",
        tableId: "T5",
        startsAt: "2026-12-21T19:30:00+05:00",
        endsAt: "2026-12-21T21:00:00+05:00",
        status: "confirmed",
      },
    ];
    const conflict = hasOverlappingReservation(
      {
        tableId: "T5",
        startsAt: "2026-12-21T20:00:00+05:00",
        endsAt: "2026-12-21T21:30:00+05:00",
      },
      existing
    );
    expect(conflict).not.toBeNull();

    const noConflictDifferentTime = hasOverlappingReservation(
      {
        tableId: "T5",
        startsAt: "2026-12-21T21:00:00+05:00",
        endsAt: "2026-12-21T22:30:00+05:00",
      },
      existing
    );
    expect(noConflictDifferentTime).toBeNull();
  });
});

describe("Payments, Manual Verification & Rider Settlements", () => {
  it("keeps unverified digital payments separate from verified paid amount", () => {
    const res = calculatePaymentStatus({
      totalAmount: 2400,
      verifiedPaidAmount: 0,
      pendingPaidAmount: 2400,
      refundedAmount: 0,
    });
    expect(res.status).toBe("pending_verification");
    expect(res.balanceDue).toBe(2400);
  });

  it("keeps balanceDue at 0 after full or partial refunds matching DB recalculate_order_totals", () => {
    const partialRefund = calculatePaymentStatus({
      totalAmount: 1000,
      verifiedPaidAmount: 1000,
      pendingPaidAmount: 0,
      refundedAmount: 200,
    });
    expect(partialRefund.status).toBe("verified");
    expect(partialRefund.balanceDue).toBe(0);

    const fullRefund = calculatePaymentStatus({
      totalAmount: 972,
      verifiedPaidAmount: 972,
      pendingPaidAmount: 0,
      refundedAmount: 972,
    });
    expect(fullRefund.status).toBe("refunded");
    expect(fullRefund.balanceDue).toBe(0);
  });

  it("flags partial rider cash settlement and discrepancies for review", () => {
    const partial = evaluateRiderSettlement({
      expectedCash: 2150,
      reportedCash: 2150,
      receivedCash: 1500,
    });
    expect(partial.discrepancy).toBe(-650);
    expect(partial.status).toBe("discrepancy");
    expect(partial.needsReview).toBe(true);

    const exact = evaluateRiderSettlement({
      expectedCash: 2150,
      reportedCash: 2150,
      receivedCash: 2150,
    });
    expect(exact.status).toBe("settled");
    expect(exact.needsReview).toBe(false);
  });

  it("generates the Bella Bites payment reminder template", () => {
    const msg = generatePaymentReminderMessage({
      orderNumber: "BB1024",
      pendingAmount: 2500,
    });
    expect(msg).toContain("Bella Bites");
    expect(msg).toContain("#BB1024");
    expect(msg).toContain("PKR 2,500");
  });

  it("never simulates automatic verification for Easypaisa or JazzCash without credentials", async () => {
    const jc = getPaymentGatewayAdapter("jazzcash");
    expect(jc.isConfigured()).toBe(false);
    const resp = await jc.verifyTransaction({
      provider: "jazzcash",
      transactionReference: "JC-994812034",
      expectedAmountPKR: 2400,
    });
    expect(resp.mode).toBe("manual_required");
    expect(resp.verified).toBe(false);
  });

  it("neutralizes CSV formula injection payloads and formats Asia/Karachi dates", () => {
    const csv = buildCsvContent(
      ["Customer", "Ref"],
      [["=HYPERLINK(\"http://evil.example\")", "+1234"], ["Normal Name", "JC-101"]]
    );
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(csv).toContain("'+1234");
    expect(csv).toContain("Normal Name,JC-101");

    // 2026-12-21T20:00:00Z is 2026-12-22 01:00 AM in Asia/Karachi (UTC+5)
    expect(getKarachiDateKey("2026-12-21T20:00:00Z")).toBe("2026-12-22");
  });
});
