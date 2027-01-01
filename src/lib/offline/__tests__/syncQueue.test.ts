import { describe, expect, it, vi, afterEach } from "vitest";
import { enqueueOfflineOrder, isNetworkError, type OfflineOrderPayload } from "../syncQueue";

const samplePayload: OfflineOrderPayload = {
  clientOrderId: "11111111-1111-4111-8111-111111111111",
  orderNumber: "TA-123456",
  invoiceNumber: "INV-2027-123456",
  orderType: "takeaway",
  orderSource: "walk_in",
  paymentMethod: "cash",
  isDigitalPayment: false,
  txRef: null,
  tableId: null,
  customerName: "Walk-in",
  customerPhone: null,
  deliveryAddress: null,
  deliveryInstructions: null,
  specialInstructions: null,
  subtotal: 500,
  discountAmount: 0,
  taxRatePercent: 0,
  taxAmount: 0,
  deliveryFee: 0,
  totalAmount: 500,
  confirmedAt: "2027-01-01T12:00:00.000Z",
  items: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Offline Sync Queue Helpers", () => {
  it("detects common browser and fetch network errors", () => {
    expect(isNetworkError(new Error("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new Error("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isNetworkError(new Error("Load failed"))).toBe(true);
    expect(isNetworkError(new Error("Request timeout"))).toBe(true);
  });

  it("does not misclassify validation or database errors as network outages", () => {
    expect(isNetworkError(new Error("duplicate key value violates unique constraint"))).toBe(false);
    expect(isNetworkError(new Error("Only admins can verify payments"))).toBe(false);
  });

  it("returns ok:false when browser localStorage throws quota/blocked error", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => "[]",
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
      dispatchEvent: () => true,
    });
    const result = enqueueOfflineOrder(samplePayload);
    expect(result.ok).toBe(false);
  });

  it("persists payload with stable clientOrderId when storage succeeds", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
      },
      dispatchEvent: () => true,
    });
    const result = enqueueOfflineOrder(samplePayload);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry.payload.clientOrderId).toBe(samplePayload.clientOrderId);
    }
  });
});
