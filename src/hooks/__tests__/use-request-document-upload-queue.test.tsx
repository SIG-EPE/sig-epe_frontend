import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRequestDocumentUploadQueue } from "@/hooks/use-request-document-upload-queue";
import { ApiRequestError } from "@/lib/api-client";
import {
  REQUEST_DOCUMENT_UPLOAD_BATCH_STATE,
  REQUEST_DOCUMENT_UPLOAD_FILE_STATE,
} from "@/lib/request-document-upload-queue";
import {
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_TYPE,
  SUPPLIER_DOCUMENT_PROJECTION_REASON,
  SUPPLIER_DOCUMENT_PROJECTION_STATE,
  type RequestDocument,
  type RequestDocumentCategory,
  type RequestDocumentUploadResponse,
  type UploadRequestDocumentInput,
} from "@/types/requests";

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/hooks/use-requests", () => ({
  useUploadRequestDocument: () => ({
    uploadDocument: vi.fn(),
    isLoading: false,
    error: null,
  }),
}));

function makeFile(name: string): File {
  return new File([name], name, { type: "application/pdf" });
}

function makeDocument(
  id: string,
  overrides: Partial<RequestDocument> = {},
): RequestDocument {
  return {
    id,
    payment_request_id: "request-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    safe_filename: `${id}.pdf`,
    original_filename: `${id}.pdf`,
    mime_type: "application/pdf",
    size_bytes: 100,
    sha256_hash: `hash-${id}`,
    storage_provider: "DRIVE",
    upload_status: REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT,
    uploaded_by_id: "user-1",
    created_at: "2026-07-31T10:00:00.000Z",
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

describe("useRequestDocumentUploadQueue", () => {
  it("explica el pago requerido y no reenvía una constancia rechazada con 409", async () => {
    const uploadDocument = vi.fn().mockRejectedValue(new ApiRequestError(409, {
      statusCode: 409, code: "PAYMENT_STATE_UNRESOLVED",
      message: "A registered payment is required for payment proof uploads.",
      error: "Conflict", timestamp: "2026-05-01T10:00:00.000Z", path: "/requests/request-1/documents",
    }));
    const { result } = renderHook(() => useRequestDocumentUploadQueue({
      requestId: "request-1", requestType: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      uploadDocument, interFileDelayMs: 0,
    }));
    act(() => {
      result.current.enqueue([new File(["synthetic"], "pago.jpg", { type: "image/jpeg" })], {
        category: REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF,
      });
      result.current.start();
    });
    await waitFor(() => expect(result.current.state.batchState).toBe(REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED));
    expect(result.current.items[0]).toMatchObject({
      state: REQUEST_DOCUMENT_UPLOAD_FILE_STATE.ERROR, retryable: false,
      errorMessage: "La constancia de pago requiere un pago registrado en esta solicitud. Gestiona la constancia desde el pago correspondiente.",
    });
    act(() => { result.current.retryFailed(); result.current.retry(result.current.items[0].id); result.current.start(); });
    expect(uploadDocument).toHaveBeenCalledTimes(1);
  });
  it("preserves queued Factura snapshots after selecting Boleta and transports each original file with its own category", async () => {
    const uploadDocument = vi.fn(async (_id: string, input: UploadRequestDocumentInput) =>
      makeDocument(input.file.name, {
        document_category: input.document_category,
        original_filename: input.file.name,
      }),
    );
    const invoices = [makeFile("factura-uno.pdf"), makeFile("factura-dos.pdf")];
    const salesReceipts = [makeFile("boleta-uno.pdf"), makeFile("boleta-dos.pdf")];
    const { result } = renderHook(() => {
      const [category, selectCategory] = useState<RequestDocumentCategory>(REQUEST_DOCUMENT_CATEGORY.INVOICE);
      const queue = useRequestDocumentUploadQueue({
        requestId: "request-1", uploadDocument, interFileDelayMs: 0,
      });
      return {
        category, selectCategory, queue,
        enqueueSelected: (files: File[]) => queue.enqueue(files, { category }),
      };
    });

    act(() => result.current.enqueueSelected(invoices));
    const invoiceIds = result.current.queue.items.map((item) => item.id);
    act(() => result.current.selectCategory(REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT));
    expect(result.current.category).toBe(REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT);
    act(() => result.current.enqueueSelected(salesReceipts));

    expect(result.current.queue.items.map((item) => item.documentCategory)).toEqual([
      REQUEST_DOCUMENT_CATEGORY.INVOICE, REQUEST_DOCUMENT_CATEGORY.INVOICE,
      REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT, REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
    ]);
    expect(result.current.queue.items.slice(0, 2).map((item) => item.id)).toEqual(invoiceIds);
    expect(result.current.queue.items.map((item) => item.file.name)).toEqual([
      "factura-uno.pdf", "factura-dos.pdf", "boleta-uno.pdf", "boleta-dos.pdf",
    ]);
    expect(uploadDocument).not.toHaveBeenCalled();

    act(() => result.current.queue.start());
    await waitFor(() => expect(result.current.queue.state.batchState).toBe(REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED));
    expect(uploadDocument).toHaveBeenCalledTimes(4);
    expect(uploadDocument.mock.calls.map(([id, input]) => [id, input.document_category, input.file.name])).toEqual([
      ["request-1", REQUEST_DOCUMENT_CATEGORY.INVOICE, "factura-uno.pdf"],
      ["request-1", REQUEST_DOCUMENT_CATEGORY.INVOICE, "factura-dos.pdf"],
      ["request-1", REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT, "boleta-uno.pdf"],
      ["request-1", REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT, "boleta-dos.pdf"],
    ]);
    for (const [index, file] of [...invoices, ...salesReceipts].entries()) {
      expect(uploadDocument.mock.calls[index][1].file).toBe(file);
    }
    expect(result.current.queue.summary.saved).toBe(4);
  });

  it("never sends display_name for a non-OTHER file even when given a title", async () => {
    const uploadDocument = vi.fn().mockResolvedValue(makeDocument("ordinary"));
    const { result } = renderHook(() => useRequestDocumentUploadQueue({ requestId: "request-1", uploadDocument, interFileDelayMs: 0 }));
    act(() => {
      result.current.enqueue([makeFile("ordinary.pdf")], { category: REQUEST_DOCUMENT_CATEGORY.EVIDENCE, fileTitles: ["Should not travel"] });
      result.current.start();
    });
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(1));
    expect(uploadDocument.mock.calls[0][1].display_name).toBeUndefined();
  });
  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT, REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_TYPE.ADVANCE_SETTLEMENT])("sends independent OTHER titles and blank fallback for %s", async (requestType) => {
    const uploadDocument = vi.fn().mockImplementation(async (_id, input) => makeDocument(input.file.name, { document_category: REQUEST_DOCUMENT_CATEGORY.OTHER }));
    const { result } = renderHook(() => useRequestDocumentUploadQueue({ requestId: "request-1", requestType, uploadDocument, interFileDelayMs: 0 }));
    act(() => { result.current.enqueue([makeFile("uno.pdf"), makeFile("dos.pdf"), makeFile("tres.pdf")], { category: REQUEST_DOCUMENT_CATEGORY.OTHER, fileTitles: ["Primero", "   ", "Tercero"] }); result.current.start(); });
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(3));
    expect(uploadDocument.mock.calls.map((call) => call[1].display_name)).toEqual(["Primero", undefined, "Tercero"]);
    expect(new Set(uploadDocument.mock.calls.map((call) => call[1].idempotency_key)).size).toBe(3);
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("conserva el commit si falla la reconciliación, termina sin éxito falso y no reenvía al reintentar", async () => {
    const uploadDocument = vi.fn().mockResolvedValue(makeDocument("committed"));
    const refreshDocuments = vi.fn().mockRejectedValue(new Error("lectura caída"));
    const refreshReceipts = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useRequestDocumentUploadQueue({
      requestId: "request-1", uploadDocument, refreshDocuments, refreshReceipts, interFileDelayMs: 0,
    }));
    act(() => {
      result.current.enqueue([makeFile("guardado.pdf")], { category: REQUEST_DOCUMENT_CATEGORY.EVIDENCE });
      result.current.start();
    });
    await waitFor(() => expect(result.current.state.batchState).toBe(REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED));
    expect(result.current.items[0]).toMatchObject({ state: REQUEST_DOCUMENT_UPLOAD_FILE_STATE.SAVED, persistedDocumentId: "committed", retryable: false });
    expect(result.current.summary.saved).toBe(1);
    expect(result.current.isRunning).toBe(false);
    expect(refreshDocuments).toHaveBeenCalledTimes(1);
    expect(refreshReceipts).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("Los documentos guardados no se volverán a enviar"));
    act(() => { result.current.retryFailed(); result.current.retry(result.current.items[0].id); result.current.start(); });
    expect(uploadDocument).toHaveBeenCalledTimes(1);
    expect(refreshDocuments).toHaveBeenCalledTimes(1);
  });

  it("ejecuta una sola secuencia, refresca recursos y conserva progreso entre renders", async () => {
    const first = createDeferred<RequestDocument>();
    const second = createDeferred<RequestDocument>();
    const uploadDocument = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const refreshDocuments = vi.fn().mockResolvedValue(undefined);
    const refreshReceipts = vi.fn().mockResolvedValue(undefined);
    const { result, rerender } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        uploadDocument,
        refreshDocuments,
        refreshReceipts,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("uno.pdf"), makeFile("dos.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      });
      result.current.start();
    });

    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(1));
    expect(result.current.items[0].state).toBe(
      REQUEST_DOCUMENT_UPLOAD_FILE_STATE.UPLOADING,
    );
    rerender();
    expect(result.current.summary.total).toBe(2);

    await act(async () => first.resolve(makeDocument("document-1")));
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(2));
    await act(async () => second.resolve(makeDocument("document-2")));

    await waitFor(() =>
      expect(result.current.state.batchState).toBe(
        REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED,
      ),
    );
    expect(result.current.summary).toMatchObject({
      total: 2,
      saved: 2,
      processed: 2,
      progressPercent: 100,
    });
    expect(refreshDocuments).toHaveBeenCalledTimes(1);
    expect(refreshReceipts).toHaveBeenCalledTimes(1);
    expect(toastSuccess).toHaveBeenCalledWith(
      "2 documentos adjuntados correctamente.",
    );
    expect(uploadDocument.mock.calls[0][1].idempotency_key).toBeTruthy();
    expect(uploadDocument.mock.calls[1][1].idempotency_key).toBeTruthy();
    expect(uploadDocument.mock.calls[0][1].idempotency_key).not.toBe(
      uploadDocument.mock.calls[1][1].idempotency_key,
    );
  });

  it("upserts the queued upload and its authoritative evidence before refreshing", async () => {
    const events: string[] = [];
    const authoritativeEvidence = {
      state: SUPPLIER_DOCUMENT_PROJECTION_STATE.BLOCKED,
      eligible: false,
      primary_satisfied: false,
      reason_code:
        SUPPLIER_DOCUMENT_PROJECTION_REASON.PRIMARY_DOCUMENT_REQUIRED,
      allowed_categories: [REQUEST_DOCUMENT_CATEGORY.INVOICE],
      documents: [],
    } as const;
    const uploaded = {
      ...makeDocument("supplier-document-1", {
        document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
      }),
      supplier_document_evidence: authoritativeEvidence,
    } satisfies RequestDocumentUploadResponse;
    const uploadDocument = vi.fn().mockResolvedValue(uploaded);
    const upsertDocument = vi.fn(() => events.push("document"));
    const commitSupplierEvidence = vi.fn(() => events.push("evidence"));
    const refreshDocuments = vi.fn(() => {
      events.push("refresh-documents");
    });
    const refreshSupplierEvidence = vi.fn(() => {
      events.push("refresh-evidence");
    });
    const { result } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        uploadDocument,
        upsertDocument,
        commitSupplierEvidence,
        refreshDocuments,
        refreshSupplierEvidence,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("factura.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
      });
      result.current.start();
    });

    await waitFor(() =>
      expect(result.current.state.batchState).toBe(
        REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED,
      ),
    );
    expect(upsertDocument).toHaveBeenCalledWith(uploaded);
    expect(commitSupplierEvidence).toHaveBeenCalledWith(authoritativeEvidence);
    expect(events.slice(0, 2)).toEqual(["document", "evidence"]);
    expect(events.indexOf("evidence")).toBeLessThan(
      events.indexOf("refresh-evidence"),
    );
    expect(authoritativeEvidence.primary_satisfied).toBe(false);
  });

  it("keeps the per-item OTHER title in the queue command and retry", async () => {
    const uploadDocument = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiRequestError(503, {
          statusCode: 503,
          message: "temporal",
          error: "Service Unavailable",
          timestamp: "2026-09-23T12:00:00.000Z",
          path: "/requests/request-1/documents",
        }),
      )
      .mockResolvedValueOnce(
        makeDocument("other-1", {
          document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
        }),
      );
    const { result } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        requestType: REQUEST_TYPE.SUPPLIER_PAYMENT,
        uploadDocument,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("anexo.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.OTHER,
        displayName: "Anexo técnico único",
      });
      result.current.start();
    });
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(result.current.items[0].state).toBe(
        REQUEST_DOCUMENT_UPLOAD_FILE_STATE.ERROR,
      ),
    );
    expect(uploadDocument.mock.calls[0][1]).toMatchObject({
      document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
      request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
      display_name: "Anexo técnico único",
    });

    act(() => result.current.retry(result.current.items[0].id));
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(2));
    expect(uploadDocument.mock.calls[1][1]).toMatchObject({
      display_name: "Anexo técnico único",
      idempotency_key: uploadDocument.mock.calls[0][1].idempotency_key,
    });
  });

  it("pausa después del activo y reanuda desde el siguiente en cola", async () => {
    const first = createDeferred<RequestDocument>();
    const uploadDocument = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(makeDocument("document-2"));
    const { result } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        uploadDocument,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("uno.pdf"), makeFile("dos.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      });
      result.current.start();
    });
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(1));
    act(() => result.current.pauseAfterCurrent());
    await act(async () => first.resolve(makeDocument("document-1")));

    await waitFor(() =>
      expect(result.current.state.batchState).toBe(
        REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.PAUSED,
      ),
    );
    expect(uploadDocument).toHaveBeenCalledTimes(1);
    expect(result.current.items[1].state).toBe(
      REQUEST_DOCUMENT_UPLOAD_FILE_STATE.QUEUED,
    );

    act(() => result.current.resume());
    await waitFor(() => expect(uploadDocument).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(result.current.state.batchState).toBe(
        REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED,
      ),
    );
  });

  it("mantiene 201/FAILED como incidencia guardada y no anuncia éxito pleno ni lo reintenta", async () => {
    const uploadDocument = vi.fn().mockResolvedValue(
      makeDocument("document-local", {
        storage_provider: "LOCAL",
        upload_status: REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED,
      }),
    );
    const { result } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        uploadDocument,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("local.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      });
      result.current.start();
    });

    await waitFor(() =>
      expect(result.current.state.batchState).toBe(
        REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED,
      ),
    );
    expect(result.current.items[0]).toMatchObject({
      state: REQUEST_DOCUMENT_UPLOAD_FILE_STATE.SAVED,
      hasPersistentWarning: true,
      retryable: false,
    });
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(
      "1 documento quedó guardado con una incidencia de almacenamiento.",
    );

    act(() => result.current.retryFailed());
    expect(uploadDocument).toHaveBeenCalledTimes(1);
  });

  it("respeta Retry-After antes del siguiente archivo y permite retry global solo de fallos elegibles", async () => {
    vi.useFakeTimers();
    const rateLimitError = new ApiRequestError(
      429,
      {
        statusCode: 429,
        message: "Espera antes de reintentar",
        error: "Too Many Requests",
        timestamp: "2026-07-31T10:00:00.000Z",
        path: "/requests/request-1/documents",
      },
      new Headers({ "Retry-After": "2" }),
    );
    const uploadDocument = vi
      .fn()
      .mockRejectedValueOnce(rateLimitError)
      .mockResolvedValueOnce(makeDocument("document-2"))
      .mockResolvedValueOnce(makeDocument("document-retry"));
    const { result } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        uploadDocument,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("uno.pdf"), makeFile("dos.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      });
      result.current.start();
    });
    await act(async () => Promise.resolve());
    expect(uploadDocument).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTimeAsync(1_999));
    expect(uploadDocument).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(uploadDocument).toHaveBeenCalledTimes(2);
    await act(async () => vi.runAllTimersAsync());

    act(() => result.current.retryFailed());
    await act(async () => vi.runAllTimersAsync());
    expect(uploadDocument).toHaveBeenCalledTimes(3);
    expect(uploadDocument.mock.calls[2][1].file.name).toBe("uno.pdf");
    expect(uploadDocument.mock.calls[2][1].idempotency_key).toBe(
      uploadDocument.mock.calls[0][1].idempotency_key,
    );
    vi.useRealTimers();
  });

  it("respeta retry_after_ms del contrato antes de continuar la cola", async () => {
    vi.useFakeTimers();
    const rateLimitError = new ApiRequestError(429, {
      statusCode: 429,
      code: "DRIVE_RATE_LIMITED",
      message: "Espera antes de reintentar",
      error: "Too Many Requests",
      timestamp: "2026-07-31T10:00:00.000Z",
      path: "/requests/request-1/documents",
      retryable: true,
      retry_after_ms: 1_250,
    });
    const uploadDocument = vi
      .fn()
      .mockRejectedValueOnce(rateLimitError)
      .mockResolvedValueOnce(makeDocument("document-2"));
    const { result } = renderHook(() =>
      useRequestDocumentUploadQueue({
        requestId: "request-1",
        uploadDocument,
        interFileDelayMs: 0,
      }),
    );

    act(() => {
      result.current.enqueue([makeFile("uno.pdf"), makeFile("dos.pdf")], {
        category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      });
      result.current.start();
    });
    await act(async () => Promise.resolve());

    await act(async () => vi.advanceTimersByTimeAsync(1_249));
    expect(uploadDocument).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(uploadDocument).toHaveBeenCalledTimes(2);
    await act(async () => vi.runAllTimersAsync());
    vi.useRealTimers();
  });
});
