import { describe, expect, it } from "vitest";

import { projectRenditionGuidance, type RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";
import { buildSettlementPreparationVm, isRefundNotOwed, SETTLEMENT_PREPARATION_STEP } from "@/lib/settlement-preparation-vm";
import { emptyRefund, legacyRefundRead, noRefundRead } from "@/test-utils/global-refund";
import type { GlobalRefundRead } from "@/types/global-refund";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestRenditionReport,
} from "@/types/requests";

function request(): PaymentRequest {
  return {
    id: "rexan-1", request_code: "REXAN-001", sequential_number: "1", request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: REQUEST_STATUS.DRAFT, fiscal_year: 2026, requested_amount: 200, currency: REQUEST_CURRENCY.PEN, concept: "Rendición",
    requester_id: "user-1", budget_planning_line_id: null, budget_month: null, organizational_unit_id: null, scheduled_rendition_at: null,
    related_request_id: "advance-1", supplier_ruc: null, supplier_name: null, document_type: null, has_associated_contract: false,
    beneficiary_name: null, beneficiary_document_type: null, beneficiary_document_number: null, bank_code: null, bank_name: null,
    account_type: null, bank_account: null, bank_cci: null, submitted_at: null, observed_at: null, approved_at: null,
    rejected_at: null, paid_at: null, disbursed_at: null, amount_disbursed: null, notes: null,
    created_at: "2026-05-01T10:00:00.000Z", updated_at: "2026-05-01T10:00:00.000Z", allocations: [],
  };
}

function report(): RequestRenditionReport {
  return {
    id: "report-1", request_id: "rexan-1", status: "DRAFT", currency: "PEN", total_amount: 200, settlement_report_document_id: null,
    drive_sync_status: "PENDING", drive_sync_error: null, submitted_at: null, exported_at: null, rows: [], allocation_coverage: [],
    totals: { total_amount: 200, by_allocation: [], missing_allocations: [] },
  };
}

// EXACT con filas todavía por revisar: el servidor ya calcula que no hay nada que devolver.
function exactWithPendingRows(): GlobalRefundRead {
  return { ...noRefundRead("EXACT"), accepted_rows_coherent: false, blockers: ["ACCEPTED_ROWS_COHERENCE_REQUIRED"],
    coherence: { state: "DIFF", accepted_rows_coherent: false, rows: [] } };
}

function refundTask(data: GlobalRefundRead) {
  const vm = buildSettlementPreparationVm({
    request: request(), activeStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, documents: [], receipts: [], report: report(),
    resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true,
    globalRefund: { data, loading: false, error: null },
  });
  return vm.progress?.tasks.find(task => task.id === "refund");
}

describe("rendición sin dinero por devolver (EXACT o EXCESS)", () => {
  it.each(["EXACT", "EXCESS"] as const)("%s solo dice que no hay que devolver dinero", (outcome) => {
    const data = { ...exactWithPendingRows(), current_outcome: outcome };
    expect(isRefundNotOwed(data)).toBe(true);
    expect(refundTask(data)).toMatchObject({ state: "complete", explanation: "No tienes que devolver dinero." });
  });

  it("una devolución pendiente conserva la explicación de la devolución", () => {
    expect(isRefundNotOwed(emptyRefund())).toBe(false);
    expect(refundTask(emptyRefund())?.explanation).toMatch(/devolución/);
    expect(refundTask(emptyRefund())?.state).toBe("review");
  });

  it("operaciones guardadas en una rendición que ya no devuelve dinero siguen a la vista para retirarlas", () => {
    const data = { ...noRefundRead("EXACT"), registered: "10.00", status: "CONFLICT", blockers: ["GLOBAL_REFUND_OVER_REGISTERED"] };
    expect(isRefundNotOwed(data)).toBe(false);
    expect(refundTask(data)?.explanation).not.toBe("No tienes que devolver dinero.");
  });

  it("una lectura anterior bloqueada no se presenta como «sin devolución»", () => {
    expect(isRefundNotOwed(legacyRefundRead("0.00"))).toBe(false);
  });
});

function guidedSnapshot(finance: Partial<RenditionGuidedSnapshot["finance"]>): RenditionGuidedSnapshot {
  return { requestId: "request", context: {}, frame: "1", items: [], canEdit: true, canWriteRefund: true,
    canGenerate: false, generated: false, generatedAligned: false, proof: { loading: false, persistedEligibleCount: 0 },
    finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false, reconciliationRequired: false,
      noRefundRequired: false, required: "42.00", pending: "42.00", currency: "PEN", eligibleProofCount: 0, canFinalize: false,
      canSend: false, ...finance } };
}

describe("guía del informe sin dinero por devolver", () => {
  it("con gastos por revisar no pide constancia ni registrar la devolución", () => {
    const guided = projectRenditionGuidance(guidedSnapshot({ coherent: false, required: "0.00", pending: "0.00", refundNotOwed: true }));
    expect(guided.proof).toBeNull();
    expect(guided.refund).toMatchObject({ state: "complete", explanation: "No tienes que devolver dinero." });
    expect(guided.refund.action).toBeUndefined();
  });

  it("una lectura coherente sin devolución usa el mismo texto", () => {
    const guided = projectRenditionGuidance(guidedSnapshot({ noRefundRequired: true, required: "0.00", pending: "0.00", canFinalize: true }));
    expect(guided.refund.explanation).toBe("No tienes que devolver dinero.");
  });

  it("una devolución pendiente sigue pidiendo la constancia", () => {
    const guided = projectRenditionGuidance(guidedSnapshot({}));
    expect(guided.proof?.label).toBe("Adjuntar constancia de devolución");
    expect(guided.refund.explanation).not.toBe("No tienes que devolver dinero.");
  });
});
