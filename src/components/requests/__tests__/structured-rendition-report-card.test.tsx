import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StructuredRenditionReportCard } from "@/components/requests/structured-rendition-report-card";
import { api, ApiRequestError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { emptyRefund, noRefundRead, refundProof as baseRefundProof } from "@/test-utils/global-refund";
import { projectRenditionGuidance, type RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";
import type { GlobalRefundCurrentRead, GlobalRefundRead, PatchGlobalRefundInput } from "@/types/global-refund";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
import { globalRefundReportSource } from "@/lib/global-refund";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_SCOPE_TYPE,
  LINE_RETURN_VALIDATION_STATUS,
  REQUEST_RECEIPT_DUPLICATE_STATUS,
  REQUEST_RECEIPT_OCR_STATUS,
  REQUEST_RENDITION_REPORT_STATUS,
  REQUEST_RENDITION_ROW_REVIEW_STATUS,
  REQUEST_RENDITION_ROW_TYPE,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestAllocation,
  type RequestDocument,
  type RequestReceiptReview,
  type RequestRenditionReport,
  type RequestRenditionRow,
} from "@/types/requests";

const mocks = vi.hoisted(() => ({
  addReceiptRow: vi.fn(),
  createManualRow: vi.fn(),
  deleteLineReturn: vi.fn(),
  deleteRow: vi.fn(),
  documents: [] as RequestDocument[],
  generateReport: vi.fn(),
  receipts: [] as RequestReceiptReview[],
  refetchDocuments: vi.fn(),
  refetchReceipts: vi.fn(),
  refetchReport: vi.fn(),
  refetchReportOrThrow: vi.fn(),
  replaceReport: vi.fn(),
  report: null as RequestRenditionReport | null,
  reportError: null as Error | null,
  reportLoading: false,
  documentsLoading: false,
  documentsFetched: true,
  documentsError: null as Error | null,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  updateRow: vi.fn(),
  uploadDocument: vi.fn(),
  upsertLineReturn: vi.fn(),
  upsertDocument: vi.fn(),
  validateReport: vi.fn(),
  canDeclareZero: false,
  globalData: null as GlobalRefundRead | null,
  globalError: null as string | null,
  globalRefetch: vi.fn<() => Promise<GlobalRefundRead | null>>(),
  globalReadAfterWrite: vi.fn<() => Promise<GlobalRefundRead | null>>(),
}));

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn(), documentBlob: vi.fn() } };
});
vi.mock("@/hooks/use-global-refund", () => ({
  useGlobalRefund: () => ({ data: mocks.globalData, error: mocks.globalError, loading: false,
    hasGlobalHistory: Boolean(mocks.globalData?.refund_id), context: "report-card-offline",
    refetch: mocks.globalRefetch, refetchAfterWrite: mocks.globalReadAfterWrite }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
  },
}));

vi.mock("@/hooks/use-requests", () => ({
  canDeclareRenditionZeroExpense: () => mocks.canDeclareZero,
  useRequestDocuments: () => ({ documents: mocks.documents, hasFetched: mocks.documentsFetched, error: mocks.documentsError, isLoading: mocks.documentsLoading, isRefreshing: false, refetch: mocks.refetchDocuments, upsertDocument: mocks.upsertDocument }),
  useRequestReceiptReviews: () => ({ receipts: mocks.receipts, hasFetched: true, error: null, isLoading: false, isRefreshing: false, refetch: mocks.refetchReceipts }),
  useRequestRenditionReport: () => ({ report: mocks.report, error: mocks.reportError, isLoading: mocks.reportLoading, isRefreshing: false, refetch: mocks.refetchReport, refetchOrThrow: mocks.refetchReportOrThrow, replaceReport: mocks.replaceReport, upsertReportRow: vi.fn() }),
  useRequestRenditionReportActions: () => ({
    addReceiptRow: mocks.addReceiptRow,
    createManualRow: mocks.createManualRow,
    deleteLineReturn: mocks.deleteLineReturn,
    deleteRow: mocks.deleteRow,
    error: null,
    generateReport: mocks.generateReport,
    isLoading: false,
    updateRow: mocks.updateRow,
    upsertLineReturn: mocks.upsertLineReturn,
    validateReport: mocks.validateReport,
  }),
  useUploadRequestDocument: () => ({ uploadDocument: mocks.uploadDocument, isLoading: false, error: null }),
}));

function makeAllocation(overrides: Partial<RequestAllocation> = {}): RequestAllocation {
  return {
    id: "allocation-1",
    payment_request_id: "request-1",
    budget_planning_line_id: "line-1",
    amount: 300,
    currency: REQUEST_CURRENCY.PEN,
    budget_month: 6,
    fiscal_year: 2026,
    org_unit_id: "org-1",
    sort_order: 1,
    budgetPlanningLine: null,
    planning_line: {
      id: "line-1",
      line_code: "POA-001",
      resource_description: "Materiales de campo",
      total_cost: 300,
      status: "APPROVED",
      fiscal_year: { id: "fy-1", year: 2026, status: "OPEN" },
      org_unit: { id: "org-1", code: "UO", name: "Unidad" },
      category: { id: "cat-1", code: "CAT", name: "Categoría" },
      program: { id: "program-1", code: "PRG", name: "Programa" },
      action: { id: "action-1", name: "Acción" },
      territory: null,
      monthly_summary: [],
    },
    org_unit: { id: "org-1", code: "UO", name: "Unidad" },
    payment_execution: null,
    ...overrides,
  };
}

function makeRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "request-1",
    request_code: "SOL-001",
    sequential_number: "1",
    request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 300,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Rendición de anticipo",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budgetPlanningLine: null,
    budget_month: null,
    organizational_unit_id: null,
    organizationalUnit: null,
    scheduled_rendition_at: null,
    related_request_id: "advance-1",
    relatedRequest: { id: "advance-1", request_code: "ANT-1", sequential_number: "1", request_type: REQUEST_TYPE.ADVANCE,
      status: REQUEST_STATUS.PAID, requested_amount: 125.5, currency: REQUEST_CURRENCY.PEN, concept: "Anticipo pagado",
      requester_id: "user-1", created_at: "2026-06-01T00:00:00.000Z" },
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
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-06-01T00:00:00.000Z",
    allocations: [makeAllocation()],
    ...overrides,
  };
}

function makeTwoAllocationRequest(): PaymentRequest {
  return makeRequest({
    requested_amount: 800,
    allocations: [
      makeAllocation({ id: "allocation-1", budget_planning_line_id: "line-1", amount: 300, sort_order: 1 }),
      makeAllocation({
        id: "allocation-2",
        budget_planning_line_id: "line-2",
        amount: 500,
        sort_order: 2,
        planning_line: {
          ...makeAllocation().planning_line!,
          id: "line-2",
          line_code: "POA-002",
          resource_description: "Pasajes regionales",
        },
      }),
    ],
  });
}

function makeDocument(overrides: Partial<RequestDocument> = {}): RequestDocument {
  return {
    id: "document-1",
    payment_request_id: "request-1",
    request_allocation_id: "allocation-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    safe_filename: "comprobante.pdf",
    scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
    original_filename: "Comprobante.pdf",
    mime_type: "application/pdf",
    size_bytes: 1024,
    storage_provider: "DRIVE",
    upload_status: "PERMANENT",
    created_at: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRow(overrides: Partial<RequestRenditionRow> = {}): RequestRenditionRow {
  return {
    id: "row-1",
    report_id: "report-1",
    request_id: "request-1",
    request_allocation_id: "allocation-1",
    request_document_id: "document-1",
    request_receipt_id: "receipt-1",
    request_ocr_extraction_id: "ocr-1",
    row_type: REQUEST_RENDITION_ROW_TYPE.OCR_RECEIPT,
    purchase_date: "2026-06-02",
    provider_name: "Proveedor SAC",
    receipt_number: "F001-123",
    detail: "Compra de materiales",
    amount: 125.5,
    currency: REQUEST_CURRENCY.PEN,
    review_status: REQUEST_RENDITION_ROW_REVIEW_STATUS.SUBMIT_READY,
    source_snapshot: null,
    created_at: "2026-06-02T00:00:00.000Z",
    updated_at: "2026-06-02T00:00:00.000Z",
    ...overrides,
  };
}

function makeReceiptReview(overrides: Partial<RequestReceiptReview> = {}): RequestReceiptReview {
  return {
    receipt: {
      id: "receipt-1",
      request_id: "request-1",
      request_allocation_id: null,
      document_id: "document-1",
      receipt_type: "INVOICE",
      issuer_document_type: "RUC",
      issuer_document_number: "20123456789",
      issuer_name: "Proveedor SAC",
      series: "F001",
      number: "123",
      issue_date: "2026-06-02",
      amount: 125.5,
      currency: REQUEST_CURRENCY.PEN,
      duplicate_status: REQUEST_RECEIPT_DUPLICATE_STATUS.UNIQUE,
      ocr_status: REQUEST_RECEIPT_OCR_STATUS.SUCCESS,
      corrected_fields: null,
      confirmed_by_id: null,
      confirmed_at: null,
    },
    latest_extraction: {
      id: "ocr-1",
      provider: "LOCAL",
      status: REQUEST_RECEIPT_OCR_STATUS.SUCCESS,
      confidence: 0.92,
      error_message: null,
      extracted_fields: null,
      created_at: "2026-06-02T00:00:00.000Z",
      updated_at: "2026-06-02T00:00:00.000Z",
    },
    duplicate_candidates: [],
    ...overrides,
  };
}

function makeReport(overrides: Partial<RequestRenditionReport> = {}): RequestRenditionReport {
  const rows = overrides.rows ?? [makeRow()];
  return {
    id: "report-1",
    request_id: "request-1",
    status: REQUEST_RENDITION_REPORT_STATUS.READY,
    total_amount: 125.5,
    currency: REQUEST_CURRENCY.PEN,
    settlement_report_document_id: null,
    drive_sync_status: "SYNC_PENDING",
    drive_sync_error: null,
    submitted_at: null,
    exported_at: null,
    rows,
    totals: {
      total_amount: 125.5,
      by_allocation: [{ request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 125.5, row_count: 1, has_rows: true }],
      missing_allocations: [],
    },
    allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 125.5, row_count: 1, has_rows: true }],
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, reject, resolve };
}

function makeReturnDraftReport(overrides: Partial<RequestRenditionReport> = {}): RequestRenditionReport {
  return makeReport({
    status: REQUEST_RENDITION_REPORT_STATUS.OBSERVED,
    allocation_coverage: [{
      request_allocation_id: "allocation-1", planned_amount: 300,
      row_total_amount: 290, paid_base_amount: 300, rendered_amount: 290,
      expected_return_amount: 10, returned_amount: 0, excess_amount: 0,
      row_count: 1, has_rows: true, line_return: null,
      return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF,
    }],
    ...overrides,
  });
}

// Fuentes originales del anticipo, distintas de la asignación destino del informe.
function refundProof(id: string, overrides: Partial<RequestDocument> = {}) {
  return baseRefundProof(id, { upload_status: "PERMANENT", ...overrides });
}

function bankRead(required = "175.00"): GlobalRefundCurrentRead {
  return { ...emptyRefund(), current_outcome: "RETURN", evidence_contract_version: 2,
    evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true }, required, pending: required, sources: [{
    source_allocation_id: "advance-source-1", origin_execution_id: "advance-execution-1",
    budget_planning_line_id: "line-1", line_code: "POA-001", resource_description: "Materiales de campo",
    org_unit_id: "org-1", fiscal_year: 2026, currency: "PEN", original_amount: "300.00",
    original_amount_pen: "300.00", required_return_amount: required, required_return_amount_pen: required,
    registered_return_amount: "0.00", remaining_return_amount: required,
  }] };
}

/** Lectura real del servidor: EXACT sin registro de devolución; enviar solo con el informe generado. */
function exactRead(generated = false): GlobalRefundCurrentRead {
  const bank = bankRead("0.00");
  return { ...noRefundRead("EXACT", generated), evidence_contract_version: bank.evidence_contract_version, evidence_capability: bank.evidence_capability,
    sources: bank.sources.map(source => ({ ...source, original_amount: "125.50", original_amount_pen: "125.50" })) };
}

