import { describe, expect, it } from "vitest";
import type { RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";
import {
  SETTLEMENT_LINE_TASK_STATE,
  SETTLEMENT_PREPARATION_STEP,
  buildSettlementPreparationVm,
  resolveSettlementNextAction,
  type BuildSettlementPreparationVmInput,
} from "@/lib/settlement-preparation-vm";
import { emptyRefund } from "@/test-utils/global-refund";
import type { RequestAllocation, RequestDocument, RequestStatus, RequestReceiptReview, RequestRenditionReport, RequestRenditionRow } from "@/types/requests";

const REQUEST_ID = "request-ta";

function line(id: string): RequestAllocation {
  return { id, budget_planning_line_id: `poa-${id}`, amount: 100, currency: "PEN", budget_month: 10, payment_request_id: REQUEST_ID,
    fiscal_year: 2026, org_unit_id: "unit", sort_order: 1, budgetPlanningLine: null, planning_line: null, org_unit: null,
    documents: [], payment_execution: null };
}

function document(id: string, allocationId: string, overrides: Partial<RequestDocument> = {}): RequestDocument {
  return { id, payment_request_id: REQUEST_ID, request_allocation_id: allocationId, document_category: "INVOICE", safe_filename: `${id}.pdf`,
    original_filename: `${id}.pdf`, mime_type: "application/pdf", size_bytes: 10, storage_provider: "DRIVE", upload_status: "PERMANENT",
    created_at: "2026-10-23T00:00:00Z", ...overrides };
}

function review(documentId: string, allocationId: string): RequestReceiptReview {
  return { receipt: { id: `receipt-${documentId}`, request_id: REQUEST_ID, request_allocation_id: allocationId, document_id: documentId,
    receipt_type: "INVOICE", issuer_document_type: "RUC", issuer_document_number: "20123456789", issuer_name: "Proveedor", series: "F001",
    number: documentId, issue_date: "2026-10-23", amount: 10, currency: "PEN", duplicate_status: "UNIQUE", ocr_status: "COMPLETED",
    corrected_fields: null, confirmed_by_id: "user", confirmed_at: "2026-10-23T00:00:00Z" }, latest_extraction: null, duplicate_candidates: [] };
}

function row(id: string, allocationId: string, documentId: string, overrides: Partial<RequestRenditionRow> = {}): RequestRenditionRow {
  return { id, report_id: "report-ta", request_id: REQUEST_ID, request_allocation_id: allocationId, request_document_id: documentId,
    request_receipt_id: `receipt-${documentId}`, request_ocr_extraction_id: null, row_type: "OCR_RECEIPT", purchase_date: "2026-10-23",
    provider_name: "Proveedor", receipt_number: "F001-1", detail: "Compra", amount: 10, currency: "PEN", review_status: "CONFIRMED",
    source_snapshot: { source: "OCR_RECEIPT", receipt_id: `receipt-${documentId}`, document_id: documentId, request_allocation_id: allocationId, currency: "PEN" },
    created_at: "2026-10-23T00:00:00Z", updated_at: "2026-10-23T00:00:00Z", ...overrides };
}

function report(rows: RequestRenditionRow[] = []): RequestRenditionReport {
  return { id: "report-ta", request_id: REQUEST_ID, status: "DRAFT", total_amount: rows.reduce((sum, item) => sum + item.amount, 0), currency: "PEN",
    settlement_report_document_id: null, drive_sync_status: "PENDING", drive_sync_error: null, submitted_at: null, exported_at: null, rows,
    totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] };
}

function input(overrides: Partial<BuildSettlementPreparationVmInput> = {}, lines = ["a", "b"]): BuildSettlementPreparationVmInput {
  return { request: { id: REQUEST_ID, status: "DRAFT", currency: "PEN", allocations: lines.map(line) },
    activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, documents: [], receipts: [], report: report(), resourcesReady: true,
    requestDataComplete: true, documentChecklistComplete: true, ...overrides };
}

function guided(coherent: boolean): RenditionGuidedSnapshot {
  return { requestId: REQUEST_ID, context: {}, frame: "1", items: [], canEdit: true, canWriteRefund: true, canGenerate: false,
    generated: false, generatedAligned: false, proof: { loading: false, persistedEligibleCount: 0 },
    finance: { loading: false, error: null, known: true, coherent, legacyBlocked: false, reconciliationRequired: false,
      noRefundRequired: false, required: "42.00", pending: "42.00", currency: "PEN", eligibleProofCount: 0, canFinalize: false, canSend: false } };
}

