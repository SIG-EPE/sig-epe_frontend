import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { RequestDocumentsCard } from "@/components/requests/request-documents-card";
import { emptyRefund, refundProof } from "@/test-utils/global-refund";
import type { useGlobalRefund } from "@/hooks/use-global-refund";
import type { useRequestRenditionReport } from "@/hooks/use-requests";
import { api, ApiRequestError } from "@/lib/api-client";
import { ROLE_CODE } from "@/lib/constants";
import { clearQueryCache, setQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_PURPOSE,
  REQUEST_DOCUMENT_SCOPE_TYPE,
  REQUEST_RECEIPT_TYPE,
  REQUEST_RECEIPT_DUPLICATE_STATUS,
  REQUEST_RECEIPT_OCR_STATUS,
  REQUEST_STATUS,
  REQUEST_TYPE,
  REXAN_OUTCOME,
  SUPPLIER_DOCUMENT_ACTIVITY_STATE,
  SUPPLIER_DOCUMENT_ELIGIBILITY_STATE,
  SUPPLIER_DOCUMENT_PROJECTION_REASON,
  SUPPLIER_DOCUMENT_PROJECTION_STATE,
  type PaymentRequest,
  type RequestAllocation,
  type RequestDocument,
  type RequestReceiptReview,
  type RequestRenditionReport,
} from "@/types/requests";

