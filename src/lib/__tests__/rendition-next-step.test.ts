import { describe, expect, it } from "vitest";

import { ROLE_CODE } from "@/lib/constants";
import { getAdvanceSettlementCta, getPaymentRequestRenditionStatusLabel, getRenditionNextStepGuidance } from "@/lib/requests";
import { REQUEST_CURRENCY, REQUEST_STATUS, REQUEST_TYPE, type PaymentRequest, type RequestStatus } from "@/types/requests";

type AdvanceInput = Pick<PaymentRequest, "request_type" | "status" | "requester_id" | "advanceSettlements" | "scheduled_rendition_at">;

function paidAdvance(settlementStatus: RequestStatus | null, dueDate = "2099-12-31"): AdvanceInput {
  return {
    request_type: REQUEST_TYPE.ADVANCE, status: REQUEST_STATUS.PAID, requester_id: "user-1", scheduled_rendition_at: dueDate,
    advanceSettlements: settlementStatus ? [{
      id: "settlement-1", request_code: "REXAN-1", sequential_number: null, request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: settlementStatus, requested_amount: 100, currency: REQUEST_CURRENCY.PEN, concept: "Rendición",
      requester_id: "user-1", created_at: "2026-05-01T10:00:00.000Z",
    }] : [],
  };
}

describe("estado de la rendición de un anticipo pagado", () => {
  it.each([
    [null, "2099-12-31", "Pendiente de rendición"],
    [null, "2020-01-01", "Vencida"],
    [REQUEST_STATUS.DRAFT, "2099-12-31", "En preparación"],
    [REQUEST_STATUS.DRAFT, "2020-01-01", "Vencida"],
    [REQUEST_STATUS.SUBMITTED, "2099-12-31", "En revisión"],
    [REQUEST_STATUS.SUBMITTED, "2020-01-01", "En revisión"],
    [REQUEST_STATUS.IN_VALIDATION, "2020-01-01", "En revisión"],
    [REQUEST_STATUS.OBSERVED, "2099-12-31", "Observada"],
    [REQUEST_STATUS.OBSERVED, "2020-01-01", "Vencida · Observada"],
  ] as const)("rendición %s con plazo %s se muestra «%s»", (status, dueDate, label) => {
    expect(getPaymentRequestRenditionStatusLabel(paidAdvance(status, dueDate))).toBe(label);
  });

  it("no muestra estado de rendición fuera de un anticipo pagado", () => {
    expect(getPaymentRequestRenditionStatusLabel({ ...paidAdvance(null), status: REQUEST_STATUS.APPROVED })).toBeNull();
  });
});

describe("guía del siguiente paso para quien solicitó el anticipo", () => {
  it.each([
    [null, "Iniciar rendición"],
    [REQUEST_STATUS.DRAFT, "Continuar rendición"],
    [REQUEST_STATUS.REJECTED, "Iniciar nueva rendición"],
  ] as const)("con rendición %s nombra el botón real «%s» y no manda a otro menú", (status, button) => {
    const request = paidAdvance(status);
    const guidance = getRenditionNextStepGuidance(ROLE_CODE.SOLICITANTE_EPE, request, "user-1");
    expect(getAdvanceSettlementCta(ROLE_CODE.SOLICITANTE_EPE, request, "user-1")?.label).toBe(button);
    expect(guidance?.actionLabel).toBe(button);
    expect(guidance?.description).toBe(`Prepara tu rendición con el botón "${button}". Cuando la envíes, Finanzas (GIOF) la revisará.`);
  });

  it("con la rendición ya enviada no pide prepararla", () => {
    const guidance = getRenditionNextStepGuidance(ROLE_CODE.SOLICITANTE_EPE, paidAdvance(REQUEST_STATUS.SUBMITTED), "user-1");
    expect(guidance?.actionLabel).toBe("Ver rendición");
    expect(guidance?.description).toBe("Ya enviaste tu rendición. Finanzas (GIOF) la está revisando.");
  });

  it("GIOF conserva su guía hacia la Bandeja de Rendiciones", () => {
    const guidance = getRenditionNextStepGuidance(ROLE_CODE.GIOF_GESTOR, paidAdvance(null), "giof-1");
    expect(guidance?.actionLabel).toBe("Ir a Bandeja de Rendiciones");
  });
});