describe("TA1: líneas POA sin sustento y constancia de devolución", () => {
  it("lists a task naming the line without support and gates the refund proof until those lines are resolved", () => {
    const tasks = buildSettlementPreparationVm(input({ guidedSnapshot: guided(false) })).progress!.tasks;
    const lineTask = tasks.find(task => task.label.includes("Línea POA 2"));
    expect(lineTask).toBeDefined();
    expect(lineTask!.explanation).toMatch(/comprobante/);
    expect(lineTask!.explanation).toMatch(/Sin gasto/);
    expect(lineTask!.action).toMatchObject({ targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, targetId: "settlement-documents-b", allocationId: "b" });
    // «Sin gasto» lives in step 3, so the guide must say where each option is.
    expect(lineTask!.explanation).toBe("Esta línea POA no tiene comprobantes ni la marca «Sin gasto». Adjunta un comprobante en el paso 2, o márcala «Sin gasto» en el paso 3 (si ya adjuntaste uno y no lo usarás, elimínalo antes).");
    expect(lineTask!.action?.message).toBe("Adjunta un comprobante en el paso 2, o márcala «Sin gasto» en el paso 3 (si ya adjuntaste uno y no lo usarás, elimínalo antes).");
    expect(lineTask!.action?.instruction).toBe(`Adjunta un comprobante en el paso 2 o marca «Sin gasto» en el paso 3 para ${lineTask!.label.replace(/^Sustentar /, "")}`);
    const proof = tasks.find(task => task.id === "refund-proof")!;
    expect(proof.action).toBeUndefined();
    expect(proof.explanation).toMatch(/Primero resuelve los pendientes de las líneas/);
  });

  it("keeps the refund proof actionable once the report is coherent and lists no line task for a declared line", () => {
    const zero = { ...report(), zero_expense_declaration_valid: true, zero_expense_allocation_ids: ["a", "b"] };
    const tasks = buildSettlementPreparationVm(input({ guidedSnapshot: guided(true), report: zero })).progress!.tasks;
    expect(tasks.find(task => task.id === "refund-proof")?.action).toMatchObject({ targetId: "global-return-proof-upload" });
    expect(tasks.some(task => task.label.includes("Línea POA"))).toBe(false);
  });
});

describe("TA5: archivos que todavía se suben", () => {
  it("shows an in-progress state instead of asking for a new upload while the file is still uploading", () => {
    const vm = buildSettlementPreparationVm(input({ report: null, documents: [document("pending-doc", "a", { upload_status: "SYNC_PENDING" })] }, ["a"]));
    const task = vm.lineTasks[0];
    expect(task.state).toBe(SETTLEMENT_LINE_TASK_STATE.PROCESSING);
    expect(`${task.nextAction} ${task.blocker}`).not.toMatch(/Adjunta un comprobante|Falta al menos un comprobante/);
    expect(vm.progress!.lines![0].label).toBe("Archivo en proceso de carga");
  });

  it("keeps asking for a receipt when the only file failed or was deleted", () => {
    for (const overrides of [{ upload_status: "FAILED" }, { deleted_at: "2026-10-24T00:00:00Z" }]) {
      const vm = buildSettlementPreparationVm(input({ report: null, documents: [document("gone", "a", overrides)] }, ["a"]));
      expect(vm.lineTasks[0]).toMatchObject({ state: SETTLEMENT_LINE_TASK_STATE.NEEDS_RECEIPT, nextAction: "Adjunta un comprobante" });
    }
  });

  it("does not show a finished SYNCED file as still uploading", () => {
    const vm = buildSettlementPreparationVm(input({ report: null, documents: [document("synced", "a", { upload_status: "SYNCED" })] }, ["a"]));
    expect(vm.lineTasks[0].state).not.toBe(SETTLEMENT_LINE_TASK_STATE.PROCESSING);
    expect(vm.progress!.lines![0].label).not.toBe("Archivo en proceso de carga");
  });
});