vi.mock("@/lib/api-client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    postForm: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    documentBlob: vi.fn(),
  },
  ApiRequestError: class ApiRequestError extends Error {
    constructor(
      public status: number,
      public body: {
        statusCode: number;
        message: string;
        error: string;
        timestamp: string;
        path: string;
      },
    ) {
      super(body.message);
      this.name = "ApiRequestError";
    }
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

function makeRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "req-1",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.ADVANCE,
    status: REQUEST_STATUS.DRAFT,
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
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-05-01T10:00:00.000Z",
    updated_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeDocument(
  overrides: Partial<RequestDocument> = {},
): RequestDocument {
  return {
    id: "doc-1",
    payment_request_id: "req-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
    safe_filename: "sustento.pdf",
    original_filename: "Sustento.pdf",
    mime_type: "application/pdf",
    size_bytes: 2048,
    sha256_hash: "hash",
    storage_provider: "DRIVE",
    upload_status: "PERMANENT",
    uploaded_by_id: "user-1",
    created_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeAllocation(
  overrides: Partial<RequestAllocation> = {},
): RequestAllocation {
  return {
    id: "alloc-1",
    payment_request_id: "req-1",
    budget_planning_line_id: "line-1",
    amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    budget_month: 1,
    fiscal_year: 2026,
    org_unit_id: "org-1",
    sort_order: 1,
    budgetPlanningLine: null,
    planning_line: {
      id: "line-1",
      line_code: "POA-1",
      resource_description: "Compra de equipos",
      total_cost: 100,
      status: "APPROVED",
      fiscal_year: { id: "fy-1", year: 2026 },
      org_unit: { id: "org-1", code: "UO1", name: "Unidad 1" },
      category: null,
      program: null,
      action: null,
      monthly_summary: [],
    },
    org_unit: { id: "org-1", code: "UO1", name: "Unidad 1" },
    documents: [],
    payment_execution: null,
    ...overrides,
  };
}

function makeReceiptReview(
  overrides: Partial<RequestReceiptReview> = {},
): RequestReceiptReview {
  return {
    receipt: {
      id: "receipt-1",
      request_id: "req-1",
      request_allocation_id: null,
      document_id: "doc-1",
      receipt_type: "INVOICE",
      issuer_document_type: "RUC",
      issuer_document_number: "20123456789",
      issuer_name: "Proveedor SAC",
      series: "F001",
      number: "123",
      issue_date: "2026-05-01",
      amount: 150.5,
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
      created_at: "2026-05-01T10:00:00.000Z",
      updated_at: "2026-05-01T10:00:00.000Z",
    },
    duplicate_candidates: [],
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

  return { promise, resolve, reject };
}

function makeTagReportResource(
  overrides: Partial<ReturnType<typeof useRequestRenditionReport>> = {},
): ReturnType<typeof useRequestRenditionReport> {
  const report: RequestRenditionReport = {
    id: "report-1", request_id: "req-1", status: "DRAFT", currency: "PEN",
    total_amount: 0, settlement_report_document_id: null,
    drive_sync_status: "PENDING", drive_sync_error: null,
    submitted_at: null, exported_at: null, rows: [], allocation_coverage: [],
    totals: { total_amount: 0, by_allocation: [], missing_allocations: [] },
  };
  return {
    report, data: report, isInitialLoading: false, isLoading: false,
    isRefreshing: false, error: null, refetch: vi.fn().mockResolvedValue(undefined),
    refetchOrThrow: vi.fn().mockResolvedValue(undefined), replaceReport: vi.fn(),
    upsertReportRow: vi.fn(), removeReportRow: vi.fn(), ...overrides,
  };
}

function makeGlobalProofResource(overrides: Partial<ReturnType<typeof useGlobalRefund>> = {}): ReturnType<typeof useGlobalRefund> {
  return { data: emptyRefund(), error: null, loading: false, context: "proof-test", hasGlobalHistory: false,
    refetch: vi.fn().mockResolvedValue(emptyRefund()), refetchAfterWrite: vi.fn().mockResolvedValue(emptyRefund()), ...overrides };
}

function makeUploadError(
  status: number,
  message: string,
  code?: string,
): ApiRequestError {
  return new ApiRequestError(status, {
    statusCode: status,
    message,
    error: status >= 500 ? "Internal Server Error" : "Too Many Requests",
    timestamp: "2026-05-01T10:00:00.000Z",
    path: "/requests/req-1/documents",
    ...(code ? { code } : {}),
  } as ConstructorParameters<typeof ApiRequestError>[1] & { code?: string });
}

describe("RequestDocumentsCard", () => {
  function coherentReview(): RequestReceiptReview {
    return makeReceiptReview({ source_confirmation: { classification: "COHERENT_INCLUDED", request_id: "req-1", document_id: "doc-1", receipt_id: "receipt-1", report_id: "report-1", row_id: "row-1", expectation: "a".repeat(64), access: "READ", can_save_confirm: false, guarded_reason: "MUTATION_AUTHORIZATION_REQUIRED" } });
  }

  it("source target opens the exact receipt once and focuses its fiscal field", async () => {
    const review = coherentReview();
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : []);
    const consumed = vi.fn();
    const target = { requestId: "req-1", documentId: "doc-1", receiptId: "receipt-1", intent: "EDIT_FISCAL" as const };
    const props = { request: makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT }), documents: [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })], receiptSourceTarget: target, onReceiptSourceTargetConsumed: consumed };
    const view = render(<RequestDocumentsCard {...props} />);
    await waitFor(() => expect(screen.getByLabelText("Proveedor")).toHaveFocus());
    expect(consumed).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    view.rerender(<RequestDocumentsCard {...props} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("source target never falls back to a different document", async () => {
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [coherentReview()] : []);
    const consumed = vi.fn();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} receiptSourceTarget={{ requestId: "req-1", documentId: "another-doc", receiptId: "receipt-1", intent: "EDIT_FISCAL" }} onReceiptSourceTargetConsumed={consumed} />);
    await waitFor(() => expect(consumed).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("No se pudo abrir el comprobante; recarga el paso 2.")).toBeInTheDocument();
  });

  it("source target explains a failed receipts read instead of silently doing nothing", async () => {
    vi.mocked(api.get).mockImplementation(async path => { if (path.endsWith("/receipts")) throw makeUploadError(503, "Lectura no disponible"); return []; });
    const consumed = vi.fn();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} receiptSourceTarget={{ requestId: "req-1", documentId: "doc-1", receiptId: "receipt-1", intent: "EDIT_FISCAL" }} onReceiptSourceTargetConsumed={consumed} />);
    expect(await screen.findByText("No se pudo abrir el comprobante; recarga el paso 2.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each(["receipts", "documents"] as const)("source target clears the open error once the failed %s read recovers and the receipt opens", async (failed) => {
    const review = coherentReview();
    const target = { requestId: "req-1", documentId: "doc-1", receiptId: "receipt-1", intent: "EDIT_FISCAL" as const };
    const receiptsResource = (error: Error | null) => ({ receipts: error ? [] : [review], isLoading: false, isRefreshing: false, error,
      refetch: vi.fn().mockResolvedValue(undefined), upsertReceipt: vi.fn() }) as never;
    const documentsResource = (error: Error | null) => ({ documents: [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })],
      isLoading: false, isRefreshing: false, error, hasFetched: true, refetch: vi.fn().mockResolvedValue(undefined) }) as never;
    const readError = new Error("Lectura no disponible");
    const props = (recovered: boolean): Parameters<typeof RequestDocumentsCard>[0] => ({ request: makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT }),
      documents: [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })], receiptSourceTarget: target, onReceiptSourceTargetConsumed: vi.fn(),
      receiptsResource: receiptsResource(!recovered && failed === "receipts" ? readError : null),
      documentsResource: documentsResource(!recovered && failed === "documents" ? readError : null) });
    const view = render(<RequestDocumentsCard {...props(false)} />);
    expect(await screen.findByText("No se pudo abrir el comprobante; recarga el paso 2.")).toBeInTheDocument();
    view.rerender(<RequestDocumentsCard {...props(true)} />);
    expect(await screen.findByRole("dialog", { name: "Revisar datos del comprobante" })).toBeInTheDocument();
    expect(screen.queryByText(/No se pudo abrir el comprobante/)).not.toBeInTheDocument();
  });

  it("source target read error disappears once the read recovers, even if the target was already withdrawn", async () => {
    const review = coherentReview();
    const target = { requestId: "req-1", documentId: "doc-1", receiptId: "receipt-1", intent: "EDIT_FISCAL" as const };
    const receipts = (error: Error | null) => ({ receipts: error ? [] : [review], isLoading: false, isRefreshing: false, error,
      refetch: vi.fn().mockResolvedValue(undefined), upsertReceipt: vi.fn() }) as never;
    const base = { request: makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT }),
      documents: [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })], onReceiptSourceTargetConsumed: vi.fn() };
    const view = render(<RequestDocumentsCard {...base} receiptSourceTarget={target} receiptsResource={receipts(new Error("Lectura no disponible"))} />);
    expect(await screen.findByText("No se pudo abrir el comprobante; recarga el paso 2.")).toBeInTheDocument();
    view.rerender(<RequestDocumentsCard {...base} receiptSourceTarget={null} receiptsResource={receipts(null)} />);
    await waitFor(() => expect(screen.queryByText(/No se pudo abrir el comprobante/)).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("source target mismatch keeps its error after a healthy read", async () => {
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [coherentReview()] : []);
    const consumed = vi.fn();
    const view = render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} receiptSourceTarget={{ requestId: "req-1", documentId: "another-doc", receiptId: "receipt-1", intent: "EDIT_FISCAL" }} onReceiptSourceTargetConsumed={consumed} />);
    await waitFor(() => expect(consumed).toHaveBeenCalledTimes(1));
    view.rerender(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} receiptSourceTarget={null} onReceiptSourceTargetConsumed={consumed} />);
    expect(screen.getByText("No se pudo abrir el comprobante; recarga el paso 2.")).toBeInTheDocument();
  });

  it("source confirmation submits once without PATCH and reloads accepted reads", async () => {
    const review = coherentReview();
    const pending = createDeferred<unknown>();
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
    vi.mocked(api.post).mockReturnValue(pending.promise);
    const report = makeTagReportResource();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} reportResource={report} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Corregido" } });
    const submit = screen.getByRole("button", { name: "Guardar y confirmar cambios" });
    fireEvent.click(submit); fireEvent.click(submit);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith("/requests/req-1/receipts/receipt-1/save-and-confirm", { expectation: "a".repeat(64), corrections: { issuer_name: "Corregido" } }, expect.objectContaining({ retryUnauthorized: false }));
    expect(api.patch).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ receipt_id: "receipt-1", row_id: "row-1", report_id: "report-1" }));
    await waitFor(() => expect(report.refetchOrThrow).toHaveBeenCalled());
    expect(api.get).toHaveBeenCalledWith("/requests/req-1/receipts/receipt-1", expect.anything());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("source conflict keeps the rejected draft, and reload refills the stored receipt and warns", async () => {
    let review = coherentReview();
    review = { ...review, receipt: { ...review.receipt, amount: 190 } };
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
    vi.mocked(api.post).mockRejectedValue(makeUploadError(409, "Revisa la devolución y sus constancias antes de guardar este cambio."));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    fireEvent.change(screen.getByLabelText("Total"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar y confirmar cambios" }));
    const reload = await screen.findByRole("button", { name: "Recargar comprobante" });
    expect(screen.getByLabelText("Total")).toHaveValue(200);
    expect(screen.getByRole("button", { name: "Guardar y confirmar cambios" })).toBeDisabled();
    expect(toast.success).not.toHaveBeenCalled();
    review = { ...review, source_confirmation: { ...review.source_confirmation!, expectation: "b".repeat(64) } };
    fireEvent.click(reload);
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar y confirmar cambios" })).toBeEnabled());
    expect(screen.getByLabelText("Total")).toHaveValue(190);
    expect(screen.getByText("Se cargaron los datos guardados; se descartaron tus cambios no guardados.")).toHaveAttribute("role", "status");
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("joins a server message ending in a period without a double period", async () => {
    const review = coherentReview();
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
    vi.mocked(api.post).mockRejectedValue(makeUploadError(409, "La fuente cambió. Recarga el comprobante."));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Mi borrador" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar y confirmar cambios" }));
    const alert = await screen.findByText(/Conservamos este formulario abierto/);
    expect(alert.textContent).toContain("Recarga el comprobante. Conservamos este formulario abierto");
    expect(alert.textContent).not.toContain("..");
  });

  it.each([
    ["network failure", () => new TypeError("Failed to fetch")],
    ["Firefox network failure", () => new TypeError("NetworkError when attempting to fetch resource.")],
    ["aborted transport", () => new DOMException("The operation was aborted.", "AbortError")],
    ["response without status", () => new ApiRequestError(0, { statusCode: 0, message: "Network error", error: "", timestamp: "", path: "" })],
  ])("lost save response (%s) warns that the outcome is unknown and keeps Save disabled", async (_label, failure) => {
    const review = coherentReview();
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
    vi.mocked(api.post).mockRejectedValue(failure());
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Corregido" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar y confirmar cambios" }));
    expect(await screen.findByText(/No sabemos si se guardó\. Recarga el comprobante antes de reintentar\./)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch|Network error|aborted/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar y confirmar cambios" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Recargar comprobante" })).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("a local TypeError is a deterministic local error, not an unknown save outcome", async () => {
    const review = coherentReview();
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
    vi.mocked(api.post).mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'receipt_id')"));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Corregido" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar y confirmar cambios" }));
    expect(await screen.findByText(/No pudimos completar la acción/)).toBeInTheDocument();
    expect(screen.queryByText(/No sabemos si se guardó/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cannot read properties/)).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("No pudimos completar la acción"));
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  describe("REXAN receipt smoke on fixtures (steps 2-6 of smoke-plan.md)", () => {
    function smokeReview(): RequestReceiptReview {
      const review = coherentReview();
      return { ...review, receipt: { ...review.receipt, amount: 190, issuer_name: "Proveedor Demo SAC" } };
    }
    function renderSmoke(props: Partial<Parameters<typeof RequestDocumentsCard>[0]> = {}) {
      return render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
        documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT, original_filename: "comprobante-demo.pdf" })]} {...props} />);
    }

    it("step 2B: «Editar en paso 2» opens the exact receipt with focus on Proveedor and the synchronized save", async () => {
      const review = smokeReview();
      vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : []);
      renderSmoke({ receiptSourceTarget: { requestId: "req-1", documentId: "doc-1", receiptId: "receipt-1", intent: "EDIT_FISCAL" }, onReceiptSourceTargetConsumed: vi.fn() });
      const dialog = await screen.findByRole("dialog", { name: "Revisar datos del comprobante" });
      await waitFor(() => expect(within(dialog).getByLabelText("Proveedor")).toHaveFocus());
      expect(within(dialog).getByLabelText("Proveedor")).toHaveValue("Proveedor Demo SAC");
      expect(within(dialog).getByRole("button", { name: "Guardar y confirmar cambios" })).toBeEnabled();
      expect(within(dialog).queryByRole("button", { name: "Guardar corrección" })).not.toBeInTheDocument();
    });

    it("step 3: Cancel discards a local Proveedor change and reopening shows the stored data", async () => {
      const review = smokeReview();
      vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
      renderSmoke();
      fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
      fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Cambio local" } });
      fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Revisar datos del comprobante" }));
      expect(screen.getByLabelText("Proveedor")).toHaveValue("Proveedor Demo SAC");
      expect(screen.getByLabelText("Total")).toHaveValue(190);
      expect(api.post).not.toHaveBeenCalled();
      expect(api.patch).not.toHaveBeenCalled();
    });

    it.each([
      ["a real Proveedor correction", "Proveedor Demo S.A.C.", { issuer_name: "Proveedor Demo S.A.C." }],
      ["a confirmation without differences", null, {}],
    ])("steps 4-5: saving %s shows «Guardando...», blocks resubmission, confirms once and only reloads reads", async (_label, provider, corrections) => {
      const review = smokeReview();
      const pending = createDeferred<unknown>();
      vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
      vi.mocked(api.post).mockReturnValue(pending.promise);
      const report = makeTagReportResource();
      renderSmoke({ reportResource: report });
      fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
      if (provider) fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: provider } });
      fireEvent.click(screen.getByRole("button", { name: "Guardar y confirmar cambios" }));
      const busy = screen.getByRole("button", { name: "Guardando..." });
      expect(busy).toBeDisabled();
      fireEvent.click(busy);
      expect(api.post).toHaveBeenCalledExactlyOnceWith("/requests/req-1/receipts/receipt-1/save-and-confirm",
        { expectation: "a".repeat(64), corrections }, expect.objectContaining({ retryUnauthorized: false }));
      await act(async () => pending.resolve({ receipt_id: "receipt-1", row_id: "row-1", report_id: "report-1" }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Cambios guardados y confirmados"));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      // Persistence is read back, never re-sent: one POST, then GET reads; no generate/send.
      expect(api.post).toHaveBeenCalledTimes(1);
      expect(api.patch).not.toHaveBeenCalled();
      expect(api.get).toHaveBeenCalledWith("/requests/req-1/receipts/receipt-1", expect.anything());
      expect(report.refetchOrThrow).toHaveBeenCalled();
    });

    it("step 6: a 190→200 financial rejection keeps the modal and the local 200, shows no success, and recovers 190", async () => {
      let review = smokeReview();
      vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : review);
      vi.mocked(api.post).mockRejectedValue(makeUploadError(409, "Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar.", "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED"));
      renderSmoke();
      fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
      fireEvent.change(screen.getByLabelText("Total"), { target: { value: "200" } });
      fireEvent.click(screen.getByRole("button", { name: "Guardar y confirmar cambios" }));
      expect(await screen.findByText(/Quedaría en EXACTO: no requiere devolución\. Revisa las constancias existentes antes de guardar\. Conservamos este formulario abierto/)).toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "Revisar datos del comprobante" })).toBeInTheDocument();
      expect(screen.getByLabelText("Total")).toHaveValue(200);
      expect(toast.success).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Guardar y confirmar cambios" })).toBeDisabled();
      review = { ...review, source_confirmation: { ...review.source_confirmation!, expectation: "b".repeat(64) } };
      fireEvent.click(screen.getByRole("button", { name: "Recargar comprobante" }));
      await waitFor(() => expect(screen.getByLabelText("Total")).toHaveValue(190));
      expect(api.post).toHaveBeenCalledTimes(1);
      expect(api.patch).not.toHaveBeenCalled();
    });
  });
  it.each(["application/pdf", "image/png"])("reviews the current document with one footer and stable authorized %s loader", async (mime) => {
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:current") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const loader = vi.fn().mockResolvedValue({ blob: new Blob(["synthetic"], { type: mime }), filename: "current.pdf" });
    const review = makeReceiptReview();
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} currentDocumentPreviewLoader={loader} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    expect(loader).toHaveBeenCalledWith("req-1", "doc-1", expect.any(AbortSignal));
    if (mime === "application/pdf") await screen.findByTitle("Vista del documento actual");
    else await screen.findByAltText("Documento actual");
    expect(within(dialog).getAllByRole("button", { name: "Cancelar" })).toHaveLength(1);
    expect(within(dialog).getAllByRole("button", { name: "Guardar corrección" })).toHaveLength(1);
    expect(within(dialog).getByRole("region", { name: "Documento original" }).compareDocumentPosition(within(dialog).getByRole("region", { name: "Datos del comprobante" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).queryByRole("combobox", { name: "Tipo de comprobante" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox", { name: "Tipo de documento del emisor" })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Proveedor"), { target: { value: "Corregido" } });
    act(() => useAuthStore.setState({ accessToken: "refreshed-token" }));
    expect(within(dialog).getByLabelText("Proveedor")).toHaveValue("Corregido");
    expect(loader).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(loader.mock.calls[0][2].aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:current");
  });

  it("keeps edits when preview fails and closes private review on actor change", async () => {
    const loader = vi.fn().mockRejectedValue(new Error("private details"));
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [makeReceiptReview()] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} currentDocumentPreviewLoader={loader} />);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar datos del comprobante" }));
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Conservado" } });
    expect(await screen.findByRole("alert")).not.toHaveTextContent("private details");
    expect(screen.getByLabelText("Proveedor")).toHaveValue("Conservado");
    act(() => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, id: "other" } }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps ordinary source View separate from the authorized candidate action", async () => {
    const currentUser = useAuthStore.getState().user!;
    useAuthStore.setState({
      user: {
        ...currentUser,
        role: { code: ROLE_CODE.GIOF_GESTOR, name: "GIOF" },
      },
    });
    const candidateReview = makeReceiptReview({
      candidate_open_snapshot: "a".repeat(64),
      duplicate_candidates: [{
        receipt_id: "prior-receipt",
        request_id: "prior-request",
        document_id: "prior-document",
        issuer_document_number: null,
        series: null,
        number: null,
        issue_date: null,
        amount: null,
      }],
    });
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/receipts" ? [candidateReview] : [],
    );
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
        readOnly
        documents={[makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          drive_web_url: "https://drive.google.com/file/d/source/view",
        })]}
      />,
    );
    expect(await screen.findByRole("button", {
      name: "Ver comprobante candidato",
    })).toBeInTheDocument();
    const ordinaryView = screen.getByRole("link", {
      name: /Ver documento Sustento.pdf/,
    });
    expect(ordinaryView).toHaveAttribute(
      "href", "https://drive.google.com/file/d/source/view",
    );
    expect(screen.getAllByRole("link").some((link) =>
      link.getAttribute("href")?.includes("prior-document"),
    )).toBe(false);
    expect(api.documentBlob).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "shows stable backend provenance without changing actions in readOnly=%s",
    async (readOnly) => {
      vi.mocked(api.get).mockResolvedValue([]);
      const storedDocument = makeDocument({
        provenance_label: "Agregado por GIOF",
        provenance_origin: "HUMAN",
        drive_web_url: "https://drive.google.com/file/d/example/view",
        metadata_json: { provenance_label: "Forged label" },
      });
    const { rerender, container } = render(
        <RequestDocumentsCard
          request={makeRequest()}
          readOnly={readOnly}
          documents={[storedDocument]}
        />,
      );
      expect(await screen.findByText("Agregado por GIOF")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: /Ver documento Sustento.pdf/ }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Eliminar Sustento.pdf" }) !==
          null,
      ).toBe(!readOnly);
      rerender(
        <RequestDocumentsCard
          request={makeRequest()}
          readOnly={readOnly}
          documents={[
            {
              ...storedDocument,
              uploaded_by_id: "private-refetched-actor",
              metadata_json: { provenance_label: "Another forged label" },
            },
          ]}
        />,
      );
      expect(screen.getByText("Agregado por GIOF")).toBeInTheDocument();
      expect(screen.queryByText(/forged label/i)).not.toBeInTheDocument();
      expect(container.innerHTML).not.toContain("private-refetched-actor");
    },
  );
  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT, REQUEST_TYPE.ADVANCE_SETTLEMENT])("prompts for each generic OTHER file and sends independent titles in %s", async (requestType) => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockImplementation(async (_url, body) => makeDocument({ id: crypto.randomUUID(), document_category: REQUEST_DOCUMENT_CATEGORY.OTHER, original_filename: (body as FormData).get("file") instanceof File ? ((body as FormData).get("file") as File).name : "fallback.pdf" }));
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest({ request_type: requestType })} />);
    await user.click(screen.getByRole("combobox", { name: /categoría/i }));
    await user.click(screen.getByRole("option", { name: /otro documento/i }));
    fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [new File(["a"], "uno.pdf", { type: "application/pdf" }), new File(["b"], "dos.pdf", { type: "application/pdf" })] } });
    // El título viene precargado con el nombre del archivo; se reemplaza.
    await user.clear(screen.getByRole("textbox", { name: /título.*uno.pdf/i }));
    await user.type(screen.getByRole("textbox", { name: /título.*uno.pdf/i }), "Primer informe");
    await user.clear(screen.getByRole("textbox", { name: /título.*dos.pdf/i }));
    await user.type(screen.getByRole("textbox", { name: /título.*dos.pdf/i }), "Segundo informe");
    await user.click(screen.getByRole("button", { name: /agregar.*cola/i }));
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.postForm).mock.calls.map((call) => (call[1] as FormData).get("display_name"))).toEqual(["Primer informe", "Segundo informe"]);
    expect(vi.mocked(api.postForm).mock.calls.map((call) => (call[1] as FormData).get("document_category"))).toEqual([REQUEST_DOCUMENT_CATEGORY.OTHER, REQUEST_DOCUMENT_CATEGORY.OTHER]);
  }, 15_000);

  it("requires a custom OTHER title and blocks blank or invalid titles before enqueue", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest()} />);
    await user.click(screen.getByRole("combobox", { name: /categoría/i }));
    await user.click(screen.getByRole("option", { name: /otro documento/i }));
    fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [new File(["a"], "anexo.pdf", { type: "application/pdf" })] } });
    const title = screen.getByRole("textbox", { name: /título.*anexo.pdf/i });
    await user.type(title, "../inseguro");
    expect(screen.getByRole("alert")).toHaveTextContent(/no incluyas/i);
    await user.click(screen.getByRole("button", { name: /agregar.*cola/i }));
    expect(title).toHaveFocus();
    await user.clear(title);
    await user.type(title, "   ");
    await user.click(screen.getByRole("button", { name: /agregar.*cola/i }));
    expect(title).toHaveFocus();
    expect(title).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("Cola de carga")).not.toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
  });
  it("uploads supplier OTHER with no title and retains server provenance on display", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const uploaded = makeDocument({
      id: "supplier-other-blank", document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
      original_filename: "origen.pdf", metadata_json: { supplier_document_v2: {
        display_name: "origen", display_filename: "origen.pdf", title_source: "ORIGINAL_FILENAME", original_filename: "origen.pdf",
      } },
    });
    vi.mocked(api.postForm).mockResolvedValue(uploaded);
    const user = userEvent.setup();
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT });
    const { rerender } = render(<RequestDocumentsCard request={request} />);
    fireEvent.change(screen.getByLabelText("Archivo de Otros documentos"), { target: { files: [new File(["a"], "origen.pdf", { type: "application/pdf" })] } });
    await user.click(screen.getByRole("button", { name: "Adjuntar Otros documentos" }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalled());
    expect((vi.mocked(api.postForm).mock.calls[0][1] as FormData).has("display_name")).toBe(false);
    rerender(<RequestDocumentsCard request={request} documents={[uploaded]} />);
    expect(screen.getByText("origen.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Nombre del archivo original · Archivo original: origen.pdf/)).toBeInTheDocument();
  });
  it("renders non-supplier OTHER business title and original provenance without enabling read-only actions", () => {
    render(<RequestDocumentsCard request={makeRequest()} readOnly documents={[makeDocument({
      document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
      original_filename: "evidencia-original.pdf",
      metadata_json: { request_other_document_v1: {
        title_source: "CUSTOM", display_name: "Informe de campo", display_filename: "Informe de campo.pdf", original_filename: "evidencia-original.pdf",
      } },
    })]} />);
    expect(screen.getByText("Informe de campo.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Nombre personalizado · Archivo original: evidencia-original.pdf/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /eliminar/i })).not.toBeInTheDocument();
  });
  it.each([REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_TYPE.ADVANCE_SETTLEMENT])(
    "hides path provenance in %s history, link, delete and confirmation names",
    async (requestType) => {
      vi.mocked(api.get).mockResolvedValue([]);
      const raw = "C:\\private\\case\\Informe año.pdf";
      render(
        <RequestDocumentsCard
          request={makeRequest({ request_type: requestType })}
          documents={[
            makeDocument({
              document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
              original_filename: raw,
              drive_web_url: "https://drive.google.com/file/d/example/view",
              metadata_json: {
                supplier_document_v2: {
                  title_source: "ORIGINAL_FILENAME",
                  display_filename: raw,
                  original_filename: raw,
                },
              },
            }),
          ]}
        />,
      );
      expect(screen.getByText("Informe año.pdf")).toBeInTheDocument();
      expect(
        screen.getByText(/Archivo original: Informe año.pdf/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: /Ver documento Informe año.pdf/ }),
      ).toBeInTheDocument();
      const deleteButton = screen.getByRole("button", {
        name: "Eliminar Informe año.pdf",
      });
      await userEvent.click(deleteButton);
      expect(screen.getByRole("dialog")).toHaveTextContent("Informe año.pdf");
      expect(screen.getByRole("dialog")).not.toHaveTextContent("private");
      expect(document.body.textContent).not.toContain("private");
      expect(document.body.innerHTML).not.toContain("private");
    },
  );
  it("keeps historical unnamed OTHER safe without synthesizing a second extension", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(
      <RequestDocumentsCard
        request={makeRequest()}
        readOnly
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
            original_filename: "/audit/Informe año.pdf",
            drive_web_url: "https://drive.google.com/file/d/example/view",
          }),
        ]}
      />,
    );
    expect(screen.getByText("Informe año.pdf")).toBeInTheDocument();
    expect(screen.getByText("Nombre personalizado no registrado")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Ver documento Informe año.pdf/ }),
    ).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("/audit/");
    expect(document.body.textContent).not.toContain("Informe año.pdf.pdf");
  });
  let queryCacheSession = 0;
  it.each([
    { requestType: REQUEST_TYPE.ADVANCE, readOnly: false },
    { requestType: REQUEST_TYPE.ADVANCE, readOnly: true },
    { requestType: REQUEST_TYPE.SUPPLIER_PAYMENT, readOnly: false },
    { requestType: REQUEST_TYPE.SUPPLIER_PAYMENT, readOnly: true },
    { requestType: REQUEST_TYPE.REIMBURSEMENT, readOnly: false },
    { requestType: REQUEST_TYPE.REIMBURSEMENT, readOnly: true },
  ])(
    "uses the $requestType allocation document wording in readOnly=$readOnly",
    async ({ requestType, readOnly }) => {
      vi.mocked(api.get).mockResolvedValue([]);
      const documents =
        requestType === REQUEST_TYPE.SUPPLIER_PAYMENT
          ? [
              makeDocument({
                document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
              }),
            ]
          : [];

      render(
        <RequestDocumentsCard
          request={makeRequest({
            request_type: requestType,
            allocations: [makeAllocation()],
            uit_year_applied: 2026,
            uit_amount_applied: "5500.00",
          })}
          documents={documents}
          readOnly={readOnly}
        />,
      );

      expect(
        await screen.findByTestId("allocation-documents-groups"),
      ).toBeInTheDocument();
      if (requestType === REQUEST_TYPE.ADVANCE) {
        expect(
          screen.getByText(/Esta solicitud requiere un único PXQ activo/),
        ).toBeInTheDocument();
        expect(
          screen.getByText(/Un único PXQ activo asociado a la solicitud/),
        ).toBeInTheDocument();
        expect(screen.getByText("PXQ")).toBeInTheDocument();
        return;
      }

      expect(
        screen.getByText(
          "Los documentos asociados a cada línea POA son opcionales en esta etapa.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText(/Esta solicitud requiere un único PXQ activo/),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Un único PXQ activo asociado a la solicitud/),
      ).not.toBeInTheDocument();
      if (requestType === REQUEST_TYPE.SUPPLIER_PAYMENT) {
        expect(screen.getByText("Documento principal")).toBeInTheDocument();
        expect(screen.getByText("Contrato o convenio")).toBeInTheDocument();
        expect(screen.queryByText(/RUS:/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Casa de Retiro:/)).not.toBeInTheDocument();
        expect(screen.queryByLabelText("Categoría")).not.toBeInTheDocument();
      } else {
        expect(
          screen.getByText("Comprobante real vinculado"),
        ).toBeInTheDocument();
        expect(
          screen.getByText("Adjunta un documento de pago válido y vincúlalo a esta solicitud."),
        ).toBeInTheDocument();
        expect(screen.queryByText(/OCR/)).not.toBeInTheDocument();
        expect(screen.queryByText("PXQ")).not.toBeInTheDocument();
      }
    },
  );

  it.each([false, true])(
    "keeps ADVANCE_SETTLEMENT structured allocation guidance in readOnly=%s",
    async (readOnly) => {
      vi.mocked(api.get).mockResolvedValue([]);

      render(
        <RequestDocumentsCard
          request={makeRequest({
            request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
            allocations: [makeAllocation()],
          })}
          documents={[]}
          readOnly={readOnly}
        />,
      );

      expect(
        await screen.findByText(
          /En esta rendición no debes volver a adjuntar los Excel PxQ del anticipo/,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Comprobantes por línea POA"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("region", { name: "Constancias de devolución general" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("allocation-documents-groups"),
      ).not.toBeInTheDocument();
    },
  );

  it.each(["PEN", "USD"] as const)(
    "shows nonblocking supplier contract guidance in %s with independent primary evidence",
    async (currency) => {
      vi.mocked(api.get).mockResolvedValue([]);
      render(
        <RequestDocumentsCard
          request={makeRequest({
            request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
            currency,
            requested_amount: 2500.01,
            uit_year_applied: 2026,
            uit_amount_applied: "5000.00",
            declares_rus: false,
            declares_casa_de_retiro: null,
          })}
          documents={[makeDocument({ document_category: "INVOICE" })]}
        />,
      );
      expect(
        screen.queryByText(
          "Falta un documento primario elegible del proveedor.",
        ),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/RUS:/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Casa de Retiro:/)).not.toBeInTheDocument();
      if (currency === "USD") {
        expect(
          screen.getByText(
            "Opcional para solicitudes en dólares. El umbral de ½ UIT solo se aplica a solicitudes en soles.",
          ),
        ).toBeInTheDocument();
        expect(
          screen.queryByText(/recomendable adjuntar un contrato/i),
        ).not.toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalledWith(
          expect.stringMatching(/fx-reference|annual-uit/),
        );
      } else {
        const warning = screen.getByRole("status", {
          name: "Recomendación de contrato",
        });
        expect(warning).toHaveTextContent(
          /alcanza o supera ½ UIT.*recomendable adjuntar un contrato/i,
        );
        expect(warning).toHaveClass("border-amber-500/50");
      }
      expect(
        screen.getByTestId("supplier-category-CONTRACT"),
      ).toHaveTextContent(
        currency === "USD"
          ? "Opcional para solicitudes en dólares"
          : "no es obligatorio para continuar",
      );
    },
  );
  it("omits the warning for missing PEN UIT", async () => {
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/lookups/annual-uit/2026"
        ? { year: 2026, annual_uit: null }
        : [],
    );
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        documents={[makeDocument({ document_category: "INVOICE" })]}
      />,
    );
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        "/requests/lookups/annual-uit/2026",
        expect.any(Object),
      ),
    );
    expect(
      screen.queryByRole("status", { name: "Recomendación de contrato" }),
    ).not.toBeInTheDocument();
  });
  it("suppresses the threshold warning and shows attached state when a contract PDF exists", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
          requested_amount: 2500,
          uit_year_applied: 2026,
          uit_amount_applied: "5000.00",
        })}
        documents={[
          makeDocument({ document_category: "INVOICE" }),
          makeDocument({
            id: "c",
            document_category: "CONTRACT",
            original_filename: "contrato.pdf",
          }),
        ]}
      />,
    );
    expect(
      screen.queryByRole("status", { name: "Recomendación de contrato" }),
    ).not.toBeInTheDocument();
    const contractCard = screen.getByTestId("supplier-category-CONTRACT");
    expect(within(contractCard).getByText("Contrato o convenio")).toBeVisible();
    expect(within(contractCard).getByText("contrato.pdf")).toBeVisible();
    expect(contractCard).not.toHaveTextContent(/recomendable adjuntar/i);
  });
  it("shows an actionable lookup error without reporting UIT as not configured", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/lookups/annual-uit/2026")
        throw makeUploadError(403, "Forbidden");
      return [];
    });
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        documents={[makeDocument({ document_category: "INVOICE" })]}
      />,
    );
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        "/requests/lookups/annual-uit/2026",
        expect.any(Object),
      ),
    );
    expect(
      screen.queryByRole("status", { name: "Recomendación de contrato" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Volver a consultar UIT" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/UIT no configurada para el año de la solicitud/),
    ).not.toBeInTheDocument();
  });
  it("shows lookup loading without reporting UIT as not configured", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/lookups/annual-uit/2026") {
        return new Promise(() => undefined);
      }
      return [];
    });
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        documents={[makeDocument({ document_category: "INVOICE" })]}
      />,
    );
    expect(
      screen.queryByRole("status", { name: "Recomendación de contrato" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/UIT no configurada para el año de la solicitud/),
    ).not.toBeInTheDocument();
  });
  it("allows a linked reimbursement receipt without OCR success or confirmation and without PXQ", async () => {
    const receipt = makeReceiptReview();
    receipt.receipt.ocr_status = "FAILED";
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/receipts" ? [receipt] : [],
    );
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
        documents={[makeDocument({ document_category: "RECEIPT" })]}
      />,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: /adjuntar comprobante real vinculado/i,
        }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByLabelText(/seleccionar pxq/i)).not.toBeInTheDocument();
  });
  it("characterizes one request-wide PXQ across two POA lines without requiring a second PXQ", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const first = makeAllocation();
    const second = makeAllocation({
      id: "alloc-2",
      budget_planning_line_id: "line-2",
      sort_order: 2,
    });
    render(
      <RequestDocumentsCard
        request={makeRequest({ allocations: [first, second] })}
        documents={[
          makeDocument({
            id: "pxq-on-first-line",
            document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
            request_allocation_id: first.id,
            scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
          }),
        ]}
      />,
    );

    expect(screen.getAllByTestId("allocation-documents-group")).toHaveLength(
      2,
    );
    expect(
      screen.queryByRole("button", { name: /Adjuntar PXQ/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/no se requiere uno por línea/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Sustento.pdf")).toBeInTheDocument();
  });

  it("characterizes supplier 6+5 cards in two sections and historical OTHER display in read-only mode", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        readOnly
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
            original_filename: "anexo-historico.pdf",
            drive_web_url: "https://drive.google.com/file/d/example/view",
          }),
        ]}
      />,
    );

    expect(screen.getByTestId("supplier-primary-grid").children).toHaveLength(
      6,
    );
    expect(
      screen.getByTestId("supplier-complementary-grid").children,
    ).toHaveLength(5);
    const primary = screen.getByRole("region", { name: "Documento principal" });
    const otherMain = screen.getByRole("region", {
      name: "Otros documentos principales",
    });
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
      "Documento principal",
      "Otros documentos principales",
    ]);
    expect(within(primary).getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent)).toEqual([
      "Factura", "Recibo por honorarios", "Boleta", "Recibo de caja", "Cotización", "Contrato o convenio",
    ]);
    expect(within(otherMain).getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent)).toEqual([
      "Evidencias", "Suspensión de 4ta categoría", "Planilla de movilidad", "Declaración Jurada", "Otros documentos",
    ]);
    expect(screen.queryByRole("heading", { name: "Documentos de sustento adicionales" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("supplier-other-main-grid")).not.toBeInTheDocument();
    expect(screen.getByText("anexo-historico.pdf")).toBeInTheDocument();
    expect(
      screen.getByText("Nombre personalizado no registrado"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Ver documento anexo-historico.pdf/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Eliminar anexo-historico/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Archivo de Otros documentos"),
    ).not.toBeInTheDocument();
  });
  // Estos hooks valen para todos los tests del describe, también los de arriba:
  // cada test arranca con el solicitante dueño y deja la sesión como la encontró.
  beforeEach(() => {
    vi.clearAllMocks();
    clearQueryCache();
    queryCacheSession += 1;
    setQueryCacheAuthNamespace(`request-documents-${queryCacheSession}`);
    Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", {
      value: vi.fn(),
      configurable: true,
    });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      value: vi.fn(),
      configurable: true,
    });
    useAuthStore.setState({
      user: {
        id: "user-1",
        firstName: "Ana",
        lastName: "Solicitante",
        email: "ana@example.com",
        documentNumber: "12345678",
        onboardingCompleted: true,
        authSource: "LOCAL",
        role: { code: ROLE_CODE.SOLICITANTE_EPE, name: "Solicitante EPE" },
      },
      accessToken: "token",
      isLoading: false,
    });
  });
  afterEach(() => {
    // Primero se desmonta, para que ningún componente vea la sesión vacía.
    cleanup();
    useAuthStore.setState(useAuthStore.getInitialState(), true);
  });

  it("C2b adjunta una constancia GENERAL REQUEST sin allocation, recibo ni operación bancaria", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const proof = refundProof("general-new", { payment_request_id: "req-1", original_filename: "General.png", mime_type: "image/png" });
    vi.mocked(api.postForm).mockImplementation(async () => { vi.mocked(api.get).mockResolvedValue([proof]); return proof; });
    const global = makeGlobalProofResource();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      allocations: [makeAllocation(), makeAllocation({ id: "alloc-2" }), makeAllocation({ id: "alloc-3" }), makeAllocation({ id: "alloc-4" })] })}
      reportResource={makeTagReportResource()} globalRefundResource={global} />);
    const group = screen.getByRole("region", { name: "Constancias de devolución general" });
    expect(await screen.findAllByLabelText("Elegir constancia de devolución")).toHaveLength(1);
    await waitFor(() => expect(within(group).getByLabelText("Elegir constancia de devolución")).toBeEnabled());
    fireEvent.change(within(group).getByLabelText("Elegir constancia de devolución"), { target: { files: [new File(["synthetic"], "General.png", { type: "image/png" })] } });
    await userEvent.click(within(group).getByRole("button", { name: "Adjuntar constancia" }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    const body = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(body.get("document_category")).toBe("RETURN_PROOF");
    expect(body.get("scope_type")).toBe("REQUEST");
    expect(body.has("request_allocation_id")).toBe(false);
    expect(body.has("document_purpose")).toBe(false);
    expect(new Headers(vi.mocked(api.postForm).mock.calls[0][2]?.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(await within(group).findByText("General.png")).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
    expect(global.refetchAfterWrite).not.toHaveBeenCalled();
  });

  it("C2b agrupa pruebas REQUEST una vez por ID y conserva ALLOCATION históricas en solo lectura", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const a = refundProof("general-a", { payment_request_id: "req-1", original_filename: "General A.pdf" });
    const b = refundProof("general-b", { payment_request_id: "req-1", original_filename: "General B.pdf" });
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
      documents={[a, a, b, refundProof("foreign", { original_filename: "Foreign.pdf" }),
        refundProof("extra", { payment_request_id: "req-1", document_purpose: "EXTRA", original_filename: "Extra.pdf" }),
        refundProof("old", { payment_request_id: "req-1", scope_type: "ALLOCATION", request_allocation_id: "alloc-1", original_filename: "Histórica.pdf" })]}
      reportResource={makeTagReportResource()} globalRefundResource={makeGlobalProofResource()} />);
    const group = screen.getByRole("region", { name: "Constancias de devolución general" });
    expect(within(group).getAllByText("General A.pdf")).toHaveLength(1);
    expect(within(group).getAllByText("General B.pdf")).toHaveLength(1);
    expect(group).not.toHaveTextContent("Foreign.pdf"); expect(group).not.toHaveTextContent("Extra.pdf");
    const history = screen.getByTestId("settlement-return-proof-group");
    expect(history).toHaveTextContent("Histórica.pdf");
    expect(screen.getByText("Archivos adjuntados anteriormente por línea POA. No registran por sí solos una devolución general.")).toBeInTheDocument();
    expect(screen.queryByText(/La conciliación explícita del legado está pendiente/)).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
    expect(within(history).queryByRole("button", { name: /Eliminar|Adjuntar/ })).not.toBeInTheDocument();
    expect(screen.getAllByLabelText("Elegir constancia de devolución")).toHaveLength(1);
    await waitFor(() => expect(within(group).getByLabelText("Elegir constancia de devolución")).toBeEnabled());
  });

  it.each(["503", "unknown", "EXACT", "loading", "readonly"])("C2b no permite carga general con %s", async (reason) => {
    vi.mocked(api.get).mockResolvedValue([]);
    const global = makeGlobalProofResource(reason === "503" ? { data: null, error: "Configuración de devolución global pendiente" }
      : reason === "loading" ? { data: null, loading: true }
      : { data: { ...emptyRefund(), ...(reason === "EXACT" ? { required: "0.00" } : reason === "unknown" ? { source_fingerprint: null } : {}) } });
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
      readOnly={reason === "readonly"} reportResource={makeTagReportResource()} globalRefundResource={global} />);
    expect(screen.queryByLabelText("Elegir constancia de devolución")).not.toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByLabelText("Elegir constancia de devolución")).not.toBeInTheDocument();
  });

  it("amber suggestions appear only after continuing RHE guidance, without changing other cards or validation", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT, requested_amount: 100 })} />);
    const suspension = screen.getByTestId("supplier-category-FOURTH_CATEGORY_SUSPENSION");
    const evidence = screen.getByTestId("supplier-category-EVIDENCE");
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Recibo por honorarios"), "click").mockImplementation(() => undefined);
    const secondaryPicker = vi.spyOn(screen.getByLabelText("Seleccionar Suspensión de 4ta categoría"), "click").mockImplementation(() => undefined);
    expect(suspension).not.toHaveClass("border-amber-600");
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(suspension).toHaveClass("border-amber-600", "bg-amber-50");
    expect(within(suspension).getByText("Documento sugerido")).toBeInTheDocument();
    expect(suspension).toHaveTextContent("Si el recibo por honorarios supera S/ 1,500 y no incluye retención");
    expect(evidence).not.toHaveClass("border-amber-600");
    expect(picker).toHaveBeenCalledTimes(1);
    expect(secondaryPicker).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Seleccionar Suspensión de 4ta categoría")).toHaveAttribute("accept", ".pdf");
    expect(api.postForm).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => {});
  });

  it("amber suggestions suppress an already attached suspension and disappear after attachment refresh", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT });
    const attached = makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.FOURTH_CATEGORY_SUSPENSION });
    const { rerender } = render(<RequestDocumentsCard request={request} documents={[attached]} />);
    vi.spyOn(screen.getByLabelText("Seleccionar Recibo por honorarios"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(screen.getByTestId("supplier-category-FOURTH_CATEGORY_SUSPENSION")).not.toHaveClass("border-amber-600");
    rerender(<RequestDocumentsCard request={request} documents={[]} />);
    expect(screen.getByTestId("supplier-category-FOURTH_CATEGORY_SUSPENSION")).toHaveClass("border-amber-600");
    rerender(<RequestDocumentsCard request={request} documents={[attached]} />);
    expect(screen.queryByText("Documento sugerido")).not.toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it("amber suggestions reset on request changes and discard the stale pending picker", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT });
    const { rerender } = render(<RequestDocumentsCard request={request} />);
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Recibo por honorarios"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(screen.getByText("Documento sugerido")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    rerender(<RequestDocumentsCard request={{ ...request, id: "req-2" }} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Documento sugerido")).not.toBeInTheDocument();
    rerender(<RequestDocumentsCard request={request} />);
    expect(screen.queryByText("Documento sugerido")).not.toBeInTheDocument();
    expect(picker).toHaveBeenCalledTimes(1);
    await act(async () => {});
  });

  it("amber invoice suggestions retain the explicit not-yet-issued condition and alternative wording", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })} />);
    vi.spyOn(screen.getByLabelText("Seleccionar Factura"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Factura" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Si la factura aún no está emitida");
    expect(screen.queryByText("Documento sugerido")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    for (const category of [REQUEST_DOCUMENT_CATEGORY.CONTRACT, REQUEST_DOCUMENT_CATEGORY.QUOTATION]) {
      const card = screen.getByTestId(`supplier-category-${category}`);
      expect(card).toHaveClass("border-amber-600");
      expect(card).toHaveTextContent("Si la factura aún no está emitida, adjunta el contrato o la cotización (según el caso).");
    }
    expect(screen.getByTestId("supplier-category-INVOICE")).not.toHaveClass("border-amber-600");
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it("cancel and revoked permission do not activate amber suggestions or a stale picker", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT });
    const { rerender } = render(<RequestDocumentsCard request={request} />);
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Recibo por honorarios"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByText("Documento sugerido")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    rerender(<RequestDocumentsCard request={request} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(screen.queryByText("Documento sugerido")).not.toBeInTheDocument();
    expect(picker).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it("document information waits for Entendido before opening the original invoice picker once", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })} />);
    const input = screen.getByLabelText("Seleccionar Factura") as HTMLInputElement;
    const picker = vi.spyOn(input, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Factura" }));
    expect(screen.getByRole("dialog", { name: "Factura" })).toHaveTextContent("Si aún no ha sido emitida, adjunta el contrato o la cotización (según el caso)");
    expect(screen.getByRole("dialog")).toHaveTextContent("Documentos sugeridos: Contrato o cotización (según el caso)");
    expect(picker).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(picker).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(input.accept).toBe(".pdf,.jpg,.jpeg,.png");
    await act(async () => {});
  });

  it("document information cancel and Escape leave the picker unopened", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })} />);
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Factura"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Factura" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Factura" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(picker).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it.each([REQUEST_CURRENCY.PEN, REQUEST_CURRENCY.USD])("RHE suggestion stays conditional for a small %s request and resumes only its picker", async (currency) => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT, requested_amount: 100, currency })} />);
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Recibo por honorarios"), "click").mockImplementation(() => undefined);
    const suspensionPicker = vi.spyOn(screen.getByLabelText("Seleccionar Suspensión de 4ta categoría"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Adjunta el recibo por honorarios por los servicios prestados por una persona independiente.");
    expect(dialog).toHaveTextContent("Documento sugerido: Suspensión de cuarta categoría");
    expect(dialog).toHaveTextContent("Si el recibo por honorarios supera S/ 1,500 y no incluye retención, adjunta una constancia vigente emitida antes del RH.");
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(picker).not.toHaveBeenCalled();
    expect(suspensionPicker).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(picker).toHaveBeenCalledTimes(1);
    expect(suspensionPicker).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it("canceling the RHE suggestion leaves both pickers closed and suspension keeps its own guidance", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })} />);
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Recibo por honorarios"), "click").mockImplementation(() => undefined);
    const suspensionPicker = vi.spyOn(screen.getByLabelText("Seleccionar Suspensión de 4ta categoría"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Recibo por honorarios" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(picker).not.toHaveBeenCalled();
    expect(suspensionPicker).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Suspensión de 4ta categoría" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Si el recibo por honorarios electrónico supera S/ 1500 y no se aplica retención");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Documento sugerido:");
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(suspensionPicker).toHaveBeenCalledTimes(1);
    expect(picker).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it("document information shows snapshot quotation and contract copy and ignores revoked editing", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT, requested_amount: 100, uit_year_applied: 2026, uit_amount_applied: "5500.00" });
    const { rerender } = render(<RequestDocumentsCard request={request} />);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Cotización" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("cotización aprobada que sustenta el monto solicitado");
    expect(screen.getByRole("dialog")).toHaveTextContent("alcanza o supera ½ UIT del año de la solicitud (S/ 2,750.00)");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    const picker = vi.spyOn(screen.getByLabelText("Seleccionar Contrato o convenio"), "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Contrato o convenio" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("formaliza el servicio");
    rerender(<RequestDocumentsCard request={{ ...request, requested_amount: 5000 }} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(picker).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
  });

  it("document information reads the latest request snapshot when opened", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT, uit_year_applied: 2026, uit_amount_applied: "5500.00" });
    const { rerender } = render(<RequestDocumentsCard request={request} />);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Cotización" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("S/ 2,750.00");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    rerender(<RequestDocumentsCard request={{ ...request, fiscal_year: 2025, uit_year_applied: 2025, uit_amount_applied: "6000.00" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Cotización" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("alcanza o supera ½ UIT del año de la solicitud (S/ 3,000.00)");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("2,750");
    expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining("annual-uit"), expect.anything());
    await act(async () => {});
  });

  it("document information uses the existing annual lookup but omits mismatched years and USD amounts", async () => {
    vi.mocked(api.get).mockImplementation(async (path) =>
      path.includes("annual-uit") ? { year: 2026, annual_uit: "5500.00" } : [],
    );
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT });
    const { rerender } = render(<RequestDocumentsCard request={request} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/requests/lookups/annual-uit/2026", expect.anything()));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Cotización" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("S/ 2,750.00");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    rerender(<RequestDocumentsCard request={{ ...request, fiscal_year: 2025 }} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/requests/lookups/annual-uit/2025", expect.anything()));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Cotización" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("½ UIT del año de la solicitud");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("S/");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    const lookupCount = vi.mocked(api.get).mock.calls.filter(([path]) => path.includes("annual-uit")).length;
    rerender(<RequestDocumentsCard request={{ ...request, currency: REQUEST_CURRENCY.USD, uit_year_applied: 2026, uit_amount_applied: "5500.00" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar Contrato o convenio" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("importe en soles alcanza o supera ½ UIT del año de la solicitud");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("S/");
    expect(api.postForm).not.toHaveBeenCalled();
    await act(async () => {});
    expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.includes("annual-uit"))).toHaveLength(lookupCount);
  });

  it("document information leaves PXQ direct and resumes the generic picker without recursion", async () => {
    const user = userEvent.setup();
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest()} />);
    const input = screen.getByLabelText("Seleccionar PXQ");
    const picker = vi.spyOn(input, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Adjuntar PXQ" }));
    expect(picker).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Categoría" }));
    await user.click(screen.getByRole("option", { name: "Cotización" }));
    const genericInput = screen.getByLabelText("Archivo") as HTMLInputElement;
    const genericPicker = vi.spyOn(genericInput, "click");
    fireEvent.click(genericInput);
    expect(screen.getByRole("dialog")).toHaveTextContent("½ UIT del año de la solicitud");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("S/");
    expect(genericPicker).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
    expect(genericPicker).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => {});
  });

  it("individual POA tagging uses all settlement UUID options and reconciles the real PATCH without uploading", async () => {
    const user = userEvent.setup();
    const document = makeDocument({ document_category: "RECEIPT", scope_type: "REQUEST" });
    let review = makeReceiptReview();
    const allocations = Array.from({ length: 9 }, (_, index) => makeAllocation({
      id: `00000000-0000-4000-8000-00000000000${index}`, budget_month: index + 1,
    }));
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/receipts" ? [review] : [document],
    );
    vi.mocked(api.patch).mockImplementation(async () => {
      review = { ...review, receipt: { ...review.receipt, request_allocation_id: allocations[8].id! } };
      return review;
    });
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations })}
      guidanceAllocations={[makeAllocation({ id: "advance-guidance-id" })]} reportResource={makeTagReportResource()} />);
    const selector = await screen.findByRole("combobox", { name: "POA de Sustento.pdf" });
    await waitFor(() => expect(selector).toBeEnabled());
    await user.click(selector);
    expect(screen.getAllByRole("option")).toHaveLength(9);
    expect(screen.getByRole("option", { name: /Línea 9: POA-1.*Mes: 9/ })).toBeInTheDocument();
    expect(screen.queryByText(/advance-guidance-id/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /Línea 9:/ }));
    await user.click(screen.getByRole("button", { name: "Guardar POA de Sustento.pdf" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      "/requests/req-1/receipts/receipt-1", { request_allocation_id: allocations[8].id },
      { signal: expect.any(AbortSignal) },
    ));
    await waitFor(() => expect(screen.getAllByTestId("settlement-receipt-group")[8]).toHaveTextContent("Sustento.pdf"));
    expect(api.post).not.toHaveBeenCalled();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it.each([403, 409, 500])("individual POA tagging retains the upload and old group on PATCH %s", async (status) => {
    const user = userEvent.setup();
    const review = makeReceiptReview();
    review.receipt.request_allocation_id = "alloc-1";
    const document = makeDocument({ document_category: "RECEIPT", scope_type: "REQUEST" });
    vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/receipts") ? [review] : [document]);
    vi.mocked(api.patch).mockRejectedValue(makeUploadError(status, "La POA no pertenece a esta rendición"));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation(), makeAllocation({ id: "alloc-2" })] })}
      reportResource={makeTagReportResource()} />);
    const selector = await screen.findByRole("combobox", { name: "POA de Sustento.pdf" });
    await waitFor(() => expect(selector).toBeEnabled());
    await user.click(selector);
    await user.click(screen.getByRole("option", { name: /Línea 2:/ }));
    await user.click(screen.getByRole("button", { name: "Guardar POA de Sustento.pdf" }));
    expect(await screen.findByText(status === 403
      ? "No tienes permiso para realizar esta acción o tu asignación ya no está vigente."
      : "La POA no pertenece a esta rendición")).toBeInTheDocument();
    expect(screen.getAllByTestId("settlement-receipt-group")[0]).toHaveTextContent("Sustento.pdf");
    expect(screen.getAllByTestId("settlement-receipt-group")[1]).not.toHaveTextContent("Sustento.pdf");
    expect(api.postForm).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  describe("POA save while its reconcile reads are pending", () => {
    const savedNotice = "POA asignada. Revisa y confirma nuevamente los datos antes de incluirlos en el informe.";

    async function startPoaSave() {
      const user = userEvent.setup();
      const document = makeDocument({ document_category: "RECEIPT", scope_type: "REQUEST" });
      let review = makeReceiptReview();
      review.receipt.request_allocation_id = "alloc-1";
      const patch = createDeferred<void>();
      const reconcile = createDeferred<RequestRenditionReport | undefined>();
      let holdReconcile = false;
      vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/receipts") ? [review] : [document]);
      vi.mocked(api.patch).mockImplementation(async () => {
        await patch.promise;
        review = { ...review, receipt: { ...review.receipt, request_allocation_id: "alloc-2" } };
        return review;
      });
      const resource = makeTagReportResource({
        refetchOrThrow: vi.fn(() => holdReconcile ? reconcile.promise : Promise.resolve(undefined)),
      });
      render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation(), makeAllocation({ id: "alloc-2" })] })}
        reportResource={resource} />);
      const selector = await screen.findByRole("combobox", { name: "POA de Sustento.pdf" });
      await waitFor(() => expect(selector).toBeEnabled());
      await user.click(selector);
      await user.click(screen.getByRole("option", { name: /Línea 2:/ }));
      holdReconcile = true;
      await user.click(screen.getByRole("button", { name: "Guardar POA de Sustento.pdf" }));
      expect(await screen.findByText("Guardando POA...")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Confirmar datos" })).toBeDisabled();
      return { patch, reconcile };
    }

    function expectPoaActionsUnavailable() {
      expect(screen.queryByText("Guardando POA...")).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "POA de Sustento.pdf" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Guardar POA de Sustento.pdf" })).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox", { name: "Seleccionar Sustento.pdf para asignar POA" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Confirmar datos" })).toBeDisabled();
    }

    it("clears «Guardando POA...» when the PATCH returns and keeps the receipt's actions disabled until the reads answer", async () => {
      const { patch, reconcile } = await startPoaSave();

      await act(async () => { patch.resolve(); });
      await waitFor(() => expect(screen.queryByText("Guardando POA...")).not.toBeInTheDocument());
      expectPoaActionsUnavailable();
      expect(screen.queryByText(savedNotice)).not.toBeInTheDocument();
      expect(api.patch).toHaveBeenCalledTimes(1);

      await act(async () => { reconcile.resolve(undefined); });
      expect(await screen.findByText(savedNotice)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Confirmar datos" })).toBeEnabled();
      await waitFor(() => expect(screen.getByRole("combobox", { name: "POA de Sustento.pdf" })).toBeEnabled());
    });

    it("keeps the refresh error visible when the reconcile reads fail after the PATCH", async () => {
      const { patch, reconcile } = await startPoaSave();

      await act(async () => { patch.resolve(); });
      await waitFor(() => expect(screen.queryByText("Guardando POA...")).not.toBeInTheDocument());
      expectPoaActionsUnavailable();

      await act(async () => { reconcile.reject(new Error("read failed")); });
      expect(await screen.findByText("No se pudo verificar el resultado. Actualiza antes de reintentar.")).toHaveAttribute("role", "alert");
      expect(screen.queryByText(savedNotice)).not.toBeInTheDocument();
    });
  });

  it.each(["missing", "pending", "processing-extraction", "included-receipt", "included-document", "legacy", "readonly", "unknown-report", "report-error", "paid", "exported", "currency", "unauthorized"])(
    "individual POA tagging blocks %s without a mutation", async (guard) => {
      const review = makeReceiptReview();
      const document = makeDocument({ document_category: "RECEIPT", scope_type: "REQUEST" });
      const resource = makeTagReportResource();
      if (guard === "pending") review.receipt.ocr_status = "PENDING";
      if (guard === "processing-extraction") review.latest_extraction!.status = "PROCESSING";
      if (guard === "legacy") document.request_allocation_id = "alloc-1";
      if (guard === "currency") review.receipt.currency = "USD";
      if (guard === "unknown-report") resource.report = null;
      if (guard === "report-error") resource.error = new Error("Informe no disponible");
      if (guard === "exported") resource.report!.status = "EXPORTED";
      if (guard.startsWith("included")) resource.report!.rows = [{
        request_document_id: guard === "included-document" ? document.id : "other-document",
        request_receipt_id: guard === "included-receipt" ? review.receipt.id : null,
      } as RequestRenditionReport["rows"][number]];
      if (guard === "unauthorized") useAuthStore.setState({ user: null });
      vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/receipts") ? guard === "missing" ? [] : [review] : [document]);
      render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, status: guard === "paid" ? REQUEST_STATUS.PAID : REQUEST_STATUS.DRAFT, allocations: [makeAllocation()] })}
        readOnly={guard === "readonly"} reportResource={resource} />);
      await screen.findByText("Sustento.pdf");
      await waitFor(() => expect(screen.queryByRole("combobox", { name: "POA de Sustento.pdf" })).not.toBeInTheDocument());
      expect(api.patch).not.toHaveBeenCalled();
      expect(api.postForm).not.toHaveBeenCalled();
    },
  );

  describe("admin and auditor only read documents of requests they do not own", () => {
    function actAs(id: string, role: string) {
      useAuthStore.setState({ user: { id, firstName: "Persona", lastName: "Prueba", email: null, documentNumber: "00000000",
        onboardingCompleted: true, authSource: "LOCAL", role: { code: role, name: role } }, accessToken: "token", isLoading: false });
    }

    it.each([ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION])("%s non-owner gets no upload or delete control", async role => {
      actAs("oversight-1", role);
      vi.mocked(api.get).mockResolvedValue([]);
      render(<RequestDocumentsCard request={makeRequest()} documents={[makeDocument()]} />);
      expect(await screen.findByText("Tu rol solo permite consultar los documentos de solicitudes de otras personas.")).toBeInTheDocument();
      expect(screen.queryByLabelText(/^archivo$/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Eliminar Sustento.pdf" })).not.toBeInTheDocument();
    });

    it.each([ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.SOLICITANTE_EPE])("%s owner keeps managing its own documents", async role => {
      actAs("user-1", role);
      vi.mocked(api.get).mockResolvedValue([]);
      render(<RequestDocumentsCard request={makeRequest()} documents={[makeDocument()]} />);
      expect(await screen.findByRole("button", { name: "Eliminar Sustento.pdf" })).toBeInTheDocument();
      expect(screen.queryByText("Tu rol solo permite consultar los documentos de solicitudes de otras personas.")).not.toBeInTheDocument();
    });

    it("an assigned GIOF editor keeps managing documents of a request it does not own", async () => {
      actAs("giof-1", ROLE_CODE.GIOF_GESTOR);
      vi.mocked(api.get).mockResolvedValue([]);
      render(<RequestDocumentsCard request={makeRequest({ status: REQUEST_STATUS.SUBMITTED, giof_work: { pool: "REQUEST", assigneeId: "giof-1", assignmentVersion: "1", canAcquire: false, canEdit: true, readOnly: false, lease: null } })} documents={[makeDocument()]} />);
      expect(await screen.findByRole("button", { name: "Eliminar Sustento.pdf" })).toBeInTheDocument();
    });
  });

  it("ejecuta un reintento OCR real una sola vez y muestra el resultado terminal", async () => {
    const failed = makeReceiptReview();
    failed.receipt.ocr_status = REQUEST_RECEIPT_OCR_STATUS.FAILED;
    failed.latest_extraction = failed.latest_extraction
      ? {
          ...failed.latest_extraction,
          status: REQUEST_RECEIPT_OCR_STATUS.FAILED,
          error_message: "TIMEOUT: OCR command timed out",
        }
      : null;
    const reviewed = makeReceiptReview();
    reviewed.receipt.ocr_status = REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW;
    reviewed.retry_execution = "SYNCHRONOUS";
    reviewed.retry_outcome = "REQUIRES_REVIEW";
    useAuthStore.setState({
      user: {
        id: "user-1",
        firstName: "Ada",
        lastName: "Gestora",
        email: "gestora@example.com",
        documentNumber: "00000000",
        onboardingCompleted: true,
        authSource: "LOCAL",
        role: { code: ROLE_CODE.GIOF_GESTOR, name: "GIOF" },
      },
      accessToken: "token",
      isLoading: false,
    });
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/receipts" ? [failed] : [],
    );
    vi.mocked(api.post).mockResolvedValueOnce(reviewed);

    render(
      <RequestDocumentsCard
        request={makeRequest()}
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
          }),
        ]}
      />,
    );
    const retry = await screen.findByRole("button", {
      name: "Reintentar lectura",
    });
    await userEvent.click(retry);

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith(
      "/requests/req-1/receipts/receipt-1/retry-ocr",
      {},
    );
    expect(await screen.findByText("Requiere revisión")).toBeInTheDocument();
  });

  it("distingue recargar estado de reintentar OCR", async () => {
    vi.mocked(api.get).mockRejectedValue(new Error("network"));
    render(<RequestDocumentsCard request={makeRequest()} documents={[]} />);

    expect(
      await screen.findByRole("button", { name: "Volver a cargar estado" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reintentar lectura" }),
    ).not.toBeInTheDocument();
  });

  it("muestra el timeout terminal devuelto por el contrato de reintento", async () => {
    const failed = makeReceiptReview();
    failed.receipt.ocr_status = REQUEST_RECEIPT_OCR_STATUS.FAILED;
    const timedOut = makeReceiptReview();
    timedOut.receipt.ocr_status = REQUEST_RECEIPT_OCR_STATUS.FAILED;
    timedOut.retry_execution = "SYNCHRONOUS";
    timedOut.retry_outcome = "FAILED";
    timedOut.retry_reason = "OCR_TIMEOUT";
    useAuthStore.setState({
      user: {
        id: "user-1",
        firstName: "Ada",
        lastName: "Gestora",
        email: "gestora@example.com",
        documentNumber: "00000000",
        onboardingCompleted: true,
        authSource: "LOCAL",
        role: { code: ROLE_CODE.GIOF_GESTOR, name: "GIOF" },
      },
      accessToken: "token",
      isLoading: false,
    });
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/receipts" ? [failed] : [],
    );
    vi.mocked(api.post).mockResolvedValueOnce(timedOut);

    render(
      <RequestDocumentsCard
        request={makeRequest()}
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
          }),
        ]}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Reintentar lectura" }),
    );
    expect(await screen.findByText(/tiempo límite/i)).toBeInTheDocument();
  });

  // El backend solo acepta el reintento OCR de los roles operativos GIOF; en su
  // solicitud propia, admin y auditor tienen lo mismo que el solicitante.
  it.each([
    { role: ROLE_CODE.GIOF_MANAGER, offered: true },
    { role: ROLE_CODE.ADMIN_SISTEMA, offered: false },
    { role: ROLE_CODE.AUDITOR_DIRECCION, offered: false },
    { role: ROLE_CODE.SOLICITANTE_EPE, offered: false },
  ])("$role owner is offered «Reintentar lectura»: $offered", async ({ role, offered }) => {
    const failed = makeReceiptReview();
    failed.receipt.ocr_status = REQUEST_RECEIPT_OCR_STATUS.FAILED;
    useAuthStore.setState({
      user: { ...useAuthStore.getState().user!, role: { code: role, name: role } },
    });
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/receipts" ? [failed] : [],
    );

    render(
      <RequestDocumentsCard
        request={makeRequest()}
        documents={[
          makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE }),
        ]}
      />,
    );
    expect(await screen.findByText("Requiere revisión")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reintentar lectura" }) !== null,
    ).toBe(offered);
  });

  it("renderiza documentos existentes y permite eliminarlos cuando la solicitud es editable", async () => {
    vi.mocked(api.get).mockImplementation(async (path) =>
      path === "/requests/req-1/documents" ? [makeDocument()] : [],
    );
    vi.mocked(api.delete).mockResolvedValue(undefined);

    render(<RequestDocumentsCard request={makeRequest()} />);

    expect(await screen.findByText("Sustento.pdf")).toBeInTheDocument();
    expect(screen.getAllByText("Sustento de solicitud").length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    expect(screen.getByText("Almacenado en: Google Drive")).toBeInTheDocument();
    expect(screen.getByText("Estado: Guardado")).toBeInTheDocument();
    expect(screen.getByText("Enlace no disponible")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /eliminar/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /eliminar documento/i }),
    );

    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith(
        "/requests/req-1/documents/doc-1",
      );
    });
  }, 10_000);

  it("notifica cambios al eliminar un documento para refrescar recursos relacionados", async () => {
    const onDocumentsChanged = vi.fn().mockResolvedValue(undefined);
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.delete).mockResolvedValue(undefined);

    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [makeAllocation()],
        })}
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          }),
        ]}
        onDocumentsChanged={onDocumentsChanged}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /eliminar/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /eliminar documento/i }),
    );

    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith(
        "/requests/req-1/documents/doc-1",
      );
      expect(onDocumentsChanged).toHaveBeenCalled();
    });
  });

  it("oculta acciones de documentos y revisión OCR cuando el informe generado está bloqueado", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/documents") return [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })];
      if (path === "/requests/req-1/receipts") return [makeReceiptReview()];
      return [];
    });

    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [makeAllocation()],
        })}
        structuredReportLocked
      />,
    );

    expect(await screen.findByText("Sustento.pdf")).toBeInTheDocument();
    expect(
      screen.getByText(
        /El informe generado bloquea la carga, eliminación y revisión de comprobantes/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Adjuntar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Eliminar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Revisar datos/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Confirmar datos/i }),
    ).not.toBeInTheDocument();
  });

  it("reabre acciones de comprobantes y ofrece constancia REQUEST con fuente coherente cuando la rendición está observada", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/documents") return [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })];
      if (path === "/requests/req-1/receipts") return [makeReceiptReview()];
      return [];
    });
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({
        id: "return-proof-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        original_filename: "constancia-devolucion.pdf",
      }),
    );

    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          status: REQUEST_STATUS.OBSERVED,
          rexan_outcome: REXAN_OUTCOME.DEVOLUCION,
          rexan_return_proof_document_id: null,
          allocations: [makeAllocation()],
          observations: [
            {
              id: "obs-1",
              payment_request_id: "req-1",
              observer_id: "giof-1",
              field_reference: "Constancia de devolución",
              comment:
                "Por favor adjunta la constancia de devolución por S/ 20.00 para continuar.",
              is_resolved: false,
              resolved_at: null,
              created_at: "2026-05-01T10:00:00.000Z",
              updated_at: "2026-05-01T10:00:00.000Z",
            },
          ],
        })}
        structuredReportLocked
        reportResource={makeTagReportResource()}
        globalRefundResource={makeGlobalProofResource()}
      />,
    );

    expect(
      await screen.findByText("Comprobantes por línea POA"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Constancia de devolución"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /La rendición fue observada; puedes actualizar sustentos y regenerar el informe antes de reenviar/i,
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /Revisar datos/i }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: /Confirmar datos/i }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: /^Adjuntar$/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByLabelText("Elegir constancia de devolución")).toHaveLength(1);
    expect(screen.getByLabelText("Elegir constancia de devolución")).toBeEnabled();
    expect(
      screen.queryByText(
        /El informe generado bloquea la carga, eliminación y revisión de comprobantes/i,
      ),
    ).not.toBeInTheDocument();
  });

  it("muestra un enlace visible de Drive para revisores GIOF sin habilitar acciones de edición", async () => {
    const driveWebUrl = "https://drive.google.com/file/d/doc-1/view";
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({ drive_web_url: driveWebUrl }),
    ]);
    useAuthStore.setState({
      user: {
        id: "giof-1",
        firstName: "Gina",
        lastName: "Gestora",
        email: "gina@example.com",
        documentNumber: "87654321",
        onboardingCompleted: true,
        authSource: "LOCAL",
        role: { code: ROLE_CODE.GIOF_GESTOR, name: "GIOF Gestor" },
      },
      accessToken: "token",
      isLoading: false,
    });

    render(
      <RequestDocumentsCard
        request={makeRequest({ status: REQUEST_STATUS.SUBMITTED })}
      />,
    );

    const link = await screen.findByRole("link", { name: /ver documento/i });
    expect(link).toHaveAttribute("href", driveWebUrl);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(
      screen.queryByRole("button", { name: /adjuntar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /eliminar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/no se muestran enlaces de drive/i),
    ).not.toBeInTheDocument();
  });

  it("mantiene a GIOF solo en lectura para una REXAN observada", async () => {
    const driveWebUrl = "https://drive.google.com/file/d/doc-1/view";
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({ drive_web_url: driveWebUrl }),
    ]);
    useAuthStore.setState({
      user: {
        id: "giof-1",
        firstName: "Gina",
        lastName: "Gestora",
        email: "gina@example.com",
        documentNumber: "87654321",
        onboardingCompleted: true,
        authSource: "LOCAL",
        role: { code: ROLE_CODE.GIOF_GESTOR, name: "GIOF Gestor" },
      },
      accessToken: "token",
      isLoading: false,
    });

    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          status: REQUEST_STATUS.OBSERVED,
        })}
      />,
    );

    expect(
      await screen.findByRole("link", { name: /ver documento/i }),
    ).toHaveAttribute("href", driveWebUrl);
    expect(
      screen.queryByRole("button", { name: /adjuntar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /eliminar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /GIOF solo puede revisar los documentos de una rendición observada/i,
      ),
    ).toBeInTheDocument();
  });

  it("explica que los documentos compartidos pueden abrirse cuando el acceso fue habilitado", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(<RequestDocumentsCard request={makeRequest()} />);

    expect(
      await screen.findByText(/podrás abrir los documentos compartidos/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/cuando el acceso haya sido habilitado/i),
    ).toBeInTheDocument();
  });

  it("muestra una indicación no intrusiva cuando el documento no tiene enlace", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
            drive_web_url: null,
          }),
        ]}
      />,
    );

    expect(await screen.findByText("Enlace no disponible")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /ver documento/i }),
    ).not.toBeInTheDocument();
  });

  it("sube un archivo válido usando multipart", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({ id: "doc-2", original_filename: "nuevo.pdf" }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    const file = new File(["contenido"], "nuevo.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    const formData = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(formData.get("file")).toBe(file);
    expect(formData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
    );
    expect(
      await screen.findByText("1 documento adjuntado correctamente."),
    ).toBeInTheDocument();
  });

  it("suppresses the internal supplier-evidence GET when the resource is controlled", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const retry = vi.fn().mockResolvedValue(undefined);
    const commitEvidence = vi.fn();

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        supplierEvidenceResource={
          {
            evidence: null,
            data: null,
            isInitialLoading: false,
            isRefreshing: false,
            isLoading: false,
            isBlocking: true,
            error: null,
            retry,
            refetch: retry,
            commitEvidence,
          } as never
        }
      />,
    );

    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(api.get).not.toHaveBeenCalledWith(
      "/requests/req-1/document-evidence",
      expect.anything(),
    );
    expect(
      vi
        .mocked(api.get)
        .mock.calls.some(
          ([path]) => path === "/requests/req-1/document-evidence",
        ),
    ).toBe(false);
  });

  it("shows the blocking evidence message and retries until authoritative success", async () => {
    const retry = vi.fn().mockResolvedValue(undefined);
    const commitEvidence = vi.fn();
    const resource = {
      evidence: null,
      data: null,
      isInitialLoading: false,
      isRefreshing: false,
      isLoading: false,
      isBlocking: true,
      error: new Error("network unavailable"),
      retry,
      refetch: retry,
      commitEvidence,
    };
    const { rerender } = render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        supplierEvidenceResource={resource as never}
      />,
    );

    const message = screen.getByText(
      "No pudimos confirmar el estado de tus documentos. Reintenta para continuar.",
    );
    expect(message.closest('[role="alert"]')).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(retry).toHaveBeenCalledTimes(1);

    const readyEvidence = {
      state: SUPPLIER_DOCUMENT_PROJECTION_STATE.READY,
      eligible: true,
      primary_satisfied: true,
      reason_code: null,
      allowed_categories: [REQUEST_DOCUMENT_CATEGORY.INVOICE],
      documents: [],
    } as const;
    rerender(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        supplierEvidenceResource={
          {
            ...resource,
            evidence: readyEvidence,
            data: readyEvidence,
            isBlocking: false,
            error: null,
          } as never
        }
      />,
    );
    expect(
      screen.queryByText(
        "No pudimos confirmar el estado de tus documentos. Reintenta para continuar.",
      ),
    ).not.toBeInTheDocument();
  });

  it("phase6 distinguishes cold supplier loading, stale refresh and authoritative empty without duplicate GET", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const request = makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT });
    const retry = vi.fn().mockRejectedValue(new Error("offline"));
    const resource = { evidence: null, data: null, isInitialLoading: true, isRefreshing: false, isLoading: true, isBlocking: true, error: null, retry, refetch: retry, commitEvidence: vi.fn() };
    const { rerender } = render(<RequestDocumentsCard request={request} supplierEvidenceResource={resource} />);
    const badge = screen.getByLabelText("Estado del requisito de documento principal");
    expect(badge).toHaveTextContent("Cargando");
    expect(badge).not.toHaveClass("bg-destructive");
    expect(screen.queryByText(/No pudimos confirmar/)).not.toBeInTheDocument();
    expect(screen.getByTestId("supplier-category-INVOICE")).not.toHaveTextContent("Sin documentos");
    const confirmed = { state: SUPPLIER_DOCUMENT_PROJECTION_STATE.READY, eligible: true, primary_satisfied: true, reason_code: null, allowed_categories: [], documents: [] };
    rerender(<RequestDocumentsCard request={request} supplierEvidenceResource={{ ...resource, evidence: confirmed, data: confirmed, isInitialLoading: false, isLoading: false, isRefreshing: true }} />);
    expect(badge).toHaveTextContent(/Último estado confirmado/);
    expect(badge).not.toHaveTextContent("Requisito cumplido");
    expect(screen.getByText("Actualizando estado de los documentos…")).toBeInTheDocument();
    rerender(<RequestDocumentsCard request={request} supplierEvidenceResource={{ ...resource, evidence: confirmed, data: confirmed, isInitialLoading: false, isLoading: false, error: new Error("offline") }} />);
    expect(badge).toHaveTextContent(/Último estado confirmado/);
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(retry).toHaveBeenCalledTimes(1);
    rerender(<RequestDocumentsCard request={request} supplierEvidenceResource={{ ...resource, evidence: { ...confirmed, primary_satisfied: false }, isInitialLoading: false, isLoading: false }} />);
    expect(badge).toHaveTextContent("Pendiente · 0 válidos");
    expect(vi.mocked(api.get).mock.calls.filter(([path]) => path === "/requests/req-1/document-evidence")).toHaveLength(0);
  });

  it("phase6 internal supplier loading uses the same neutral state as the form", async () => {
    const pending = createDeferred<unknown>();
    vi.mocked(api.get).mockImplementation((path) => path === "/requests/req-1/document-evidence" ? pending.promise : Promise.resolve([]));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })} readOnly />);
    expect(screen.getByLabelText("Estado del requisito de documento principal")).toHaveTextContent("Cargando");
    expect(screen.queryByText(/No pudimos confirmar/)).not.toBeInTheDocument();
    await act(async () => { pending.reject(new Error("offline")); await pending.promise.catch(() => undefined); });
    expect(await screen.findByText(/No pudimos confirmar/)).toBeInTheDocument();
    expect(screen.getByLabelText("Estado del requisito de documento principal")).toHaveTextContent("No disponible");
  });

  it("refetches controlled supplier evidence after delete", async () => {
    const refreshEvidence = vi.fn().mockResolvedValue(undefined);
    vi.mocked(api.delete).mockResolvedValue(undefined);
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        documents={[
          makeDocument({
            document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
            document_category_normalized: REQUEST_DOCUMENT_CATEGORY.INVOICE,
          }),
        ]}
        supplierEvidenceResource={
          {
            evidence: {
              state: SUPPLIER_DOCUMENT_PROJECTION_STATE.READY,
              eligible: true,
              primary_satisfied: true,
              reason_code: null,
              allowed_categories: [REQUEST_DOCUMENT_CATEGORY.INVOICE],
              documents: [],
            },
            data: null,
            isInitialLoading: false,
            isRefreshing: false,
            isLoading: false,
            isBlocking: false,
            error: null,
            retry: refreshEvidence,
            refetch: refreshEvidence,
            commitEvidence: vi.fn(),
          } as never
        }
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /eliminar/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /eliminar documento/i }),
    );

    await waitFor(() => expect(refreshEvidence).toHaveBeenCalledTimes(1));
  });

  it("commits the uploaded document and exact authoritative evidence without local inference", async () => {
    const authoritativeEvidence = {
      state: SUPPLIER_DOCUMENT_PROJECTION_STATE.BLOCKED,
      eligible: false,
      primary_satisfied: false,
      reason_code:
        SUPPLIER_DOCUMENT_PROJECTION_REASON.PRIMARY_DOCUMENT_REQUIRED,
      allowed_categories: [REQUEST_DOCUMENT_CATEGORY.INVOICE],
      documents: [
        {
          id: "supplier-document-1",
          stored_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
          effective_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
          activity_state: SUPPLIER_DOCUMENT_ACTIVITY_STATE.INACTIVE,
          eligibility_state: SUPPLIER_DOCUMENT_ELIGIBILITY_STATE.INELIGIBLE,
          eligible: false,
          reason_code:
            SUPPLIER_DOCUMENT_PROJECTION_REASON.DOCUMENT_NOT_PERMANENT,
        },
      ],
    } as const;
    const uploadedDocument = {
      ...makeDocument({
        id: "supplier-document-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
        document_category_normalized: REQUEST_DOCUMENT_CATEGORY.INVOICE,
        original_filename: "factura.pdf",
      }),
      supplier_document_evidence: authoritativeEvidence,
    };
    vi.mocked(api.postForm).mockResolvedValue(uploadedDocument);
    const upsertDocument = vi.fn();
    const refreshDocuments = vi.fn().mockResolvedValue(undefined);
    const refreshReceipts = vi.fn().mockResolvedValue(undefined);
    const refreshEvidence = vi.fn().mockResolvedValue(undefined);
    const commitEvidence = vi.fn();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
        documentsResource={
          {
            documents: [],
            data: [],
            isInitialLoading: false,
            isRefreshing: false,
            isLoading: false,
            error: null,
            refetch: refreshDocuments,
            upsertDocument,
            removeDocument: vi.fn(),
          } as never
        }
        receiptsResource={
          {
            receipts: [],
            data: [],
            isInitialLoading: false,
            isRefreshing: false,
            isLoading: false,
            error: null,
            refetch: refreshReceipts,
            upsertReceipt: vi.fn(),
          } as never
        }
        supplierEvidenceResource={
          {
            evidence: null,
            data: null,
            isInitialLoading: false,
            isRefreshing: false,
            isLoading: false,
            isBlocking: true,
            error: null,
            retry: refreshEvidence,
            refetch: refreshEvidence,
            commitEvidence,
          } as never
        }
      />,
    );

    fireEvent.change(screen.getByLabelText("Seleccionar Factura"), {
      target: {
        files: [
          new File(["invoice"], "factura.pdf", {
            type: "application/pdf",
          }),
        ],
      },
    });
    await waitFor(() => expect(upsertDocument).toHaveBeenCalledTimes(1));
    expect(upsertDocument).toHaveBeenCalledWith(
      expect.objectContaining({ id: "supplier-document-1" }),
    );
    expect(commitEvidence).toHaveBeenCalledTimes(1);
    expect(commitEvidence).toHaveBeenCalledWith(authoritativeEvidence);
    expect(commitEvidence.mock.calls[0]?.[0]).toMatchObject({
      state: SUPPLIER_DOCUMENT_PROJECTION_STATE.BLOCKED,
      primary_satisfied: false,
      reason_code:
        SUPPLIER_DOCUMENT_PROJECTION_REASON.PRIMARY_DOCUMENT_REQUIRED,
    });
  });

  it("no anuncia éxito pleno cuando el backend responde upload_status FAILED", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({
        id: "doc-local",
        original_filename: "local.pdf",
        storage_provider: "LOCAL",
        upload_status: "FAILED",
      }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: {
        files: [
          new File(["contenido"], "local.pdf", { type: "application/pdf" }),
        ],
      },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(
      await screen.findByText(
        /quedó guardado localmente.*incidencia.*Google Drive/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Guardado")).toBeInTheDocument();
    expect(
      screen.queryByText("1 documento adjuntado correctamente."),
    ).not.toBeInTheDocument();
  });

  it("deja listo el cargador para otra tanda después de adjuntar un bloque completo", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm)
      .mockResolvedValueOnce(
        makeDocument({ id: "doc-block-1", original_filename: "bloque-1.pdf" }),
      )
      .mockResolvedValueOnce(
        makeDocument({ id: "doc-block-2", original_filename: "bloque-2.pdf" }),
      )
      .mockResolvedValueOnce(
        makeDocument({ id: "doc-next", original_filename: "siguiente.pdf" }),
      );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    const firstBlock = [
      new File(["contenido-1"], "bloque-1.pdf", { type: "application/pdf" }),
      new File(["contenido-2"], "bloque-2.pdf", { type: "application/pdf" }),
    ];
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: firstBlock },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(
      await screen.findByText("2 documentos adjuntados correctamente."),
    ).toBeInTheDocument();
    expect(screen.getByText("Cola de carga")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeDisabled();

    const nextFile = new File(["contenido-3"], "siguiente.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [nextFile] },
    });

    expect(await screen.findByText("siguiente.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledTimes(3);
    });
    expect(
      await screen.findByText("1 documento adjuntado correctamente."),
    ).toBeInTheDocument();
  });

  it("permite retirar un archivo pendiente de la cola local antes de subirlo", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    const file = new File(["contenido"], "one.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });

    expect(await screen.findByText("En cola")).toBeInTheDocument();
    expect(
      screen.getAllByText(/Presiona Adjuntar para iniciar la carga/i).length,
    ).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /retirar/i }));

    expect(screen.queryByText("En cola")).not.toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it("confirma antes de descartar la cola local al cambiar categoría", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: {
        files: [
          new File(["contenido"], "pendiente.pdf", { type: "application/pdf" }),
        ],
      },
    });
    expect(await screen.findByText("pendiente.pdf")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Categoría" }));
    await user.click(screen.getByRole("option", { name: "Contrato" }));

    expect(
      screen.getByRole("dialog", { name: "¿Cambiar la selección de carga?" }),
    ).toBeInTheDocument();
    expect(screen.getByText("pendiente.pdf")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Conservar cola" }));
    expect(
      screen.queryByRole("dialog", { name: "¿Cambiar la selección de carga?" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("pendiente.pdf")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "Categoría" }));
    await user.click(screen.getByRole("option", { name: "Contrato" }));
    await user.click(
      screen.getByRole("button", { name: "Cambiar y retirar cola" }),
    );
    expect(screen.queryByText("pendiente.pdf")).not.toBeInTheDocument();
  });

  it("advierte al refrescar o cerrar la página mientras una carga está en curso", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const uploadDeferred = createDeferred<RequestDocument>();
    vi.mocked(api.postForm).mockReturnValue(uploadDeferred.promise);

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    const file = new File(["contenido"], "nuevo.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(await screen.findByText("Subiendo")).toBeInTheDocument();
    expect(
      screen.getByText(/puede terminar en el servidor/i),
    ).toBeInTheDocument();

    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    uploadDeferred.resolve(
      makeDocument({ id: "doc-2", original_filename: "nuevo.pdf" }),
    );
    expect(
      await screen.findByText("1 documento adjuntado correctamente."),
    ).toBeInTheDocument();
    expect(screen.getByText("Cola de carga")).toBeInTheDocument();
  });

  it("uploads the sole required PxQ at request level even when POA lines exist", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({ id: "doc-alloc-1", original_filename: "pxq.xlsx" }),
    );

    render(
      <RequestDocumentsCard
        request={makeRequest({
          allocations: [makeAllocation({ id: "alloc-1" })],
        })}
      />,
    );

    expect(
      await screen.findByText(/documentos asociados por línea poa/i),
    ).toBeInTheDocument();

    const file = new File(["contenido"], "pxq.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(screen.getByLabelText(/seleccionar pxq/i), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    const formData = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(formData.get("file")).toBe(file);
    expect(formData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.PXQ,
    );
    expect(formData.get("scope_type")).toBeNull();
    expect(formData.get("request_allocation_id")).toBeNull();
  });

  it("uses one existing PxQ from any linked POA without per-line checklist gates", async () => {
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({
        id: "doc-alloc-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "pxq-linea-1.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
        request_allocation_id: "alloc-1",
      }),
    ]);

    render(
      <RequestDocumentsCard
        request={makeRequest({
          allocations: [
            makeAllocation({
              id: "alloc-1",
              budget_planning_line_id: "line-1",
            }),
            makeAllocation({
              id: "alloc-2",
              budget_planning_line_id: "line-2",
              amount: 200,
              sort_order: 2,
              planning_line: {
                ...makeAllocation().planning_line!,
                id: "line-2",
                line_code: "POA-2",
                resource_description: "Servicios logísticos",
              },
            }),
          ],
        })}
      />,
    );

    expect(await screen.findByText("pxq-linea-1.xlsx")).toBeInTheDocument();
    const groups = screen.getAllByTestId("allocation-documents-group");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveTextContent("Con adjuntos");
    expect(groups[1]).toHaveTextContent("Opcional · sin adjuntos");
    expect(screen.getAllByText("PXQ").length).toBeGreaterThan(0);
    expect(screen.getByText("Adjunto")).toBeInTheDocument();
  });

  it("restores direct PXQ and category-file-attach controls for editable ADVANCE drafts", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const { container } = render(
      <RequestDocumentsCard
        request={makeRequest({ allocations: [makeAllocation(), makeAllocation({ id: "alloc-2" })] })}
        documents={[]}
      />,
    );
    expect(screen.getByRole("button", { name: /Adjuntar PXQ/i })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "Categoría" })).toBeEnabled();
    expect(screen.getByLabelText("Archivo")).toHaveAttribute("multiple");
    expect(screen.getByRole("button", { name: /^Adjuntar$/i })).toBeInTheDocument();
    expect(screen.queryByTestId("contextual-document-options")).not.toBeInTheDocument();
    expect(container.querySelector("fieldset details")).toBeNull();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it.each([REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED])(
    "keeps read-only ADVANCE %s free of upload actions",
    (status) => {
      vi.mocked(api.get).mockResolvedValue([]);
      render(<RequestDocumentsCard request={makeRequest({ status })} readOnly documents={[]} />);
      expect(screen.queryByRole("combobox", { name: "Categoría" })).not.toBeInTheDocument();
      expect(screen.queryByTestId("contextual-document-options")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Adjuntar/i })).not.toBeInTheDocument();
      expect(api.postForm).not.toHaveBeenCalled();
    },
  );

  it.each([REQUEST_TYPE.ADVANCE])(
    "shows compact contextual options and operation limits for %s",
    (requestType) => {
      vi.mocked(api.get).mockResolvedValue([]);
      render(<RequestDocumentsCard request={makeRequest({ request_type: requestType, status: REQUEST_STATUS.OBSERVED })} documents={[]} />);
      const groups = screen.getByTestId("contextual-document-options");
      expect(within(groups).queryByRole("combobox", { name: "Categoría" })).not.toBeInTheDocument();
      expect(within(groups).getByRole("button", { name: /Hoja de movilidad.*PDF.*XLSX/i })).toBeEnabled();
      expect(within(groups).getByRole("button", { name: /Declaración jurada.*DOCX/i })).toBeEnabled();
      expect(within(groups).getByRole("button", { name: /Sustento de solicitud/i })).toBeEnabled();
      expect(within(groups).getByRole("button", { name: /Evidencias/i })).toBeEnabled();
      expect(within(groups).getByRole("button", { name: /Otros documentos/i })).toBeEnabled();
      expect(within(groups).getByRole("button", { name: /Constancia de pago/i })).toBeDisabled();
      expect(within(groups).getByText(/operación de pago/i)).toBeInTheDocument();
      expect(within(groups).getByRole("button", { name: /Informe de rendición/i })).toBeInTheDocument();
      expect(within(groups).getByRole("button", { name: /Constancia de devolución/i })).toBeInTheDocument();
    },
  );

  it.each([REQUEST_TYPE.ADVANCE])(
    "supports keyboard choice and named group hierarchy without narrowing %s",
    async (requestType) => {
      vi.mocked(api.get).mockResolvedValue([]);
      const user = userEvent.setup();
      render(<RequestDocumentsCard request={makeRequest({ request_type: requestType, status: REQUEST_STATUS.OBSERVED })} documents={[]} />);
      const choices = screen.getByRole("group", { name: "Categorías disponibles" });
      expect(within(choices).getAllByRole("group").length).toBeGreaterThan(1);
      expect(screen.getByRole("heading", { level: 2, name: "Documentos adjuntos" })).toBeInTheDocument();
      const mobility = within(choices).getByRole("button", { name: /Hoja de movilidad.*Solicitud/i });
      mobility.focus();
      await user.keyboard("{Enter}");
      expect(mobility).toHaveAttribute("aria-pressed", "true");
      const disclosure = within(choices).getByText("Documentos complementarios", { selector: "summary" });
      disclosure.focus();
      await user.keyboard("{Enter}");
      expect(disclosure.parentElement).not.toHaveAttribute("open");
      await user.keyboard(" ");
      expect(disclosure.parentElement).toHaveAttribute("open");
      expect(within(choices).getByRole("button", { name: /Constancia de pago/i })).toHaveAttribute("aria-describedby");
    },
  );

  it.each([
    [REQUEST_STATUS.DRAFT, false],
    [REQUEST_STATUS.OBSERVED, false],
    [REQUEST_STATUS.DRAFT, true],
    [REQUEST_STATUS.OBSERVED, true],
  ] as const)(
    "uses the Anticipo compact category-file-attach pattern for REIMBURSEMENT %s with known document type and rows: %s",
    async (status, hasDocument) => {
      vi.mocked(api.get).mockResolvedValue([]);
      const user = userEvent.setup();
      const { container } = render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT, status, document_type: hasDocument ? REQUEST_DOCUMENT_CATEGORY.INVOICE : null })} documents={hasDocument ? [makeDocument()] : []} />);
      expect(screen.queryByTestId("contextual-document-options")).not.toBeInTheDocument();
      expect(container.querySelector("fieldset details")).toBeNull();
      const categorySelect = screen.getByRole("combobox", { name: "Categoría" });
      expect(categorySelect).toBeEnabled();
      expect(screen.getByLabelText("Archivo")).toHaveAttribute("multiple");
      expect(screen.getByRole("button", { name: /^Adjuntar$/ })).toBeDisabled();
      await user.click(categorySelect);
      const expectedLabels = ["PXQ", "Sustento de solicitud", "Cotización", "Sustento", "Suspensión de cuarta categoría", "Contrato", "Informe de rendición", "Constancia de devolución", "Otro documento", "Hoja de movilidad", "Declaración jurada"];
      expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(expect.arrayContaining(expectedLabels));
      expect(screen.getAllByRole("option")).toHaveLength(expectedLabels.length);
      expect(screen.queryByRole("option", { name: "Constancia de pago" })).not.toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "Factura" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("group").length).toBeGreaterThan(1);
      await user.click(screen.getByRole("option", { name: "Hoja de movilidad" }));
      expect(categorySelect).toHaveTextContent("Hoja de movilidad");
      expect(screen.getByLabelText("Archivo")).toHaveAttribute("accept", expect.stringContaining(".xlsx"));
      expect(api.postForm).not.toHaveBeenCalled();
    },
  );

  it("focuses invalid individual OTHER title and preserves other titles and mobile reading order", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest()} documents={[]} />);
    await user.click(screen.getByRole("combobox", { name: "Categoría" }));
    await user.click(screen.getByRole("option", { name: /otro documento/i }));
    fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [new File(["a"], "uno.pdf", { type: "application/pdf" }), new File(["b"], "dos.pdf", { type: "application/pdf" })] } });
    const first = screen.getByRole("textbox", { name: "Título de uno.pdf" });
    const second = screen.getByRole("textbox", { name: "Título de dos.pdf" });
    await user.clear(first);
    await user.type(first, "../incorrecto");
    await user.clear(second);
    await user.type(second, "Informe dos");
    const add = screen.getByRole("button", { name: "Agregar a la cola" });
    await user.click(add);
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute("aria-invalid", "true");
    expect(second).toHaveValue("Informe dos");
    expect(first.closest("div.rounded-md")).toHaveClass("min-w-0");
    expect(first.parentElement).toHaveClass("flex-col");
    expect(document.getElementById(first.getAttribute("aria-describedby")!)).toHaveAttribute("role", "alert");
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it.each(["Contrato", "Cotización", "Factura", "Recibo por honorarios", "Boleta de venta", "Recibo de caja", "Suspensión de cuarta categoría"])(
    "keeps the reimbursement %s guide at picker opening and resumes once",
    async (label) => {
      const review = makeReceiptReview();
      vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
      render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
      await screen.findByText("Confirmado").catch(() => undefined);
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name: "Categoría" }));
      expect(screen.getAllByRole("option")).toHaveLength(15);
      await user.click(screen.getByRole("option", { name: label }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      const input = screen.getByLabelText("Archivo");
      const picker = vi.spyOn(input, "click");
      fireEvent.click(input);
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(picker).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Entendido, seleccionar archivo" }));
      expect(picker).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(api.postForm).not.toHaveBeenCalled();
    },
  );

  it("moves focus to the failed file retry after a partial serial upload without reannouncing success", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValueOnce(makeDocument({ id: "saved-1" })).mockRejectedValueOnce(makeUploadError(429, "Espera antes de reintentar"));
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest()} documents={[]} />);
    fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [new File(["a"], "uno.pdf", { type: "application/pdf" }), new File(["b"], "dos.pdf", { type: "application/pdf" })] } });
    await user.click(screen.getByRole("button", { name: /^Adjuntar$/i }));
    const retry = await screen.findByRole("button", { name: "Reintentar dos.pdf" });
    await waitFor(() => expect(retry).toHaveFocus());
    expect(screen.getByText("uno.pdf", { selector: "li p" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: /adjuntado correctamente/i })).not.toBeInTheDocument();
  });

  it("offers four specific OR reimbursement choices in one required control and does not duplicate them", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[]} />);
    const required = screen.getByTestId("reimbursement-receipt-choices");
    expect(within(required).queryByLabelText("Seleccionar Comprobante")).not.toBeInTheDocument();
    expect(within(required).getAllByRole("button")).toHaveLength(4);
    for (const label of ["Factura", "Recibo por honorarios", "Boleta", "Recibo de caja"]) {
      expect(within(required).getByRole("button", { name: new RegExp(`Adjuntar ${label}`) })).toBeEnabled();
    }
    await userEvent.click(screen.getByRole("combobox", { name: "Categoría" }));
    expect(screen.queryByRole("option", { name: /Factura/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Adjuntar Comprobante real vinculado" })).not.toBeInTheDocument();
  });

  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT])("selects mobility with its own format and enqueues under that category for %s", async (requestType) => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET }));
    render(<RequestDocumentsCard request={makeRequest({ request_type: requestType })} documents={[]} />);
    await userEvent.click(screen.getByRole("combobox", { name: "Categoría" }));
    await userEvent.click(screen.getByRole("option", { name: /Hoja de movilidad/ }));
    const input = screen.getByLabelText("Archivo");
    expect(input).toHaveAttribute("accept", expect.stringContaining(".xlsx"));
    fireEvent.change(input, { target: { files: [new File(["sheet"], "movilidad.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] } });
    await userEvent.click(screen.getByRole("button", { name: /^Adjuntar$/i }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    expect((vi.mocked(api.postForm).mock.calls[0][1] as FormData).get("document_category")).toBe(REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET);
  });

  it.each([
    [REQUEST_DOCUMENT_CATEGORY.INVOICE, "Factura"],
    [REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT, "Recibo por honorarios"],
    [REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT, "Boleta de venta"],
    [REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT, "Recibo de caja"],
  ] as const)("uploads typed reimbursement %s through the single OR gate", async (category, label) => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(makeDocument({ document_category: category }));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })} documents={[]} />);
    fireEvent.change(within(screen.getByTestId("reimbursement-receipt-choices")).getByLabelText(`Seleccionar ${label}`), {
      target: { files: [new File(["invoice"], "factura.pdf", { type: "application/pdf" })] },
    });
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    expect((vi.mocked(api.postForm).mock.calls[0][1] as FormData).get("document_category")).toBe(category);
  });

  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.ADVANCE_SETTLEMENT])("hides generic new choice and queues a visible default in %s", async (requestType) => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(makeDocument());
    render(<RequestDocumentsCard request={makeRequest({ request_type: requestType })} documents={[]} />);
    const select = screen.getByRole("combobox", { name: "Categoría" });
    expect(select).toHaveTextContent("Sustento de solicitud");
    await userEvent.click(select);
    expect(screen.queryByRole("option", { name: /^Comprobante$/ })).not.toBeInTheDocument();
    for (const label of ["Factura", "Recibo por honorarios", "Boleta de venta", "Recibo de caja"])
      expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    fireEvent.change(screen.getByLabelText("Archivo"), { target: { files: [new File(["synthetic"], "sustento.pdf", { type: "application/pdf" })] } });
    await userEvent.click(screen.getByRole("button", { name: /^Adjuntar$/ }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    expect((vi.mocked(api.postForm).mock.calls[0][1] as FormData).get("document_category")).toBe(REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT);
  });

  it.each([REXAN_OUTCOME.DEVOLUCION, REXAN_OUTCOME.EXCESS])("reserva constancias de pago al flujo de pago en REXAN %s y conserva documentos históricos", async (outcome) => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      rexan_outcome: outcome,
      payment: null,
      related_request_id: "advance-paid",
      relatedRequest: { ...makeRequest({ id: "advance-paid", status: REQUEST_STATUS.PAID }), request_code: "ANT-1", concept: "Anticipo pagado", currency: REQUEST_CURRENCY.PEN },
    })} documents={[makeDocument({
      document_category: REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF,
      original_filename: "constancia-historica.pdf",
      drive_web_url: "https://drive.google.com/file/d/historical/view",
    })]} />);
    expect(await screen.findByText("constancia-historica.pdf")).toBeInTheDocument();
    expect(screen.getByText("Las constancias de pago se gestionan desde el pago correspondiente.")).toBeVisible();
    await userEvent.click(screen.getByRole("combobox", { name: "Categoría" }));
    expect(screen.queryByRole("option", { name: "Constancia de pago" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Constancia de devolución" })).not.toBeInTheDocument();
    for (const label of ["Factura", "Recibo por honorarios", "Boleta de venta", "Recibo de caja", "Cotización", "Suspensión de cuarta categoría", "Otro documento"])
      expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("C2b conserva publicación inmediata mientras reconcilia la constancia REQUEST", async () => {
    const readback = createDeferred<RequestDocument[]>();
    vi.mocked(api.get).mockImplementation((path) =>
      String(path).endsWith("/documents") && vi.mocked(api.postForm).mock.calls.length > 0
        ? readback.promise : Promise.resolve([]));
    vi.mocked(api.postForm).mockResolvedValue(makeDocument({
      id: "proof-new", document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
      scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST, request_allocation_id: null,
      original_filename: "constancia-sintetica.png", mime_type: "image/png",
    }));
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
      reportResource={makeTagReportResource()} globalRefundResource={makeGlobalProofResource()} />);
    const group = screen.getByRole("region", { name: "Constancias de devolución general" });
    await waitFor(() => expect(within(group).getByLabelText("Elegir constancia de devolución")).toBeEnabled());
    const file = new File(["synthetic"], "constancia-sintetica.png", { type: "image/png" });
    fireEvent.change(within(group).getByLabelText("Elegir constancia de devolución"), { target: { files: [file] } });
    await userEvent.click(within(group).getByRole("button", { name: "Adjuntar constancia" }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    const [path, body, options] = vi.mocked(api.postForm).mock.calls[0];
    expect(path).toBe("/requests/req-1/documents");
    const form = body as FormData;
    expect(form.get("document_category")).toBe("RETURN_PROOF");
    expect(form.get("scope_type")).toBe("REQUEST");
    expect(form.has("request_allocation_id")).toBe(false);
    expect(form.get("document_purpose")).toBeNull();
    expect(form.get("file")).toBe(file);
    expect(new Headers(options?.headers).get("Idempotency-Key")).toBeTruthy();
    expect(await within(group).findByText("constancia-sintetica.png")).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
    await act(async () => readback.resolve([makeDocument({ id: "proof-new", document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
      scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST, request_allocation_id: null, original_filename: "constancia-sintetica.png" })]));
  });

  it("cero canónico coherente no exige constancias ni muestra prerrequisito de devolución positiva", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const global = makeGlobalProofResource();
    if (!global.data || global.data.legacy_blocked) throw new Error("Expected current read");
    global.data = { ...global.data, required: "0.00", registered: "0.00", pending: "0.00", blockers: [], reconciliation_required: false };
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
      reportResource={makeTagReportResource()} globalRefundResource={global} />);
    const group = screen.getByRole("region", { name: "Constancias de devolución general" });
    expect(within(group).getByText(/No requiere devolución/)).toBeInTheDocument();
    expect(within(group).queryByLabelText("Elegir constancia de devolución")).not.toBeInTheDocument();
    expect(within(group).queryByText(/La devolución requiere validación actual/)).not.toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
  });

  it("ajuste A lista constancias activas del mismo REXAN y línea para gestión protegida", async () => {
    const proof = makeDocument({ id: "proof-active", document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
      scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION, request_allocation_id: "alloc-1", original_filename: "activa.pdf" });
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
      documents={[proof, { ...proof, id: "foreign", payment_request_id: "another-request", original_filename: "ajena.pdf" },
        { ...proof, id: "deleted", deleted_at: "2026-01-01", original_filename: "eliminada.pdf" },
        { ...proof, id: "other-line", request_allocation_id: "alloc-other", original_filename: "otra-linea.pdf" }]} />);
    const group = screen.getByTestId("settlement-return-proof-group");
    expect(within(group).getByText("activa.pdf")).toBeInTheDocument();
    expect(within(group).queryByText("ajena.pdf")).not.toBeInTheDocument();
    expect(within(group).queryByText("eliminada.pdf")).not.toBeInTheDocument();
    expect(within(group).queryByText("otra-linea.pdf")).not.toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: "Eliminar activa.pdf" })).not.toBeInTheDocument();
    expect(within(group).getByText(/primero quita ese registro en el paso 3/)).toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
  });

  it("ajuste A1 no carga constancias sobre líneas del anticipo de referencia ni en lectura sola", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const { rerender } = render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [] })} guidanceAllocations={[makeAllocation()]} />);
    expect(screen.queryByLabelText("Elegir constancia de devolución")).not.toBeInTheDocument();
    rerender(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })} readOnly />);
    expect(screen.queryByLabelText("Elegir constancia de devolución")).not.toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
  });

  it("C2b cancela sin DELETE y respeta 409 autoritativo al eliminar una constancia REQUEST", async () => {
    const proof = makeDocument({ id: "proof-active", document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
      scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST, request_allocation_id: null, original_filename: "activa.pdf" });
    let active = [proof];
    vi.mocked(api.get).mockImplementation((path) => Promise.resolve(String(path).endsWith("/documents") ? active : []));
    vi.mocked(api.delete).mockRejectedValueOnce(new Error("La constancia está vinculada a una devolución. Quita primero ese registro."))
      .mockImplementationOnce(async () => { active = []; return undefined; });
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
      reportResource={makeTagReportResource()} globalRefundResource={makeGlobalProofResource()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Eliminar activa.pdf" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(api.delete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Eliminar activa.pdf" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Eliminar documento" }));
    expect(await screen.findByText(/La constancia está vinculada a una devolución/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Constancias de devolución general" })).toHaveTextContent("activa.pdf");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    // El próximo contrato simula que el usuario ya quitó el registro en paso 3.
    await userEvent.click(screen.getByRole("button", { name: "Eliminar activa.pdf" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Eliminar documento" }));
    await waitFor(() => expect(screen.queryByText("activa.pdf")).not.toBeInTheDocument());
    expect(api.delete).toHaveBeenCalledTimes(2);
    expect(api.delete).toHaveBeenLastCalledWith("/requests/req-1/documents/proof-active");
  });

  it("muestra la regla de comprobantes por línea POA para una rendición de anticipo", async () => {
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({
        id: "receipt-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
        original_filename: "Comprobante.pdf",
        scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
        request_allocation_id: "alloc-1",
      }),
    ]);

    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [
            makeAllocation({ id: "alloc-1" }),
            makeAllocation({
              id: "alloc-2",
              budget_planning_line_id: "line-2",
              amount: 200,
              sort_order: 2,
              planning_line: {
                ...makeAllocation().planning_line!,
                id: "line-2",
                line_code: "POA-2",
                resource_description: "Servicios logísticos",
              },
            }),
          ],
        })}
      />,
    );

    expect(
      await screen.findByText(
        /cada línea POA debe tener al menos un comprobante/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(/Comprobantes por línea POA/i).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByTestId("allocation-documents-groups"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Excel PxQ")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Falta adjuntar Excel PxQ."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Comprobante de la rendición"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId("settlement-receipt-group")).toHaveLength(2);
    expect(
      screen.getByText("Constancias de devolución general"),
    ).toBeInTheDocument();
    expect(screen.queryAllByTestId("settlement-return-proof-group")).toHaveLength(0);
    expect(screen.getAllByText(/POA-1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/POA-2/).length).toBeGreaterThan(0);
    expect(await screen.findByText("Comprobante.pdf")).toBeInTheDocument();
  });

  it("muestra líneas del anticipo como referencia si la rendición aún no trae líneas", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [],
        })}
        guidanceAllocations={[
          makeAllocation({ id: "original-alloc-1" }),
          makeAllocation({
            id: "original-alloc-2",
            budget_planning_line_id: "line-2",
            amount: 200,
            sort_order: 2,
            planning_line: {
              ...makeAllocation().planning_line!,
              id: "line-2",
              line_code: "POA-2",
              resource_description: "Servicios logísticos",
            },
          }),
        ]}
      />,
    );

    expect(
      await screen.findByText(
        /líneas POA del anticipo original como referencia/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("settlement-receipt-group")).toHaveLength(2);
    expect(
      screen.getByText("Constancias de devolución general"),
    ).toBeInTheDocument();
    expect(screen.queryAllByTestId("settlement-return-proof-group")).toHaveLength(0);
    expect(screen.getAllByText(/POA-1/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/POA-2/).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("combobox", { name: /línea poa/i }),
    ).not.toBeInTheDocument();
  });

  it("separa documentos de rendición y no ofrece RETURN_PROOF ni SETTLEMENT_REPORT en otros documentos", async () => {
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({
        id: "return-proof-unscoped",
        document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        original_filename: "Constancia sin línea.pdf",
        request_allocation_id: null,
      }),
      makeDocument({
        id: "return-proof-alloc-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        original_filename: "Constancia línea 1.pdf",
        scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
        request_allocation_id: "alloc-1",
      }),
    ]);

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [makeAllocation({ id: "alloc-1" })],
        })}
      />,
    );

    expect(
      await screen.findByText("Constancias anteriores por línea POA (solo lectura)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Constancia línea 1.pdf")).toBeInTheDocument();
    expect(
      screen.getByText(
        /Constancias históricas sin ámbito confirmado/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Constancia sin línea.pdf")).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: /categoría/i }));

    expect(
      screen.queryByRole("option", { name: /constancia de devolución/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /informe de rendición/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /Las constancias de devolución se adjuntan en la sección general/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /El Informe de rendición se genera desde la acción de rendición/i,
      ),
    ).toBeInTheDocument();
  });

  it("uploads a REXAN receipt at REQUEST scope without a POA", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({
        id: "receipt-alloc-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [
            makeAllocation({ id: "alloc-1" }),
            makeAllocation({ id: "alloc-2", sort_order: 2 }),
          ],
        })}
      />,
    );

    const categoryTrigger = await screen.findByRole("combobox", {
      name: /categoría/i,
    });
    await user.click(categoryTrigger);
    await user.click(
      await screen.findByRole("option", { name: /^factura$/i }),
    );
    expect(screen.queryByRole("combobox", { name: /línea poa/i })).not.toBeInTheDocument();
    const file = new File(["contenido"], "factura.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    const formData = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(formData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.INVOICE,
    );
    // REQUEST es el valor por defecto; el uploader solo envía ALLOCATION explícito.
    expect(formData.has("scope_type")).toBe(false);
    expect(formData.has("request_allocation_id")).toBe(false);
    expect(formData.has("document_purpose")).toBe(false);
  });

  it("accepts seven REXAN files once without POA metadata or financial mutations", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({
        id: "receipt-alloc-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [
            makeAllocation({ id: "alloc-1" }),
            makeAllocation({ id: "alloc-2", sort_order: 2 }),
          ],
        })}
      />,
    );

    const categoryTrigger = await screen.findByRole("combobox", {
      name: /categoría/i,
    });
    await user.click(categoryTrigger);
    await user.click(
      await screen.findByRole("option", { name: /^factura$/i }),
    );
    const files = Array.from({ length: 7 }, (_, index) => new File(
      [`contenido-${index}`], `factura-${index}.pdf`, { type: "application/pdf" },
    ));
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files },
    });

    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(7), { timeout: 12_000 });
    const calls = vi.mocked(api.postForm).mock.calls;
    expect(calls.map((call) => (call[1] as FormData).get("file"))).toEqual(files);
    for (const [, body, options] of calls) {
      const data = body as FormData;
      expect(data.has("scope_type")).toBe(false);
      expect(data.get("document_category")).toBe(REQUEST_DOCUMENT_CATEGORY.INVOICE);
      expect(data.has("request_allocation_id")).toBe(false);
      expect(data.has("document_purpose")).toBe(false);
      expect(options?.headers).toEqual(expect.objectContaining({ "Idempotency-Key": expect.any(String) }));
    }
    expect(new Set(calls.map((call) => (call[2]?.headers as Record<string, string>)["Idempotency-Key"])).size).toBe(7);
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  }, 15_000);

  it("keeps long POA guidance visible without a pre-upload selector", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          allocations: [
            makeAllocation({
              id: "alloc-1",
              planning_line: {
                ...makeAllocation().planning_line!,
                line_code: "POA-LARGA-2026",
                resource_description:
                  "Descripción extensa de la línea POA para compras logísticas, materiales y servicios en territorio",
              },
            }),
          ],
        })}
      />,
    );

    await user.click(
      await screen.findByRole("combobox", { name: /categoría/i }),
    );
    await user.click(
      await screen.findByRole("option", { name: /^factura$/i }),
    );
    expect(screen.queryByRole("combobox", { name: /línea poa/i })).not.toBeInTheDocument();
    expect(screen.getAllByText(/POA-LARGA-2026/).length).toBeGreaterThan(0);
  });

  it("groups seven saved REXAN receipts by authoritative settlement UUIDs, not document scopes", async () => {
    const first = makeAllocation({ id: "11111111-1111-4111-8111-111111111111" });
    const second = makeAllocation({ id: "22222222-2222-4222-8222-222222222222", planning_line: {
      ...makeAllocation().planning_line!, line_code: "POA-2", resource_description: "Servicios",
    } });
    const documents = Array.from({ length: 7 }, (_, index) => makeDocument({
      id: `saved-${index}`, original_filename: `saved-${index}.pdf`,
      document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST,
      request_allocation_id: index === 0 ? second.id : null,
    }));
    first.documents = [documents[0], documents[1]];
    const reviews = documents.map((document, index) => makeReceiptReview({ receipt: {
      ...makeReceiptReview().receipt, id: `review-${index}`, document_id: document.id,
      request_allocation_id: index < 3 ? first.id! : second.id!,
    } }));
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? reviews : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [first, second] })} documents={documents} readOnly />);
    await waitFor(() => expect(within(screen.getAllByTestId("settlement-receipt-group")[0]).getByText("saved-0.pdf")).toBeInTheDocument());
    const groups = screen.getAllByTestId("settlement-receipt-group");
    for (const [index, document] of documents.entries()) {
      expect(screen.getAllByText(document.original_filename)).toHaveLength(1);
      expect(within(groups[index < 3 ? 0 : 1]).getByText(document.original_filename)).toBeInTheDocument();
    }
    expect(documents[0].request_allocation_id).toBe(second.id);
    expect(documents[0].scope_type).toBe(REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST);
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("keeps null/pending receipts unassigned, falls back only without a receipt, and exposes unresolved IDs", async () => {
    const allocation = makeAllocation();
    const sourceAdvanceId = "33333333-3333-4333-8333-333333333333";
    const documents = ["null", "pending", "legacy", "unresolved"].map((name) => makeDocument({
      id: name, original_filename: `${name}.pdf`, document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      scope_type: name === "pending" ? REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST : REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
      request_allocation_id: name === "pending" ? null : allocation.id,
    }));
    allocation.documents = [documents[0], documents[2]];
    const reviews = ["null", "unresolved"].map((name) => makeReceiptReview({ receipt: {
      ...makeReceiptReview().receipt, id: `receipt-${name}`, document_id: name,
      request_allocation_id: name === "null" ? null : sourceAdvanceId,
      ocr_status: REQUEST_RECEIPT_OCR_STATUS.PENDING,
    } }));
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? reviews : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [allocation] })} documents={documents} guidanceAllocations={[makeAllocation({
      id: sourceAdvanceId, planning_line: { ...makeAllocation().planning_line!, line_code: "SOURCE-ADVANCE-POA" },
    })]} readOnly />);
    const pending = await screen.findByTestId("settlement-unassigned-receipts");
    await waitFor(() => expect(within(pending).getByText("null.pdf")).toBeInTheDocument());
    expect(pending).toHaveTextContent("Sin POA asignado");
    expect(within(pending).getByText("pending.pdf")).toBeInTheDocument();
    const group = screen.getByTestId("settlement-receipt-group");
    expect(within(group).getByText("legacy.pdf")).toBeInTheDocument();
    expect(within(group).queryByText("null.pdf")).not.toBeInTheDocument();
    expect(within(group).queryByText("unresolved.pdf")).not.toBeInTheDocument();
    expect(screen.getByTestId("settlement-unresolved-receipts")).toHaveTextContent("unresolved.pdf");
    expect(screen.queryByText(/SOURCE-ADVANCE-POA/)).not.toBeInTheDocument();
    for (const document of documents) expect(screen.getAllByText(document.original_filename)).toHaveLength(1);
  });

  it.each([false, true])("keeps a receipt visible without settlement allocations, source guidance=%s", async (withGuidance) => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(<RequestDocumentsCard
      request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [] })}
      guidanceAllocations={withGuidance ? [makeAllocation({ id: "source-advance-id" })] : []}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]}
      readOnly
    />);
    expect(within(screen.getByTestId("settlement-unassigned-receipts")).getByText("Sustento.pdf")).toBeInTheDocument();
    if (withGuidance)
      expect(screen.getByTestId("settlement-receipt-group")).not.toHaveTextContent("Sustento.pdf");
    expect(screen.queryByText(/seleccionando esta línea POA en el cargador/i)).not.toBeInTheDocument();
  });

  it("moves only presentation after authoritative receipt refresh and retains the original REQUEST document", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const document = makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST, request_allocation_id: null });
    const request = makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      allocations: [makeAllocation()] });
    const resource = {
      receipts: [makeReceiptReview()], data: [makeReceiptReview()],
      hasFetched: true,
      isInitialLoading: false, isRefreshing: false, isLoading: false, error: null,
      refetch: vi.fn().mockResolvedValue(undefined), upsertReceipt: vi.fn(),
    };
    const { rerender } = render(<RequestDocumentsCard request={request}
      documents={[document]} receiptsResource={resource} readOnly />);
    expect(screen.getByTestId("settlement-unassigned-receipts")).toHaveTextContent("Sustento.pdf");
    const assigned = makeReceiptReview({ receipt: { ...makeReceiptReview().receipt,
      request_allocation_id: "alloc-1" } });
    rerender(<RequestDocumentsCard request={request} documents={[document]}
      receiptsResource={{ ...resource, receipts: [assigned], data: [assigned] }} readOnly />);
    expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Sustento.pdf");
    expect(screen.queryByTestId("settlement-unassigned-receipts")).not.toBeInTheDocument();
    expect(screen.getAllByText("Sustento.pdf")).toHaveLength(1);
    expect(document.scope_type).toBe(REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST);
    expect(document.request_allocation_id).toBeNull();
    expect(api.postForm).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("retains the REXAN queue cap and OCR formats without a POA", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT })} />);
    await user.click(screen.getByRole("combobox", { name: /categoría/i }));
    await user.click(screen.getByRole("option", { name: /^factura$/i }));
    const input = screen.getByLabelText(/^archivo$/i);
    expect(input.getAttribute("accept")).toMatch(/pdf/);
    expect(input.getAttribute("accept")).toMatch(/png/);
    expect(input.getAttribute("accept")).toMatch(/jpeg|jpg/);
    fireEvent.change(input, { target: { files: Array.from({ length: 21 }, (_, index) =>
      new File([`${index}`], `cap-${index}.pdf`, { type: "application/pdf" }),
    ) } });
    expect(screen.getByText(/1 archivo fue omitido/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Retirar cap-/ })).toHaveLength(20);
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeEnabled();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it("retries a REXAN receipt with the same file and immutable upload key without allocation", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockReset();
    vi.mocked(api.postForm).mockRejectedValueOnce(makeUploadError(500, "Temporary failure"))
      .mockResolvedValueOnce(makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT }));
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })} />);
    await user.click(screen.getByRole("combobox", { name: /categoría/i }));
    await user.click(screen.getByRole("option", { name: /^factura$/i }));
    const file = new File(["receipt"], "retry-rexan.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [file] } });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));
    const retry = await screen.findByRole("button", { name: /Reintentar retry-rexan.pdf/ });
    await waitFor(() => expect(retry).toBeEnabled());
    await user.click(retry);
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(api.postForm).mock.calls;
    expect(first[2]?.headers).toEqual(second[2]?.headers);
    for (const call of [first, second]) {
      const body = call[1] as FormData;
      expect(body.get("file")).toBe(file);
      expect(body.has("request_allocation_id")).toBe(false);
      expect(body.has("scope_type")).toBe(false);
      expect(body.has("document_purpose")).toBe(false);
    }
  });

  it("leaves EXTRA receipt presentation document-scoped rather than retagging it", async () => {
    const extra = makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      document_purpose: REQUEST_DOCUMENT_PURPOSE.EXTRA, scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST });
    const review = makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, request_allocation_id: "alloc-1" } });
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })} documents={[extra]} readOnly />);
    await waitFor(() => expect(screen.getByText("Pendiente de confirmación")).toBeInTheDocument());
    expect(screen.getAllByText("Sustento.pdf")).toHaveLength(1);
    expect(screen.getByTestId("settlement-receipt-group")).not.toHaveTextContent("Sustento.pdf");
    expect(screen.queryByTestId("settlement-unassigned-receipts")).not.toBeInTheDocument();
  });

  it("treats one PxQ from any linked POA as request-level completion", async () => {
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({
        id: "doc-alloc-1",
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "POA_ALL_CONTROL INTERNO.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
        request_allocation_id: "alloc-1",
      }),
    ]);

    render(
      <RequestDocumentsCard
        request={makeRequest({
          allocations: [
            makeAllocation({
              id: "alloc-1",
              document_checklist: {
                complete: false,
                required_documents: [
                  {
                    category: REQUEST_DOCUMENT_CATEGORY.PXQ,
                    label: "Excel PxQ",
                    required: false,
                    satisfied: false,
                  },
                ],
              },
            }),
            makeAllocation({
              id: "alloc-2",
              budget_planning_line_id: "line-2",
              amount: 200,
              sort_order: 2,
              planning_line: {
                ...makeAllocation().planning_line!,
                id: "line-2",
                line_code: "POA-2",
                resource_description: "Servicios logísticos",
              },
              document_checklist: {
                complete: false,
                required_documents: [
                  {
                    category: REQUEST_DOCUMENT_CATEGORY.PXQ,
                    label: "Excel PxQ",
                    required: false,
                    satisfied: false,
                  },
                ],
              },
            }),
          ],
        })}
      />,
    );

    expect(
      await screen.findByText("POA_ALL_CONTROL INTERNO.xlsx"),
    ).toBeInTheDocument();
    const groups = screen.getAllByTestId("allocation-documents-group");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveTextContent("Con adjuntos");
    expect(groups[1]).toHaveTextContent("Opcional · sin adjuntos");
    expect(screen.getAllByText("PXQ").length).toBeGreaterThan(0);
    expect(screen.getByText("Adjunto")).toBeInTheDocument();
    expect(
      screen.getByText(/no se requiere uno por línea/i),
    ).toBeInTheDocument();
  });

  it("mantiene la constancia de pago separada y fuera del cargador documental del proveedor", () => {
    vi.mocked(api.get).mockResolvedValue([]);
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
          allocations: [makeAllocation({ id: "alloc-1" })],
        })}
        documents={[
          makeDocument({
            id: "doc-payment",
            document_category: REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF,
            original_filename: "constancia-pago.pdf",
            drive_web_url: "https://drive.google.com/file/d/doc-payment",
          }),
        ]}
      />,
    );

    const paymentProofs = screen.getByRole("region", {
      name: "Constancias de pago",
    });
    expect(within(paymentProofs).getByText("Solo lectura")).toBeVisible();
    expect(
      within(paymentProofs).getByText("constancia-pago.pdf"),
    ).toBeVisible();
    expect(
      within(paymentProofs).getByRole("link", {
        name: /Ver documento .*pestaña nueva/,
      }),
    ).toBeVisible();
    expect(
      within(paymentProofs).queryByRole("button", { name: /Eliminar/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: /categoría/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /Adjuntar.*constancia de pago/i,
      }),
    ).not.toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it("muestra el mensaje específico cuando el comprobante ya fue registrado", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockRejectedValue(
      new ApiRequestError(409, {
        statusCode: 409,
        message: "Esta factura ya fue registrada",
        error: "Conflict",
        timestamp: "2026-05-01T10:00:00.000Z",
        path: "/requests/req-1/documents",
      }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    const file = new File(["contenido"], "factura.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(
      await screen.findByText("Esta factura ya fue registrada"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^adjuntar$/i }),
    ).toBeInTheDocument();
  });

  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT])("crea una cola de hasta 20 archivos y descarta excedentes sin retener su File en %s", async (requestType) => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: requestType })}
      />,
    );

    const files = Array.from(
      { length: 21 },
      (_, index) =>
        new File([`contenido-${index}`], `archivo-${index + 1}.pdf`, {
          type: "application/pdf",
        }),
    );
    fireEvent.change(screen.getByLabelText(/archivo/i), { target: { files } });

    expect(await screen.findByText("Cola de carga")).toBeInTheDocument();
    expect(
      screen.getByText(/0 guardados · 0 con incidencia · 20 en cola/i),
    ).toBeInTheDocument();
    expect(screen.getByText("archivo-1.pdf")).toBeInTheDocument();
    expect(screen.queryByText("archivo-21.pdf")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "1 archivo fue omitido. Solo se conservan 20 archivos por tanda.",
      ),
    ).toBeInTheDocument();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it("permite retirar pendientes y reintentar fallidos transitorios sin reenviar exitosos", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm)
      .mockRejectedValueOnce(
        makeUploadError(
          429,
          "Drive temporalmente limitado",
          "DRIVE_RATE_LIMITED",
        ),
      )
      .mockResolvedValueOnce(
        makeDocument({ id: "doc-retry", original_filename: "fallido.pdf" }),
      );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    const failedFile = new File(["contenido"], "fallido.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [failedFile] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(
      await screen.findByText("Drive temporalmente limitado"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /reintentar/i })).toBeEnabled();

    const pendingFile = new File(["contenido"], "pendiente.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [pendingFile] },
    });
    expect(await screen.findByText("pendiente.pdf")).toBeInTheDocument();
    await user.click(
      screen.getAllByRole("button", { name: /retirar/i }).at(-1)!,
    );
    expect(screen.queryByText("pendiente.pdf")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /reintentar/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledTimes(2);
    });
    expect(
      await screen.findByText("1 documento adjuntado correctamente."),
    ).toBeInTheDocument();
  });

  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT])("conserva solo incidencias de una tanda parcial y permite agregar otra sin reenviar exitosos en %s", async (requestType) => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm)
      .mockResolvedValueOnce(
        makeDocument({ id: "doc-ok", original_filename: "correcto.pdf" }),
      )
      .mockRejectedValueOnce(
        makeUploadError(500, "No pudimos adjuntar este archivo"),
      )
      .mockResolvedValueOnce(
        makeDocument({ id: "doc-next", original_filename: "nuevo.pdf" }),
      );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: requestType })}
      />,
    );

    const blockFiles = [
      new File(["contenido-ok"], "correcto.pdf", { type: "application/pdf" }),
      new File(["contenido-fail"], "fallido.pdf", { type: "application/pdf" }),
    ];
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: blockFiles },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(
      await screen.findByText("No pudimos adjuntar este archivo"),
    ).toBeInTheDocument();
    expect(screen.getByText("correcto.pdf")).toBeInTheDocument();
    expect(screen.getByText("fallido.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeDisabled();

    const nextFile = new File(["contenido-next"], "nuevo.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [nextFile] },
    });

    expect(await screen.findByText("nuevo.pdf")).toBeInTheDocument();
    expect(screen.queryByText("correcto.pdf")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledTimes(3);
    });
  });

  it("muestra datos detectados del comprobante y permite corregirlos", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/receipts")
        return [
          makeReceiptReview({
            receipt: {
              ...makeReceiptReview().receipt,
              issue_date: "2026-05-01T04:30:00.000Z",
            },
          }),
        ];
      return [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          original_filename: "Factura.pdf",
        }),
      ];
    });
    vi.mocked(api.patch).mockResolvedValue(
      makeReceiptReview({
        receipt: {
          ...makeReceiptReview().receipt,
          issuer_name: "Proveedor Corregido SAC",
        },
      }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
        })}
      />,
    );

    expect(await screen.findByText("Factura.pdf")).toBeInTheDocument();
    expect(screen.getByText("Pendiente de confirmación")).toBeInTheDocument();
    expect(
      screen.getByText(/Proveedor SAC · F001-123 · PEN 150.5/i),
    ).toBeInTheDocument();
    expect(screen.getByText("RUC: 20123456789")).toBeInTheDocument();
    expect(
      screen.getByText(
        /confirma los datos para usar este comprobante en el informe de rendición/i,
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /revisar datos/i }));
    const providerInput = await screen.findByLabelText(/proveedor/i);
    expect(screen.getByLabelText(/fecha del comprobante/i)).toHaveValue(
      "2026-05-01",
    );
    expect(
      screen.getByText(/selecciona solo día, mes y año/i),
    ).toBeInTheDocument();
    fireEvent.change(providerInput, {
      target: { value: "Proveedor Corregido SAC" },
    });
    await user.click(
      screen.getByRole("button", { name: /guardar corrección/i }),
    );

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        "/requests/req-1/receipts/receipt-1",
        expect.objectContaining({
          issuer_name: "Proveedor Corregido SAC",
          issuer_document_number: "20123456789",
        }),
      );
    });
  });

  it("mantiene una moneda de comprobante no resuelta hasta que el usuario la selecciona", async () => {
    const unresolvedReceipt = makeReceiptReview({
      receipt: { ...makeReceiptReview().receipt, currency: null },
    });
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/receipts") return [unresolvedReceipt];
      return [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          original_filename: "Factura.pdf",
        }),
      ];
    });
    vi.mocked(api.patch).mockResolvedValue({
      ...unresolvedReceipt,
      receipt: { ...unresolvedReceipt.receipt, currency: REQUEST_CURRENCY.PEN },
    });

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
        })}
      />,
    );

    expect(
      await screen.findByText(/150.5 · Moneda pendiente de resolución/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /confirmar datos/i }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /revisar datos/i }));
    expect(
      screen.getByRole("button", { name: /guardar corrección/i }),
    ).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: /moneda/i }));
    await user.click(
      await screen.findByRole("option", { name: "Soles (PEN)" }),
    );
    await user.click(
      screen.getByRole("button", { name: /guardar corrección/i }),
    );

    await waitFor(() => {
      expect(api.patch).toHaveBeenCalledWith(
        "/requests/req-1/receipts/receipt-1",
        expect.objectContaining({ currency: REQUEST_CURRENCY.PEN }),
      );
    });
  });

  it("avisa y no guarda un comprobante en otra moneda que la solicitud", async () => {
    const penReceipt = makeReceiptReview({
      receipt: { ...makeReceiptReview().receipt, currency: REQUEST_CURRENCY.PEN },
    });
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/receipts") return [penReceipt];
      return [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          original_filename: "Factura.pdf",
        }),
      ];
    });

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          currency: REQUEST_CURRENCY.USD,
        })}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /revisar datos/i }));
    const mismatch = "La solicitud está en Dólares (USD). Un comprobante en Soles (PEN) no se puede usar en esta solicitud.";
    expect(screen.getByText(mismatch)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /moneda/i })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /guardar corrección/i })).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: /moneda/i }));
    await user.click(await screen.findByRole("option", { name: "Dólares (USD)" }));
    expect(screen.queryByText(mismatch)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /guardar corrección/i })).toBeEnabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  // The reading keeps the request currency on the receipt, so without this the form shows USD and an empty total
  // for a receipt the OCR read as S/ 7.00, and typing 7 would book USD 7.00.
  it.each([
    [{ currency: { value: "PEN", confidence: 0.75 }, amount: { value: 7, confidence: 0.85 } }, true],
    [{ currency: { value: "USD", confidence: 0.75 }, amount: { value: 6, confidence: 0.85 } }, false],
    [null, false],
  ])("warns when the reading detected another currency than the request: %j", async (fields, warns) => {
    const review = makeReceiptReview();
    review.receipt.currency = REQUEST_CURRENCY.USD;
    review.latest_extraction = fields ? { id: "ext-1", provider: "tesseract", status: "REQUIRES_REVIEW", confidence: 0.8, error_message: null,
      extracted_fields: fields, created_at: "2026-12-11T12:00:00.000Z", updated_at: "2026-12-11T12:00:00.000Z" } : null;
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review]
      : [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT, original_filename: "boleta.png" })]);
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, currency: REQUEST_CURRENCY.USD })} />);
    await user.click(await screen.findByRole("button", { name: /revisar datos/i }));
    const dialog = await screen.findByRole("dialog", { name: "Revisar datos del comprobante" });
    const text = "La lectura detectó un comprobante en Soles (PEN) por S/ 7.00, pero esta solicitud está en Dólares (USD). Si el comprobante está en Soles (PEN), no lo confirmes: elimínalo, porque no se puede usar en esta solicitud.";
    if (warns) {
      const warning = within(dialog).getByText(/La lectura detectó un comprobante en/);
      expect(warning).toHaveAttribute("role", "alert");
      expect(warning).toHaveTextContent(text);
    }
    else expect(within(dialog).queryByText(/La lectura detectó un comprobante en/)).not.toBeInTheDocument();
  });

  it.each(["missing", "refreshing", "error", "other-request", "linked"])("distingue confirmación fiscal de inclusión en REXAN: %s", async (state) => {
    const review = makeReceiptReview();
    review.receipt.confirmed_at = "2026-05-01T11:00:00.000Z";
    review.receipt.confirmed_by_id = "user-1";
    review.receipt.request_allocation_id = "alloc-1";
    const document = makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE });
    const resource = makeTagReportResource();
    if (state === "refreshing") resource.isRefreshing = true;
    if (state === "error") resource.error = new Error("No se pudo leer el informe");
    if (state === "other-request") resource.report = { ...resource.report!, request_id: "other-request" };
    if (state === "linked") resource.report = { ...resource.report!, rows: [{
      id: "row-1", report_id: "report-1", request_id: "req-1", request_allocation_id: "alloc-1",
      request_document_id: "doc-1", request_receipt_id: "receipt-1", row_type: "OCR_RECEIPT",
      purchase_date: "2026-05-01", provider_name: "Proveedor de prueba", receipt_number: "F001-123",
      detail: "Gasto de prueba", amount: 27, currency: "PEN", review_status: "SUBMIT_READY",
      source_snapshot: null, request_ocr_extraction_id: null,
      created_at: "2026-05-01T11:00:00.000Z", updated_at: "2026-05-01T11:00:00.000Z",
    }] };
    vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/receipts") ? [review] : [document]);
    const props = { request: makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] }), reportResource: resource };
    const { rerender } = render(<RequestDocumentsCard {...props} />);
    const expected = state === "missing" ? "Datos confirmados · falta incluir en el informe"
      : state === "linked" ? "Datos confirmados" : "Datos confirmados · verificando informe";
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.queryByText("Comprobante registrado")).not.toBeInTheDocument();
    // El recurso del padre cambia sin remontar ni simular escrituras financieras.
    rerender(<RequestDocumentsCard {...props} reportResource={makeTagReportResource()} />);
    expect(await screen.findByText("Datos confirmados · falta incluir en el informe")).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each(
    [REQUEST_TYPE.ADVANCE_SETTLEMENT, REQUEST_TYPE.ADVANCE, REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_TYPE.REIMBURSEMENT]
      .flatMap(requestType => [true, false].flatMap(confirmed =>
        ["missing", "loading", "refreshing", "error", "other-request", "linked"].map(state => ({ requestType, confirmed, state })))),
  )("limita instrucciones del informe a REXAN: $requestType confirmado=$confirmed informe=$state", async ({ requestType, confirmed, state }) => {
    const review = makeReceiptReview();
    review.receipt.confirmed_at = confirmed ? "2026-05-01T11:00:00.000Z" : null;
    review.receipt.confirmed_by_id = confirmed ? "user-1" : null;
    review.receipt.request_allocation_id = "alloc-1";
    const document = makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE, scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST });
    const resource = makeTagReportResource();
    if (state === "loading") resource.isLoading = true;
    if (state === "refreshing") resource.isRefreshing = true;
    if (state === "error") resource.error = new Error("No se pudo leer el informe");
    if (state === "other-request") resource.report = { ...resource.report!, request_id: "other-request" };
    if (state === "linked") resource.report = { ...resource.report!, rows: [{
      id: "row-1", report_id: "report-1", request_id: "req-1", request_allocation_id: "alloc-1",
      request_document_id: "doc-1", request_receipt_id: "receipt-1", row_type: "OCR_RECEIPT",
      purchase_date: "2026-05-01", provider_name: "Proveedor de prueba", receipt_number: "F001-123",
      detail: "Gasto de prueba", amount: 27, currency: "PEN", review_status: "SUBMIT_READY",
      source_snapshot: null, request_ocr_extraction_id: null,
      created_at: "2026-05-01T11:00:00.000Z", updated_at: "2026-05-01T11:00:00.000Z",
    }] };
    vi.mocked(api.get).mockImplementation(async path => path.endsWith("/receipts") ? [review] : [document]);
    render(<RequestDocumentsCard request={makeRequest({ request_type: requestType, allocations: [makeAllocation()] })}
      documents={[document]} reportResource={resource} />);

    await screen.findByText(/Proveedor SAC · F001-123 · PEN 150.5/);
    const isRexan = requestType === REQUEST_TYPE.ADVANCE_SETTLEMENT;
    if (confirmed) {
      const expected = !isRexan || state === "linked" ? "Datos confirmados"
        : state === "missing" ? "Datos confirmados · falta incluir en el informe"
          : "Datos confirmados · verificando informe";
      expect(screen.getByText(expected)).toBeInTheDocument();
    } else {
      expect(screen.getByText("Pendiente de confirmación")).toBeInTheDocument();
      expect(screen.getByText(isRexan
        ? /Confirma los datos para usar este comprobante en el Informe de rendición/
        : /Confirma los datos de este comprobante/)).toBeInTheDocument();
    }
    if (!isRexan) {
      expect(screen.queryByText(/falta incluir en el informe|verificando informe|Confirma los datos para usar este comprobante en el Informe de rendición/)).not.toBeInTheDocument();
      expect(screen.queryByText(/No incluye el comprobante en el informe|POA asignada.*informe/)).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: /POA de/ })).not.toBeInTheDocument();
    } else if (state === "missing") {
      expect(screen.getByText("Asigna la POA y luego confirma los datos del comprobante. Si cambias la POA después de confirmar, tendrás que confirmar de nuevo. Esto no lo agrega al informe.")).toBeInTheDocument();
      expect(screen.queryByText(/Asigna la POA antes de revisar y confirmar/)).not.toBeInTheDocument();
    }
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it("confirma datos detectados del comprobante y no muestra reintento de lectura", async () => {
    let currentReview = makeReceiptReview();
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/receipts") return [currentReview];
      return [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          original_filename: "Factura.pdf",
        }),
      ];
    });
    vi.mocked(api.post).mockImplementation(async () => {
      currentReview = makeReceiptReview({
        receipt: {
          ...makeReceiptReview().receipt,
          confirmed_by_id: "user-1",
          confirmed_at: "2026-05-01T11:00:00.000Z",
        },
      });
      return currentReview;
    });

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
        })}
        reportResource={makeTagReportResource()}
      />,
    );

    expect(await screen.findByText("Factura.pdf")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /reintentar lectura/i }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /confirmar datos/i }));

    expect(
      await screen.findByRole("dialog", {
        name: /confirmar datos del comprobante/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /esta confirmación es necesaria para que el comprobante pueda agregarse al informe de rendición/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /después de confirmar, podrás seleccionar la línea poa/i,
      ),
    ).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: /confirmar para informe/i }),
    );

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        "/requests/req-1/receipts/receipt-1/confirm",
      );
    });
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith("/requests/req-1/receipts", { signal: expect.any(AbortSignal) });
      expect(api.get).toHaveBeenCalledWith("/requests/req-1/documents", { signal: expect.any(AbortSignal) });
    });
    expect(await screen.findByText("Datos confirmados · falta incluir en el informe")).toBeInTheDocument();
    expect(screen.queryByText("Comprobante registrado")).not.toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it.each([
    [REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_DOCUMENT_CATEGORY.INVOICE, REQUEST_RECEIPT_TYPE.INVOICE, "Confirmar Factura"],
    [REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT, REQUEST_RECEIPT_TYPE.SALES_RECEIPT, "Confirmar Boleta"],
    [REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_DOCUMENT_CATEGORY.INVOICE, REQUEST_RECEIPT_TYPE.SALES_RECEIPT, "Confirmar Factura"],
    [REQUEST_TYPE.REIMBURSEMENT, REQUEST_DOCUMENT_CATEGORY.RECEIPT, REQUEST_RECEIPT_TYPE.SALES_RECEIPT, "Confirmar comprobante"],
    [REQUEST_TYPE.REIMBURSEMENT, REQUEST_DOCUMENT_CATEGORY.RECEIPT, "UNKNOWN", "Confirmar comprobante"],
  ])("uses persisted category for %s %s and receipt type %s for %s, retaining confirmation API", async (requestType, category, receiptType, label) => {
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts"
      ? [makeReceiptReview({ receipt: { ...makeReceiptReview().receipt, receipt_type: receiptType } })]
      : []);
    vi.mocked(api.post).mockResolvedValue(makeReceiptReview());
    render(<RequestDocumentsCard request={makeRequest({ request_type: requestType })}
      documents={[makeDocument({ document_category: category })]} />);
    if (receiptType === "UNKNOWN" || (category === REQUEST_DOCUMENT_CATEGORY.INVOICE && receiptType !== REQUEST_RECEIPT_TYPE.INVOICE)) {
      await screen.findByText(/Proveedor SAC · F001-123 · PEN 150.5/);
      expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
      expect(api.post).not.toHaveBeenCalled();
      return;
    }
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar datos" }));
    const dialog = screen.getByRole("dialog", { name: "Confirmar datos del comprobante" });
    expect(within(dialog).getByRole("button", { name: label })).toBeEnabled();
    expect(dialog).not.toHaveTextContent("Informe de rendición");
    await userEvent.click(within(dialog).getByRole("button", { name: label }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/requests/req-1/receipts/receipt-1/confirm"));
  });

  it("keeps the REXAN report confirmation copy and makes the populated OCR panel flexible", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [makeReceiptReview()] : []);
    const { container } = render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} />);
    const summary = await screen.findByText(/Proveedor SAC · F001-123 · PEN 150.5/);
    expect(summary.closest('[role="status"]')).toHaveClass("w-full");
    expect(container.querySelector('[role="status"]')).toHaveTextContent("RUC: 20123456789");
    await userEvent.click(screen.getByRole("button", { name: "Confirmar datos" }));
    expect(screen.getByRole("button", { name: "Confirmar para informe" })).toBeInTheDocument();
  });

  it("keeps loading OCR status compact and never offers OCR review for supplier RHE/CASH", async () => {
    const { rerender } = render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    expect(screen.getByText("Procesando comprobante").closest('[role="status"]')).toHaveClass("w-full");
    rerender(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT })]} />);
    expect(screen.queryByText("Procesando comprobante")).not.toBeInTheDocument();
    rerender(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT })]} />);
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
  });

  it.each([
    ["UNRECOGNIZED_DOCUMENT", REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW, "No se pudo identificar un comprobante"],
    ["INCOMPLETE_EXTRACTION", REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW, "Datos incompletos · requiere revisión"],
    ["FISCAL_MATCH", REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW, "Comprobante duplicado por revisar"],
    [undefined, REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW, "Requiere revisión"],
    ["UNRECOGNIZED_DOCUMENT", REQUEST_RECEIPT_OCR_STATUS.PROCESSING, "Procesando comprobante"],
    ["FISCAL_MATCH", REQUEST_RECEIPT_OCR_STATUS.FAILED, "Requiere revisión"],
  ] as const)("uses authoritative cause %s with OCR %s even with no visible candidates", async (reason, status, label) => {
    const review = makeReceiptReview();
    review.receipt.duplicate_status = REQUEST_RECEIPT_DUPLICATE_STATUS.POSSIBLE_DUPLICATE;
    review.receipt.ocr_status = status;
    Object.assign(review, { duplicate_classification_reason: reason });
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText(label)).toHaveClass(label === "Comprobante duplicado por revisar" ? "bg-destructive" : status === REQUEST_RECEIPT_OCR_STATUS.PROCESSING ? "text-foreground" : "bg-secondary");
    if (label !== "Comprobante duplicado por revisar") expect(screen.queryByText("Comprobante duplicado por revisar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Abrir candidato" })).not.toBeInTheDocument();
  });

  it.each([
    [REQUEST_RECEIPT_OCR_STATUS.SUCCESS, REQUEST_RECEIPT_OCR_STATUS.PENDING],
    [REQUEST_RECEIPT_OCR_STATUS.SUCCESS, REQUEST_RECEIPT_OCR_STATUS.PROCESSING],
    [REQUEST_RECEIPT_OCR_STATUS.PENDING, REQUEST_RECEIPT_OCR_STATUS.SUCCESS],
    [REQUEST_RECEIPT_OCR_STATUS.PROCESSING, REQUEST_RECEIPT_OCR_STATUS.SUCCESS],
  ] as const)("gives pending precedence to receipt %s or current latest extraction %s", async (receiptStatus, extractionStatus) => {
    const review = makeReceiptReview();
    review.receipt.ocr_status = receiptStatus;
    review.receipt.confirmed_at = "2026-05-01T10:00:00.000Z";
    review.receipt.duplicate_status = REQUEST_RECEIPT_DUPLICATE_STATUS.POSSIBLE_DUPLICATE;
    review.duplicate_classification_reason = "FISCAL_MATCH";
    review.latest_extraction!.status = extractionStatus;
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/requests/req-1/receipts", { signal: expect.any(AbortSignal) }));
    await screen.findByText(/Proveedor SAC · F001-123 · PEN 150.5/);
    expect(screen.getByText("Procesando comprobante")).toHaveClass("text-foreground");
    expect(screen.getByText("Procesando comprobante")).not.toHaveClass("bg-destructive", "bg-secondary");
    expect(screen.queryByText("Comprobante registrado")).not.toBeInTheDocument();
    expect(screen.queryByText("Comprobante duplicado por revisar")).not.toBeInTheDocument();
  });

  it("keeps a successful latest extraction unblocked by old processing or failed history", async () => {
    const review = makeReceiptReview();
    Object.assign(review, { extractions: [
      { ...review.latest_extraction, id: "old-processing", status: REQUEST_RECEIPT_OCR_STATUS.PROCESSING },
      { ...review.latest_extraction, id: "old-failed", status: REQUEST_RECEIPT_OCR_STATUS.FAILED },
    ] });
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    expect(await screen.findByText("Pendiente de confirmación")).toHaveClass("bg-primary");
    expect(screen.queryByText("Procesando comprobante")).not.toBeInTheDocument();
    expect(screen.queryByText("Requiere revisión")).not.toBeInTheDocument();
  });

  it("keeps authoritative labels bound to each document even with reversed receipt order", async () => {
    const unidentified = makeReceiptReview();
    unidentified.receipt.duplicate_status = REQUEST_RECEIPT_DUPLICATE_STATUS.POSSIBLE_DUPLICATE;
    unidentified.receipt.ocr_status = REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW;
    unidentified.duplicate_classification_reason = "UNRECOGNIZED_DOCUMENT";
    const matched = makeReceiptReview({ receipt: { ...unidentified.receipt, id: "receipt-2", document_id: "doc-2" }, duplicate_classification_reason: "FISCAL_MATCH" });
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [matched, unidentified] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ original_filename: "Unidentified.pdf", document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE }),
        makeDocument({ id: "doc-2", original_filename: "Matched.pdf", document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    const label = await screen.findByText("No se pudo identificar un comprobante");
    expect(label.closest(".rounded-md.border.p-3")).toHaveTextContent("Unidentified.pdf");
    expect(label.closest(".rounded-md.border.p-3")).not.toHaveTextContent("Matched.pdf");
    const duplicate = screen.getByText("Comprobante duplicado por revisar");
    expect(duplicate.closest(".rounded-md.border.p-3")).toHaveTextContent("Matched.pdf");
    expect(duplicate.closest(".rounded-md.border.p-3")).not.toHaveTextContent("Unidentified.pdf");
    expect(api.get).toHaveBeenCalledWith("/requests/req-1/receipts", { signal: expect.any(AbortSignal) });
  });

  it.each([
    [REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED, true, "Duplicado confirmado · no financiero", "bg-destructive"],
    [REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED, true, "No es duplicado · pendiente de nueva confirmación", "bg-secondary"],
    [REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED, false, "Decisión de duplicado no vigente", "bg-destructive"],
  ] as const)("preserves explicit %s precedence with server freshness %s over pending extraction", async (duplicateStatus, fresh, label, variantClass) => {
    const review = makeReceiptReview();
    review.receipt.duplicate_status = duplicateStatus;
    review.duplicate_classification_reason = "UNRECOGNIZED_DOCUMENT";
    review.latest_extraction!.status = REQUEST_RECEIPT_OCR_STATUS.PROCESSING;
    review.duplicate_resolution = { action: "NOT_DUPLICATE", reason: "Reviewed", actor_id: "giof", actor_role: "GIOF_GESTOR", decided_at: "2026-10-01", fresh };
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    expect(await screen.findByText(label)).toHaveClass(variantClass);
    expect(screen.queryByText("Procesando comprobante")).not.toBeInTheDocument();
    expect(screen.queryByText("No se pudo identificar un comprobante")).not.toBeInTheDocument();
  });

  it("names who decided a duplicate by role, never by internal role code or user id", async () => {
    const review = makeReceiptReview();
    review.receipt.duplicate_status = REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED;
    review.duplicate_resolution = { action: "DUPLICATE_CONFIRMED", reason: "Mismo comprobante que otra solicitud", actor_id: "3f2a9c1e-8b7d-4e6f-9a0b-1c2d3e4f5a6b", actor_role: "GIOF_GESTOR", decided_at: "2026-10-01", fresh: true };
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })]} />);
    expect(await screen.findByText("Revisado por: GIOF Gestor")).toBeInTheDocument();
    expect(screen.queryByText(/3f2a9c1e-8b7d|GIOF_GESTOR/)).not.toBeInTheDocument();
  });

  it("reviews a supplier boleta through the existing PATCH without removing duplicate warnings", async () => {
    const duplicate = makeReceiptReview();
    duplicate.receipt.receipt_type = REQUEST_RECEIPT_TYPE.SALES_RECEIPT;
    duplicate.duplicate_candidates = [{
      receipt_id: "other-receipt", request_id: "other-request", document_id: null,
      issuer_document_number: "20123456789", series: "B001", number: "123",
      issue_date: "2026-05-01", amount: 150.5,
    }];
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [duplicate] : []);
    vi.mocked(api.patch).mockResolvedValue(duplicate);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT })]} />);
    expect(await screen.findByText(/Ya existe un comprobante con la misma serie/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Revisar datos del comprobante" }));
    await userEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
      "/requests/req-1/receipts/receipt-1", expect.objectContaining({ series: "F001", currency: "PEN" }),
    ));
    expect(api.post).not.toHaveBeenCalled();
  });

  describe("aviso de fecha del comprobante fuera de la ventana del anticipo", () => {
    const afterDeadline = "La fecha de emisión (12/01/2027) es posterior al plazo de rendición (31/12/2026). GIOF revisará si corresponde.";
    function renderSettlement(review: RequestReceiptReview) {
      vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [review] : []);
      return render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, allocations: [makeAllocation()] })}
        documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT })]} reportResource={makeTagReportResource()} />);
    }

    it("muestra el aviso en la tarjeta y en la revisión sin bloquear el guardado", async () => {
      const review = makeReceiptReview({ date_window_warning: { kind: "AFTER_DEADLINE", issue_date: "2027-01-12", bound_date: "2026-12-31", window_days: 0 } });
      review.receipt.issue_date = "2027-01-12";
      vi.mocked(api.patch).mockResolvedValue(review);
      renderSettlement(review);
      expect(await screen.findByText(afterDeadline)).toBeInTheDocument();
      expect(screen.getByText("Fecha fuera de ventana")).not.toHaveClass("bg-destructive");
      await userEvent.click(screen.getByRole("button", { name: "Revisar datos del comprobante" }));
      const dialog = screen.getByRole("dialog", { name: "Revisar datos del comprobante" });
      expect(within(dialog).getByText(afterDeadline)).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Fecha del comprobante")).toHaveValue("2027-01-12");
      await userEvent.click(within(dialog).getByRole("button", { name: "Guardar corrección" }));
      await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
        "/requests/req-1/receipts/receipt-1", expect.objectContaining({ issue_date: "2027-01-12" }),
      ));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Datos del comprobante actualizados"));
    });

    it("muestra a GIOF el aviso de un comprobante anterior a la ventana del pago", async () => {
      useAuthStore.setState({ user: { id: "giof-1", firstName: "Gina", lastName: "Gestora", email: "gina@example.com",
        documentNumber: "87654321", onboardingCompleted: true, authSource: "LOCAL", role: { code: ROLE_CODE.GIOF_GESTOR, name: "GIOF Gestor" } } });
      const review = makeReceiptReview({ date_window_warning: { kind: "BEFORE_PAYMENT_WINDOW", issue_date: "2026-10-01", bound_date: "2026-11-15", window_days: 15 } });
      renderSettlement(review);
      expect(await screen.findByText("La fecha de emisión (01/10/2026) es anterior en más de 15 días al pago del anticipo (15/11/2026). GIOF revisará si corresponde.")).toBeInTheDocument();
      expect(screen.getByText("Fecha fuera de ventana")).toBeInTheDocument();
    });

    it("no muestra aviso cuando el comprobante está dentro de la ventana", async () => {
      renderSettlement(makeReceiptReview({ date_window_warning: null }));
      expect(await screen.findByText("Fecha: 2026-05-01")).toBeInTheDocument();
      expect(screen.queryByText("Fecha fuera de ventana")).not.toBeInTheDocument();
    });
  });

  it("uses a neutral supplier label when the persisted normalized category is unknown", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => path === "/requests/req-1/receipts" ? [makeReceiptReview()] : []);
    render(<RequestDocumentsCard request={makeRequest({ request_type: REQUEST_TYPE.SUPPLIER_PAYMENT })}
      documents={[makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
        document_category_normalized: "LEGACY_UNKNOWN" as RequestDocument["document_category_normalized"] })]} />);
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar datos" }));
    expect(screen.getByRole("button", { name: "Confirmar comprobante" })).toBeInTheDocument();
  });

  it("mantiene el diálogo y enfoca el error cuando la confirmación del comprobante queda bloqueada", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/receipts") return [makeReceiptReview()];
      return [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          original_filename: "Factura.pdf",
        }),
      ];
    });
    vi.mocked(api.post).mockRejectedValue(
      makeUploadError(
        409,
        "Completa los datos del comprobante antes de confirmar.",
      ),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
        })}
      />,
    );

    expect(await screen.findByText("Factura.pdf")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /confirmar datos/i }));
    await user.click(
      await screen.findByRole("button", { name: /confirmar para informe/i }),
    );

    const blocker = await screen.findByText(
      /Completa los datos del comprobante antes de confirmar.*La confirmación sigue abierta/i,
    );
    expect(blocker).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /confirmar datos del comprobante/i }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        /Completa los datos del comprobante/i,
      ),
    );
  });

  it("muestra el PxQ requerido y permite adjuntarlo desde su botón directo", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({ id: "doc-2", original_filename: "pxq.xlsx" }),
    );

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    expect(await screen.findByText("PXQ")).toBeInTheDocument();
    expect(screen.getByText("Pendiente")).toBeInTheDocument();

    const file = new File(["contenido"], "pxq.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(screen.getByLabelText(/seleccionar pxq/i), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    const formData = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(formData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.PXQ,
    );
  });

  it("no usa PxQ pendiente como categoría inicial del cargador de otros documentos", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({ id: "doc-2", original_filename: "sustento.pdf" }),
    );

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.ADVANCE })}
      />,
    );

    expect(await screen.findByText("PXQ")).toBeInTheDocument();
    expect(
      screen.getByText(/puedes seleccionar hasta 20 archivos/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/archivo/i)).toHaveAttribute(
      "accept",
      expect.stringContaining(".pdf"),
    );
    expect(screen.getByLabelText(/archivo/i)).not.toHaveAttribute(
      "accept",
      expect.stringContaining(".xlsx"),
    );

    const file = new File(["contenido"], "sustento.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    const formData = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(formData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
    );
  });

  it("sube directamente el comprobante de reembolso desde el checklist requerido", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockResolvedValue(
      makeDocument({ id: "doc-2", original_filename: "comprobante.pdf" }),
    );

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
      />,
    );

    const file = new File(["contenido"], "comprobante.pdf", {
      type: "application/pdf",
    });
    const checklistInput = await screen.findByLabelText(
      /seleccionar factura$/i,
    );
    expect(checklistInput).toHaveAttribute(
      "accept",
      expect.stringContaining(".pdf"),
    );
    fireEvent.change(checklistInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(api.postForm).toHaveBeenCalledWith(
        "/requests/req-1/documents",
        expect.any(FormData),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
          }),
        }),
      );
    });
    const formData = vi.mocked(api.postForm).mock.calls[0][1] as FormData;
    expect(formData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.INVOICE,
    );
  });

  it("muestra Subiendo solo en la fila requerida que está cargando", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const deferredUpload = createDeferred<RequestDocument>();
    vi.mocked(api.postForm).mockReturnValue(deferredUpload.promise);

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
      />,
    );

    const file = new File(["contenido"], "comprobante.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(
      await screen.findByLabelText(/seleccionar factura$/i),
      { target: { files: [file] } },
    );

    expect(
      await screen.findByRole("button", { name: /^subiendo/i }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeDisabled();
    expect(screen.getAllByRole("button", { name: /^subiendo/i })).toHaveLength(
      1,
    );

    await act(async () => {
      deferredUpload.resolve(
        makeDocument({
          id: "doc-2",
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
        }),
      );
      await deferredUpload.promise;
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
           name: /^adjuntar factura$/i,
        }),
      ).toBeEnabled(),
    );
  });

  it("muestra Subiendo solo en el cargador genérico cuando se adjunta otro documento", async () => {
    vi.mocked(api.get).mockResolvedValue([]);
    const deferredUpload = createDeferred<RequestDocument>();
    vi.mocked(api.postForm).mockReturnValue(deferredUpload.promise);

    const user = userEvent.setup();
    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
      />,
    );

    expect(
      await screen.findByText("Comprobante real vinculado"),
    ).toBeInTheDocument();

    const file = new File(["contenido"], "sustento.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));

    expect(
      await screen.findByRole("button", { name: /^adjuntando/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", {
         name: /^adjuntar factura$/i,
      }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: /subiendo.*comprobante/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /^adjuntando/i }),
    ).toHaveLength(1);

    await act(async () => {
      deferredUpload.resolve(
        makeDocument({
          id: "doc-2",
          document_category: REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
        }),
      );
      await deferredUpload.promise;
    });
    expect(
      await screen.findByText("1 documento adjuntado correctamente."),
    ).toBeInTheDocument();
  });

  it("mantiene el botón de checklist solo para documentos requeridos pendientes", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => {
      if (path === "/requests/req-1/receipts") return [];
      return [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
          original_filename: "Comprobante.pdf",
        }),
      ];
    });

    render(
      <RequestDocumentsCard
        request={makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT })}
      />,
    );

    expect(
      await screen.findByText("Comprobante real vinculado"),
    ).toBeInTheDocument();
    expect(
       screen.getByLabelText(/seleccionar factura$/i),
    ).toHaveAttribute("accept", expect.stringContaining(".pdf"));
  });

  it("aclara que el cargador genérico acepta hasta 20 archivos por tanda", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(<RequestDocumentsCard request={makeRequest()} />);

     expect(await screen.findByRole("heading", { name: "Otros documentos" })).toBeInTheDocument();
    expect(
      screen.getByText(/puedes seleccionar hasta 20 archivos/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/máximo 20 archivos por tanda/i),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/archivo/i)).toHaveAttribute("multiple");
  });

  it("muestra nombres UTF-8 cuando llegan con mojibake latin1", async () => {
    vi.mocked(api.get).mockResolvedValue([
      makeDocument({ original_filename: "PlanificaciÃ³n aÃ±o.xlsx" }),
    ]);

    render(<RequestDocumentsCard request={makeRequest()} />);

    expect(
      await screen.findByText("Planificación año.xlsx"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("PlanificaciÃ³n aÃ±o.xlsx"),
    ).not.toBeInTheDocument();
  });

  it("muestra mensajes faltantes de la validación final", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(
      <RequestDocumentsCard
        request={makeRequest()}
        backendMissingMessages={["Falta adjuntar Excel PxQ."]}
      />,
    );

    expect(
      await screen.findByText("Documentos requeridos pendientes"),
    ).toBeInTheDocument();
    expect(screen.getByText("Falta adjuntar Excel PxQ.")).toBeInTheDocument();
  });

  it("bloquea archivo inválido antes de llamar al backend", async () => {
    vi.mocked(api.get).mockResolvedValue([]);

    render(<RequestDocumentsCard request={makeRequest()} />);

    const file = new File(["texto"], "nota.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText(/archivo/i), {
      target: { files: [file] },
    });

    expect(
      await screen.findByText(/formato no permitido/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^adjuntar$/i })).toBeDisabled();
    expect(api.postForm).not.toHaveBeenCalled();
  });

  it("oculta acciones de carga y eliminación para solicitudes no editables", async () => {
    vi.mocked(api.get).mockResolvedValue([makeDocument()]);

    render(
      <RequestDocumentsCard
        request={makeRequest({ status: REQUEST_STATUS.SUBMITTED })}
      />,
    );

    expect(await screen.findByText("Sustento.pdf")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /adjuntar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /eliminar/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/borrador u observación/i)).toBeInTheDocument();
  });

  it("mantiene el detalle de un borrador en solo lectura cuando readOnly está activo", async () => {
    vi.mocked(api.get).mockResolvedValue([makeDocument()]);

    render(<RequestDocumentsCard request={makeRequest()} readOnly />);

    expect(await screen.findByText("Sustento.pdf")).toBeInTheDocument();
    expect(
      screen.getByText(/esta vista no permite adjuntar ni eliminar archivos/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /los documentos se gestionan desde el flujo de edición del borrador/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /adjuntar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /eliminar/i }),
    ).not.toBeInTheDocument();
  });

  it("omite el cargador opcional cuando hideOptionalUploader está activo", async () => {
    vi.mocked(api.get).mockResolvedValue([makeDocument()]);

    render(
      <RequestDocumentsCard
        request={makeRequest()}
        readOnly
        hideOptionalUploader
      />,
    );

    expect(await screen.findByText("Sustento.pdf")).toBeInTheDocument();
    expect(screen.queryByText("Otros documentos")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        /los documentos se gestionan desde el flujo de edición del borrador/i,
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /adjuntar/i }),
    ).not.toBeInTheDocument();
  });
});
