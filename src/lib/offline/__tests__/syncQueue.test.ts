import { describe, expect, it } from "vitest";
import { isNetworkError } from "../syncQueue";

describe("Offline Sync Queue Helpers", () => {
  it("detects common browser and fetch network errors", () => {
    expect(isNetworkError(new Error("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new Error("NetworkError when attempting to fetch resource."))).toBe(true);
    expect(isNetworkError(new Error("Load failed"))).toBe(true);
    expect(isNetworkError(new Error("Request timeout"))).toBe(true);
  });

  it("does not misclassify validation or database errors as network outages", () => {
    expect(isNetworkError(new Error("duplicate key value violates unique constraint"))).toBe(false);
    expect(isNetworkError(new Error("Only managers and admins can verify payments"))).toBe(false);
  });
});
