import { describe, expect, it } from "vitest";

import {
  SETTLEMENT_LINE_TASK_STATE,
  SETTLEMENT_PREPARATION_CTA,
  SETTLEMENT_PREPARATION_STEP,
  buildSettlementPreparationVm,
} from "@/lib/settlement-preparation-vm";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_RENDITION_REPORT_STATUS,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestAllocation,
  type RequestDocument,
  type RequestReceiptReview,
  type RequestRenditionReport,
} from "@/types/requests";

function makeAllocation(id: string): RequestAllocation {
  return {
    id,
    payment_request_id: "rexan-1",
    budget_planning_line_id: `poa-${id}`,
    amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    budget_month: 7,
    fiscal_year: 2026,
    org_unit_id: "ou-1",
    sort_order: 1,
    budgetPlanningLine: null,
    planning_line: null,
    org_unit: null,
    documents: [],
    payment_execution: null,
  };
}

function makeRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "rexan-1",
    request_code: "REXAN-001",
    sequential_number: "1",
    request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 200,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Rendición",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budget_month: null,
    organizational_unit_id: null,
    scheduled_rendition_at: null,
    related_request_id: "advance-1",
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
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-07-31T00:00:00.000Z",
    updated_at: "2026-07-31T00:00:00.000Z",
    allocations: [makeAllocation("allocation-1"), makeAllocation("allocation-2")],
    ...overrides,
  };
}

function makeDocument(allocationId: string, overrides: Partial<RequestDocument> = {}): RequestDocument {
  return {
    id: `document-${allocationId}`,
    payment_request_id: "rexan-1",
    request_allocation_id: allocationId,
    document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    safe_filename: `${allocationId}.pdf`,
    original_filename: `${allocationId}.pdf`,
    mime_type: "application/pdf",
    size_bytes: 100,
    storage_provider: "DRIVE",
    upload_status: REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT,
    created_at: "2026-07-31T00:00:00.000Z",
    ...overrides,
  };
}

function makeReceipt(allocationId: string, confirmed: boolean): RequestReceiptReview {
  return {
    receipt: {
      id: `receipt-${allocationId}`,
      request_id: "rexan-1",
      request_allocation_id: allocationId,
      document_id: `document-${allocationId}`,
      receipt_type: "INVOICE",
      issuer_document_type: null,
      issuer_document_number: null,
      issuer_name: "Proveedor",
      series: "F001",
      number: "1",
      issue_date: "2026-07-31",
      amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      duplicate_status: "CLEAR",
      ocr_status: "COMPLETED",
      corrected_fields: null,
      confirmed_by_id: confirmed ? "user-1" : null,
      confirmed_at: confirmed ? "2026-07-31T00:00:00.000Z" : null,
    },
    latest_extraction: null,
    duplicate_candidates: [],
  };
}

function makeReport(overrides: Partial<RequestRenditionReport> = {}): RequestRenditionReport {
  return {
    id: "report-1",
    request_id: "rexan-1",
    status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
    total_amount: 200,
    currency: REQUEST_CURRENCY.PEN,
    settlement_report_document_id: null,
    drive_sync_status: "PENDING",
    drive_sync_error: null,
    submitted_at: null,
    exported_at: null,
    rows: [
      {
        id: "row-1",
        report_id: "report-1",
        request_id: "rexan-1",
        request_allocation_id: "allocation-1",
        request_document_id: "document-allocation-1",
        request_receipt_id: "receipt-allocation-1",
        request_ocr_extraction_id: null,
        row_type: "OCR_RECEIPT",
        purchase_date: "2026-07-31",
        provider_name: "Proveedor",
        receipt_number: "F001-1",
        detail: "Compra",
        amount: 100,
        currency: REQUEST_CURRENCY.PEN,
        review_status: "CONFIRMED",
        source_snapshot: { source: "OCR_RECEIPT", receipt_id: "receipt-allocation-1", document_id: "document-allocation-1", request_allocation_id: "allocation-1", currency: "PEN" },
        created_at: "2026-07-31T00:00:00.000Z",
        updated_at: "2026-07-31T00:00:00.000Z",
      },
    ],
    totals: { total_amount: 100, by_allocation: [], missing_allocations: ["allocation-2"] },
    allocation_coverage: [
      { request_allocation_id: "allocation-1", planned_amount: 100, row_total_amount: 100, row_count: 1, has_rows: true },
      { request_allocation_id: "allocation-2", planned_amount: 100, row_total_amount: 0, row_count: 0, has_rows: false },
    ],
    ...overrides,
  };
}

