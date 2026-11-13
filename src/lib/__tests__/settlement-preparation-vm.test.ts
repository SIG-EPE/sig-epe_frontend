import { describe, expect, it } from "vitest";
import { makeSettlementRegistrationInput } from "@/test-utils/settlement-registration";
import type { RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";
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

describe("montos informativos de Tu avance", () => {
  it.each([0, 1, null])("inserta constancia estable antes del registro sin alterar métricas ni cobertura (documentos=%s)", count => {
    const value = makeSettlementRegistrationInput();
    const baseline = buildSettlementPreparationVm(value);
    const guidedSnapshot: RenditionGuidedSnapshot = { requestId: value.request.id!, context: {}, frame: "current", items: [],
      canEdit: true, canWriteRefund: true, canGenerate: false, generated: false, generatedAligned: false,
      proof: { loading: false, persistedEligibleCount: count },
      finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false,
        reconciliationRequired: false, noRefundRequired: false, required: "42.00", pending: "42.00", currency: "PEN",
        eligibleProofCount: 99, canFinalize: false, canSend: false } };
    const vm = buildSettlementPreparationVm({ ...value, guidedSnapshot });
    const tasks = vm.progress!.tasks;
    expect(tasks.find(task => task.id === "refund-proof")?.state).toBe(count === 1 ? "complete" : count === 0 ? "pending" : "review");
    expect(tasks.findIndex(task => task.id === "refund-proof")).toBe(tasks.findIndex(task => task.id === "refund") - 1);
    expect(tasks.filter(task => task.id === "refund-proof")).toHaveLength(1);
    expect(tasks.find(task => task.id === "receipts")).toEqual(baseline.progress!.tasks.find(task => task.id === "receipts"));
    expect(vm.locks).toEqual(baseline.locks);
    expect(vm.progress!.guided?.detail).toEqual([]);
  });

  function input() {
    const value = makeSettlementRegistrationInput();
    value.receipts = value.receipts.map((review, index) => ({ ...review, receipt: { ...review.receipt,
      amount: index === 1 ? 27 : 10, confirmed_at: index === 1 || index === 3 ? review.receipt.confirmed_at : null } }));
    return value;
  }

  it("separa 37 confirmados por incluir de 20 en informe y saldo 40; agregar 27 mueve solo esos importes", () => {
    const value = input();
    const before = buildSettlementPreparationVm(value);
    expect(before.progress?.pendingInclusionAmount).toBe(37);
    expect(before.totals).toMatchObject({ allocatedAmount: 60, reportedAmount: 20, differenceAmount: 40 });
    const review = value.receipts[1];
    const report = value.report!;
    const after = buildSettlementPreparationVm({ ...value, report: { ...report, total_amount: 47,
      totals: { ...report.totals, total_amount: 47 }, rows: [...report.rows, {
        ...report.rows[0], id: "row-fiscal-b", request_allocation_id: "b", request_document_id: review.receipt.document_id!,
        request_receipt_id: review.receipt.id, row_type: "OCR_RECEIPT", amount: 27, source_snapshot: null,
      }] } });
    expect(after.progress?.pendingInclusionAmount).toBe(10);
    expect(after.totals).toMatchObject({ reportedAmount: 47, differenceAmount: 13 });
    expect([before.progress?.assignedLines, after.progress?.assignedLines]).toEqual([4, 4]);
    expect([before.progress?.includedLines, after.progress?.includedLines]).toEqual([2, 3]);
    expect(value.report!.rows).toHaveLength(2);
  });

  it("usa centavos nativos USD sin conversión ni fallback a soles", () => {
    const value = input();
    value.request.currency = "USD";
    value.request.allocations!.forEach(item => { item.currency = "USD"; });
    value.report = { ...value.report!, currency: "USD" };
    value.receipts = value.receipts.map((item, index) => ({ ...item, receipt: { ...item.receipt, currency: "USD", amount: index === 1 ? 0.1 : 0.2 } }));
    expect(buildSettlementPreparationVm(value).progress?.pendingInclusionAmount).toBe(0.3);
  });

  it.each(["unconfirmed", "duplicate", "stale", "deleted", "foreign", "allocation", "manual", "ambiguous", "identity"])("excluye %s sin modificar controles financieros", (kind) => {
    const value = input();
    const review = value.receipts[1];
    if (kind === "unconfirmed") review.receipt.confirmed_at = null;
    if (kind === "duplicate") review.receipt.duplicate_status = "DUPLICATE_CONFIRMED";
    if (kind === "stale") { review.receipt.duplicate_status = "NOT_DUPLICATE_REVIEWED"; }
    if (kind === "deleted") value.documents[1].deleted_at = "2026-10-23T00:00:00Z";
    if (kind === "foreign") review.receipt.request_id = "other-request";
    if (kind === "allocation") review.receipt.request_allocation_id = "unknown-poa";
    if (kind === "manual") value.documents[1].document_category = "CASH_RECEIPT";
    if (kind === "ambiguous") value.receipts.push({ ...review, receipt: { ...review.receipt, id: "ambiguous" } });
    if (kind === "identity") value.receipts[0].receipt.number = review.receipt.number;
    const before = buildSettlementPreparationVm(value);
    expect(before.progress?.pendingInclusionAmount).toBe(10);
    const unchanged = buildSettlementPreparationVm({ ...value, progressResourcesReady: false });
    expect(unchanged.locks).toEqual(before.locks);
    expect(unchanged.cta).toEqual(before.cta);
    expect(unchanged.readiness).toEqual(before.readiness);
    expect(unchanged.totals).toEqual(before.totals);
  });

  it("no duplica el mismo archivo físico ni sus copias incluidas", () => {
    const value = input();
    value.documents[1].sha256_hash = "same-file";
    value.documents[3].sha256_hash = "same-file";
    value.receipts[3].receipt.amount = 27;
    expect(buildSettlementPreparationVm(value).progress?.pendingInclusionAmount).toBe(27);
    value.documents[4].sha256_hash = "same-file";
    expect(buildSettlementPreparationVm(value).progress?.pendingInclusionAmount).toBe(0);
  });

  it("admite RECEIPT legado revisado expresamente, conserva cero conocido y detecta hash con importes incompatibles", () => {
    const value = input();
    value.documents[1].document_category = "RECEIPT";
    value.receipts[1].receipt.duplicate_status = "NOT_DUPLICATE_REVIEWED";
    value.receipts[1].duplicate_resolution = { action: "NOT_DUPLICATE", reason: "Revisión explícita", actor_id: "test-user",
      actor_role: "SOLICITANTE_EPE", decided_at: "2026-10-23T00:00:00Z", fresh: true };
    expect(buildSettlementPreparationVm(value).progress?.pendingInclusionAmount).toBe(37);
    value.documents[1].sha256_hash = "same-file";
    value.documents[3].sha256_hash = "same-file";
    expect(buildSettlementPreparationVm(value).progress?.pendingInclusionAmount).toBeNull();
    const empty = { ...value, documents: [], receipts: [] };
    expect(buildSettlementPreparationVm(empty).progress?.pendingInclusionAmount).toBe(0);
  });

  it.each(["resources", "currency", "mixed", "amount", "report", "context"])("muestra desconocido para %s en vez de cero", (kind) => {
    const value = input();
    if (kind === "resources") value.progressResourcesReady = false;
    if (kind === "currency") value.request.currency = null;
    if (kind === "mixed") value.receipts[1].receipt.currency = "USD";
    if (kind === "amount") value.receipts[1].receipt.amount = null;
    if (kind === "report") value.report = null;
    if (kind === "context") value.report!.request_id = "other-request";
    expect(buildSettlementPreparationVm(value).progress?.pendingInclusionAmount).toBeNull();
  });
});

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
  it("completa solo el registro 4/4 fiscal y 2/2 manual aunque la inclusión siga 2/4", () => {
    const input = makeSettlementRegistrationInput();
    const vm = buildSettlementPreparationVm(input);
    expect(vm.progress?.tasks.find(task => task.id === "receipts")).toMatchObject({ state: "complete", metrics: [
      { completed: 4, total: 4 }, { completed: 2, total: 2 },
    ] });
    expect(vm.progress).toMatchObject({ assignedLines: 4, includedLines: 2 });
    expect(vm.totals.reportedAmount).toBe(20);
    expect(vm.locks).toMatchObject({ canGenerate: false, canSubmit: false });
    expect(vm.readiness.isReady).toBe(false);
    expect(input.report?.rows).toHaveLength(2);
    for (const change of [
      { receipts: input.receipts.map((review, index) => index ? review : { ...review, receipt: { ...review.receipt, confirmed_at: null } }) },
      { report: makeReport({ ...input.report, rows: input.report!.rows.slice(0, 1) }) },
      { receipts: input.receipts.map((review, index) => index ? review : { ...review, receipt: { ...review.receipt, duplicate_status: "DUPLICATE_CONFIRMED" as const } }) },
      { receipts: [...input.receipts, input.receipts[0]] },
    ]) expect(buildSettlementPreparationVm({ ...input, ...change }).progress?.tasks.find(task => task.id === "receipts")?.state).toBe("pending");
    expect(buildSettlementPreparationVm({ ...input, progressResourcesReady: false }).progress?.tasks.find(task => task.id === "receipts")?.state).toBe("checking");
    expect(buildSettlementPreparationVm({ ...input, report: makeReport({ ...input.report, request_id: "foreign" }) }).progress?.tasks.find(task => task.id === "receipts")?.state).toBe("checking");
  });

  it("distingue informe nulo conocido, archivos vacíos y cobertura ZERO válida sin completar por 0/0", () => {
    const input = { request: makeRequest({ allocations: [makeAllocation("allocation-1")] }),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, documents: [makeDocument("allocation-1")],
      receipts: [makeReceipt("allocation-1", true)], report: null, resourcesReady: true,
      requestDataComplete: true, documentChecklistComplete: true };
    const fiscal = buildSettlementPreparationVm(input);
    expect(fiscal.progress?.tasks.find(task => task.id === "receipts")?.state).toBe("complete");
    expect(fiscal.locks.canGenerate).toBe(false);
    expect(buildSettlementPreparationVm({ ...input, documents: [makeDocument("allocation-1", { document_category: "CASH_RECEIPT" })], receipts: [] })
      .progress?.tasks.find(task => task.id === "receipts")).toMatchObject({ state: "pending", metrics: [{ total: 0 }, { completed: 0, total: 1 }] });
    const empty = { ...input, documents: [], receipts: [] };
    expect(buildSettlementPreparationVm(empty).progress?.tasks.find(task => task.id === "receipts")?.state).toBe("pending");
    const zero = makeReport({ rows: [], zero_expense_declaration_valid: true, zero_expense_allocation_ids: ["allocation-1"] });
    expect(buildSettlementPreparationVm({ ...empty, report: zero }).progress?.tasks.find(task => task.id === "receipts")?.state).toBe("complete");
    expect(buildSettlementPreparationVm({ ...empty, report: zero, request: makeRequest() }).progress?.tasks.find(task => task.id === "receipts")?.state).toBe("pending");
  });

  it("separa confirmación fiscal de filas, resuelve duplicados vigentes y conserva denominadores", () => {
    const fiscal = makeReceipt("a", true);
    const input = { request: makeRequest({ allocations: [makeAllocation("a")] }),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents: [makeDocument("a", { document_category: "INVOICE" }),
        makeDocument("a", { id: "missing-ocr", document_category: "RECEIPT" }),
        makeDocument("a", { id: "manual", document_category: "CASH_RECEIPT" }),
        makeDocument("a", { id: "support", document_category: "OTHER" })],
      receipts: [fiscal], report: makeReport({ rows: [] }), resourcesReady: true,
      requestDataComplete: true, documentChecklistComplete: true };
    const metrics = (value = input) => buildSettlementPreparationVm(value).progress?.tasks.find(task => task.id === "receipts")?.metrics;
    expect(metrics()).toMatchObject([{ completed: 1, total: 2 }, { completed: 0, total: 1 }]);
    const reviewed: RequestReceiptReview = { ...fiscal, receipt: { ...fiscal.receipt, duplicate_status: "NOT_DUPLICATE_REVIEWED" },
      duplicate_classification_reason: "FISCAL_MATCH", duplicate_resolution: { action: "NOT_DUPLICATE", fresh: true, reason: "Reviewed", actor_id: "u", actor_role: "GIOF_GESTOR", decided_at: "2026-10-23" } };
    expect(metrics({ ...input, receipts: [reviewed] })?.[0].completed).toBe(1);
    expect(metrics({ ...input, receipts: [{ ...fiscal, receipt: { ...fiscal.receipt, duplicate_status: "UNIQUE" } }] })?.[0].completed).toBe(1);
    for (const review of [
      { ...reviewed, duplicate_resolution: { ...reviewed.duplicate_resolution!, fresh: false } },
      { ...fiscal, receipt: { ...fiscal.receipt, duplicate_status: "POSSIBLE_DUPLICATE" as const } },
      { ...fiscal, receipt: { ...fiscal.receipt, confirmed_by_id: null } },
    ]) expect(metrics({ ...input, receipts: [review] })?.[0].completed).toBe(0);
    expect(metrics({ ...input, receipts: [fiscal, fiscal] })?.[0]).toMatchObject({ completed: 0, requiresReview: true });
    expect(metrics({ ...input, receipts: [{ ...fiscal, receipt: { ...fiscal.receipt, receipt_type: "SALES_RECEIPT" } }] })?.[0]).toMatchObject({ completed: 0, requiresReview: true });
    expect(metrics({ ...input, resourcesReady: false })).toMatchObject([{ completed: null, total: null }, { completed: null, total: null }]);
    expect(metrics({ ...input, report: { ...input.report, request_id: "foreign" } })?.[1].completed).toBeNull();
    const excluded = input.documents.map((doc, index) => index === 0 ? { ...doc, payment_request_id: "foreign" }
      : index === 1 ? { ...doc, deleted_at: "2026-10-23" } : { ...doc, document_purpose: "EXTRA" as const });
    expect(metrics({ ...input, documents: excluded })).toMatchObject([{ completed: 0, total: 0 }, { completed: 0, total: 0 }]);
  });
  it("cuenta CASH y RHE guardados aunque la misma POA tenga otra boleta pendiente", () => {
    const documents = [makeDocument("a", { document_category: "CASH_RECEIPT", request_allocation_id: null }),
      makeDocument("c", { document_category: "PROFESSIONAL_FEE_RECEIPT", request_allocation_id: null }),
      makeDocument("b", { document_category: "INVOICE" }), makeDocument("d", { document_category: "INVOICE" }),
      makeDocument("c", { id: "pending-sale", document_category: "SALES_RECEIPT" })];
    const historical = makeReceipt("c", false);
    historical.receipt = { ...historical.receipt, receipt_type: "FEE_RECEIPT", request_allocation_id: null,
      issuer_document_number: null, series: null, number: null, duplicate_status: "POSSIBLE_DUPLICATE", ocr_status: "REQUIRES_REVIEW" };
    historical.duplicate_classification_reason = "UNRECOGNIZED_DOCUMENT";
    const sale = makeReceipt("c", false);
    sale.receipt = { ...sale.receipt, id: "pending-sale-review", document_id: "pending-sale", receipt_type: "SALES_RECEIPT" };
    const rows = ["a", "c"].map((id, index) => ({ ...makeReport().rows[0], id: `manual-${id}`, request_allocation_id: id,
      request_document_id: `document-${id}`, request_receipt_id: null, row_type: "MANUAL_EXTRA", purchase_date: `2026-10-${22 + index}`, amount: 10,
      source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: `document-${id}`, request_allocation_id: id, currency: "PEN" } }));
    const input = { request: makeRequest({ requested_amount: 60, allocations: ["a", "b", "c", "d"].map(makeAllocation) }),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, documents, receipts: [historical, sale, makeReceipt("b", true), makeReceipt("d", false)],
      report: makeReport({ rows, totals: { total_amount: 20, by_allocation: [], missing_allocations: [] } }),
      resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true };
    const vm = buildSettlementPreparationVm(input);
    expect(vm.progress).toMatchObject({ assignedLines: 4, includedLines: 2 });
    expect(vm.progress?.tasks.find(task => task.id === "receipts")?.metrics).toMatchObject([
      { id: "fiscal", completed: 1, total: 3 }, { id: "manual", completed: 2, total: 2 },
    ]);
    const twoConfirmed = buildSettlementPreparationVm({ ...input, receipts: [historical, sale, makeReceipt("b", true), makeReceipt("d", true)] });
    expect(twoConfirmed.progress?.tasks.find(task => task.id === "receipts")?.metrics).toMatchObject([{ completed: 2, total: 3 }, { completed: 2, total: 2 }]);
    expect(twoConfirmed.progress?.includedLines).toBe(2);
    expect(buildSettlementPreparationVm({ ...input, report: { ...input.report, rows: [] } }).progress?.tasks.find(task => task.id === "receipts")?.metrics?.[1]).toMatchObject({ completed: 0, total: 2 });
    expect(vm.totals.reportedAmount).toBe(20);
    expect(vm.progress?.lines?.[2]).toMatchObject({ included: true, label: "Incluido en el informe", explanation: expect.stringContaining("otros archivos") });
    expect(vm.progress?.lines?.[1].included).toBe(false);
    expect(buildSettlementPreparationVm({ ...input, report: { ...input.report, rows: rows.slice(0, 1), totals: { ...input.report.totals, total_amount: 10 } } }).progress?.includedLines).toBe(1);
    expect(buildSettlementPreparationVm({ ...input, progressResourcesReady: false }).progress?.includedLines).toBeNull();
    for (const change of [
      { ...input, receipts: [{ ...historical, duplicate_classification_reason: "FISCAL_MATCH" as const }, ...input.receipts.slice(1)] },
      { ...input, report: { ...input.report, rows: [rows[0], { ...rows[1], source_snapshot: null }] } },
      { ...input, report: { ...input.report, rows: [rows[0], { ...rows[1], purchase_date: "2026-02-30" }] } },
    ]) {
      const invalid = buildSettlementPreparationVm(change);
      expect(invalid.progress?.includedLines).toBe(1);
      expect(invalid.progress?.tasks.find(task => task.id === "receipts")?.metrics?.[1]).toMatchObject({ completed: 1, total: 2, requiresReview: true });
    }
    for (const changedRow of [
      { ...rows[1], report_id: "foreign" }, { ...rows[1], request_allocation_id: "foreign" },
      { ...rows[1], currency: "USD" }, { ...rows[1], detail: "" },
    ]) expect(buildSettlementPreparationVm({ ...input, report: { ...input.report, rows: [rows[0], changedRow] } })
      .progress?.tasks.find(task => task.id === "receipts")?.metrics?.[1]).toMatchObject({ completed: 1, total: 2 });
    expect(buildSettlementPreparationVm({ ...input, report: { ...input.report, rows: [rows[0], rows[1], { ...rows[1], id: "duplicate" }] } })
      .progress?.tasks.find(task => task.id === "receipts")?.metrics?.[1]).toMatchObject({ completed: 1, total: 2 });
  });
  it("separa sustento persistido e inclusión: manual 10 más fiscal 27 sin insertar filas", () => {
    const manualDocument = makeDocument("a", { document_category: "OTHER" });
    const fiscalDocument = makeDocument("b", { document_category: "INVOICE" });
    const fiscal = makeReceipt("b", true);
    const manual = { ...makeReport().rows[0], id: "manual", request_allocation_id: "a", request_document_id: manualDocument.id,
      request_receipt_id: null, row_type: "MANUAL_EXTRA", amount: 10,
      source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: manualDocument.id, request_allocation_id: "a", currency: "PEN" } };
    const input = { request: makeRequest({ allocations: ["a", "b", "c", "d"].map(makeAllocation) }),
      activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, documents: [manualDocument, fiscalDocument], receipts: [fiscal],
      report: makeReport({ rows: [manual], totals: { total_amount: 10, by_allocation: [], missing_allocations: [] } }),
      resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true };
    const vm = buildSettlementPreparationVm(input);
    expect(vm.progress).toMatchObject({ assignedLines: 2, includedLines: 1 });
    expect(vm.totals.reportedAmount).toBe(10);
    expect(vm.progress?.lines?.[1].label).toBe("Confirmado · falta incluir en el informe");
    expect(input.report.rows).toHaveLength(1);
    const unconfirmed = buildSettlementPreparationVm({ ...input, receipts: [makeReceipt("b", false)] });
    expect(unconfirmed.progress).toMatchObject({ assignedLines: 2, includedLines: 1 });
    expect(unconfirmed.progress?.lines?.[1].label).toBe("Asignado · falta revisar/confirmar");
    const row = { ...makeReport().rows[0], id: "fiscal", request_allocation_id: "b", request_document_id: fiscalDocument.id,
      request_receipt_id: fiscal.receipt.id, amount: 27,
      source_snapshot: { source: "OCR_RECEIPT", receipt_id: fiscal.receipt.id, document_id: fiscalDocument.id, request_allocation_id: "b", currency: "PEN" } };
    const included = buildSettlementPreparationVm({ ...input, report: { ...input.report, rows: [manual, row], totals: { ...input.report.totals, total_amount: 37 } } });
    expect(included.progress).toMatchObject({ assignedLines: 2, includedLines: 2 });
    expect(included.totals.reportedAmount).toBe(37);
    for (const changed of [
      { ...input, documents: [manualDocument] },
      { ...input, documents: [manualDocument, { ...fiscalDocument, deleted_at: "2026-10-23" }] },
      { ...input, documents: [manualDocument, { ...fiscalDocument, payment_request_id: "foreign" }] },
    ]) expect(buildSettlementPreparationVm(changed).progress).toMatchObject({ assignedLines: 1, includedLines: 1 });
    expect(buildSettlementPreparationVm({ ...input, progressResourcesReady: false }).progress).toMatchObject({ assignedLines: null, includedLines: null });
  });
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
  it("cuenta por línea, excluye preparación manual y conserva revisión, ZERO y reasignación", () => {
    const input = { request: makeRequest(), activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      documents: [makeDocument("allocation-1", { document_category: "OTHER" })], receipts: [] as RequestReceiptReview[],
      report: makeReport({ rows: [] }), resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true };
    expect(buildSettlementPreparationVm(input).progress).toMatchObject({ assignedLines: 0, includedLines: 0 });
    const zero = buildSettlementPreparationVm({ ...input, documents: [], report: { ...input.report, zero_expense_declaration_valid: true, zero_expense_allocation_ids: ["allocation-1"] } });
    expect(zero.progress).toMatchObject({ assignedLines: 1, includedLines: 1 });
    expect(zero.progress?.lines?.[0].label).toBe("Sin gasto declarado");
    expect(zero.progress?.tasks.find(task => task.id === "receipts")?.metrics).toMatchObject([{ completed: 0, total: 0 }, { completed: 0, total: 0 }]);
    const fiscal = { ...input, documents: [makeDocument("allocation-1")], receipts: [makeReceipt("allocation-1", true)], report: makeReport() };
    const duplicate = buildSettlementPreparationVm({ ...fiscal, receipts: [{ ...fiscal.receipts[0], duplicate_classification_reason: "FISCAL_MATCH", receipt: { ...fiscal.receipts[0].receipt, duplicate_status: "DUPLICATE_CONFIRMED" } }] });
    expect(duplicate.progress).toMatchObject({ assignedLines: 1, includedLines: 0 });
    expect(duplicate.progress?.lines?.[0].label).toMatch(/Requiere revisión/);
    const secondDocument = makeDocument("allocation-1", { id: "second" });
    const secondReview = { ...makeReceipt("allocation-1", false), receipt: { ...makeReceipt("allocation-1", false).receipt, id: "second-receipt", document_id: "second" } };
    expect(buildSettlementPreparationVm({ ...fiscal, documents: [...fiscal.documents, secondDocument], receipts: [...fiscal.receipts, secondReview] }).progress).toMatchObject({ assignedLines: 1, includedLines: 1 });
    const moved = buildSettlementPreparationVm({ ...fiscal, receipts: [{ ...fiscal.receipts[0], receipt: { ...fiscal.receipts[0].receipt, request_allocation_id: "allocation-2" } }] });
    expect(moved.progress?.lines).toMatchObject([{ assigned: false, included: false }, { assigned: true, included: false }]);
    expect(moved.progress?.lines?.[0].explanation).toMatch(/Existe una fila/);
    for (const report of [null, { ...input.report, zero_expense_declaration_valid: false, zero_expense_allocation_ids: ["allocation-1"] }]) {
      expect(buildSettlementPreparationVm({ ...input, report, progressResourcesReady: false }).progress).toMatchObject({ assignedLines: null, includedLines: null });
    }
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
    expect(vm.progress?.tasks.find((task) => task.id === "report")).toMatchObject({ label: "Informe generado", state: "complete" });
    expect(vm.progress?.send?.state).toBe("review");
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

    expect(withoutExtrasBlocker.pendingItems).toEqual([]);
    for (const vm of [withoutExtrasBlocker, withExtrasBlocker]) {
      expect(vm.readiness.isReady).toBe(false);
      expect(vm.locks.canGenerate).toBe(false);
      expect(vm.locks.canSubmit).toBe(false);
      expect(vm.lineTasks.every(task => task.nextAction === null && task.blocker === null)).toBe(true);
      expect(vm.progress?.resourcesReady).toBe(false);
      expect(vm.progress?.tasks.every(task => task.state === "checking" && !task.action)).toBe(true);
    }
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
