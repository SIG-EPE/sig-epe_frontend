import { describe, expect, it } from "vitest";
import { currentPaidPrincipal } from "@/lib/global-refund";
import { isRenditionCollectionReady } from "@/lib/rendition-resource-availability";
import { emptyRefund, refundSource } from "@/test-utils/global-refund";

describe("rendition display availability", () => {
  it("idle/disabled and failed collections are not confirmed empty; successful empty GET is ready immediately", () => {
    expect(isRenditionCollectionReady({ hasFetched: false, isLoading: false, error: null })).toBe(false);
    expect(isRenditionCollectionReady({ hasFetched: true, error: new Error("offline") })).toBe(false);
    expect(isRenditionCollectionReady({ hasFetched: true, isRefreshing: true, error: null })).toBe(false);
    expect(isRenditionCollectionReady({ hasFetched: true, isLoading: false, error: null })).toBe(true);
  });

  it("sums exact native cents, not historic PEN valuation", () => {
    const sources = ["100.01", "199.99"].map((amount, index) => ({ ...refundSource(String(index)),
      currency: "USD", original_amount: amount, original_amount_pen: "999.00" }));
    expect(currentPaidPrincipal({ ...emptyRefund(), currency: "USD", sources }, "USD")).toBe("300.00");
    expect(currentPaidPrincipal({ ...emptyRefund(), currency: "USD", sources }, "PEN")).toBeNull();
  });

  it("does not turn absent, duplicate, incoherent, stale plan or incomplete sources into paid principal", () => {
    const current = emptyRefund();
    expect(currentPaidPrincipal(null, "PEN")).toBeNull();
    for (const patch of [
      { sources: [] }, { sources: [current.sources[0], current.sources[0]] },
      { sources: [{ ...current.sources[0], original_amount: "" }] },
      { accepted_rows_coherent: false }, { source_fingerprint: null },
      { reconciliation_required: true }, { status: "UNKNOWN" },
      { captured_plan_fingerprint: "d".repeat(64) },
    ]) expect(currentPaidPrincipal({ ...current, ...patch }, "PEN")).toBeNull();
  });
});
