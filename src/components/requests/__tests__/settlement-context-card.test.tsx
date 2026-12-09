import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SettlementContextCard } from "../settlement-context-card";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type RequestStatus,
  type SettlementContextResponse,
} from "@/types/requests";

function makeContext(
  status: RequestStatus,
  dueDate: SettlementContextResponse["due_date"],
): SettlementContextResponse {
  return {
    settlement: {
      id: "request-1",
      request_code: "REXAN-1",
      sequential_number: null,
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status,
      requested_amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      concept: "Rendición",
      related_request_id: "advance-1",
    },
    original_advance: {
      id: "advance-1",
      request_code: "ANT-2026-001",
      sequential_number: null,
      requested_amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      concept: "Anticipo",
      requester_id: "user-1",
      beneficiary_name: null,
      budget_planning_line_id: null,
      scheduled_rendition_at: "2026-11-30",
      paid_at: null,
      disbursed_at: null,
      amount_disbursed: null,
    },
    original_advance_documents: [],
    payment: null,
    due_date: dueDate,
    rexan: null,
    settlement_documents: [],
  };
}

const overdue = {
  scheduled_rendition_at: "2026-11-30",
  due_date: null,
  days_until_due: null,
  is_overdue: true,
  days_overdue: 8,
};

describe("SettlementContextCard", () => {
  it.each([REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED])(
    "avisa que la rendición está fuera de plazo mientras se prepara (%s)",
    (status) => {
      render(<SettlementContextCard context={makeContext(status, overdue)} />);

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Rendición fuera de plazo");
      expect(alert).toHaveTextContent("La fecha límite fue el 30 nov. 2026: 8 días de atraso. Preséntala lo antes posible.");
    },
  );

  it("usa el singular con un día de atraso", () => {
    render(<SettlementContextCard context={makeContext(REQUEST_STATUS.DRAFT, { ...overdue, days_overdue: 1 })} />);

    expect(screen.getByRole("alert")).toHaveTextContent("1 día de atraso.");
  });

  it.each([
    ["presentada", REQUEST_STATUS.SUBMITTED, overdue],
    ["dentro de plazo", REQUEST_STATUS.DRAFT, { ...overdue, is_overdue: false, days_overdue: 0 }],
    ["sin plazo", REQUEST_STATUS.DRAFT, null],
  ] as const)("no avisa cuando la rendición está %s", (_label, status, dueDate) => {
    render(<SettlementContextCard context={makeContext(status, dueDate)} />);

    expect(screen.queryByText("Rendición fuera de plazo")).not.toBeInTheDocument();
    expect(screen.getByText("Fecha límite de rendición")).toBeInTheDocument();
  });
});
