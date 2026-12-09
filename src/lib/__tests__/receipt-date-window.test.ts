import { describe, expect, it } from "vitest";

import {
  RECEIPT_DATE_WINDOW_BADGE_LABEL,
  getReceiptDateWindowMessage,
} from "@/lib/receipt-date-window";
import { REQUEST_RECEIPT_DATE_WINDOW_WARNING_KIND } from "@/types/requests";

describe("receipt date window warning copy", () => {
  it("names the badge neutrally", () => {
    expect(RECEIPT_DATE_WINDOW_BADGE_LABEL).toBe("Fecha fuera de ventana");
  });

  it("explains a receipt issued after the rendition deadline with Lima calendar dates", () => {
    expect(getReceiptDateWindowMessage({
      kind: REQUEST_RECEIPT_DATE_WINDOW_WARNING_KIND.AFTER_DEADLINE,
      issue_date: "2027-01-12",
      bound_date: "2026-12-31",
      window_days: 0,
    })).toBe("La fecha de emisión (12/01/2027) es posterior al plazo de rendición (31/12/2026). GIOF revisará si corresponde.");
  });

  it("explains a receipt issued too long before the advance payment", () => {
    expect(getReceiptDateWindowMessage({
      kind: REQUEST_RECEIPT_DATE_WINDOW_WARNING_KIND.BEFORE_PAYMENT_WINDOW,
      issue_date: "2026-10-01",
      bound_date: "2026-11-15",
      window_days: 15,
    })).toBe("La fecha de emisión (01/10/2026) es anterior en más de 15 días al pago del anticipo (15/11/2026). GIOF revisará si corresponde.");
  });

  it("has no message without a warning or for an unknown kind", () => {
    expect(getReceiptDateWindowMessage(null)).toBeNull();
    expect(getReceiptDateWindowMessage(undefined)).toBeNull();
    expect(getReceiptDateWindowMessage({
      kind: "UNKNOWN" as never, issue_date: "2026-10-01", bound_date: "2026-11-15", window_days: 15,
    })).toBeNull();
  });
});