describe("TA6: destino coherente de «falta registrar en el informe»", () => {
  it("sends a pending manual expense to step 2 in both the line item and the global call to action", () => {
    const vm = buildSettlementPreparationVm(input({ report: report(), documents: [document("cash", "a", { document_category: "CASH_RECEIPT" })] }, ["a"]));
    expect(vm.pendingItems[0]).toMatchObject({ targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, targetId: "settlement-documents-a" });
    expect(vm.cta.targetStep).toBe(SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS);
  });

  it("sends an invalid saved row to step 3 with the anchor of that row", () => {
    const vm = buildSettlementPreparationVm(input({ documents: [document("inv", "a")], receipts: [review("inv", "a")],
      report: report([row("row-a", "a", "inv", { purchase_date: "no-es-una-fecha" })]) }, ["a"]));
    expect(vm.lineTasks[0].state).toBe(SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW);
    expect(vm.pendingItems[0]).toMatchObject({ targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, targetId: "rendition-row-row-a" });
  });

  it("sends a confirmed receipt that is not in the report to its include control, in the line item and the call to action", () => {
    const vm = buildSettlementPreparationVm(input({ documents: [document("inv", "a", { document_category: "RECEIPT" })], receipts: [review("inv", "a")] }, ["a"]));
    expect(vm.pendingItems[0]).toMatchObject({ targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, targetId: "rendition-include-receipt-inv" });
    expect(vm.cta.targetStep).toBe(SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT);
  });
});

describe("TA3: saldo que no contradice la devolución", () => {
  const refundResource = (patch: Partial<ReturnType<typeof emptyRefund>> = {}) => ({ data: { ...emptyRefund(), ...patch }, loading: false, error: null });

  it("exposes the refund amount to return with the same value and flags it as provisional when the rows are not coherent", () => {
    const base = input({ report: report([row("row-a", "a", "inv")]), documents: [document("inv", "a")], receipts: [review("inv", "a")], globalRefund: refundResource() }, ["a"]);
    expect(buildSettlementPreparationVm(base).totals.refund).toEqual({ amount: 100, provisional: false });
    const provisional = input({ ...base, globalRefund: refundResource({ accepted_rows_coherent: false }) }, ["a"]);
    expect(buildSettlementPreparationVm(provisional).totals.refund).toEqual({ amount: 100, provisional: true });
  });

  it("exposes no refund when the read is unavailable or there is nothing to return", () => {
    const base = input({ report: report(), globalRefund: refundResource({ required: "0.00", pending: "0.00" }) }, ["a"]);
    expect(buildSettlementPreparationVm(base).totals.refund).toBeUndefined();
    expect(buildSettlementPreparationVm(input({ report: report() }, ["a"])).totals.refund).toBeUndefined();
  });
});

describe("TA7: motivo de la observación", () => {
  const observed = (observations: { comment: string; is_resolved: boolean }[], status: RequestStatus = "OBSERVED") =>
    buildSettlementPreparationVm(input({ request: { id: REQUEST_ID, status, currency: "PEN", allocations: [line("a")], observations } })).progress!.observation;

  it("carries only the open observation comments while the rendition is OBSERVED", () => {
    expect(observed([{ comment: "Falta el RUC en la línea 1", is_resolved: false }, { comment: "Ya corregido", is_resolved: true }]))
      .toEqual({ comments: ["Falta el RUC en la línea 1"] });
    expect(observed([])).toEqual({ comments: [] });
  });

  it("carries nothing when the rendition is not observed", () => {
    expect(observed([{ comment: "Antiguo", is_resolved: false }], "DRAFT")).toBeUndefined();
  });
});

describe("TA2: siguiente acción siempre accionable", () => {
  it("falls back to the first pending item with a target, phrased as an instruction that names the POA line", () => {
    const vm = buildSettlementPreparationVm(input({}, ["a"]));
    expect(vm.progress!.tasks.find(task => task.state !== "complete")?.action).toBeUndefined();
    const next = resolveSettlementNextAction(vm);
    expect(next?.instruction).toMatch(/^Adjunta un comprobante/);
    expect(next?.instruction).toContain("Línea POA 1");
    expect(next?.action).toBe(vm.pendingItems[0]);
  });

  it("points to sending to review once every task is complete", () => {
    const vm = buildSettlementPreparationVm(input({}, ["a"]));
    vm.progress!.tasks = vm.progress!.tasks.map(task => ({ ...task, state: "complete" as const }));
    expect(resolveSettlementNextAction(vm)).toMatchObject({ instruction: "Enviar a revisión",
      action: { targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, allocationId: null } });
  });

  it("offers no next action while data loads or when the rendition cannot be edited", () => {
    expect(resolveSettlementNextAction(buildSettlementPreparationVm(input({ resourcesReady: false })))).toBeNull();
    expect(resolveSettlementNextAction(buildSettlementPreparationVm(input({ request: { id: REQUEST_ID, status: "SUBMITTED", currency: "PEN", allocations: [line("a")] } })))).toBeNull();
  });
});