describe("buildSettlementPreparationVm", () => {
  it("aísla la evidencia fiscal del contador del contrato global previo del VM", () => {
    const input = { request: makeRequest({ allocations: [makeAllocation("allocation-1")] }), activeStep: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE,
      documents: [makeDocument("allocation-1")], receipts: [makeReceipt("allocation-1", true)],
      report: makeReport({ status: "EXPORTED", settlement_report_document_id: "old-export", totals: { total_amount: 100, by_allocation: [], missing_allocations: [] } }),
      resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true };
    const baseline = buildSettlementPreparationVm(input);
    // Este VM histórico no certifica devolución, vigencia ni coherencia fiscal:
    // esas decisiones permanecen en el informe estructurado y su readiness.
    expect(baseline.locks.canSubmit).toBe(true);
    for (const changed of [
      { ...input, report: { ...input.report, rows: [{ ...input.report.rows[0], currency: "USD" }] } },
      { ...input, report: { ...input.report, rows: [{ ...input.report.rows[0], purchase_date: "2026-02-30" }] } },
      { ...input, report: { ...input.report, rows: [{ ...input.report.rows[0], request_document_id: "foreign-document" }] } },
      { ...input, receipts: [{ ...input.receipts[0], receipt: { ...input.receipts[0].receipt, duplicate_status: "DUPLICATE_CONFIRMED" as const } }] },
    ]) {
      const vm = buildSettlementPreparationVm(changed);
      expect(vm.progress?.completedLines).toBe(0);
      expect(vm.locks).toEqual(baseline.locks);
      expect(vm.cta).toEqual(baseline.cta);
      expect(vm.readiness).toEqual(baseline.readiness);
      expect(vm.steps).toEqual(baseline.steps);
    }
    const stale = buildSettlementPreparationVm({ ...input, report: { ...input.report, status: "DRAFT" } });
    expect(stale.locks.canSubmit).toBe(false);
    expect(stale.progress?.tasks.find(task => task.id === "refund")?.state).toBe("review");
    expect(stale.progress?.tasks.find(task => task.id === "report")?.state).toBe("pending");
  });
  it("avanza 0/5 → 3/5 → 5/5 y comparte estados para dos manuales, fiscal y ZERO", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const allocations = ids.map(makeAllocation);
    const documents = ids.slice(0, 3).map(id => makeDocument(id, { document_category: id === "c" ? "INVOICE" : "CASH_RECEIPT" }));
    const rows = ids.slice(0, 3).map(id => ({ ...makeReport().rows[0], id: `row-${id}`, request_allocation_id: id,
      request_document_id: `document-${id}`, request_receipt_id: id === "c" ? `receipt-${id}` : null,
      row_type: id === "c" ? "OCR_RECEIPT" : "MANUAL_EXTRA", source_snapshot: id === "c"
        ? { source: "OCR_RECEIPT", receipt_id: `receipt-${id}`, document_id: `document-${id}`, request_allocation_id: id, currency: "PEN" }
        : { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: `document-${id}`, request_allocation_id: id, currency: "PEN" } }));
    const input = { request: makeRequest({ allocations }), activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents, receipts: [makeReceipt("c", true)], report: makeReport({ rows: [] }), resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true };
    expect(buildSettlementPreparationVm(input).progress?.completedLines).toBe(0);
    const three = buildSettlementPreparationVm({ ...input, report: makeReport({ rows }) });
    expect(three.progress?.completedLines).toBe(3);
    expect(three.lineTasks.filter(task => task.state === "complete")).toHaveLength(3);
    const report = makeReport({ rows, zero_expense_declaration_valid: true, zero_expense_allocation_ids: ["d", "e"] });
    expect(buildSettlementPreparationVm({ ...input, report }).progress?.completedLines).toBe(5);
    expect(buildSettlementPreparationVm({ ...input, request: makeRequest({ allocations: allocations.slice(0, 4) }), report }).progress?.completedLines).toBe(4);
    for (const invalid of [
      [...rows, { ...rows[0], id: "duplicate" }],
      [{ ...rows[0], purchase_date: "2026-02-30" }, ...rows.slice(1)],
      [{ ...rows[0], currency: "USD" }, ...rows.slice(1)],
      [{ ...rows[0], source_snapshot: { provenance: "UNKNOWN" } }, ...rows.slice(1)],
    ]) expect(buildSettlementPreparationVm({ ...input, report: { ...report, rows: invalid } }).progress?.completedLines).toBe(4);
    expect(buildSettlementPreparationVm({ ...input, receipts: [makeReceipt("c", false)], report }).progress?.completedLines).toBe(4);
    expect(buildSettlementPreparationVm({ ...input, documents: documents.map(doc => doc.id === "document-a" ? { ...doc, deleted_at: "2026-10-22" } : doc), report }).progress?.completedLines).toBe(4);
  });
  it("cuenta solo líneas completas, acepta ZERO válido y no confunde cobertura con evidencia", () => {
    const input = { request: makeRequest({ allocations: [makeAllocation("allocation-1")] }), activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents: [makeDocument("allocation-1")], receipts: [makeReceipt("allocation-1", true)], report: makeReport(), resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true };
    expect(buildSettlementPreparationVm(input).progress?.completedLines).toBe(1);
    expect(buildSettlementPreparationVm({ ...input, report: makeReport({ rows: [] }) }).progress?.completedLines).toBe(0);
    expect(buildSettlementPreparationVm({ ...input, documents: [] }).progress?.completedLines).toBe(0);
    expect(buildSettlementPreparationVm({ ...input, report: makeReport({ rows: [{ ...makeReport().rows[0], purchase_date: "2026-02-30" }] }) }).progress?.completedLines).toBe(0);
    const zero = buildSettlementPreparationVm({ ...input, documents: [], receipts: [], report: makeReport({ rows: [], zero_expense_allocation_ids: ["allocation-1"], zero_expense_declaration_valid: true }) });
    expect(zero.lineTasks[0].state).toBe("complete");
    expect(zero.progress?.completedLines).toBe(1);
    expect(buildSettlementPreparationVm({ ...input, progressResourcesReady: false }).progress?.completedLines).toBeNull();
  });
  it("proyecta checks comprobados sin inferir devolución global ni vigencia del Excel", () => {
    const input = {
      request: makeRequest({ allocations: [makeAllocation("allocation-1")] }),
      activeStep: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE,
      documents: [makeDocument("allocation-1")],
      receipts: [makeReceipt("allocation-1", true)],
      report: makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-old" }),
      resourcesReady: true,
      requestDataComplete: true,
      documentChecklistComplete: true,
    };
    const vm = buildSettlementPreparationVm(input);
    expect(vm.progress?.tasks.find((task) => task.id === "receipts")?.state).toBe("complete");
    expect(vm.progress?.tasks.find((task) => task.id === "refund")?.state).toBe("review");
    expect(vm.progress?.tasks.find((task) => task.id === "report")?.state).toBe("review");
    const revoked = buildSettlementPreparationVm({ ...input, receipts: [makeReceipt("allocation-1", false)] });
    expect(revoked.progress?.tasks.find((task) => task.id === "receipts")?.state).toBe("pending");
    const invalidated = buildSettlementPreparationVm({ ...input, report: makeReport({ settlement_report_document_id: "old" }) });
    expect(invalidated.progress?.tasks.find((task) => task.id === "report")?.state).toBe("pending");
    const loading = buildSettlementPreparationVm({ ...input, resourcesReady: false });
    expect(loading.progress?.tasks.every((task) => task.state === "checking")).toBe(true);
    const missing = buildSettlementPreparationVm({ ...input, report: null });
    expect(missing.progress?.tasks.find((task) => task.id === "report")?.state).toBe("pending");
    expect(missing.progress?.totalsAvailable).toBe(false);
    const refreshing = buildSettlementPreparationVm({ ...input, progressResourcesReady: false });
    expect(refreshing.progress?.tasks.every((task) => task.state === "checking")).toBe(true);
    expect(refreshing.locks).toEqual(vm.locks);
    expect(refreshing.cta).toEqual(vm.cta);
  });
  it("deriva exactamente tres pasos REXAN con etiquetas amigables", () => {
    const vm = buildSettlementPreparationVm({
      request: makeRequest(),
      activeStep: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE,
      documents: [],
      receipts: [],
      report: null,
      resourcesReady: true,
      requestDataComplete: true,
      documentChecklistComplete: false,
    });

    expect(vm.steps.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE, label: "Revisa el anticipo" },
      { id: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, label: "Registra comprobantes" },
      { id: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, label: "Genera y envía" },
    ]);
  });

  it("deriva estado y siguiente acción por línea desde documentos, recibos e informe", () => {
    const vm = buildSettlementPreparationVm({
      request: makeRequest(),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents: [makeDocument("allocation-1"), makeDocument("allocation-2")],
      receipts: [makeReceipt("allocation-1", true), makeReceipt("allocation-2", false)],
      report: makeReport(),
      resourcesReady: true,
      requestDataComplete: true,
      documentChecklistComplete: true,
    });

    expect(vm.lineTasks.map(({ id, state, nextAction }) => ({ id, state, nextAction }))).toEqual([
      { id: "allocation-1", state: SETTLEMENT_LINE_TASK_STATE.COMPLETE, nextAction: null },
      { id: "allocation-2", state: SETTLEMENT_LINE_TASK_STATE.NEEDS_CONFIRMATION, nextAction: "Confirma los datos del comprobante" },
    ]);
    expect(vm.pendingItems).toHaveLength(1);
    expect(vm.cta.kind).toBe(SETTLEMENT_PREPARATION_CTA.RESOLVE_PENDING);
    expect(vm.cta.targetStep).toBe(SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS);
    expect(vm.totals).toEqual({
      allocatedAmount: 200,
      reportedAmount: 100,
      differenceAmount: 100,
      currency: REQUEST_CURRENCY.PEN,
    });
  });

  it("dirige agregar al informe al paso Genera y envía sin mezclarlo con confirmar OCR", () => {
    const vm = buildSettlementPreparationVm({
      request: makeRequest({ allocations: [makeAllocation("allocation-1")] }),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents: [makeDocument("allocation-1")],
      receipts: [makeReceipt("allocation-1", true)],
      report: makeReport({ rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] }),
      resourcesReady: true,
      requestDataComplete: true,
      documentChecklistComplete: true,
    });

    expect(vm.lineTasks[0].state).toBe(SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW);
    expect(vm.pendingItems[0].targetStep).toBe(SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT);
  });

  it("mantiene generar y enviar bloqueados mientras los recursos autoritativos cargan", () => {
    const vm = buildSettlementPreparationVm({
      request: makeRequest(),
      activeStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT,
      documents: [],
      receipts: [],
      report: null,
      resourcesReady: false,
      requestDataComplete: true,
      documentChecklistComplete: true,
    });

    expect(vm.readiness.isReady).toBe(false);
    expect(vm.locks.canGenerate).toBe(false);
    expect(vm.locks.canSubmit).toBe(false);
    expect(vm.cta.kind).toBe(SETTLEMENT_PREPARATION_CTA.WAIT_FOR_DATA);
  });

  it("mantiene el bloqueo de Extras separado de los pendientes principales", () => {
    const baseInput = {
      request: makeRequest(),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents: [],
      receipts: [],
      report: null,
      resourcesReady: false,
      requestDataComplete: true,
      documentChecklistComplete: false,
    };

    const withoutExtrasBlocker = buildSettlementPreparationVm(baseInput);
    const withExtrasBlocker = buildSettlementPreparationVm({ ...baseInput, extrasHasBlocker: true });

    expect(withoutExtrasBlocker.pendingItems.length).toBeGreaterThan(0);
    expect(withoutExtrasBlocker.extras.hasBlocker).toBe(false);
    expect(withExtrasBlocker.pendingItems).toEqual(withoutExtrasBlocker.pendingItems);
    expect(withExtrasBlocker.extras.hasBlocker).toBe(true);
  });

  it("preserva locks no editables y no ofrece mutaciones", () => {
    const vm = buildSettlementPreparationVm({
      request: makeRequest({ status: REQUEST_STATUS.SUBMITTED }),
      activeStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT,
      documents: [],
      receipts: [],
      report: null,
      resourcesReady: true,
      requestDataComplete: true,
      documentChecklistComplete: true,
    });

    expect(vm.locks.isEditable).toBe(false);
    expect(vm.locks.canUpload).toBe(false);
    expect(vm.locks.canGenerate).toBe(false);
    expect(vm.locks.canSubmit).toBe(false);
    expect(vm.cta.kind).toBe(SETTLEMENT_PREPARATION_CTA.LOCKED);
  });

  it("habilita envío solo con informe exportado alineado y requisitos completos", () => {
    const report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED,
      settlement_report_document_id: "settlement-report-1",
      rows: [
        ...makeReport().rows,
        { ...makeReport().rows[0], id: "row-2", request_allocation_id: "allocation-2", request_document_id: "document-allocation-2", request_receipt_id: "receipt-allocation-2", source_snapshot: { source: "OCR_RECEIPT", receipt_id: "receipt-allocation-2", document_id: "document-allocation-2", request_allocation_id: "allocation-2", currency: "PEN" } },
      ],
      totals: { total_amount: 200, by_allocation: [], missing_allocations: [] },
      allocation_coverage: [
        { request_allocation_id: "allocation-1", planned_amount: 100, row_total_amount: 100, row_count: 1, has_rows: true },
        { request_allocation_id: "allocation-2", planned_amount: 100, row_total_amount: 100, row_count: 1, has_rows: true },
      ],
    });
    const vm = buildSettlementPreparationVm({
      request: makeRequest(),
      activeStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT,
      documents: [makeDocument("allocation-1"), makeDocument("allocation-2")],
      receipts: [makeReceipt("allocation-1", true), makeReceipt("allocation-2", true)],
      report,
      resourcesReady: true,
      requestDataComplete: true,
      documentChecklistComplete: true,
    });

    expect(vm.readiness.isReady).toBe(true);
    expect(vm.locks.canGenerate).toBe(false);
    expect(vm.locks.canSubmit).toBe(true);
    expect(vm.cta.kind).toBe(SETTLEMENT_PREPARATION_CTA.SUBMIT);
  });
});