function prepareBankEditor(required = "175.00") {
  mocks.globalData = bankRead(required);
  mocks.report = makeReport({ status: "OBSERVED", rows: [makeRow({ amount: 125 })],
    total_amount: 125, totals: { total_amount: 125, by_allocation: [], missing_allocations: [] } });
  mocks.documents = [makeDocument(), refundProof("proof-1", { payment_request_id: "request-1" })];
  useAuthStore.setState({ user: { id: "user-1", firstName: "Actor", lastName: "Prueba", email: null,
    documentNumber: "synthetic", role: { code: "SOLICITANTE_EPE", name: "Solicitante" },
    onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic-offline", isLoading: false });
}

function bankRequest(overrides: Partial<PaymentRequest> = {}) {
  return makeRequest({ ...overrides, relatedRequest: { ...makeRequest().relatedRequest!, requested_amount: 300 } });
}

function addBankDraft(amount = "175", justification = "Saldo no utilizado") {
  fireEvent.change(screen.getByLabelText("Importe asignado POA-001"), { target: { value: amount } });
  setBankNote(justification);
  openBankProofs();
  fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("checkbox")[0]);
  closeBankProofs();
  expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
}

function setBankNote(text: string) {
  fireEvent.click(screen.getByRole("button", { name: "Justificación línea POA-001" }));
  fireEvent.change(screen.getByLabelText("Justificación por fuente"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: text.trim() ? "Aplicar al borrador" : "Cancelar" }));
}

function openBankProofs() { fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" })); }
function closeBankProofs() { fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" })); }

function bankCommand(index = 0): PatchGlobalRefundInput {
  return vi.mocked(api.patch).mock.calls[index][1] as PatchGlobalRefundInput;
}

function savedBankRead(): GlobalRefundCurrentRead {
  const body = bankCommand(vi.mocked(api.patch).mock.calls.length - 1);
  const removed = body.movements.length === 0;
  return { ...bankRead(), refund_id: "global-refund-1", revision: String(vi.mocked(api.patch).mock.calls.length),
    registered: removed ? "0.00" : "175.00", pending: removed ? "175.00" : "0.00",
    movements: body.movements.map(row => ({ ...row, operation_reference: row.operation_reference ?? null,
      splits: row.splits.map(split => ({ ...split, amount_pen: split.amount })) })) };
}

describe("StructuredRenditionReportCard", () => {
  it("source actions use exact server provenance and preserve exclusion without deleting files", async () => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()];
    mocks.receipts = [makeReceiptReview({ source_confirmation: { classification: "COHERENT_INCLUDED", request_id: "request-1", document_id: "document-1", receipt_id: "receipt-1", report_id: "report-1", row_id: "row-1", expectation: "a".repeat(64), access: "READ", can_save_confirm: false, guarded_reason: null } })];
    const edit = vi.fn();
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={edit} />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar en paso 2" }));
    expect(edit).toHaveBeenCalledWith({ requestId: "request-1", documentId: "document-1", receiptId: "receipt-1", intent: "EDIT_FISCAL" });
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Excluir del informe" })).toBeEnabled();
    expect(mocks.updateRow).not.toHaveBeenCalled();
    expect(mocks.deleteRow).not.toHaveBeenCalled();
  });

  function coherentSourceReceipt() {
    return makeReceiptReview({ source_confirmation: { classification: "COHERENT_INCLUDED", request_id: "request-1", document_id: "document-1", receipt_id: "receipt-1", report_id: "report-1", row_id: "row-1", expectation: "a".repeat(64), access: "READ", can_save_confirm: false, guarded_reason: null } });
  }

  it("smoke step 2A: «Ver sustento» opens the row's exact file read-only", async () => {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:sustento") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    vi.mocked(api.documentBlob).mockResolvedValue({ blob: new Blob(["%PDF"], { type: "application/pdf" }), filename: "comprobante-demo.pdf" });
    mocks.report = makeReport({ status: "DRAFT" });
    mocks.documents = [makeDocument({ id: "other-document", request_allocation_id: "allocation-1" }), makeDocument()];
    mocks.receipts = [coherentSourceReceipt()];
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ver sustento" }));
    const viewer = screen.getByRole("dialog", { name: "Ver sustento" });
    expect(within(viewer).getByText("Documento original, sin edición.")).toBeInTheDocument();
    expect(await within(viewer).findByTitle("Vista del documento actual")).toHaveAttribute("src", "blob:sustento");
    expect(api.documentBlob).toHaveBeenCalledExactlyOnceWith("/requests/request-1/documents/document-1/preview", expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(within(viewer).queryByRole("textbox")).not.toBeInTheDocument();
    expect(mocks.updateRow).not.toHaveBeenCalled();
    expect(mocks.deleteRow).not.toHaveBeenCalled();
  });

  it("smoke step 7: «Excluir del informe» asks with the same verb and Cancel keeps the row and its file", async () => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()];
    mocks.receipts = [coherentSourceReceipt()];
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Excluir del informe" }));
    const dialog = screen.getByRole("dialog", { name: "Excluir fila del informe" });
    expect(within(dialog).getByText(/el documento de sustento permanecerá adjunto/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Excluir del informe" })).toBeEnabled();
    expect(within(dialog).queryByRole("button", { name: /Quitar/ })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.deleteRow).not.toHaveBeenCalled();
    expect(screen.getByText("Compra de materiales")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver sustento" })).toBeInTheDocument();
  });

  it("excluding a receipt row reloads the receipts so the source shows its current state", async () => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()];
    mocks.receipts = [coherentSourceReceipt()];
    mocks.deleteRow.mockResolvedValue(undefined);
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Excluir del informe" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Excluir fila del informe" })).getByRole("button", { name: "Excluir del informe" }));
    await waitFor(() => expect(mocks.deleteRow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.refetchReceipts).toHaveBeenCalled());
  });

  it("a failed reload after removing a row does not report the removal as failed", async () => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()];
    mocks.receipts = [coherentSourceReceipt()];
    mocks.deleteRow.mockResolvedValue(undefined);
    mocks.refetchReceipts.mockRejectedValueOnce(new Error("network"));
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Excluir del informe" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Excluir fila del informe" })).getByRole("button", { name: "Excluir del informe" }));
    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalledWith("Fila retirada, pero no se pudo actualizar la vista. Recarga la página para ver el estado vigente."));
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Fila retirada del informe");
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("manual rows keep the «Quitar» wording for their removal dialog", async () => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()]; mocks.receipts = [];
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Quitar" }));
    const dialog = screen.getByRole("dialog", { name: "Quitar fila del informe" });
    expect(within(dialog).getByRole("button", { name: "Quitar fila" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(mocks.deleteRow).not.toHaveBeenCalled();
  });

  describe("«Sin gasto en esta POA» for the owner", () => {
    const zeroReport = () => makeReport({ status: "DRAFT", rows: [], zero_expense_allocation_ids: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] },
      allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false }] });

    const twoLineRequest = () => makeRequest({ allocations: [makeAllocation(), makeAllocation({ id: "allocation-2", budget_planning_line_id: "line-2", sort_order: 2 })] });
    const twoLineReport = (zeroIds: string[]) => makeReport({ status: "DRAFT", rows: [], zero_expense_allocation_ids: zeroIds, zero_expense_declaration_valid: true,
      totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1", "allocation-2"].filter((id) => !zeroIds.includes(id)) },
      allocation_coverage: ["allocation-1", "allocation-2"].map((id) => ({ request_allocation_id: id, planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false })) });
    async function enabledZeroBoxes(count: number) {
      const boxes = await screen.findAllByRole("checkbox", { name: /Sin gasto en esta POA/ });
      expect(boxes).toHaveLength(count);
      await waitFor(() => boxes.forEach((box) => expect(box).toBeEnabled()));
      return boxes;
    }

    it("saves the declaration as soon as the owner ticks the line, without «Comprobar»", async () => {
      mocks.canDeclareZero = true; mocks.report = zeroReport(); mocks.documents = []; mocks.receipts = [];
      mocks.validateReport.mockResolvedValue({ ready: true, blockers: [] });
      const request = makeRequest({ allocations: [makeAllocation()] });
      render(<StructuredRenditionReportCard request={request} />);
      const [box] = await enabledZeroBoxes(1);
      fireEvent.click(box);
      await waitFor(() => expect(mocks.validateReport).toHaveBeenCalledTimes(1));
      expect(mocks.validateReport).toHaveBeenCalledWith("request-1", { zero_expense_allocation_ids: ["allocation-1"] }, request);
      await waitFor(() => expect(mocks.refetchReportOrThrow).toHaveBeenCalledWith({ background: true }));
      expect(screen.queryByText(/pendiente de validar/)).not.toBeInTheDocument();
    });

    it("keeps a saved «Sin gasto» ticked when only the reload afterwards fails", async () => {
      mocks.canDeclareZero = true; mocks.report = zeroReport(); mocks.documents = []; mocks.receipts = [];
      mocks.validateReport.mockResolvedValue({ ready: true, blockers: [] });
      mocks.refetchReportOrThrow.mockRejectedValueOnce(new Error("network"));
      render(<StructuredRenditionReportCard request={makeRequest({ allocations: [makeAllocation()] })} />);
      const [box] = await enabledZeroBoxes(1);
      fireEvent.click(box);
      await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalledWith("Se guardó «Sin gasto», pero no se pudo actualizar el informe. Recarga la página para ver el estado vigente."));
      expect(mocks.toastError).not.toHaveBeenCalled();
      expect(screen.getByRole("checkbox", { name: /Sin gasto en esta POA/ })).toBeChecked();
    });

    it("unticking sends the remaining set, which may be empty", async () => {
      mocks.canDeclareZero = true; mocks.report = twoLineReport(["allocation-1"]); mocks.documents = []; mocks.receipts = [];
      mocks.validateReport.mockResolvedValue({ ready: false, blockers: [] });
      const request = twoLineRequest();
      render(<StructuredRenditionReportCard request={request} />);
      const [first] = await enabledZeroBoxes(2);
      expect(first).toBeChecked();
      fireEvent.click(first);
      await waitFor(() => expect(mocks.validateReport).toHaveBeenCalledWith("request-1", { zero_expense_allocation_ids: [] }, request));
      expect(mocks.validateReport).toHaveBeenCalledTimes(1);
    });

    it("disables every line and shows «Guardando…» next to the toggled one while saving; a second toggle is ignored", async () => {
      mocks.canDeclareZero = true; mocks.report = twoLineReport([]); mocks.documents = []; mocks.receipts = [];
      const save = createDeferred<{ ready: boolean; blockers: [] }>();
      mocks.validateReport.mockReturnValueOnce(save.promise);
      render(<StructuredRenditionReportCard request={twoLineRequest()} />);
      const [first, second] = await enabledZeroBoxes(2);
      fireEvent.click(first);
      await waitFor(() => expect(first).toBeDisabled());
      expect(second).toBeDisabled();
      expect(screen.getAllByText("Guardando…")).toHaveLength(1);
      expect(first.closest("div")).toHaveTextContent("Guardando…");
      fireEvent.click(second);
      expect(mocks.validateReport).toHaveBeenCalledTimes(1);
      await act(async () => save.resolve({ ready: false, blockers: [] }));
      await waitFor(() => expect(screen.queryByText("Guardando…")).not.toBeInTheDocument());
      expect(mocks.validateReport).toHaveBeenCalledTimes(1);
    });

    it("rolls back to the saved selection and shows the API message when saving fails", async () => {
      mocks.canDeclareZero = true; mocks.report = zeroReport(); mocks.documents = []; mocks.receipts = [];
      mocks.validateReport.mockRejectedValueOnce(new Error("La línea tiene un comprobante adjunto."));
      render(<StructuredRenditionReportCard request={makeRequest({ allocations: [makeAllocation()] })} />);
      const [box] = await enabledZeroBoxes(1);
      fireEvent.click(box);
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("La línea tiene un comprobante adjunto."));
      await waitFor(() => expect(box).not.toBeChecked());
      expect(screen.queryByText("Guardando…")).not.toBeInTheDocument();
      expect(screen.queryByText(/pendiente de validar/)).not.toBeInTheDocument();
      expect(mocks.refetchReportOrThrow).not.toHaveBeenCalled();
    });

    it("explains how to unlock «Sin gasto» when the line has an attached receipt", async () => {
      mocks.canDeclareZero = true; mocks.report = zeroReport(); mocks.receipts = [];
      mocks.documents = [makeDocument({ request_allocation_id: "allocation-1" })];
      render(<StructuredRenditionReportCard request={makeRequest({ allocations: [makeAllocation()] })} />);
      expect(await screen.findByText("Elimina o marca como extra el comprobante de esta POA para marcarla sin gasto.")).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: /Sin gasto en esta POA/ })).toBeDisabled();
    });

    it("hides the control when the actor may not declare", async () => {
      mocks.canDeclareZero = false; mocks.report = zeroReport(); mocks.documents = []; mocks.receipts = [];
      render(<StructuredRenditionReportCard request={makeRequest({ allocations: [makeAllocation()] })} />);
      await screen.findByText("Filas del informe");
      expect(screen.queryByRole("checkbox", { name: "Sin gasto en esta POA" })).not.toBeInTheDocument();
    });
  });

  describe("report rows from a reviewed step 2 receipt", () => {
    const reviewedReceipt = () => { const review = makeReceiptReview(); review.receipt.confirmed_at = "2026-06-02T00:00:00.000Z"; return review; };

    it("offers only «Quitar del informe» for a coherent reviewed row, with the same confirmation", async () => {
      mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()]; mocks.receipts = [reviewedReceipt()];
      mocks.globalData = emptyRefund();
      render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
      const remove = await screen.findByRole("button", { name: "Quitar del informe" });
      expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Quitar" })).not.toBeInTheDocument();
      expect(screen.queryByText(/Revisión excepcional de esta fila/)).not.toBeInTheDocument();
      fireEvent.click(remove);
      const dialog = screen.getByRole("dialog", { name: "Quitar fila del informe" });
      expect(within(dialog).getByRole("button", { name: "Quitar fila" })).toBeInTheDocument();
    });

    it("keeps «Editar», the note and «Quitar» on an exceptional row", async () => {
      mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()]; mocks.receipts = [makeReceiptReview()];
      mocks.globalData = emptyRefund();
      render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
      expect(await screen.findByRole("button", { name: "Editar" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Quitar" })).toBeEnabled();
      expect(screen.getByText(/Revisión excepcional de esta fila/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Quitar del informe" })).not.toBeInTheDocument();
    });
  });

  it.each(["REPAIR_REQUIRED", "UNAVAILABLE"] as const)("source %s keeps exceptional editor and no invented step2 authority", async classification => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()];
    mocks.receipts = [makeReceiptReview({ source_confirmation: { classification, request_id: "request-1", document_id: "document-1", receipt_id: "receipt-1", report_id: "report-1", row_id: "row-1", expectation: null, access: "READ", can_save_confirm: false, guarded_reason: "Revisa la fuente histórica" } })];
    render(<StructuredRenditionReportCard request={makeRequest()} onEditReceiptSource={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Editar en paso 2" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    expect(screen.getByRole("dialog", { name: "Editar fila del informe" })).toBeInTheDocument();
  });
  beforeEach(() => {
    mocks.reportLoading = false;
    mocks.documentsLoading = false;
    mocks.documentsFetched = true;
    mocks.documentsError = null;
    vi.clearAllMocks();
    Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
    mocks.documents = [makeDocument()];
    mocks.receipts = [];
    mocks.report = makeReport();
    mocks.reportError = null;
    mocks.canDeclareZero = false;
    mocks.globalData = exactRead();
    mocks.globalError = null;
    mocks.globalRefetch.mockReset().mockImplementation(async () => mocks.globalData);
    mocks.globalReadAfterWrite.mockReset().mockImplementation(async () => mocks.globalData);
    vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "receipt-only" });
    useAuthStore.setState({ user: { id: "user-1", firstName: "Actor", lastName: "Prueba", email: null,
      documentNumber: "synthetic", role: { code: "SOLICITANTE_EPE", name: "Solicitante" },
      onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic-offline", isLoading: false });
  });

  it("Ver informe reads only canonical current ID even readonly EXPORTED and financial readiness unknown", async () => {
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.globalData = null;
    mocks.documents = ["historical-same-name", "generated-current"].map(id => makeDocument({ id,
      document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT, scope_type: "REQUEST", request_allocation_id: null,
      safe_filename: "informe.xlsx", original_filename: "informe.xlsx" }));
    vi.mocked(api.get).mockResolvedValue({ kind: "business-workbook", version: 1, projectionVersion: 1, sourceRevision: "a".repeat(64), warnings: [], documentId: "generated-current", filename: "informe.xlsx",
      sheets: ["Resumen", "Filas", "Totales POA", "Devoluciones"].map((name, i) => ({ id: String(i), name, rowCount: 0, columns: [], rows: [], merges: [] })) });
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} presentationContext="requester" readOnly />);
    expect(api.get).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ver informe" }));
    expect(await screen.findByRole("tab", { name: "Resumen" })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledExactlyOnceWith("/requests/request-1/documents/generated-current/preview?format=business-workbook", { signal: expect.any(AbortSignal), cache: "no-store" });
    expect(mocks.generateReport).not.toHaveBeenCalled(); expect(mocks.validateReport).not.toHaveBeenCalled();
    expect(mocks.refetchDocuments).not.toHaveBeenCalled(); expect(mocks.refetchReport).not.toHaveBeenCalled();
    expect(mocks.globalRefetch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([true, false])("operational GIOF preserves safe external original even same owner and readonly=%s", readOnly => {
    const actor = useAuthStore.getState().user!;
    useAuthStore.setState({ user: { ...actor, role: { code: "GIOF_GESTOR", name: "GIOF" } } });
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT", drive_web_url: "https://drive.google.com/file/d/synthetic/view" })];
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} presentationContext="giof" readOnly={readOnly} />);
    expect(screen.getByRole("link", { name: "Ver informe" })).toHaveAttribute("href", "https://drive.google.com/file/d/synthetic/view");
    expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it.each(["ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("%s non-owner reader gets the read-only business view and no management action", async role => {
    const actor = useAuthStore.getState().user!;
    useAuthStore.setState({ user: { ...actor, id: "oversight-1", role: { code: role, name: role } } });
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT", drive_web_url: "https://drive.google.com/file/d/synthetic/view" })];
    vi.mocked(api.get).mockResolvedValue({ kind: "business-workbook", version: 1, projectionVersion: 1, sourceRevision: "a".repeat(64), warnings: [], documentId: "generated-current", filename: "informe.xlsx",
      sheets: ["Resumen", "Filas", "Totales POA", "Devoluciones"].map((name, i) => ({ id: String(i), name, rowCount: 0, columns: [], rows: [], merges: [] })) });
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} presentationContext="reader" readOnly />);
    expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
    for (const name of [/Generar informe|Regenerar informe/, "Excluir del informe", "Editar", "Quitar", "Editar en paso 2", "Guardar devolución"])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver informe" }));
    expect(await screen.findByRole("tab", { name: "Resumen" })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledExactlyOnceWith("/requests/request-1/documents/generated-current/preview?format=business-workbook", { signal: expect.any(AbortSignal), cache: "no-store" });
    expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
    expect(mocks.generateReport).not.toHaveBeenCalled(); expect(mocks.deleteRow).not.toHaveBeenCalled();
  });

  const MANAGEMENT_CONTROLS = ["Excluir del informe", "Registrar un gasto manual", "Editar en paso 2", "Editar", "Quitar",
    /^(Generar informe|Regenerar informe|Regenerar informe actualizado|Reintentar generación)$/, "Guardar devolución"];
  /** A management control may be absent or rendered disabled, never usable. */
  function expectNoManagementControls() {
    for (const name of [...MANAGEMENT_CONTROLS, "Comprobar pendientes del informe"])
      for (const control of screen.queryAllByRole("button", { name })) expect(control).toBeDisabled();
  }

  it.each([["ADMIN_SISTEMA", "DRAFT"], ["ADMIN_SISTEMA", "EXPORTED"], ["AUDITOR_DIRECCION", "DRAFT"], ["AUDITOR_DIRECCION", "EXPORTED"]])(
    "%s non-owner with the reader audience gets no management even without readOnly (report %s)", async (role, status) => {
      const actor = useAuthStore.getState().user!;
      useAuthStore.setState({ user: { ...actor, id: "oversight-1", role: { code: role, name: role } } });
      mocks.report = makeReport({ status, settlement_report_document_id: status === "EXPORTED" ? "generated-current" : null } as Partial<RequestRenditionReport>);
      mocks.documents = [makeDocument(), ...(status === "EXPORTED" ? [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT", drive_web_url: "https://drive.google.com/file/d/synthetic/view" })] : [])];
      mocks.receipts = [coherentSourceReceipt()];
      render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} presentationContext="reader" onEditReceiptSource={vi.fn()} />);
      await screen.findByText("Compra de materiales");
      expectNoManagementControls();
      if (status === "EXPORTED") expect(screen.getByRole("button", { name: "Ver informe" })).toBeEnabled();
      expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
      expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
    });

  it.each(["ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("%s non-owner gets no management even when no audience is passed", async role => {
    const actor = useAuthStore.getState().user!;
    useAuthStore.setState({ user: { ...actor, id: "oversight-1", role: { code: role, name: role } } });
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()]; mocks.receipts = [coherentSourceReceipt()];
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} onEditReceiptSource={vi.fn()} />);
    await screen.findByText("Compra de materiales");
    expectNoManagementControls();
  });

  it("an owner keeps managing its own report rows when the card is editable", async () => {
    mocks.report = makeReport({ status: "DRAFT" }); mocks.documents = [makeDocument()]; mocks.receipts = [coherentSourceReceipt()];
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} presentationContext="requester" onEditReceiptSource={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Excluir del informe" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Editar en paso 2" })).toBeEnabled();
  });

  it("personal GIOF owner uses business view, not role-only external navigation", async () => {
    const actor = useAuthStore.getState().user!;
    useAuthStore.setState({ user: { ...actor, role: { code: "GIOF_GESTOR", name: "GIOF" } } });
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT" })];
    vi.mocked(api.get).mockResolvedValue({ kind: "business-workbook", version: 1, projectionVersion: 1, sourceRevision: "a".repeat(64), warnings: [], documentId: "generated-current", filename: "informe.xlsx",
      sheets: ["Resumen", "Filas", "Totales POA", "Devoluciones"].map((name, i) => ({ id: String(i), name, rowCount: 0, columns: [], rows: [], merges: [] })) });
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} presentationContext="requester" />);
    fireEvent.click(screen.getByRole("button", { name: "Ver informe" }));
    expect(await screen.findByRole("tab", { name: "Resumen" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
  });

  it("explicit audience hides actions for unknown actor, missing context and loading auth without fetching", () => {
    const actor = useAuthStore.getState().user!;
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT", drive_web_url: "https://drive.google.com/file/d/synthetic/view" })];
    useAuthStore.setState({ user: null });
    const view = render(<StructuredRenditionReportCard request={bankRequest()} presentationContext="requester" />);
    const expectNoAction = () => {
      expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
      expect(api.get).not.toHaveBeenCalled();
    };
    expectNoAction();
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} presentationContext="giof" />);
    expectNoAction();
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} />);
    expectNoAction();
    act(() => useAuthStore.setState({ user: actor }));
    expectNoAction();
    act(() => useAuthStore.setState({ isLoading: true }));
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} presentationContext="giof" />);
    expectNoAction();
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} presentationContext="requester" />);
    expectNoAction();
  });

  it("explicit personal audience nonowner never falls back to external original", () => {
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT", drive_web_url: "https://drive.google.com/file/d/synthetic/view" })];
    const view = render(<StructuredRenditionReportCard request={bankRequest({ requester_id: "other-owner" })} presentationContext="requester" />);
    expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={bankRequest({ requester_id: "other-owner" })} presentationContext="requester" readOnly />);
    expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.getByText(/Comprobante.pdf/)).toBeInTheDocument();
  });

  it("explicit audience change unmounts open personal preview and clears its private cache", async () => {
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: "SETTLEMENT_REPORT", drive_web_url: "https://drive.google.com/file/d/synthetic/view" })];
    vi.mocked(api.get).mockResolvedValue({ kind: "business-workbook", version: 1, projectionVersion: 1, sourceRevision: "a".repeat(64), warnings: [], documentId: "generated-current", filename: "informe.xlsx",
      sheets: ["Resumen", "Filas", "Totales POA", "Devoluciones"].map((name, i) => ({ id: String(i), name, rowCount: 0, columns: [], rows: [], merges: [] })) });
    const view = render(<StructuredRenditionReportCard request={bankRequest()} presentationContext="requester" />);
    fireEvent.click(screen.getByRole("button", { name: "Ver informe" }));
    expect(await screen.findByRole("tab", { name: "Resumen" })).toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ver informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} presentationContext="requester" />);
    fireEvent.click(screen.getByRole("button", { name: "Ver informe" }));
    expect(await screen.findByRole("tab", { name: "Resumen" })).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("hides Ver informe until current document metadata is ready and for deleted current file", () => {
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    mocks.documents = [makeDocument({ id: "generated-current", document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT })];
    mocks.documentsLoading = true;
    const view = render(<StructuredRenditionReportCard request={bankRequest()} readOnly />);
    expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
    mocks.documentsLoading = false; mocks.documents[0].deleted_at = "2026-11-01T00:00:00Z";
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} readOnly />);
    expect(screen.queryByRole("button", { name: "Ver informe" })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("loading availability masks unknown proof, coverage and generated metadata without missing or permission claims", () => {
    prepareBankEditor("42.00");
    mocks.documents = [];
    mocks.documentsLoading = true;
    mocks.documentsFetched = false;
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current" });
    const view = render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(/contexto actual no permite/)).not.toBeInTheDocument();
    expect(screen.queryByText("Documento generado pendiente")).not.toBeInTheDocument();
    expect(screen.queryByText(/Informe generado desactualizado:/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Regenerar informe/ })).toBeDisabled();
    mocks.documentsLoading = false;
    // Disabled/idle is not a successful empty read.
    view.rerender(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED" })} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "true");
    expect(mocks.generateReport).not.toHaveBeenCalled();
  });

  it.each(["EXACT", "EXCESS"] as const)("canonical paid principal and authoritative %s do not use planned/requested amounts or require proof", (outcome) => {
    prepareBankEditor("0.00");
    mocks.globalData = { ...bankRead("0.00"), current_outcome: outcome, status: "NOT_REQUIRED", can_finalize: true,
      can_generate_report: true, can_send: true };
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-current", total_amount: 300,
      totals: { total_amount: 300, by_allocation: [], missing_allocations: [] } });
    render(<StructuredRenditionReportCard request={bankRequest({ status: "OBSERVED", requested_amount: 999,
      relatedRequest: { ...bankRequest().relatedRequest!, requested_amount: 999 } })} />);
    const summary = within(screen.getByTestId("rendition-global-summary"));
    expect(summary.getByText(/Anticipo entregado:.*300/)).toBeInTheDocument();
    expect(summary.getByText(outcome === "EXACT" ? "Resultado global: Coincide con el anticipo" : "Resultado global: Exceso")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Devolución general del anticipo" })).getByText("No tienes que devolver dinero.")).toBeInTheDocument();
    expect(screen.queryByText(/contexto actual no permite/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Seleccionar constancias generales/ })).not.toBeInTheDocument();
    if (outcome === "EXCESS") expect(summary.queryByText(/Coincide con el anticipo/)).not.toBeInTheDocument();
  });

  it("failed documents exposes a local READ retry, not proof absence or a permanent loading skeleton", () => {
    prepareBankEditor("42.00");
    mocks.documentsError = new Error("Lectura interrumpida");
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    expect(screen.getByRole("button", { name: "Reintentar lectura de documentos" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "false");
    expect(screen.queryByText(/contexto actual no permite/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar lectura de documentos" }));
    expect(mocks.refetchDocuments).toHaveBeenCalledTimes(1);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("guided snapshot keeps all unknown blockers, source contexts and budget warnings while standalone checklist remains", async () => {
    mocks.report = makeReport({ status: "DRAFT", allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 100,
      row_total_amount: 125, row_count: 1, has_rows: true, excess_amount: 25 }] });
    mocks.validateReport.mockResolvedValueOnce({ ready: false, blockers: [
      { code: "FUTURE_CODE", message: "Pendiente A", request_allocation_id: "allocation-1", row_id: "row-1" },
      { code: "FUTURE_CODE", message: "Pendiente B", request_allocation_id: "allocation-2" },
    ] });
    mocks.refetchReportOrThrow.mockResolvedValueOnce(undefined);
    const onReadinessChange = vi.fn<(ready: boolean, messages: string[], snapshot?: RenditionGuidedSnapshot) => void>();
    render(<StructuredRenditionReportCard request={makeRequest()} onReadinessChange={onReadinessChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    await screen.findByText("Comprobación completada: 2 pendientes.");
    await waitFor(() => expect(onReadinessChange.mock.lastCall?.[2]?.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "FUTURE_CODE", allocationId: "allocation-1", rowId: "row-1", description: "Pendiente A", status: "blocker" }),
      expect.objectContaining({ code: "FUTURE_CODE", allocationId: "allocation-2", description: "Pendiente B", status: "blocker" }),
      expect.objectContaining({ code: "excess-review", status: "warning" }),
    ])));
    expect(screen.getByTestId("rendition-readiness-checklist")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ir al primer pendiente" })).toBeInTheDocument();
  });

  it("line totals card shows when the rendered amount goes over the line's paid base", () => {
    mocks.report = makeReport({ status: "DRAFT", allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 100,
      paid_base_amount: 100, row_total_amount: 125, rendered_amount: 125, row_count: 1, has_rows: true, excess_amount: 25 }] });
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    const section = screen.getByRole("heading", { name: "Preparación del informe · Total por línea POA" }).closest("section")!;
    expect(within(section).getByText(/Rendido por encima de lo asignado en esta línea: S\/\s*25\.00\./)).toBeInTheDocument();
  });

  it("line totals card shows no overage notice without excess or without a paid base", () => {
    mocks.report = makeReport({ status: "DRAFT", allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 100,
      row_total_amount: 125, row_count: 1, has_rows: true, excess_amount: 25, return_validation_status: "MISSING_EXECUTION" }] });
    const view = render(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.queryByText(/Rendido por encima de lo asignado/)).not.toBeInTheDocument();
    mocks.report = makeReport({ status: "DRAFT", allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 100,
      row_total_amount: 80, row_count: 1, has_rows: true, excess_amount: 0 }] });
    view.rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.queryByText(/Rendido por encima de lo asignado/)).not.toBeInTheDocument();
  });

  it("guided snapshot changes on material data and request epoch without exposing source content", () => {
    mocks.report = makeReport({ rows: [makeRow({ provider_name: "synthetic-private-provider" })] });
    const callback = vi.fn<(ready: boolean, messages: string[], snapshot?: RenditionGuidedSnapshot) => void>();
    const request = makeRequest();
    const { rerender } = render(<StructuredRenditionReportCard request={request} onReadinessChange={callback} />);
    const first = callback.mock.lastCall?.[2];
    expect(first).toBeDefined(); expect(Object.keys(first!.context)).toEqual([]);
    expect(JSON.stringify(first)).not.toContain("synthetic-private-provider");
    const count = callback.mock.calls.length;
    mocks.report = structuredClone(mocks.report);
    rerender(<StructuredRenditionReportCard request={request} onReadinessChange={callback} />);
    expect(callback).toHaveBeenCalledTimes(count);
    mocks.report = { ...mocks.report!, rows: [makeRow({ amount: 258 })] };
    rerender(<StructuredRenditionReportCard request={request} onReadinessChange={callback} />);
    expect(callback.mock.lastCall?.[2]?.frame).not.toBe(first?.frame);
    expect(callback.mock.lastCall?.[2]?.context).toBe(first?.context);
    rerender(<StructuredRenditionReportCard request={makeRequest({ id: "request-2" })} onReadinessChange={callback} />);
    expect(callback.mock.lastCall?.[2]?.context).not.toBe(first?.context);
    expect(callback.mock.lastCall?.[2]?.requestId).toBe("request-2");
  });

  it("guided replacement retires hosted duplicate only with full current coverage; stale, missing warnings and readOnly preserve fallback", () => {
    mocks.report = makeReport({ allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 100,
      row_total_amount: 125, row_count: 1, has_rows: true, excess_amount: 25 }] });
    const callback = vi.fn<(ready: boolean, messages: string[], snapshot?: RenditionGuidedSnapshot) => void>();
    const request = makeRequest();
    const view = render(<StructuredRenditionReportCard request={request} onReadinessChange={callback} />);
    const current = callback.mock.lastCall![2]!;
    const replacement = projectRenditionGuidance(current);
    expect(replacement.detail.some(item => item.status === "warning")).toBe(true);
    view.rerender(<StructuredRenditionReportCard request={request} onReadinessChange={callback} guidedReplacement={{ ...replacement, detail: replacement.detail.filter(item => item.status !== "warning") }} />);
    expect(screen.getByTestId("rendition-readiness-checklist")).toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={request} onReadinessChange={callback} guidedReplacement={replacement} />);
    expect(screen.queryByTestId("rendition-readiness-checklist")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ir al primer pendiente" })).not.toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={request} onReadinessChange={callback} guidedReplacement={{ ...replacement, frame: "stale" }} />);
    expect(screen.getByTestId("rendition-readiness-checklist")).toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={request} onReadinessChange={callback} readOnly guidedReplacement={replacement} />);
    expect(screen.getByTestId("rendition-readiness-checklist")).toBeInTheDocument();
  });

  it("Batch1A leaves complete linked FILE_MANUAL_V1 RHE/CASH rows read-only without an empty actions column", () => {
    mocks.documents = [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [makeRow({
      row_type: REQUEST_RENDITION_ROW_TYPE.MANUAL_EXTRA, request_receipt_id: null, request_ocr_extraction_id: null,
      source_snapshot: { provenance: "FILE_MANUAL_V1", source: "MANUAL_EXTRA", document_id: "document-1", request_allocation_id: "allocation-1", currency: "PEN" },
    })] });
    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Acciones" })).not.toBeInTheDocument();
    mocks.documents = [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT })];
    rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.queryByRole("columnheader", { name: "Acciones" })).not.toBeInTheDocument();
  });

  it("Batch1A preserves legacy, OTHER, missing source and divergent fiscal repair controls", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest()} />);
    for (const document of [makeDocument(), makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.OTHER }), null]) {
      mocks.documents = document ? [document] : [];
      rerender(<StructuredRenditionReportCard request={makeRequest()} />);
      expect(screen.getByRole("button", { name: "Editar" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Quitar" })).toBeEnabled();
    }
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED });
    rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.queryByRole("columnheader", { name: "Acciones" })).not.toBeInTheDocument();
  });

  it("Batch1A exposes one check action and keyboard-accessible help without validating", async () => {
    const user = userEvent.setup();
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.getAllByRole("button", { name: "Comprobar pendientes del informe" })).toHaveLength(1);
    const help = screen.getByRole("button", { name: "¿Qué comprueba el informe?" });
    help.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toHaveTextContent("No envía, no registra transferencias ni incluye comprobantes automáticamente.");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.validateReport).not.toHaveBeenCalled();
  });

  it("Batch1A retains the check result across equivalent server objects and invalidates a material amount change", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.validateReport.mockResolvedValueOnce({ ready: false, blockers: [{ code: "TEST_PENDING", message: "Pendiente de prueba" }] });
    mocks.refetchReportOrThrow.mockResolvedValueOnce(undefined);
    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest()} />);
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    await screen.findByText("Comprobación completada: 1 pendiente.");
    mocks.report = structuredClone(mocks.report);
    rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.getByText("Comprobación completada: 1 pendiente.")).toBeInTheDocument();
    expect(mocks.validateReport).toHaveBeenCalledTimes(1);
    mocks.report = { ...mocks.report!, rows: [makeRow({ amount: 257 })] };
    rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.getByText("Los datos cambiaron; vuelve a comprobar.")).toBeInTheDocument();
  });

  it("Batch1A discards a late check after request context changes", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    const pending = createDeferred<{ ready: boolean; blockers: [] }>();
    mocks.validateReport.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest()} />);
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    rerender(<StructuredRenditionReportCard request={makeRequest({ id: "request-2" })} />);
    await act(async () => pending.resolve({ ready: true, blockers: [] }));
    expect(screen.queryByText(/Comprobación completada/)).not.toBeInTheDocument();
    expect(mocks.refetchReportOrThrow).not.toHaveBeenCalled();
  });

  it("Batch1A discards a late successful check on logout", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    const pending = createDeferred<{ ready: boolean; blockers: [] }>();
    mocks.validateReport.mockReturnValueOnce(pending.promise);
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    act(() => { bumpQueryCacheSessionGeneration(); useAuthStore.setState({ user: null, accessToken: null }); });
    await act(async () => pending.resolve({ ready: true, blockers: [] }));
    expect(screen.queryByText(/Comprobación completada/)).not.toBeInTheDocument();
    expect(mocks.refetchReportOrThrow).not.toHaveBeenCalled();
  });

  it("Batch1A reports a failed command visibly without claiming completion", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.validateReport.mockRejectedValueOnce(new Error("Solicitud inválida"));
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    await screen.findByText(/No se pudo completar la comprobación:/);
    expect(screen.queryByText(/Comprobación completada/)).not.toBeInTheDocument();
    expect(mocks.refetchReportOrThrow).not.toHaveBeenCalled();
  });

  it("phase6 report KPIs do not invent zero or Preparing during loading/error but retain loaded zero", () => {
    mocks.report = null; mocks.reportLoading = true;
    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest()} />);
    const kpis = screen.getByRole("region", { name: "Resumen del informe" });
    expect(kpis).toHaveAttribute("aria-busy", "true");
    expect(kpis).not.toHaveTextContent("Preparando");
    expect(within(kpis).queryByText("0")).not.toBeInTheDocument();
    mocks.reportLoading = false; mocks.reportError = new Error("offline");
    rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(within(kpis).getAllByText("No disponible")).toHaveLength(4);
    mocks.reportError = null; mocks.report = makeReport({ rows: [], allocation_coverage: [] });
    rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(within(kpis).getAllByText("0")).toHaveLength(2);
  });

  it("renderiza filas, totales y cobertura por línea POA", () => {
    mocks.report = makeReport({ rows: [makeRow({ purchase_date: "2026-06-01" })] });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Informe de rendición")).toBeInTheDocument();
    expect(screen.getByText("Proveedor SAC")).toBeInTheDocument();
    expect(screen.getByText("Compra de materiales")).toBeInTheDocument();
    expect(screen.getByText("Comprobante.pdf")).toBeInTheDocument();
    expect(screen.getByText("Con comprobante")).toBeInTheDocument();
    expect(screen.getByText(/1 jun/)).toBeInTheDocument();
    expect(screen.getAllByText(/125/).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 fila/)).toBeInTheDocument();
  });

  it("renderiza metadatos de clasificación enviados por backend sin exponer IDs", () => {
    const rawAllocationId = "07815479-97ed-4392-b3a1-5e30f44ce858";
    mocks.report = makeReport({
      allocation_coverage: [{
        request_allocation_id: rawAllocationId,
        request_allocation_label: "Línea 1: POA-777 · Materiales",
        planned_amount: 300,
        row_total_amount: 125.5,
        row_count: 1,
        has_rows: true,
        classification_label: "Operativo",
        budget_category_label: "Bienes y servicios",
        area_label: "Área de Operaciones",
        org_unit_label: "Unidad Logística",
        cost_center_label: "CC-090 Operaciones",
        line_code: "POA-777",
        resource_description: "Materiales para taller",
        program_label: "Programa institucional",
        operative_action_label: "Acción formativa",
        importance_label: "Alta",
        frequency_label: "Mensual",
        budget_month: 6,
        fiscal_year: 2026,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest({ allocations: [] })} />);

    expect(screen.getByText("Clasificación presupuestal")).toBeInTheDocument();
    expect(screen.getByText("Clasificación: Operativo / Categoría: Bienes y servicios")).toBeInTheDocument();
    expect(screen.getByText("Área: Área de Operaciones / Unidad: Unidad Logística")).toBeInTheDocument();
    expect(screen.getByText("CC-090 Operaciones")).toBeInTheDocument();
    expect(screen.getByText("POA-777 · Materiales para taller")).toBeInTheDocument();
    expect(screen.getByText("Programa: Programa institucional / Acción: Acción formativa")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(rawAllocationId))).not.toBeInTheDocument();
  });

  it("phase03 3.3: muestra el mismo nombre comercial OTHER en fila y Sustento sin reescribir snapshots", async () => {
    const metadata = { request_other_document_v1: { display_name: "Acta de reunión", display_filename: "Acta de reunión.jpg", original_filename: "diagram.jpg", title_source: "CUSTOM" } };
    mocks.documents = [
      makeDocument({ document_category: "OTHER", original_filename: "diagram.jpg", metadata_json: metadata }),
      makeDocument({ id: "document-2", document_category: "OTHER", original_filename: "duplicate.jpg", metadata_json: metadata }),
    ];
    mocks.report = makeReport({ status: "DRAFT", rows: [makeRow({ source_snapshot: { original_filename: "historical.jpg" } })] });
    const snapshot = structuredClone(mocks.report);
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByRole("cell", { name: "Acta de reunión.jpg" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Editar" }));
    const dialog = within(screen.getByRole("dialog", { name: "Editar fila del informe" }));
    await user.click(dialog.getAllByRole("combobox")[1]);
    const options = screen.getAllByRole("option", { name: "Acta de reunión.jpg" });
    expect(options).toHaveLength(2);
    await user.click(options[1]);
    expect(mocks.updateRow).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(mocks.updateRow).toHaveBeenCalledWith("request-1", "row-1", expect.objectContaining({ request_document_id: "document-2" })));
    expect(mocks.report).toEqual(snapshot);
  });

  it("muestra el formulario manual solo en un modal y valida obligatorios", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.queryByLabelText("Fecha *")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Proveedor *")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Registrar un gasto manual" }));
    expect(screen.getByRole("dialog", { name: "Registrar un gasto manual" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Guardar comprobante" }));

    expect(mocks.createManualRow).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith("Completa documento, línea POA, fecha, proveedor, detalle y monto.");
  });

  it("crea una fila manual desde el modal con línea POA y sustento", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.createManualRow.mockResolvedValue(makeRow({ row_type: REQUEST_RENDITION_ROW_TYPE.MANUAL_EXTRA }));

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Registrar un gasto manual" }));
    fireEvent.change(screen.getByLabelText("Fecha *"), { target: { value: "2026-06-05" } });
    fireEvent.change(screen.getByLabelText("Proveedor *"), { target: { value: "Proveedor adicional" } });
    fireEvent.change(screen.getByLabelText("Nro. comprobante"), { target: { value: "B001-777" } });
    fireEvent.change(screen.getByLabelText("Monto *"), { target: { value: "75.50" } });

    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(await screen.findByRole("option", { name: /POA-001/ }));
    await user.click(screen.getAllByRole("combobox")[1]);
    await user.click(await screen.findByRole("option", { name: "Comprobante.pdf" }));
    fireEvent.change(screen.getByLabelText("Detalle *"), { target: { value: "Movilidad adicional" } });
    await user.click(screen.getByRole("button", { name: "Guardar comprobante" }));

    await waitFor(() => {
      expect(mocks.createManualRow).toHaveBeenCalledWith("request-1", {
        request_document_id: "document-1",
        request_allocation_id: "allocation-1",
        purchase_date: "2026-06-05",
        provider_name: "Proveedor adicional",
        receipt_number: "B001-777",
        detail: "Movilidad adicional",
        amount: 75.5,
      });
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrar un gasto manual" })).not.toBeInTheDocument());
  }, 10_000);

  it("habilita el modal manual con dos líneas POA aunque aún falte adjuntar sustento", async () => {
    mocks.documents = [];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1", "allocation-2"] }, allocation_coverage: [] });

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeTwoAllocationRequest()} />);

    const addManualButton = screen.getByRole("button", { name: "Registrar un gasto manual" });
    expect(addManualButton).toBeEnabled();
    expect(screen.getByText(/primero adjunta el documento de sustento/i)).toBeInTheDocument();

    await user.click(addManualButton);

    expect(screen.getByRole("dialog", { name: "Registrar un gasto manual" })).toBeInTheDocument();
    expect(screen.getByText(/adjunta primero el documento de sustento/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar comprobante" })).toBeDisabled();
  });

  it("renderiza dos líneas POA de cobertura y bloquea el comprobante en su línea asignada", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      rows: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1", "allocation-2"] },
      allocation_coverage: [
        { request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false },
        { request_allocation_id: "allocation-2", planned_amount: 500, row_total_amount: 0, row_count: 0, has_rows: false },
      ],
    });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];

    render(<StructuredRenditionReportCard request={makeTwoAllocationRequest()} />);

    expect(screen.getAllByText(/POA-001/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/POA-002/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pendiente").length).toBeGreaterThanOrEqual(2);

    expect(screen.getByText("Este comprobante pertenece a esta línea POA.")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeDisabled();
  });

  it("muestra guía obligatoria para comprobantes OCR sin confirmar y no permite agregarlos", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview()];

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Comprobantes por revisar")).toBeInTheDocument();
    expect(screen.getByText("Hay 1 comprobante pendiente de revisión. Confirma sus datos o elimínalo si no corresponde antes de generar el informe.")).toBeInTheDocument();
    expect(screen.getByText(/confirma los datos detectados para usar estos comprobantes en el informe/i)).toBeInTheDocument();
    expect(screen.getByText("Pendiente de confirmación")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agregar al informe" })).toBeDisabled();
    expect(mocks.addReceiptRow).not.toHaveBeenCalled();
  });

  it("usa advertencia al validar cuando hay pendientes y no muestra toast de éxito", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.validateReport.mockResolvedValue({
      ready: false,
      report: mocks.report,
      totals: mocks.report.totals,
      allocation_coverage: mocks.report.allocation_coverage,
      blockers: [{ code: "ALLOCATION_WITHOUT_ROWS", message: "Cada línea POA debe tener al menos un comprobante registrado.", request_allocation_id: "allocation-1" }],
    });

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));

    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalledWith("Hay pendientes del informe por resolver antes de continuar."));
    expect(mocks.toastSuccess).not.toHaveBeenCalledWith("El informe tiene pendientes por resolver");
    expect(await screen.findByText(/Falta al menos un comprobante para Línea 1: POA-001.*Materiales de campo/)).toBeInTheDocument();
    expect(screen.queryByText(/allocation-1/)).not.toBeInTheDocument();
  });

  it("muestra etiquetas de negocio para cobertura pendiente sin exponer UUID", () => {
    const rawAllocationId = "07815479-97ed-4392-b3a1-5e30f44ce858";
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      rows: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: [rawAllocationId] },
      allocation_coverage: [{ request_allocation_id: rawAllocationId, request_allocation_label: "Línea 2: AGT-POA-009 · Pasajes", planned_amount: 500, row_total_amount: 0, row_count: 0, has_rows: false }],
    });

    render(<StructuredRenditionReportCard request={makeRequest({ allocations: [] })} />);

    expect(screen.getByText("Falta al menos un comprobante para Línea 2: AGT-POA-009 · Pasajes.")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(rawAllocationId))).not.toBeInTheDocument();
  });

  it("refresca informe, documentos y comprobantes cuando cambia la señal externa", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] });

    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest()} refreshSignal={0} />);
    rerender(<StructuredRenditionReportCard request={makeRequest()} refreshSignal={1} />);

    await waitFor(() => {
      expect(mocks.refetchReport).toHaveBeenCalled();
      expect(mocks.refetchDocuments).toHaveBeenCalled();
      expect(mocks.refetchReceipts).toHaveBeenCalled();
    });
  });

  it("mantiene un solo resumen de pendientes para comprobantes por revisar", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview()];

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Estado para enviar a revisión")).toBeInTheDocument();
    expect(screen.getByText("Comprobantes pendientes de revisión")).toBeInTheDocument();
    expect(screen.getAllByText("Hay 1 comprobante pendiente de revisión. Confirma sus datos o elimínalo si no corresponde antes de generar el informe.")).toHaveLength(1);
    expect(screen.getByText("Comprobantes por revisar")).toBeInTheDocument();
  });

  it("guía el foco al primer comprobante pendiente sin recargar la sección", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview()];

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Ir al primer pendiente" }));

    await waitFor(() => expect(document.activeElement).toHaveTextContent("Proveedor SAC"));
    expect(screen.getByText(/La página se mantiene en esta sección/i)).toBeInTheDocument();
    expect(screen.getByText("Comprobantes por revisar")).toBeInTheDocument();
  });

  it("muestra el bloqueo backend de comprobantes pendientes con conteo y mantiene generación deshabilitada", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] });
    mocks.validateReport.mockResolvedValue({
      ready: false,
      report: mocks.report,
      totals: mocks.report.totals,
      allocation_coverage: mocks.report.allocation_coverage,
      blockers: [{
        code: "UNCONFIRMED_RECEIPT_EVIDENCE",
        message: "Hay 2 comprobantes pendientes de revisión para Línea 1: POA-001. Confirma sus datos o elimínalos antes de generar el informe.",
        request_allocation_id: "allocation-1",
        request_allocation_label: "Línea 1: POA-001",
        pending_count: 2,
      }],
    });
    mocks.receipts = [
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-1", document_id: "document-1" } }),
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-2", document_id: "document-2" } }),
    ];
    mocks.documents = [
      makeDocument({ id: "document-1", original_filename: "Comprobante 1.pdf" }),
      makeDocument({ id: "document-2", original_filename: "Comprobante 2.pdf" }),
    ];

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));

    expect(await screen.findByText("Hay 2 comprobantes pendientes de revisión para Línea 1: POA-001. Confirma sus datos o elimínalos antes de generar el informe.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("deshabilita generar informe mientras existen bloqueos de cobertura POA", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false }] });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("muestra checklist único con responsables y CTA para generar", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByTestId("rendition-readiness-checklist")).toBeInTheDocument();
    expect(screen.getByText("Estado para enviar a revisión")).toBeInTheDocument();
    expect(screen.getByText("Validación sin bloqueos")).toBeInTheDocument();
    expect(screen.getByText("Informe pendiente de generación")).toBeInTheDocument();
    expect(screen.getByText("Solicitante")).toBeInTheDocument();
    expect(screen.getByText("Sistema")).toBeInTheDocument();
    expect(screen.getByText("Siguiente paso: genera el informe final desde la validación actual.")).toBeInTheDocument();
  });

  it("muestra generar informe habilitado cuando no hay documento generado ni bloqueos", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.READY, settlement_report_document_id: null });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Informe pendiente de generación")).toBeInTheDocument();
    expect(screen.getByText("Documento generado pendiente")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeEnabled();
  });

  it.each(["EXACT", "EXCESS"] as const)("%s sin registro de devolución habilita «Generar informe» con la lectura real del servidor", outcome => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, settlement_report_document_id: null });
    mocks.globalData = { ...exactRead(), current_outcome: outcome };
    expect(mocks.globalData).toMatchObject({ refund_id: null, required: "0.00", status: "NOT_REQUIRED", can_send: false });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(within(screen.getByRole("region", { name: "Devolución general del anticipo" })).getByText("No tienes que devolver dinero.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeEnabled();
  });

  it("una devolución pendiente sin registro mantiene «Generar informe» deshabilitado", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, settlement_report_document_id: null, rows: [makeRow({ amount: 100 })],
      total_amount: 100, totals: { total_amount: 100, by_allocation: [], missing_allocations: [] } });
    // Lectura real del servidor: debe devolver 25.50 y todavía no lo registró.
    mocks.globalData = { ...exactRead(), current_outcome: "RETURN", required: "25.50", pending: "25.50", status: "PENDING",
      can_finalize: false, can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY" };

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.queryByText("No requiere devolución")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("distingue exceso rendido como advertencia de revisión GIOF sin bloquear generación", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 350,
        paid_base_amount: 300,
        rendered_amount: 350,
        expected_return_amount: 0,
        returned_amount: 0,
        excess_amount: 50,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.EXCESS,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getAllByText("Exceso rendido para revisión GIOF").length).toBeGreaterThan(0);
    expect(screen.getByText(/No requiere constancia de devolución/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeEnabled();
  });

  describe("excess covered by other lines of the advance", () => {
    const withExcessLine = () => {
      prepareBankEditor("40.00");
      mocks.report = makeReport({ ...mocks.report!, allocation_coverage: [{
        request_allocation_id: "allocation-2", request_allocation_label: "Línea 2: AGT-POA2026-042 · Pasajes", line_code: "AGT-POA2026-042",
        planned_amount: 40, row_total_amount: 60, paid_base_amount: 40, rendered_amount: 60, expected_return_amount: 0, returned_amount: 0,
        excess_amount: 20, row_count: 1, has_rows: true, line_return: null, return_validation_status: "GLOBAL",
      }] });
    };

    it("names the line and amount and drops the no-refund wording while a refund is owed", () => {
      withExcessLine();
      render(<StructuredRenditionReportCard request={bankRequest()} />);
      const warning = screen.getAllByText("Exceso rendido para revisión GIOF")[0].parentElement!.parentElement!;
      expect(warning.textContent).toMatch(/AGT-POA2026-042:\s*S\/\s*20\.00 sobre la base pagada\. El exceso se cubrió con el saldo de otras líneas del anticipo\. GIOF revisará si corresponde aceptar u observar el exceso\./);
      expect(screen.queryByText(/No requiere constancia de devolución/)).not.toBeInTheDocument();
    });

    // Per-line refunds (legacy): each line returns its own balance, so no line covers another.
    it("keeps the per-line wording in legacy mode, even when another line owes a refund", () => {
      mocks.globalData = { ...exactRead(), legacy_blocked: true, legacy_references: [] };
      mocks.report = makeReport({ ...mocks.report!, allocation_coverage: [
        { request_allocation_id: "allocation-1", request_allocation_label: "Línea 1: AGT-POA2026-041 · Viáticos", line_code: "AGT-POA2026-041",
          planned_amount: 100, row_total_amount: 70, paid_base_amount: 100, rendered_amount: 70, expected_return_amount: 30, returned_amount: 0,
          excess_amount: 0, row_count: 1, has_rows: true, line_return: null, return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING },
        { request_allocation_id: "allocation-2", request_allocation_label: "Línea 2: AGT-POA2026-042 · Pasajes", line_code: "AGT-POA2026-042",
          planned_amount: 40, row_total_amount: 60, paid_base_amount: 40, rendered_amount: 60, expected_return_amount: 0, returned_amount: 0,
          excess_amount: 20, row_count: 1, has_rows: true, line_return: null, return_validation_status: LINE_RETURN_VALIDATION_STATUS.EXCESS },
      ] });
      render(<StructuredRenditionReportCard request={makeRequest()} />);
      expect(screen.getAllByText("Exceso rendido para revisión GIOF").length).toBeGreaterThan(0);
      expect(screen.getByText(/No requiere constancia de devolución/i)).toBeInTheDocument();
      expect(screen.queryByText(/se cubrió con el saldo de otras líneas/)).not.toBeInTheDocument();
    });

    it("shows the same warning to a GIOF viewer in process mode", () => {
      withExcessLine();
      const actor = useAuthStore.getState().user!;
      useAuthStore.setState({ user: { ...actor, id: "giof-1", role: { code: "GIOF_GESTOR", name: "GIOF" } } });
      render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.IN_VALIDATION })} presentationContext="giof" readOnly />);
      expect(screen.getAllByText("Exceso rendido para revisión GIOF")[0].parentElement!.parentElement!.textContent)
        .toMatch(/AGT-POA2026-042:\s*S\/\s*20\.00 sobre la base pagada\./);
      expect(screen.queryByText(/No requiere constancia de devolución/)).not.toBeInTheDocument();
    });
  });

  it("mantiene saldo de distribución pendiente cuando falta la lectura del anticipo pagado", () => {
    mocks.globalData = null;
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125.5,
        paid_base_amount: 300,
        rendered_amount: 125.5,
        expected_return_amount: 174.5,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.NOT_REQUIRED,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest({ relatedRequest: undefined })} />);

    expect(screen.getByLabelText("Resultado global por verificar")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Devolución requerida")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Constancia de devolución \*/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("requiere constancia de devolución cuando la rendición fue observada", () => {
    mocks.globalData = bankRead("174.50");
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.OBSERVED,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125.5,
        paid_base_amount: 300,
        rendered_amount: 125.5,
        expected_return_amount: 174.5,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING,
      }],
    });

    const request = makeRequest({ status: REQUEST_STATUS.OBSERVED });
    request.relatedRequest = { ...request.relatedRequest!, requested_amount: 300 };
    render(<StructuredRenditionReportCard request={request} />);

    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveTextContent("174.50");
    expect(screen.getByText(/registros anteriores por línea se conservan en solo lectura/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar devolución" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Monto requerido a devolver")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Constancia de devolución \*/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Justificación \*/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("abre el formulario dedicado para registrar devolución en una rendición observada", async () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.OBSERVED,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125.5,
        paid_base_amount: 300,
        rendered_amount: 125.5,
        expected_return_amount: 174.5,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING,
      }],
    });

    prepareBankEditor("174.50");
    render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.OBSERVED })} />);
    expect(screen.getByLabelText("Importe asignado POA-001")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Justificación línea POA-001" })).toBeInTheDocument();
    openBankProofs();
    expect(within(screen.getByRole("dialog")).getAllByRole("checkbox")).toHaveLength(1);
    closeBankProofs();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("mantiene visible la validación de una devolución ya registrada aunque la solicitud siga en draft", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125.5,
        paid_base_amount: 300,
        rendered_amount: 125.5,
        expected_return_amount: 174.5,
        returned_amount: 174.5,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: {
          id: "line-return-1",
          returned_amount: 174.5,
          justification: "Saldo no utilizado",
          return_proof_document_id: "",
          return_proof_filename: null,
          status: "DRAFT",
          validated_at: null,
        },
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Falta constancia")).toBeInTheDocument();
    expect(screen.getByText("Devolución registrada")).toBeInTheDocument();
    expect(screen.getByText("Constancia: pendiente de identificar")).toBeInTheDocument();
    expect(screen.getByText("Justificación: Saldo no utilizado")).toBeInTheDocument();
    expect(screen.getByText("Registros anteriores por línea POA (solo lectura)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar devolución" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Constancia de devolución \*/i)).not.toBeInTheDocument();
  });

  it("no abre edición LINE para una devolución histórica registrada en draft", async () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125.5,
        paid_base_amount: 300,
        rendered_amount: 125.5,
        expected_return_amount: 174.5,
        returned_amount: 174.5,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: {
          id: "line-return-1",
          returned_amount: 174.5,
          justification: "Saldo no utilizado",
          return_proof_document_id: "",
          return_proof_filename: null,
          status: "DRAFT",
          validated_at: null,
        },
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest()} />);
    expect(screen.getByText("Justificación: Saldo no utilizado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar devolución" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Constancia de devolución \*/i)).not.toBeInTheDocument();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("abre confirmación antes de generar y llama API solo al confirmar", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.generateReport.mockResolvedValue({ report: makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) });

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Generar informe" }));

    expect(mocks.generateReport).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Generar informe de rendición" })).toBeInTheDocument();
    expect(screen.getByText(/bloquearán los comprobantes, documentos y filas/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));

    await waitFor(() => expect(mocks.generateReport).toHaveBeenCalledWith("request-1"));
  });

  it("drops the last check result once the report is generated", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.validateReport.mockResolvedValueOnce({ ready: true, blockers: [] });
    mocks.generateReport.mockResolvedValue({ report: makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) });
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    await user.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    await screen.findByText(/^Comprobación completada/);

    await user.click(screen.getByRole("button", { name: "Generar informe" }));
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Informe generado correctamente"));
    expect(screen.queryByText(/^Comprobación completada/)).not.toBeInTheDocument();
    expect(screen.queryByText("Los datos cambiaron; vuelve a comprobar.")).not.toBeInTheDocument();
  });

  it("keeps the last check result when generation fails", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.validateReport.mockResolvedValueOnce({ ready: true, blockers: [] });
    mocks.generateReport.mockRejectedValue(new Error("Completa la rendición antes de generar el informe."));
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    await user.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    await screen.findByText(/^Comprobación completada/);

    await user.click(screen.getByRole("button", { name: "Generar informe" }));
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(screen.getByText(/^Comprobación completada/)).toBeInTheDocument();
  });

  describe("a slow «Generar informe»", () => {
    const slowNotice = "Esto puede tardar hasta un minuto. No cierres esta página.";

    async function advance(ms: number) {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    }

    afterEach(() => { vi.useRealTimers(); });

    it("shows the notice inside the confirmation dialog after about 10 seconds and removes it when generation settles", async () => {
      mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
      const generation = createDeferred<{ report: ReturnType<typeof makeReport>; document: ReturnType<typeof makeDocument> }>();
      mocks.generateReport.mockReturnValueOnce(generation.promise);
      render(<StructuredRenditionReportCard request={makeRequest()} />);
      fireEvent.click(screen.getByRole("button", { name: "Generar informe" }));
      const dialog = screen.getByRole("dialog", { name: "Generar informe de rendición" });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(within(dialog).getByRole("button", { name: "Sí, generar informe" }));

      await advance(9_900);
      expect(screen.queryByText(slowNotice)).not.toBeInTheDocument();

      await advance(100);
      const notice = within(dialog).getByText(slowNotice);
      expect(notice).toHaveAttribute("role", "status");
      expect(notice).toHaveAttribute("aria-live", "polite");
      expect(screen.getAllByText(slowNotice)).toHaveLength(1);

      await act(async () => { generation.resolve({ report: makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) }); });
      await advance(0);
      expect(screen.queryByText(slowNotice)).not.toBeInTheDocument();
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Informe generado correctamente");
    });
  });

  it("espera la fuente del informe posterior a generar antes del read-back financiero", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.globalData = { ...emptyRefund(), refund_id: "refund", can_finalize: true, can_generate_report: true };
    const reportRead = createDeferred<void>();
    mocks.refetchReportOrThrow.mockReturnValueOnce(reportRead.promise);
    mocks.generateReport.mockResolvedValue({ report: makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) });
    mocks.globalReadAfterWrite.mockResolvedValue({ ...mocks.globalData, can_send: true });
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);
    await user.click(screen.getByRole("button", { name: "Generar informe" }));
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await waitFor(() => expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1));
    expect(mocks.globalReadAfterWrite).not.toHaveBeenCalled();
    await act(async () => { reportRead.resolve(); });
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Informe generado correctamente"));
    expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(1);
    expect(mocks.generateReport).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument();
  });

  it("el paso guiado registra gastos por archivo sin ofrecer el creador manual legacy", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    render(<StructuredRenditionReportCard request={makeRequest()} onManageReturnDocuments={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Registrar un gasto manual" })).not.toBeInTheDocument();
    expect(screen.getByText("Los gastos con fuente coherente se editan en el paso 2. Las filas sin evidencia suficiente conservan su revisión excepcional aquí.")).toBeInTheDocument();
  });

  it.each(["publicación", "GET", "incierto GET", "error GET", "GET rechazado", "incierto GET rechazado"].flatMap(stage =>
    ["solicitud", "actor", "sesión", "solo lectura", "vuelta A"].map(change => ({ stage, change }))))(
    "original-context fence: $stage descarta continuación de $change", async ({ stage, change }) => {
      prepareBankEditor();
      mocks.report = makeReport({ status: "DRAFT" });
      mocks.globalData = { ...emptyRefund(), refund_id: "refund", can_finalize: true, can_generate_report: true };
      const gate = createDeferred<GlobalRefundRead | null>();
      const publication = createDeferred<void>();
      const generated = { report: makeReport({ status: "EXPORTED", settlement_report_document_id: "old-generated" }), document: makeDocument({ id: "old-generated" }) };
      if (stage.startsWith("incierto")) mocks.generateReport.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" }));
      else if (stage === "error GET") mocks.generateReport.mockRejectedValueOnce(new Error("Rechazo original"));
      else mocks.generateReport.mockResolvedValueOnce(generated);
      if (stage === "publicación") mocks.refetchReportOrThrow.mockReturnValueOnce(publication.promise);
      else mocks.globalReadAfterWrite.mockReturnValueOnce(gate.promise);
      const request = makeRequest();
      const view = render(<StructuredRenditionReportCard request={request} />);
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Generar informe" }));
      await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
      await waitFor(() => expect(stage === "publicación" ? mocks.refetchReportOrThrow : mocks.globalReadAfterWrite).toHaveBeenCalledTimes(1));
      if (change === "actor") act(() => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, id: "user-2" } }));
      if (change === "sesión") act(() => bumpQueryCacheSessionGeneration());
      view.rerender(<StructuredRenditionReportCard request={change === "solicitud" ? makeRequest({ id: "request-2" }) : request} readOnly={change === "solo lectura" || change === "vuelta A"} />);
      if (change === "vuelta A") view.rerender(<StructuredRenditionReportCard request={request} />);
      const replaceCount = mocks.replaceReport.mock.calls.length;
      mocks.toastSuccess.mockClear(); mocks.toastError.mockClear();
      await act(async () => { publication.resolve(); if (stage.includes("rechazado")) gate.reject(new Error("GET antiguo falló")); else gate.resolve(mocks.globalData); });
      expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(stage === "publicación" ? 0 : 1);
      expect(mocks.globalRefetch).not.toHaveBeenCalled();
      expect(mocks.replaceReport).toHaveBeenCalledTimes(replaceCount);
      expect(mocks.toastSuccess).not.toHaveBeenCalled();
      expect(mocks.toastError).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument();
      expect(mocks.generateReport).toHaveBeenCalledTimes(1);
    });

  it("original-context fence: publicación vieja no borra pending de una generación nueva", async () => {
    prepareBankEditor(); mocks.report = makeReport({ status: "DRAFT" });
    mocks.globalData = { ...emptyRefund(), refund_id: "refund", can_finalize: true, can_generate_report: true };
    const oldPublication = createDeferred<void>(); const newRead = createDeferred<GlobalRefundRead | null>();
    mocks.refetchReportOrThrow.mockReturnValueOnce(oldPublication.promise);
    mocks.globalReadAfterWrite.mockReturnValueOnce(newRead.promise);
    mocks.generateReport.mockResolvedValue({ report: makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) });
    const callback = vi.fn<(ready: boolean, messages: string[], snapshot?: RenditionGuidedSnapshot) => void>();
    const view = render(<StructuredRenditionReportCard request={makeRequest()} onReadinessChange={callback} />);
    const user = userEvent.setup();
    const generate = async () => {
      await user.click(screen.getByRole("button", { name: "Generar informe" }));
      await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    };
    await generate();
    await waitFor(() => expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1));
    mocks.report = makeReport({ request_id: "request-2", status: "DRAFT" });
    view.rerender(<StructuredRenditionReportCard request={makeRequest({ id: "request-2" })} onReadinessChange={callback} />);
    await generate();
    await waitFor(() => expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(1));
    mocks.report = makeReport({ request_id: "request-2", status: "EXPORTED", settlement_report_document_id: "new-document" });
    mocks.documents = [makeDocument({ id: "new-document", document_category: "SETTLEMENT_REPORT" })];
    mocks.globalData = { ...mocks.globalData, can_send: true };
    view.rerender(<StructuredRenditionReportCard request={makeRequest({ id: "request-2" })} onReadinessChange={callback} />);
    await act(async () => oldPublication.resolve());
    expect(screen.getByText("Verificando la vigencia del informe generado.")).toBeInTheDocument();
    expect(callback.mock.lastCall?.[2]?.generatedAligned).toBe(false);
    expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    await act(async () => newRead.resolve(mocks.globalData));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith("Informe generado correctamente"));
    expect(screen.queryByText("Verificando la vigencia del informe generado.")).not.toBeInTheDocument();
    expect(mocks.generateReport).toHaveBeenCalledTimes(2);
  });

  it("recupera solo por lectura un Generate confirmado cuyo read-back financiero falló", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.globalData = { ...emptyRefund(), refund_id: "refund", can_finalize: true, can_generate_report: true };
    mocks.generateReport.mockResolvedValue({ report: makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) });
    mocks.globalReadAfterWrite.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...mocks.globalData, can_send: true });
    const user = userEvent.setup();
    const view = render(<StructuredRenditionReportCard request={makeRequest()} />);
    await user.click(screen.getByRole("button", { name: "Generar informe" }));
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    const retry = await screen.findByRole("button", { name: "Reintentar sincronización" });
    expect(screen.getByRole("button", { name: "Registrar un gasto manual" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Editar" })).toBeDisabled();
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-document" });
    view.rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    await user.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument());
    expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(2);
    expect(mocks.generateReport).toHaveBeenCalledTimes(1);
    expect(mocks.createManualRow).not.toHaveBeenCalled();
  });

  it("original-context fence: incierto sin documento autoritativo conserva bloqueo y retry solo lee", async () => {
    mocks.report = makeReport({ status: "DRAFT" });
    mocks.generateReport.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" }));
    const view = render(<StructuredRenditionReportCard request={makeRequest()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Generar informe" }));
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await user.click(await screen.findByRole("button", { name: "Reintentar sincronización" }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/acciones permanecen bloqueadas/)));
    expect(screen.getByRole("button", { name: "Registrar un gasto manual" })).toBeDisabled();
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "recovered-document" });
    view.rerender(<StructuredRenditionReportCard request={makeRequest()} />);
    await user.click(screen.getByRole("button", { name: "Reintentar sincronización" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument());
    expect(mocks.generateReport).toHaveBeenCalledTimes(1);
    expect(mocks.createManualRow).not.toHaveBeenCalled();
  });

  it("ante timeout de generación informa resultado incierto, refresca y no reintenta automáticamente", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    const timeoutError = Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" });
    mocks.generateReport.mockRejectedValueOnce(timeoutError);
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Generar informe" }));
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));

    await waitFor(() => expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1));
    expect(mocks.generateReport).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/resultado es incierto/i));
    expect(mocks.refetchReportOrThrow.mock.invocationCallOrder[0]).toBeLessThan(mocks.toastError.mock.invocationCallOrder[0]);
  });

  it("permite agregar al informe solo comprobantes confirmados", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];
    mocks.addReceiptRow.mockResolvedValue(makeReport());

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Comprobantes revisados por agregar")).toBeInTheDocument();
    expect(screen.getByText(/Cada comprobante confirmado se agrega únicamente a su línea POA asignada/i)).toBeInTheDocument();
    expect(screen.queryByText("Comprobantes por revisar")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() => {
      expect(mocks.addReceiptRow).toHaveBeenCalledWith("request-1", "receipt-1", "allocation-1");
    });
    // The new row changes how the receipt is classified, so the receipts are read again.
    await waitFor(() => expect(mocks.refetchReceipts).toHaveBeenCalled());
  });

  it("ante timeout al agregar refresca antes de recomendar retry y no duplica la acción", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
    mocks.addReceiptRow.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" }));
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() => expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1));
    expect(mocks.addReceiptRow).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/resultado es incierto/i));
    expect(mocks.refetchReportOrThrow.mock.invocationCallOrder[0]).toBeLessThan(mocks.toastError.mock.invocationCallOrder[0]);
    expect(mocks.generateReport).not.toHaveBeenCalled();
  });

  describe("a slow «Agregar al informe»", () => {
    const slowAddNotice = "Esto puede tardar hasta un minuto. No cierres esta página.";

    function renderPendingAdd() {
      mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
      mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
      const add = createDeferred<RequestRenditionRow>();
      mocks.addReceiptRow.mockReturnValueOnce(add.promise);
      render(<StructuredRenditionReportCard request={makeRequest()} />);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(screen.getByRole("button", { name: "Agregar al informe" }));
      return add;
    }

    async function advance(ms: number) {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    }

    afterEach(() => { vi.useRealTimers(); });

    it("waits 60 seconds before the request is treated as uncertain", async () => {
      const { RENDITION_ACTION_TIMEOUT_MS } = await vi.importActual<typeof import("@/hooks/use-requests")>("@/hooks/use-requests");
      expect(RENDITION_ACTION_TIMEOUT_MS).toBe(60_000);
    });

    it("shows a polite progress notice after about 10 seconds and removes it when the add succeeds", async () => {
      const add = renderPendingAdd();

      await advance(9_900);
      expect(screen.queryByText(slowAddNotice)).not.toBeInTheDocument();

      await advance(100);
      const notice = screen.getByText(slowAddNotice);
      expect(notice).toHaveAttribute("role", "status");
      expect(notice).toHaveAttribute("aria-live", "polite");

      await act(async () => { add.resolve(makeRow()); });
      expect(screen.queryByText(slowAddNotice)).not.toBeInTheDocument();
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Comprobante agregado al informe");
    });

    it("drops the notice and still reconciles without claiming success when the add times out", async () => {
      const add = renderPendingAdd();
      await advance(10_000);
      expect(screen.getByText(slowAddNotice)).toBeInTheDocument();

      await act(async () => { add.reject(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" })); });

      expect(screen.queryByText(slowAddNotice)).not.toBeInTheDocument();
      expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1);
      expect(mocks.toastError).toHaveBeenCalledWith(expect.stringMatching(/resultado es incierto/i));
      expect(mocks.toastSuccess).not.toHaveBeenCalled();
      expect(mocks.addReceiptRow).toHaveBeenCalledTimes(1);
    });

    it("shows the same notice while a bulk «Agregar seleccionados al informe» request is slow and removes it when it settles", async () => {
      mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
      mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
      const add = createDeferred<RequestRenditionRow>();
      mocks.addReceiptRow.mockReturnValueOnce(add.promise);
      render(<StructuredRenditionReportCard request={makeRequest()} />);
      fireEvent.click(screen.getByLabelText(/Seleccionar Proveedor SAC/i));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      fireEvent.click(screen.getByRole("button", { name: "Agregar seleccionados al informe" }));

      await advance(9_900);
      expect(screen.queryByText(slowAddNotice)).not.toBeInTheDocument();

      await advance(100);
      const notice = screen.getByText(slowAddNotice);
      expect(notice).toHaveAttribute("role", "status");
      expect(notice).toHaveAttribute("aria-live", "polite");

      await act(async () => { add.resolve(makeRow()); });
      expect(screen.queryByText(slowAddNotice)).not.toBeInTheDocument();
      expect(screen.getByText("1 de 1 comprobantes agregados")).toBeInTheDocument();
      expect(mocks.toastSuccess).toHaveBeenCalledWith("1 comprobante agregado al informe");
    });
  });

  it("shows the slow notice when a bulk add of several quick receipts runs longer than 10 seconds in total", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      mocks.documents = [makeDocument(), makeDocument({ id: "document-2", request_allocation_id: "allocation-1" })];
      mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
      const confirmed = { confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" };
      mocks.receipts = [
        makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, ...confirmed } }),
        makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, ...confirmed, id: "receipt-2", document_id: "document-2" } }),
      ];
      const slowAdd = () => new Promise<RequestRenditionRow>((resolve) => setTimeout(() => resolve(makeRow()), 6_000));
      mocks.addReceiptRow.mockImplementationOnce(slowAdd).mockImplementationOnce(slowAdd);
      render(<StructuredRenditionReportCard request={makeRequest()} />);
      for (const checkbox of screen.getAllByLabelText(/Seleccionar Proveedor SAC/i)) fireEvent.click(checkbox);
      fireEvent.click(screen.getByRole("button", { name: "Agregar seleccionados al informe" }));

      await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
      expect(mocks.addReceiptRow).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Esto puede tardar hasta un minuto. No cierres esta página.")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("mantiene add individual, add seleccionados y generate bloqueados mientras el refetch está pendiente", async () => {
    const refetch = createDeferred<void>();
    mocks.documents = [makeDocument({ id: "document-2", request_allocation_id: "allocation-1" })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-2", document_id: "document-2", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
    mocks.addReceiptRow.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" }));
    mocks.refetchReportOrThrow.mockReturnValueOnce(refetch.promise);
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByLabelText(/Seleccionar Proveedor SAC/i));
    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));
    await waitFor(() => expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1));

    expect(screen.getByRole("button", { name: "Agregar al informe" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Agregar seleccionados al informe" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();

    refetch.resolve();
  });

  it("mantiene el bloqueo desconocido si falla el refetch y ofrece solo Reintentar sincronización", async () => {
    mocks.documents = [makeDocument({ id: "document-2", request_allocation_id: "allocation-1" })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-2", document_id: "document-2", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
    mocks.addReceiptRow.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" }));
    const synchronizationError = new Error("refetch failed");
    mocks.refetchReportOrThrow.mockImplementationOnce(async () => {
      mocks.reportError = synchronizationError;
      throw synchronizationError;
    });
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByLabelText(/Seleccionar Proveedor SAC/i));
    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    const retrySync = await screen.findByRole("button", { name: "Reintentar sincronización" });
    expect(retrySync).toBeEnabled();
    expect(screen.getByRole("button", { name: "Agregar al informe" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Agregar seleccionados al informe" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(mocks.addReceiptRow).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("No se pudo cargar el informe. Intenta nuevamente.")).not.toBeInTheDocument();
  });

  it("libera el bloqueo solo cuando Reintentar sincronización completa el refetch", async () => {
    mocks.documents = [makeDocument({ id: "document-2", request_allocation_id: "allocation-1" })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-2", document_id: "document-2", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
    mocks.addReceiptRow.mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "RenditionActionTimeoutError" }));
    mocks.refetchReportOrThrow.mockRejectedValueOnce(new Error("refetch failed")).mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByLabelText(/Seleccionar Proveedor SAC/i));
    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));
    await user.click(await screen.findByRole("button", { name: "Reintentar sincronización" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument());
    expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(2);
    expect(mocks.addReceiptRow).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Agregar al informe" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Agregar seleccionados al informe" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeEnabled();
  });

  it("muestra el error definitivo de agregar después del refetch autoritativo", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } })];
    mocks.addReceiptRow.mockRejectedValueOnce(new Error("Comprobante rechazado"));
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() => expect(mocks.refetchReport).toHaveBeenCalledTimes(1));
    expect(mocks.toastError).toHaveBeenCalledWith("Comprobante rechazado");
    expect(mocks.addReceiptRow).toHaveBeenCalledTimes(1);
  });

  it("muestra un conflicto de asignación contextual al trabajo de rendición", async () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      rows: [],
      totals: {
        total_amount: 0,
        by_allocation: [],
        missing_allocations: ["allocation-1"],
      },
      allocation_coverage: [],
    });
    mocks.receipts = [
      makeReceiptReview({
        receipt: {
          ...makeReceiptReview().receipt,
          confirmed_by_id: "user-1",
          confirmed_at: "2026-06-02T12:00:00.000Z",
        },
      }),
    ];
    mocks.addReceiptRow.mockRejectedValueOnce(
      new ApiRequestError(403, {
        statusCode: 403,
        code: "GIOF_NOT_ASSIGNED_OWNER",
        message: "Forbidden",
        error: "Forbidden",
        timestamp: "2026-09-16T00:00:00.000Z",
        path: "/requests/request-1/rendition-report/rows/from-receipt",
      }),
    );
    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Este trabajo no está asignado a tu usuario o cambió de responsable. Actualiza la bandeja.",
      ),
    );
    expect(mocks.toastError).not.toHaveBeenCalledWith(
      expect.stringMatching(/pago/i),
    );
  });

  it("selecciona todos los comprobantes agregables y los agrega secuencialmente", async () => {
    mocks.documents = [
      makeDocument({ id: "document-1", request_allocation_id: "allocation-1", original_filename: "Comprobante 1.pdf" }),
      makeDocument({ id: "document-2", request_allocation_id: "allocation-2", original_filename: "Comprobante 2.pdf" }),
      makeDocument({ id: "document-3", request_allocation_id: null, original_filename: "Comprobante sin línea.pdf" }),
    ];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1", "allocation-2"] }, allocation_coverage: [] });
    mocks.receipts = [
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-1", document_id: "document-1", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } }),
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-2", document_id: "document-2", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } }),
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-3", document_id: "document-3", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } }),
    ];
    mocks.addReceiptRow
      .mockResolvedValueOnce(makeRow({ id: "row-1", request_receipt_id: "receipt-1", request_allocation_id: "allocation-1" }))
      .mockResolvedValueOnce(makeRow({ id: "row-2", request_receipt_id: "receipt-2", request_document_id: "document-2", request_allocation_id: "allocation-2" }));

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeTwoAllocationRequest()} />);

    await user.click(screen.getByLabelText(/Seleccionar todos/i));

    const receiptCheckboxes = screen.getAllByRole("checkbox");
    expect(receiptCheckboxes[1]).toBeChecked();
    expect(receiptCheckboxes[2]).toBeChecked();
    expect(receiptCheckboxes[3]).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Agregar seleccionados al informe" }));

    await waitFor(() => expect(mocks.addReceiptRow).toHaveBeenCalledTimes(2));
    expect(mocks.addReceiptRow.mock.calls).toEqual([
      ["request-1", "receipt-1", "allocation-1"],
      ["request-1", "receipt-2", "allocation-2"],
    ]);
    expect(await screen.findByText("2 de 2 comprobantes agregados")).toBeInTheDocument();
    expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1);
  });

  it("mantiene resultados por comprobante cuando el agregado masivo tiene fallas parciales", async () => {
    mocks.documents = [
      makeDocument({ id: "document-1", request_allocation_id: "allocation-1", original_filename: "Comprobante 1.pdf" }),
      makeDocument({ id: "document-2", request_allocation_id: "allocation-2", original_filename: "Comprobante 2.pdf" }),
    ];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1", "allocation-2"] }, allocation_coverage: [] });
    mocks.receipts = [
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-1", document_id: "document-1", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } }),
      makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id: "receipt-2", document_id: "document-2", confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } }),
    ];
    mocks.addReceiptRow
      .mockResolvedValueOnce(makeRow({ id: "row-1", request_receipt_id: "receipt-1", request_allocation_id: "allocation-1" }))
      .mockRejectedValueOnce(new Error("El servicio de comprobantes no está disponible por ahora"));

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeTwoAllocationRequest()} />);

    await user.click(screen.getByLabelText(/Seleccionar todos/i));
    await user.click(screen.getByRole("button", { name: "Agregar seleccionados al informe" }));

    expect(await screen.findByText("1 de 2 comprobantes agregados · 1 con error")).toBeInTheDocument();
    expect(screen.getByText("El servicio de comprobantes no está disponible por ahora")).toBeInTheDocument();
    expect(mocks.toastError).toHaveBeenCalledWith("1 de 2 comprobantes no se pudieron agregar. Revisa los resultados y reintenta.");
    expect(mocks.refetchReportOrThrow).toHaveBeenCalledTimes(1);
  });

  it("preselecciona la línea del comprobante confirmado y muestra la fila después de refrescar", async () => {
    mocks.documents = [makeDocument({ request_allocation_id: "allocation-2" })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1", "allocation-2"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];
    mocks.addReceiptRow.mockImplementation(async () => {
      mocks.report = makeReport({
        status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
        rows: [makeRow({ request_allocation_id: "allocation-2" })],
        totals: {
          total_amount: 125.5,
          by_allocation: [{ request_allocation_id: "allocation-2", planned_amount: 500, row_total_amount: 125.5, row_count: 1, has_rows: true }],
          missing_allocations: ["allocation-1"],
        },
        allocation_coverage: [
          { request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false },
          { request_allocation_id: "allocation-2", planned_amount: 500, row_total_amount: 125.5, row_count: 1, has_rows: true },
        ],
      });
      mocks.receipts = [];
      return makeRow({ request_allocation_id: "allocation-2" });
    });

    function Harness() {
      const [refreshCount, setRefreshCount] = useState(0);
      return <StructuredRenditionReportCard request={makeTwoAllocationRequest()} onChanged={() => setRefreshCount((current) => current + 1)} key={refreshCount} />;
    }

    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() => {
      expect(mocks.addReceiptRow).toHaveBeenCalledWith("request-1", "receipt-1", "allocation-2");
    });
    expect(await screen.findByText("Proveedor SAC")).toBeInTheDocument();
    expect(screen.getByText("Compra de materiales")).toBeInTheDocument();
    expect(screen.getAllByText(/POA-002/).length).toBeGreaterThan(0);
  });

  it("preselecciona la línea guardada en el comprobante confirmado aunque el documento no la traiga", async () => {
    mocks.documents = [makeDocument({ request_allocation_id: null })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-2"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        request_allocation_id: "allocation-2",
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];
    mocks.addReceiptRow.mockResolvedValue(makeRow({ request_allocation_id: "allocation-2" }));

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeTwoAllocationRequest()} />);

    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() => {
      expect(mocks.addReceiptRow).toHaveBeenCalledWith("request-1", "receipt-1", "allocation-2");
    });
  });

  it("no envía una línea POA preseleccionada si no pertenece a las opciones disponibles", () => {
    mocks.documents = [makeDocument({ request_allocation_id: "allocation-from-other-request" })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByRole("button", { name: "Agregar al informe" })).toBeDisabled();
    expect(mocks.addReceiptRow).not.toHaveBeenCalled();
  });

  it("deshabilita comprobantes confirmados sin línea POA asignada para evitar agregado ambiguo", () => {
    mocks.documents = [makeDocument({ request_allocation_id: null })];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [] });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        request_allocation_id: null,
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText(/no tiene una línea POA válida/i)).toBeInTheDocument();
    expect(screen.getByText("Línea POA no asignada")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agregar al informe" })).toBeDisabled();
    expect(mocks.addReceiptRow).not.toHaveBeenCalled();
  });

  it("carga opciones POA desde la cobertura del informe cuando la solicitud no trae allocations", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [{ request_allocation_id: "allocation-from-coverage", planned_amount: 500, row_total_amount: 0, row_count: 0, has_rows: false }], missing_allocations: ["allocation-from-coverage"] }, allocation_coverage: [{ request_allocation_id: "allocation-from-coverage", planned_amount: 500, row_total_amount: 0, row_count: 0, has_rows: false }] });
    mocks.receipts = [makeReceiptReview({
      receipt: {
        ...makeReceiptReview().receipt,
        request_allocation_id: "allocation-from-coverage",
        confirmed_by_id: "user-1",
        confirmed_at: "2026-06-02T12:00:00.000Z",
      },
    })];
    mocks.addReceiptRow.mockResolvedValue(makeReport());

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest({ allocations: [] })} />);

    expect(screen.getByText("Este comprobante pertenece a esta línea POA.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

    await waitFor(() => {
      expect(mocks.addReceiptRow).toHaveBeenCalledWith("request-1", "receipt-1", "allocation-from-coverage");
    });
    expect(screen.queryByText("allocation-from-coverage")).not.toBeInTheDocument();
  });

  it("muestra estado vacío solo cuando no hay líneas en solicitud, informe ni contexto", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] });

    const { rerender } = render(<StructuredRenditionReportCard request={makeRequest({ allocations: [] })} />);

    expect(screen.getByText("Aún no se cargaron líneas POA para esta rendición.")).toBeInTheDocument();
    expect(screen.getByText("No hay líneas POA disponibles para asociar comprobantes.")).toBeInTheDocument();

    rerender(<StructuredRenditionReportCard request={makeRequest({ allocations: [] })} guidanceAllocations={makeTwoAllocationRequest().allocations ?? []} />);

    expect(screen.queryByText("Aún no se cargaron líneas POA para esta rendición.")).not.toBeInTheDocument();
    expect(screen.getByText("Líneas del anticipo original como referencia")).toBeInTheDocument();
    expect(screen.getByText(/Estamos actualizando las líneas POA de esta rendición/i)).toBeInTheDocument();
  });

  it("oculta acciones de mutación y generación en vista de solo lectura", () => {
    render(<StructuredRenditionReportCard request={makeRequest()} readOnly />);

    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar un gasto manual" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comprobar pendientes del informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
  });

  it("oculta controles editables cuando el informe ya fue generado", () => {
    mocks.documents = [
      makeDocument(),
      makeDocument({ id: "generated-document", document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT, original_filename: "Rendicion.xlsx" }),
    ];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar un gasto manual" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comprobar pendientes del informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Regenerar informe actualizado" })).not.toBeInTheDocument();
    expect(screen.getByText(/El informe generado bloquea los comprobantes, documentos y filas/i)).toBeInTheDocument();
  });

  it("habilita edición y regeneración cuando la rendición observada conserva un informe generado", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" });
    mocks.globalData = exactRead(true);

    render(<StructuredRenditionReportCard request={makeRequest({ status: REQUEST_STATUS.OBSERVED })} />);

    expect(screen.getByText(/La rendición fue observada; puedes actualizar sustentos y regenerar el informe antes de reenviar/i)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Editar" })[0]).toBeEnabled();
    expect(screen.getAllByRole("button", { name: "Quitar" })[0]).toBeEnabled();
    expect(screen.getByRole("button", { name: "Registrar un gasto manual" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Comprobar pendientes del informe" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Regenerar informe" })).toBeEnabled();
    expect(screen.queryByText(/El informe generado bloquea los comprobantes, documentos y filas/i)).not.toBeInTheDocument();
  });

  it("solo permite regenerar cuando falló la generación", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORT_FAILED });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.queryByRole("button", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar un gasto manual" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comprobar pendientes del informe" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Regenerar informe actualizado" })).toBeEnabled();
  });

  it("renderiza el estado de informe generado y su documento", () => {
    mocks.documents = [
      makeDocument(),
      makeDocument({
        id: "generated-document",
        document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
        safe_filename: "rendicion.xlsx",
        original_filename: "Rendicion.xlsx",
        mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED,
      settlement_report_document_id: "generated-document",
      exported_at: "2026-06-03T00:00:00.000Z",
    });
    mocks.globalData = exactRead(true);

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Informe generado")).toBeInTheDocument();
    expect(screen.getByText(/Documento generado: Rendicion\.xlsx/)).toBeInTheDocument();
    expect(screen.getByText(/Generado:/)).toBeInTheDocument();
    expect(screen.getByText(/El informe generado bloquea los comprobantes, documentos y filas/i)).toBeInTheDocument();
    expect(screen.getByText("Listo para enviar a revisión: el informe generado está alineado con la validación actual.")).toBeInTheDocument();
  });

  it.each(["requester", "giof"] as const)("SUBMITTED con EXPORTED muestra revisión pasiva y detalle OK cerrado para %s", context => {
    mocks.documents.push(makeDocument({ id: "generated-document", document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT }));
    mocks.report = makeReport({ status: "EXPORTED", settlement_report_document_id: "generated-document" });
    const request = makeRequest({ status: "SUBMITTED" });
    const view = render(<StructuredRenditionReportCard request={request} readOnly presentationContext={context} />);
    const checklist = within(screen.getByTestId("rendition-readiness-checklist"));
    expect(checklist.getByText("Solicitud en revisión · Informe generado")).toBeInTheDocument();
    expect(screen.queryByText(/Listo para enviar a revisión/)).not.toBeInTheDocument();
    expect(checklist.queryByText("Validación sin bloqueos")).not.toBeInTheDocument();
    expect(checklist.queryByText("Informe generado alineado")).not.toBeInTheDocument();
    const toggle = checklist.getByRole("button", { name: "Ver detalle de validación" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(checklist.getByText("Validación sin bloqueos")).toBeInTheDocument();
    expect(checklist.getByText("Informe generado alineado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={{ ...request, id: "request-2" }} readOnly presentationContext={context} />);
    expect(screen.queryByText("Validación sin bloqueos")).not.toBeInTheDocument();
  });

  it.each(["APPROVED", "PAID", "CLOSED", "REJECTED", "VOIDED"] as const)("%s no propone reenviar", status => {
    render(<StructuredRenditionReportCard request={makeRequest({ status })} readOnly />);
    const checklist = within(screen.getByTestId("rendition-readiness-checklist"));
    expect(checklist.getByText("Estado del informe")).toBeInTheDocument();
    expect(checklist.queryByText(/Siguiente paso:|Listo para enviar/)).not.toBeInTheDocument();
    expect(checklist.getByText("Informe pendiente de generación")).toBeInTheDocument();
  });

  it("SUBMITTED conserva bloqueos y advertencias visibles fuera del detalle informativo", () => {
    mocks.report = makeReport({ totals: { total_amount: 125.5, by_allocation: [], missing_allocations: ["allocation-1"] },
      allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 100, row_total_amount: 125.5, row_count: 1, has_rows: true, excess_amount: 25.5 }] });
    render(<StructuredRenditionReportCard request={makeRequest({ status: "SUBMITTED" })} readOnly />);
    const checklist = within(screen.getByTestId("rendition-readiness-checklist"));
    expect(checklist.getByText(/Falta al menos un comprobante para/)).toBeInTheDocument();
    expect(checklist.getByText("Exceso rendido para revisión GIOF")).toBeInTheDocument();
    expect(checklist.getByText(/Solicitud en revisión · Requiere revisión/)).toBeInTheDocument();
  });

  it.each([false, true])("SUBMITTED con lectura desconocida/error=%s no presume validación OK", error => {
    mocks.reportLoading = !error;
    mocks.reportError = error ? new Error("Lectura no disponible") : null;
    render(<StructuredRenditionReportCard request={makeRequest({ status: "SUBMITTED" })} readOnly />);
    const state = screen.getByRole("region", { name: "Estado del informe" });
    expect(within(state).getByText("Solicitud en revisión")).toBeInTheDocument();
    expect(within(state).queryByText(/Informe generado|Listo para enviar|Validación sin bloqueos/)).not.toBeInTheDocument();
    expect(within(state).getByText(error ? /Lectura incompleta/ : "Revisando datos")).toBeInTheDocument();
  });

  it("explica bloqueo futuro cuando la generación está pendiente pero todavía no existe documento", () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING, settlement_report_document_id: null });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Generando informe")).toBeInTheDocument();
    expect(screen.getByText(/La generación del informe está en proceso/i)).toBeInTheDocument();
    expect(screen.getByText(/Actualiza el estado en unos minutos/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actualizar estado" })).toBeEnabled();
    expect(screen.queryByText(/El informe generado bloquea los comprobantes/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
  });

  it("muestra retry cuando EXPORT_PENDING está atascado y no oculta la acción", async () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING,
      settlement_report_document_id: null,
      export_pending_state: "STALE_RETRY_AVAILABLE",
      can_retry_generation: true,
      export_pending_stale_at: "2026-06-02T00:10:00.000Z",
    });
    mocks.generateReport.mockResolvedValue({ report: makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED, settlement_report_document_id: "generated-document" }), document: makeDocument({ id: "generated-document" }) });

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText("Generación atascada")).toBeInTheDocument();
    expect(screen.getByText(/La generación anterior quedó atascada/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actualizar estado" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reintentar generación" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Reintentar generación" }));
    expect(screen.getByRole("dialog", { name: "Reintentar generación del informe" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sí, reintentar generación" }));

    await waitFor(() => expect(mocks.generateReport).toHaveBeenCalledWith("request-1"));
  });

  it("mantiene bloqueada la generación stale si hay blockers del backend", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING,
      settlement_report_document_id: null,
      export_pending_state: "STALE_RETRY_AVAILABLE",
      can_retry_generation: true,
      totals: { total_amount: 125.5, by_allocation: [], missing_allocations: ["allocation-1"] },
      allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false }],
    });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText(/La generación anterior quedó atascada/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar generación" })).toBeDisabled();
    expect(screen.getByText(/Falta al menos un comprobante/i)).toBeInTheDocument();
  });

  it("mantiene read-only cuando EXPORT_PENDING ya tiene documento", () => {
    mocks.documents = [
      makeDocument(),
      makeDocument({ id: "generated-document", document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT, original_filename: "Rendicion.xlsx" }),
    ];
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING, settlement_report_document_id: "generated-document", can_retry_generation: true });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.getByText(/Último informe generado: Rendicion\.xlsx/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reintentar generación" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar un gasto manual" })).not.toBeInTheDocument();
  });

  it("no reporta listo para enviar si el documento generado quedó desalineado con pendientes actuales", async () => {
    const onReadinessChange = vi.fn();
    mocks.documents = [
      makeDocument(),
      makeDocument({
        id: "generated-document",
        document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
        original_filename: "Rendicion.xlsx",
        safe_filename: "rendicion.xlsx",
        mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.EXPORTED,
      settlement_report_document_id: "generated-document",
      rows: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] },
      allocation_coverage: [{ request_allocation_id: "allocation-1", planned_amount: 300, row_total_amount: 0, row_count: 0, has_rows: false }],
    });

    render(<StructuredRenditionReportCard request={makeRequest()} onReadinessChange={onReadinessChange} />);

    await waitFor(() => expect(onReadinessChange).toHaveBeenCalledWith(false, ["Informe generado desactualizado: el Excel no coincide con la validación actual. Revisa los pendientes y regenera el informe actualizado antes de enviar."], expect.objectContaining({
      requestId: "request-1", generated: true, generatedAligned: false, canGenerate: false,
      items: expect.arrayContaining([expect.objectContaining({ code: "MISSING_ALLOCATION_COVERAGE", allocationId: "allocation-1", status: "blocker" }),
        expect.objectContaining({ code: "generated-report", status: "blocker" })]),
    })));
    expect(screen.getByText(/Último informe generado: Rendicion\.xlsx/)).toBeInTheDocument();
    expect(screen.getAllByText(/Informe generado desactualizado/i).length).toBeGreaterThan(0);
  });

  it("muestra saldos históricos por línea en PAID sin acreditar devolución bancaria ni habilitar escritura", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      rows: [makeRow({ amount: 125 })],
      totals: { total_amount: 125, by_allocation: [], missing_allocations: [] },
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        request_allocation_label: "Línea 1: POA-001 · Materiales",
        planned_amount: 300,
        row_total_amount: 125,
        paid_base_amount: 300,
        rendered_amount: 125,
        expected_return_amount: 175,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING,
      }],
    });

    const request = makeRequest({ status: REQUEST_STATUS.OBSERVED });
    request.relatedRequest = { ...request.relatedRequest!, requested_amount: 300 };
    render(<StructuredRenditionReportCard request={{ ...request, status: REQUEST_STATUS.PAID }} readOnly />);

    expect(screen.queryByText("Saldos por línea POA")).not.toBeInTheDocument();
    expect(screen.getByText("Registros anteriores por línea POA (solo lectura)")).toBeInTheDocument();
    const historicalLine = within(screen.getByTestId("line-return-allocation-1"));
    expect(historicalLine.getByText("Saldo esperado").parentElement).toHaveTextContent(/175/);
    expect(historicalLine.getByText("Monto devuelto").parentElement).toHaveTextContent(/0/);
    expect(historicalLine.getByText(/No acredita una devolución bancaria/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Registrar devolución" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Constancia de devolución/i)).not.toBeInTheDocument();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
    expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
  });

  it("no muestra devolución requerida antes de gestionar comprobantes y orienta el siguiente paso", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      rows: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] },
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        request_allocation_label: "Línea 1: POA-001 · Materiales",
        planned_amount: 300,
        row_total_amount: 0,
        paid_base_amount: 300,
        rendered_amount: 0,
        expected_return_amount: 300,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 0,
        has_rows: false,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest()} />);

    expect(screen.queryByText("Saldos por línea POA")).not.toBeInTheDocument();
    expect(screen.getByText(/lectura del anticipo pagado para determinar el resultado global/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Monto requerido a devolver")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Constancia de devolución/i)).not.toBeInTheDocument();
  });

  it("mantiene visible la devolución observada aunque no haya filas actuales", async () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.OBSERVED,
      rows: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] },
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        request_allocation_label: "Línea 1: POA-001 · Materiales",
        planned_amount: 300,
        row_total_amount: 0,
        paid_base_amount: 300,
        rendered_amount: 0,
        expected_return_amount: 300,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 0,
        has_rows: false,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF,
      }],
    });

    mocks.report.allocation_coverage[0].line_return = {
      id: "legacy-observed", returned_amount: 300, justification: "Devolución anterior pendiente de constancia",
      return_proof_document_id: "", return_proof_filename: null, status: "OBSERVED", validated_at: null,
    };
    mocks.report.allocation_coverage[0].returned_amount = 300;
    render(<StructuredRenditionReportCard request={makeRequest({ status: REQUEST_STATUS.SUBMITTED })} readOnly />);
    expect(screen.getByText("Registros anteriores por línea POA (solo lectura)")).toBeInTheDocument();
    expect(screen.getByText("Falta constancia")).toBeInTheDocument();
    expect(screen.getByText("Justificación: Devolución anterior pendiente de constancia")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Registrar devolución" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Monto requerido a devolver")).not.toBeInTheDocument();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
    expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
  });

  it("muestra falta de base pagada como aviso administrativo no ingresable en rendición", () => {
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
      rows: [makeRow({ amount: 502.22 })],
      totals: { total_amount: 502.22, by_allocation: [], missing_allocations: [] },
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        request_allocation_label: "Línea 1: POA-001 · Materiales",
        planned_amount: 300,
        row_total_amount: 502.22,
        paid_base_amount: 0,
        rendered_amount: 502.22,
        expected_return_amount: 0,
        returned_amount: 0,
        excess_amount: 502.22,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION,
      }],
    });

    render(<StructuredRenditionReportCard request={makeRequest({ status: REQUEST_STATUS.PAID, relatedRequest: undefined })} readOnly />);

    expect(screen.getByText("Resultado global: Pendiente de evaluación")).toBeInTheDocument();
    expect(screen.getAllByText("Pendiente administrativo GIOF").length).toBeGreaterThan(0);
    expect(screen.getByText(/no se encontró la base efectivamente pagada/i)).toBeInTheDocument();
    expect(screen.getByText(/no se ingresa en la rendición/i)).toBeInTheDocument();
    expect(screen.getByText(/El exceso por línea es una referencia de distribución/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(screen.queryByLabelText("Monto requerido a devolver")).not.toBeInTheDocument();
  });

  it("G2 permite importe bancario parcial pero exige distribución exacta dentro del tope", async () => {
    const user = userEvent.setup();
    prepareBankEditor();
    const baseline = bankRead();
    // 325 pagados - 125 rendidos = 200 requeridos; topes originales 175 + 25.
    // Así, 176 excede solo la primera fuente, no el requerido global.
    mocks.globalData = { ...baseline, required: "200.00", pending: "200.00", sources: [baseline.sources[0], {
      ...baseline.sources[0], source_allocation_id: "advance-source-2", origin_execution_id: "advance-execution-2",
      budget_planning_line_id: "line-2", line_code: "POA-002", resource_description: "Segunda fuente original",
      original_amount: "25.00", original_amount_pen: "25.00", required_return_amount: "25.00",
      required_return_amount_pen: "25.00", remaining_return_amount: "25.00",
    }] };
    mocks.globalData = { ...mocks.globalData, refund_id: "saved-partial", revision: "1", registered: "100.00", pending: "100.00",
      movements: [{ id: "saved-bank", actual_amount: "100.00", justification: "Saldo original", operation_reference: null,
        document_ids: ["proof-1"], splits: [{ source_allocation_id: "advance-source-1", origin_execution_id: "advance-execution-1", amount: "100.00", amount_pen: "100.00" }] }] };
    const request = bankRequest({ status: REQUEST_STATUS.OBSERVED });
    request.relatedRequest = { ...request.relatedRequest!, requested_amount: 325 };
    render(<StructuredRenditionReportCard request={request} />);
    const editor = within(screen.getByRole("region", { name: "Registro de operaciones bancarias" }));
    const source = editor.getByLabelText("Importe asignado POA-001");
    const reviewNote = editor.getByRole("button", { name: "Justificación línea POA-001" });
    expect(reviewNote).toHaveTextContent("Revisar justificación");
    await user.click(reviewNote);
    const noteDialog = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
    expect(noteDialog.getByText("Motivo registrado: Saldo original")).toBeInTheDocument();
    expect(noteDialog.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(noteDialog.getByRole("button", { name: "Cambiar justificación" }));
    fireEvent.change(noteDialog.getByLabelText("Justificación por fuente"), { target: { value: "Saldo no utilizado" } });
    await user.click(noteDialog.getByRole("button", { name: "Aplicar al borrador" }));
    // Una operación parcial es válida; su distribución debe sumar su importe real.
    expect(source).toHaveValue("100.00");
    expect(editor.queryByRole("alert")).not.toBeInTheDocument();
    expect(editor.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    await user.clear(source);
    await user.type(source, "175.00");
    expect(editor.getAllByRole("alert").some(alert => /distribución|Distribuye/.test(alert.textContent ?? ""))).toBe(true);
    expect(editor.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    await user.click(editor.getByRole("button", { name: "Gestionar transferencias" }));
    const bankDialog = within(screen.getByRole("dialog", { name: "Detalles bancarios" }));
    expect(bankDialog.getByText("Importe transferido: S/100.00")).toBeInTheDocument();
    expect(bankDialog.queryByLabelText("Importe transferencia 1")).not.toBeInTheDocument();
    await user.click(bankDialog.getByRole("button", { name: "Corregir importe" }));
    const amount = screen.getByLabelText("Importe transferencia 1");
    expect(amount).toHaveValue("100.00");
    await user.clear(amount);
    await user.type(amount, "176.00");
    await user.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    await user.clear(source);
    await user.type(source, "176.00");
    expect(source).toHaveValue("176.00");
    expect(editor.getAllByRole("alert").some(alert => /supera (el disponible|lo que corresponde devolver)/.test(alert.textContent ?? ""))).toBe(true);
    expect(editor.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    await user.click(editor.getByRole("button", { name: "Guardar devolución" }));
    expect(api.patch).not.toHaveBeenCalled();
    // El guard global también permanece: 176 + 25 = 201 > 200.
    await user.type(editor.getByLabelText("Importe asignado POA-002"), "25.00");
    expect(editor.getAllByRole("alert").some(alert => /supera el/.test(alert.textContent ?? ""))).toBe(true);
    expect(editor.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    await user.click(editor.getByRole("button", { name: "Guardar devolución" }));
    expect(api.patch).not.toHaveBeenCalled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("exige constancia y justificación antes de guardar la devolución", async () => {
    prepareBankEditor();
    render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.OBSERVED })} />);
    addBankDraft("175", "");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    setBankNote("Saldo");
    openBankProofs();
    fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("checkbox")[0]);
    closeBankProofs();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("G2 guarda y quita una operación explícita sin eliminar la constancia", async () => {
    prepareBankEditor();
    const documents = [...mocks.documents];
    mocks.globalReadAfterWrite.mockImplementation(async () => {
      const fresh = savedBankRead(); mocks.globalData = fresh; return fresh;
    });
    const view = render(<StructuredRenditionReportCard request={bankRequest()} />);
    addBankDraft();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    expect(bankCommand()).toEqual({ evidence_contract_version: 2, expected_report_revision: "a".repeat(64), expected_refund_revision: "0",
      idempotency_key: expect.any(String), remove_movement_ids: [], movements: [{ id: expect.any(String),
        actual_amount: "175.00", justification: "Saldo no utilizado", document_ids: ["proof-1"],
        splits: [{ source_allocation_id: "advance-source-1", origin_execution_id: "advance-execution-1", amount: "175.00", justification: "Saldo no utilizado" }],
        document_coverage: [{ document_id: "proof-1", scope: "GLOBAL", source_allocation_ids: [] }] }] });
    // El doble del recurso publica el GET autoritativo igual que el hook real.
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} />);
    fireEvent.change(screen.getByLabelText("Importe asignado POA-001"), { target: { value: "174" } });
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 1" }));
    expect(screen.getByRole("dialog", { name: "Retirar transferencia" })).toHaveTextContent("No borra el archivo ni revierte una transferencia bancaria");
    fireEvent.click(screen.getByRole("button", { name: "Conservar operación" }));
    expect(api.patch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 1" }));
    expect(screen.getByRole("button", { name: "Confirmar quitar operación" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo de retirada"), { target: { value: "Registro duplicado, no hubo otra transferencia" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar quitar operación" }));
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(api.patch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
    expect(bankCommand(1)).toMatchObject({ expected_refund_revision: "1", movements: [],
      remove_movement_ids: [bankCommand().movements[0].id] });
    expect(mocks.documents).toEqual(documents);
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
    expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
  });

  it("ajuste A confirma registro quitado aunque falle readback y reintenta solo lectura", async () => {
    prepareBankEditor();
    mocks.globalData = { ...bankRead(), refund_id: "refund", revision: "1", registered: "175.00", pending: "0.00", movements: [{ id: "saved-movement",
      actual_amount: "175.00", operation_reference: null, justification: "Saldo", document_ids: ["proof-1"],
      splits: [{ source_allocation_id: "advance-source-1", origin_execution_id: "advance-execution-1", amount: "175.00", amount_pen: "175.00" }] }] };
    mocks.globalReadAfterWrite.mockRejectedValueOnce(new Error("offline"));
    mocks.globalRefetch.mockImplementation(async () => ({ ...bankRead(), refund_id: "refund", revision: "2" }));
    const documents = [...mocks.documents];
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    fireEvent.change(screen.getByLabelText("Importe asignado POA-001"), { target: { value: "174" } });
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 1" }));
    expect(screen.getByRole("button", { name: "Confirmar quitar operación" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motivo de retirada"), { target: { value: "Registro duplicado, no hubo otra transferencia" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar quitar operación" }));
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/Guardado recibido; confirmación de lectura pendiente/);
    expect(bankCommand()).toMatchObject({ movements: [], remove_movement_ids: ["saved-movement"] });
    fireEvent.click(screen.getByRole("button", { name: "Revisar cambios de devolución" }));
    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(1);
    expect(mocks.globalRefetch).toHaveBeenCalledTimes(1);
    expect(mocks.documents).toEqual(documents);
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
  });

  it("G2 no publica readback tardío de guardado tras cambiar la sesión", async () => {
    prepareBankEditor();
    const readback = createDeferred<GlobalRefundRead | null>();
    mocks.globalReadAfterWrite.mockReturnValueOnce(readback.promise);
    const view = render(<StructuredRenditionReportCard request={bankRequest()} />);
    addBankDraft();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(mocks.globalReadAfterWrite).toHaveBeenCalledTimes(1));
    bumpQueryCacheSessionGeneration();
    view.rerender(<StructuredRenditionReportCard request={bankRequest()} />);
    await act(async () => readback.reject(new Error("offline")));
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
  });

  it("selecciona explícitamente una constancia existente sin cargar archivo en paso 3", async () => {
    const uploadedProof = makeDocument({
      id: "uploaded-return-proof-1",
      document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
      original_filename: "Constancia subida.pdf",
      safe_filename: "constancia-subida.pdf",
      request_allocation_id: "allocation-1",
    });
    prepareBankEditor();
    mocks.documents = [makeDocument(), { ...uploadedProof, scope_type: "REQUEST", request_allocation_id: null }];
    render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.OBSERVED })} />);
    openBankProofs();
    expect(screen.getByRole("checkbox", { name: /Constancia subida.pdf/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /Constancia subida.pdf/ }));
    closeBankProofs();
    fireEvent.change(screen.getByLabelText("Importe asignado POA-001"), { target: { value: "175" } });
    setBankNote("Saldo no utilizado.");
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(bankCommand().movements[0]).toMatchObject({ actual_amount: "175.00", document_ids: [uploadedProof.id], justification: "Saldo no utilizado." });
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("phase03 conserva escritura y selección explícita al llegar otro documento sin guardar automáticamente", async () => {
    prepareBankEditor("10.00");
    const proof = mocks.documents[1];
    const request = bankRequest({ status: REQUEST_STATUS.OBSERVED });
    const { rerender } = render(<StructuredRenditionReportCard request={request} />);
    addBankDraft("10", "Texto escrito mientras se adjunta.");
    const amount = screen.getByLabelText("Importe asignado POA-001");
    mocks.documents = [proof, refundProof("proof-new", { payment_request_id: "request-1", original_filename: "Nueva.pdf" })];
    rerender(<StructuredRenditionReportCard request={{ ...request }} />);
    expect(screen.getAllByText("Texto escrito mientras se adjunta.").length).toBeGreaterThan(0);
    expect(amount).toHaveValue("10");
    expect(api.patch).not.toHaveBeenCalled();
    openBankProofs();
    expect(screen.getByRole("checkbox", { name: /Nueva.pdf/ })).not.toBeChecked();
    expect(within(screen.getByRole("dialog")).getAllByRole("checkbox")[0]).toBeChecked();
    closeBankProofs();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(bankCommand().movements[0]).toMatchObject({ actual_amount: "10.00", justification: "Texto escrito mientras se adjunta.", document_ids: ["proof-1"] });
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
  });

  it("phase03 descarta borrador al cambiar solicitud aunque coincida el ID de línea", async () => {
    prepareBankEditor("10.00");
    const { rerender } = render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.OBSERVED })} />);
    addBankDraft("10", "Borrador anterior");
    mocks.report = makeReturnDraftReport({ id: "report-2", request_id: "request-2" });
    mocks.globalData = bankRead("10.00");
    mocks.documents = [refundProof("new-proof", { payment_request_id: "request-2" })];
    rerender(<StructuredRenditionReportCard request={bankRequest({ id: "request-2", status: REQUEST_STATUS.OBSERVED })} />);
    expect(screen.queryByLabelText("Justificación operación 1")).not.toBeInTheDocument();
    setBankNote("Borrador nuevo");
    mocks.documents = [refundProof("old-proof", { payment_request_id: "request-1" })];
    rerender(<StructuredRenditionReportCard request={bankRequest({ id: "request-2", status: REQUEST_STATUS.OBSERVED })} />);
    expect(screen.getAllByText("Borrador nuevo").length).toBeGreaterThan(0);
    openBankProofs();
    expect(screen.queryByRole("checkbox", { name: /^Constancia/ })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.refetchDocuments).not.toHaveBeenCalled();
  });

  it("phase03 conserva selección más reciente cuando se reordena la lista documental", async () => {
    prepareBankEditor("10.00");
    const first = refundProof("proof-first", { payment_request_id: "request-1", original_filename: "Primera.pdf" });
    const second = refundProof("proof-second", { payment_request_id: "request-1", original_filename: "Segunda.pdf" });
    mocks.documents = [first, second];
    const view = render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.OBSERVED })} />);
    addBankDraft("10", "Selección reciente");
    openBankProofs();
    fireEvent.click(screen.getByRole("checkbox", { name: /Primera.pdf/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Segunda.pdf/ }));
    mocks.documents = [second, first];
    view.rerender(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.OBSERVED })} />);
    expect(screen.getByRole("checkbox", { name: /Segunda.pdf/ })).toBeChecked();
    closeBankProofs();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(bankCommand().movements[0]).toMatchObject({ actual_amount: "10.00", justification: "Selección reciente", document_ids: ["proof-second"] });
  });

  it.each(["informe", "sesión", "solo lectura", "desmontaje", "fuente retirada"])("G2 aísla o bloquea el borrador al cambiar %s", async (change) => {
    prepareBankEditor("10.00");
    const request = bankRequest({ status: REQUEST_STATUS.OBSERVED });
    const view = render(<StructuredRenditionReportCard request={request} />);
    addBankDraft("10", "Texto del contexto anterior");
    if (change === "desmontaje") view.unmount();
    else {
      if (change === "informe") mocks.report = makeReturnDraftReport({ id: "report-next" });
      if (change === "sesión") bumpQueryCacheSessionGeneration();
      if (change === "fuente retirada") mocks.globalData = { ...bankRead("10.00"), sources: [], source_fingerprint: "d".repeat(64) };
      view.rerender(<StructuredRenditionReportCard request={request} readOnly={change === "solo lectura"} />);
      if (change === "fuente retirada") {
        expect(screen.getAllByText("Texto del contexto anterior").length).toBeGreaterThan(0);
        expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
        expect(screen.getByText(/Cambió la versión del servidor/)).toBeInTheDocument();
      } else expect(screen.queryByText("Texto del contexto anterior", { exact: true })).not.toBeInTheDocument();
    }
    expect(api.patch).not.toHaveBeenCalled();
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
    expect(mocks.upsertDocument).not.toHaveBeenCalled();
    expect(mocks.refetchDocuments).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it("phase03 conserva valores guardados como semilla cuando solo cambia la constancia", async () => {
    prepareBankEditor("10.00");
    mocks.globalData = { ...bankRead("10.00"), refund_id: "refund", revision: "1", registered: "10.00", pending: "0.00", movements: [{ id: "movement-existing",
      actual_amount: "10.00", operation_reference: "0000035", justification: "Justificación guardada", document_ids: ["proof-1"],
      splits: [{ source_allocation_id: "advance-source-1", origin_execution_id: "advance-execution-1", amount: "10.00", amount_pen: "10.00" }] }] };
    mocks.documents.push(refundProof("proof-replacement", { payment_request_id: "request-1", original_filename: "Nueva.pdf" }));
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    openBankProofs();
    fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Nueva.pdf/ }));
    closeBankProofs();
    expect(screen.getAllByText(/Justificación guardada/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(bankCommand().movements[0]).toMatchObject({ id: "movement-existing", actual_amount: "10.00",
      operation_reference: "0000035", justification: "Justificación guardada", document_ids: ["proof-replacement"] });
  });

  it("phase03 conserva borrador y selección si falla guardado sin un POST de carga", async () => {
    prepareBankEditor("10.00");
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline"));
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    addBankDraft("10", "Conservar borrador");
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    expect(screen.getAllByText("Conservar borrador").length).toBeGreaterThan(0);
    expect(screen.getByText("1 general(es) · 0 específica(s)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Seleccionar constancias generales" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Revisar cambios de devolución" })).toBeEnabled();
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(bankCommand().movements[0]).toMatchObject({ actual_amount: "10.00", justification: "Conservar borrador", document_ids: ["proof-1"] });
  });

  it("G2 bloquea ediciones durante el guardado para conservar exactamente el comando enviado", async () => {
    prepareBankEditor("10.00");
    const save = createDeferred<unknown>();
    vi.mocked(api.patch).mockReturnValueOnce(save.promise);
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    addBankDraft("10", "Texto inicial");
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect(screen.getByRole("button", { name: "Justificación línea POA-001" })).toBeDisabled();
    expect(screen.getByLabelText("Importe asignado POA-001")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Importe asignado POA-001"), { target: { value: "9" } });
    await act(async () => save.resolve({ revision: "receipt" }));
    expect(bankCommand().movements[0]).toMatchObject({ actual_amount: "10.00", justification: "Texto inicial", document_ids: ["proof-1"] });
    expect(api.patch).toHaveBeenCalledTimes(1);
  });

  it("explica la gestión en paso 2 sin botón muerto en una tarjeta independiente", async () => {
    mocks.documents = [makeDocument()];
    mocks.uploadDocument.mockRejectedValue(new Error("Drive no respondió"));
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.OBSERVED,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125,
        paid_base_amount: 300,
        rendered_amount: 125,
        expected_return_amount: 175,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF,
      }],
    });

    prepareBankEditor();
    mocks.documents = [makeDocument()];
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    expect(screen.getByLabelText("Importe asignado POA-001")).toBeDisabled();
    openBankProofs();
    expect(screen.getByText("No hay constancias permanentes elegibles. Adjunta archivos en el Paso 2.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ir a documentos" })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
  });

  it("G2 no ofrece constancias ALLOCATION históricas como pruebas de operaciones globales", async () => {
    mocks.documents = [
      makeDocument(),
      makeDocument({
        id: "return-proof-other-line",
        document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        original_filename: "Constancia otra línea.pdf",
        request_allocation_id: "allocation-2",
      }),
    ];
    mocks.report = makeReport({
      status: REQUEST_RENDITION_REPORT_STATUS.OBSERVED,
      allocation_coverage: [{
        request_allocation_id: "allocation-1",
        planned_amount: 300,
        row_total_amount: 125,
        paid_base_amount: 300,
        rendered_amount: 125,
        expected_return_amount: 175,
        returned_amount: 0,
        excess_amount: 0,
        row_count: 1,
        has_rows: true,
        line_return: null,
        return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF,
      }],
    });

    const historicalDocuments = [...mocks.documents];
    prepareBankEditor();
    mocks.documents = historicalDocuments;
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    openBankProofs();
    expect(screen.queryByRole("checkbox", { name: /Constancia otra línea.pdf/ })).not.toBeInTheDocument();
    expect(screen.getByText("No hay constancias permanentes elegibles. Adjunta archivos en el Paso 2.")).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("bloquea generación cuando backend reporta pendiente de devolución por línea", async () => {
    mocks.report = makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT });
    mocks.validateReport.mockResolvedValue({
      ready: false,
      report: mocks.report,
      totals: mocks.report.totals,
      allocation_coverage: mocks.report.allocation_coverage,
      blockers: [{
        code: "LINE_RETURN_PROOF_REQUIRED",
        message: "Adjunta una constancia RETURN_PROOF activa para esta línea POA.",
        request_allocation_id: "allocation-1",
        request_allocation_label: "Línea 1",
      }],
    });

    const user = userEvent.setup();
    render(<StructuredRenditionReportCard request={makeRequest()} />);

    await user.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));

    expect(await screen.findByText("Devolución requerida")).toBeInTheDocument();
    expect(within(screen.getByTestId("rendition-readiness-checklist")).getByText(/La devolución se registra una sola vez en «Devolución general del anticipo»/)).toBeInTheDocument();
    expect(mocks.validateReport).toHaveBeenCalledWith("request-1");
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("G2 deriva a Documentos globales sin perder importe real ni justificación", async () => {
    prepareBankEditor("10.00");
    const manage = vi.fn();
    render(<StructuredRenditionReportCard request={bankRequest()} onManageGlobalReturnDocuments={manage} />);
    addBankDraft("10", "Conservar texto");
    expect(screen.getByLabelText("Importe asignado POA-001")).toHaveValue("10");
    fireEvent.click(screen.getByRole("button", { name: "Ir al Paso 2 para adjuntar constancias" }));
    expect(manage).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("Conservar texto").length).toBeGreaterThan(0);
    expect(api.patch).not.toHaveBeenCalled();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("G2 no reescribe importe real 30 cuando la fuente requerida cambia a 12", async () => {
    prepareBankEditor("30.00");
    const request = bankRequest({ status: REQUEST_STATUS.OBSERVED });
    const view = render(<StructuredRenditionReportCard request={request} />);
    addBankDraft("30", "Texto previo");
    mocks.globalData = { ...bankRead("12.00"), source_fingerprint: "d".repeat(64) };
    view.rerender(<StructuredRenditionReportCard request={request} />);
    expect(screen.getByLabelText("Importe asignado POA-001")).toHaveValue("30");
    expect(screen.getAllByText("Texto previo").length).toBeGreaterThan(0);
    expect(screen.getByText(/Cambió la versión del servidor/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("ajuste A bloquea importe desconocido y selección eliminada sin convertirlos en cero", async () => {
    prepareBankEditor();
    const request = bankRequest({ status: REQUEST_STATUS.OBSERVED });
    const view = render(<StructuredRenditionReportCard request={request} />);
    addBankDraft("175", "Conservar");
    mocks.documents = mocks.documents.map(doc => doc.id === "proof-1" ? { ...doc, deleted_at: "2026-10-20" } : doc);
    view.rerender(<StructuredRenditionReportCard request={request} />);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByText(/alguna ya no es elegible/)).toBeInTheDocument();
    mocks.globalData = { ...bankRead(), source_fingerprint: null };
    view.rerender(<StructuredRenditionReportCard request={request} />);
    expect(screen.getByLabelText("Importe asignado POA-001")).toHaveValue("175");
    expect(screen.getAllByText("Conservar").length).toBeGreaterThan(0);
    expect(screen.getByText(/fuente original está pendiente de lectura/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
  });

  it("ajuste A excluye OTHER, PAYMENT_PROOF, EXTRA, eliminados y constancias ajenas", async () => {
    prepareBankEditor();
    const proof = refundProof("valid", { payment_request_id: "request-1", original_filename: "Elegible.pdf" });
    mocks.documents = [proof,
      { ...proof, id: "other", document_category: "OTHER", original_filename: "Other.pdf" },
      { ...proof, id: "payment", document_category: "PAYMENT_PROOF", original_filename: "Payment.pdf" },
      { ...proof, id: "extra", document_purpose: "EXTRA", original_filename: "Extra.pdf" },
      { ...proof, id: "foreign", payment_request_id: "foreign", original_filename: "Foreign.pdf" },
      { ...proof, id: "other-line", scope_type: "ALLOCATION", request_allocation_id: "other-line", original_filename: "OtherLine.pdf" },
      { ...proof, id: "deleted", deleted_at: "2026-10-20", original_filename: "Deleted.pdf" },
    ];
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    openBankProofs();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: /Elegible.pdf/ })).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each(["SOLICITANTE_EPE", "GIOF_GESTOR", "AUDITOR_DIRECCION", "ADMIN_SISTEMA"])(
    "LEGACY_VIEW_READONLY conserva importes y documento histórico sin escribir para %s", (role) => {
      useAuthStore.setState({ user: { id: "user-1", firstName: "Actor", lastName: "Histórico", email: null,
        documentNumber: "synthetic", role: { code: role, name: role }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic-offline" });
      mocks.report = makeReturnDraftReport({ allocation_coverage: [{ request_allocation_id: "allocation-1",
        planned_amount: 300, paid_base_amount: 300, row_total_amount: 125, rendered_amount: 125,
        expected_return_amount: 175, returned_amount: 175, excess_amount: 0, row_count: 1, has_rows: true,
        return_validation_status: "VALID", line_return: { id: "historical-return", returned_amount: 175,
          justification: "Saldo histórico conservado", return_proof_document_id: "proof-legacy",
          return_proof_filename: "Histórica.pdf", status: "VALIDATED", validated_at: "2026-06-03" } }] });
      mocks.documents.push(makeDocument({ id: "proof-legacy", document_category: "RETURN_PROOF", original_filename: "Histórica.pdf" }));
      const snapshot = structuredClone(mocks.report);
      render(<StructuredRenditionReportCard request={bankRequest({ status: REQUEST_STATUS.PAID })} readOnly />);
      expect(screen.getByText("Constancia: Histórica.pdf")).toBeInTheDocument();
      expect(screen.getByText("Justificación: Saldo histórico conservado")).toBeInTheDocument();
      expect(screen.getByText(/Monto: S\/.*175\.00/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Registrar devolución|Editar devolución|Quitar registro de devolución|Agregar (otra )?operación$/ })).not.toBeInTheDocument();
      expect(mocks.report).toEqual(snapshot);
      expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
      expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
      expect(api.patch).not.toHaveBeenCalled();
      expect(api.post).not.toHaveBeenCalled();
    });

  it("G2 schema ausente conserva historia LINE y bloquea escritura sin inventar cero", () => {
    prepareBankEditor();
    mocks.report = makeReturnDraftReport();
    mocks.report.allocation_coverage[0].line_return = { id: "historical", returned_amount: 10,
      justification: "Historia intacta", return_proof_document_id: "legacy-proof", return_proof_filename: "Histórica.pdf",
      status: "DRAFT", validated_at: null };
    mocks.globalData = null;
    mocks.globalError = "Configuración de devolución global pendiente. Los demás datos de la solicitud siguen disponibles.";
    render(<StructuredRenditionReportCard request={bankRequest()} />);
    const summary = within(screen.getByRole("region", { name: "Devolución general del anticipo" }));
    expect(summary.getAllByText("Pendiente de lectura")).toHaveLength(3);
    expect(summary.getByText("Configuración de devolución global pendiente. Los demás datos de la solicitud siguen disponibles.")).toHaveAttribute("role", "alert");
    expect(screen.getByText("Justificación: Historia intacta")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Guardar devolución|Editar devolución|Agregar (otra )?operación$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled();
    expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("notifica la preparación una sola vez aunque el padre use un callback inline", async () => {
    function ParentWithInlineReadinessCallback() {
      const [notificationCount, setNotificationCount] = useState(0);
      const [, setReadinessMessages] = useState<string[]>([]);

      return (
        <>
          <span data-testid="readiness-notification-count">{notificationCount}</span>
          <StructuredRenditionReportCard
            request={makeRequest()}
            onReadinessChange={(_, messages) => {
              setNotificationCount((current) => current + 1);
              setReadinessMessages(messages);
            }}
          />
        </>
      );
    }

    render(<ParentWithInlineReadinessCallback />);

    await waitFor(() => expect(screen.getByTestId("readiness-notification-count")).toHaveTextContent("1"));
  });

  describe("refund reads while report rows change (F2)", () => {
    afterEach(() => { vi.mocked(api.get).mockReset(); });

    function confirmedReceipt(id: string, documentId: string) {
      return makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, id, document_id: documentId, confirmed_by_id: "user-1", confirmed_at: "2026-06-02T12:00:00.000Z" } });
    }

    /** What the server returns after its own recalculation: rows, totals and coverage together. */
    function serverReport(rows: RequestRenditionRow[]): RequestRenditionReport {
      const byAllocation = ["allocation-1", "allocation-2"].map((allocationId) => {
        const own = rows.filter((row) => row.request_allocation_id === allocationId);
        const total = own.reduce((sum, row) => sum + row.amount, 0);
        return { request_allocation_id: allocationId, planned_amount: allocationId === "allocation-1" ? 300 : 500, row_total_amount: total, row_count: own.length, has_rows: own.length > 0 };
      });
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      return makeReport({ status: REQUEST_RENDITION_REPORT_STATUS.DRAFT, rows: [...rows], total_amount: total,
        totals: { total_amount: total, by_allocation: byAllocation, missing_allocations: byAllocation.filter((item) => !item.has_rows).map((item) => item.request_allocation_id) },
        allocation_coverage: byAllocation });
    }

    /** Same wiring as the edit page: the parent owns the report and the real refund hook, the card mutates rows. */
    async function renderWithRealRefundRead() {
      const { useGlobalRefund: useRealGlobalRefund } = await vi.importActual<typeof import("@/hooks/use-global-refund")>("@/hooks/use-global-refund");
      const serverRows: RequestRenditionRow[] = [];
      const reads = { count: 0, inFlight: 0, maxInFlight: 0, reportAtRead: [] as Array<[number, number]> };
      let rendered: RequestRenditionReport | null = null;
      vi.mocked(api.get).mockImplementation((path: string) => {
        if (path !== "/requests/request-1/rendition-report/refunds") return Promise.reject(new Error(`unexpected GET ${path}`));
        reads.count += 1; reads.inFlight += 1; reads.maxInFlight = Math.max(reads.maxInFlight, reads.inFlight);
        reads.reportAtRead.push([rendered?.rows.length ?? -1, rendered?.total_amount ?? -1]);
        return new Promise((resolve) => setTimeout(() => { reads.inFlight -= 1; resolve(exactRead()); }, 0));
      });
      // Every server round trip yields to the event loop, as a real request does.
      const network = () => new Promise((resolve) => setTimeout(resolve, 0));
      mocks.addReceiptRow.mockImplementation(async (_requestId: string, receiptId: string, allocationId: string) => {
        await network();
        const row = makeRow({ id: `row-${receiptId}`, request_receipt_id: receiptId, request_document_id: `document-${receiptId.split("-")[1]}`, request_allocation_id: allocationId });
        serverRows.push(row);
        return row;
      });

      function EditPageParent() {
        const [report, setReport] = useState<RequestRenditionReport | null>(() => serverReport([]));
        rendered = report;
        const refetchOrThrow = async () => { await network(); const fresh = serverReport(serverRows); setReport(fresh); return fresh; };
        const reportResource = { report, data: report, isInitialLoading: false, isRefreshing: false, isLoading: false, error: null,
          refetch: async () => { await refetchOrThrow(); }, refetchOrThrow,
          replaceReport: (next: RequestRenditionReport) => setReport(next),
          upsertReportRow: (row: RequestRenditionRow) => setReport((current) => current && { ...current, rows: [...current.rows.filter((item) => item.id !== row.id), row] }),
          removeReportRow: (rowId: string) => setReport((current) => current && { ...current, rows: current.rows.filter((item) => item.id !== rowId) }) };
        const globalRefundResource = useRealGlobalRefund("request-1", true, globalRefundReportSource(report));
        return <StructuredRenditionReportCard request={makeTwoAllocationRequest()} reportResource={reportResource} globalRefundResource={globalRefundResource} />;
      }

      render(<EditPageParent />);
      await waitFor(() => expect(reads.count).toBe(1));
      await waitFor(() => expect(reads.inFlight).toBe(0));
      return reads;
    }

    async function settle() {
      for (let tick = 0; tick < 5; tick += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }

    it("adding several receipts in a row reads refunds once after the burst, with the server's final report", async () => {
      mocks.documents = [1, 2, 3].map((index) => makeDocument({ id: `document-${index}`, request_allocation_id: index === 2 ? "allocation-2" : "allocation-1", original_filename: `Comprobante ${index}.pdf` }));
      mocks.receipts = [1, 2, 3].map((index) => confirmedReceipt(`receipt-${index}`, `document-${index}`));
      const reads = await renderWithRealRefundRead();
      const user = userEvent.setup();

      await user.click(screen.getByLabelText(/Seleccionar todos/i));
      await user.click(screen.getByRole("button", { name: "Agregar seleccionados al informe" }));

      await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("3 comprobantes agregados al informe"));
      await waitFor(() => expect(reads.count).toBe(2));
      await settle();
      expect(mocks.addReceiptRow).toHaveBeenCalledTimes(3);
      expect(reads.count).toBe(2);
      expect(reads.maxInFlight).toBe(1);
      expect(reads.reportAtRead).toEqual([[0, 0], [3, 376.5]]);
    });

    it("a single receipt added to the report still gets exactly one fresh refund read", async () => {
      mocks.documents = [makeDocument({ id: "document-1", request_allocation_id: "allocation-1" })];
      mocks.receipts = [confirmedReceipt("receipt-1", "document-1")];
      const reads = await renderWithRealRefundRead();
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Agregar al informe" }));

      await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Comprobante agregado al informe"));
      await waitFor(() => expect(reads.count).toBe(2));
      await settle();
      expect(reads.count).toBe(2);
      expect(reads.maxInFlight).toBe(1);
      expect(reads.reportAtRead).toEqual([[0, 0], [1, 125.5]]);
    });
  });
});
