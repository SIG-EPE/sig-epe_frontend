import { describe, expect, it } from "vitest";

import {
  formatExactMoney,
  getExactPayablePrincipal,
  multiplyMoneyByRateHalfUp,
} from "@/lib/payment-fx";
import { makeDetail } from "@/components/requests/__tests__/fixtures/detail-fixtures";

describe("payment FX exact decimal helpers", () => {
  it.each([
    { request_type: "ADVANCE" as const, currency: "PEN" as const, requested_amount: "120.50", expected: "120.50" },
    { request_type: "SUPPLIER_PAYMENT" as const, currency: "USD" as const, requested_amount: "90071992547409.91", expected: "90071992547409.91" },
    { request_type: "REIMBURSEMENT" as const, currency: "USD" as const, requested_amount: "999.00", original: { amount: "87.65", currency: "USD" as const }, expected: "87.65" },
    { request_type: "ADVANCE_SETTLEMENT" as const, currency: "PEN" as const, requested_amount: "1000.00", rexan_outcome: "EXCESS" as const, rexan_balance_amount: 25.5, expected: "25.50" },
  ])("DETAIL conserva principal exacto de $request_type/$currency", ({ expected, ...fields }) => {
    expect(getExactPayablePrincipal(makeDetail(fields))).toBe(expected);
  });

  it("rounds the PEN preview half-up without JavaScript floating point", () => {
    expect(multiplyMoneyByRateHalfUp("1.00", "3.805")).toBe("3.81");
    expect(multiplyMoneyByRateHalfUp("90071992547409.91", "3.805")).toBe(
      "342723931642894.71",
    );
  });

  it("keeps exact original money strings for display", () => {
    expect(formatExactMoney("1000.50", "USD")).toBe("USD 1,000.50");
    expect(formatExactMoney("90071992547409.91", "PEN")).toBe(
      "PEN 90,071,992,547,409.91",
    );
  });

  it("rejects invalid, zero and over-precision rates", () => {
    expect(() => multiplyMoneyByRateHalfUp("1.00", "0")).toThrow();
    expect(() => multiplyMoneyByRateHalfUp("1.00", "3.1234567890123")).toThrow();
    expect(() => multiplyMoneyByRateHalfUp("1.00", "3e2")).toThrow();
  });
});
