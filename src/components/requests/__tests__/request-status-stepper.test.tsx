import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RequestStatusStepper } from "@/components/requests/request-status-stepper";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestStatus,
  type RequestStatusHistoryItem,
} from "@/types/requests";

function makeSubmittedRequest(): PaymentRequest {
  return {
    id: "request-submitted",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.ADVANCE,
    status: REQUEST_STATUS.SUBMITTED,
    fiscal_year: 2026,
    requested_amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Solicitud de prueba",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budget_month: 1,
    organizational_unit_id: null,
    scheduled_rendition_at: null,
    related_request_id: null,
    supplier_ruc: null,
    supplier_name: null,
    document_type: null,
    has_associated_contract: false,
    beneficiary_name: null,
    beneficiary_document_type: null,
    beneficiary_document_number: null,
    bank_code: null,
    bank_name: null,
    account_type: null,
    bank_account: null,
    bank_cci: null,
    submitted_at: "2026-08-28T10:00:00.000Z",
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-08-28T09:00:00.000Z",
    updated_at: "2026-08-28T10:00:00.000Z",
  };
}

describe("RequestStatusStepper", () => {
  it("presenta SUBMITTED con el vocabulario de detalle, no como un estado IN_REVIEW", () => {
    render(<RequestStatusStepper request={makeSubmittedRequest()} />);

    expect(screen.getByText("Enviada a revisión")).toBeInTheDocument();
    expect(screen.queryByText("En revisión")).not.toBeInTheDocument();
  });

  describe("observed and resubmitted request", () => {
    const stepLabels = /^(Borrador|Enviada a revisión|Observada|Corrección enviada|Aprobada · pendiente de pago|Pagada|Rechazada)$/;
    const entry = (id: string, from: RequestStatus | null, to: RequestStatus, created_at: string): RequestStatusHistoryItem => ({
      id, payment_request_id: "request-submitted", from_status: from, to_status: to, created_at,
      reason: null, comment: null, actor_id: null, actor_role: null,
    });
    const smoke = [
      entry("e1", null, REQUEST_STATUS.DRAFT, "2026-11-10T06:04:00Z"),
      entry("e2", REQUEST_STATUS.DRAFT, REQUEST_STATUS.SUBMITTED, "2026-11-10T06:08:00Z"),
      entry("e3", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.OBSERVED, "2026-11-10T06:12:00Z"),
      entry("e4", REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED, "2026-11-10T06:14:00Z"),
    ];
    const renderedSteps = () => screen.getAllByText(stepLabels).map((node) => node.textContent);

    it("lists the correction step as current right after the observation", () => {
      render(<RequestStatusStepper request={{ ...makeSubmittedRequest(), statusHistory: smoke }} />);

      expect(renderedSteps()).toEqual(["Borrador", "Enviada a revisión", "Observada", "Corrección enviada", "Aprobada · pendiente de pago", "Pagada"]);
      expect(within(screen.getByText("Estado actual").parentElement!).getByText("Corrección enviada")).toBeInTheDocument();
      expect(screen.getByText("Observación atendida")).toBeInTheDocument();
    });

    it("keeps the correction step completed after approval", () => {
      const history = [...smoke, entry("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, "2026-11-10T06:20:00Z")];
      render(<RequestStatusStepper request={{ ...makeSubmittedRequest(), status: REQUEST_STATUS.APPROVED, statusHistory: history }} />);

      expect(renderedSteps()).toEqual(["Borrador", "Enviada a revisión", "Observada", "Corrección enviada", "Aprobada · pendiente de pago", "Pagada"]);
      expect(within(screen.getByText("Estado actual").parentElement!).getByText("Aprobada · pendiente de pago")).toBeInTheDocument();
      expect(screen.getAllByText("Completado")).toHaveLength(3);
    });

    it("keeps Observada current and without a correction step before the resubmission", () => {
      render(<RequestStatusStepper request={{ ...makeSubmittedRequest(), status: REQUEST_STATUS.OBSERVED, statusHistory: smoke.slice(0, 3) }} />);

      expect(renderedSteps()).toEqual(["Borrador", "Enviada a revisión", "Observada", "Aprobada · pendiente de pago", "Pagada"]);
      expect(within(screen.getByText("Estado actual").parentElement!).getByText("Observada")).toBeInTheDocument();
    });

    it("does not add a correction step to a request that was never observed", () => {
      render(<RequestStatusStepper request={{ ...makeSubmittedRequest(), statusHistory: smoke.slice(0, 2) }} />);

      expect(renderedSteps()).toEqual(["Borrador", "Enviada a revisión", "Aprobada · pendiente de pago", "Pagada"]);
    });

    it("keeps a rejected request without observation or correction steps", () => {
      const history = [...smoke, entry("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.REJECTED, "2026-11-10T06:20:00Z")];
      render(<RequestStatusStepper request={{ ...makeSubmittedRequest(), status: REQUEST_STATUS.REJECTED, statusHistory: history }} />);

      expect(renderedSteps()).toEqual(["Borrador", "Enviada a revisión", "Rechazada"]);
    });

    it("shows a single observation and correction after two cycles", () => {
      const history = [
        ...smoke,
        entry("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.OBSERVED, "2026-11-10T06:20:00Z"),
        entry("e6", REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED, "2026-11-10T06:25:00Z"),
      ];
      render(<RequestStatusStepper request={{ ...makeSubmittedRequest(), statusHistory: history }} />);

      expect(renderedSteps()).toEqual(["Borrador", "Enviada a revisión", "Observada", "Corrección enviada", "Aprobada · pendiente de pago", "Pagada"]);
    });
  });
});
