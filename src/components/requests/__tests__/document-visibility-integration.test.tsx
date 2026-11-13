import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { RequestDocumentsCard } from "@/components/requests/request-documents-card";
import { StructuredRenditionReportCard } from "@/components/requests/structured-rendition-report-card";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport, useUploadRequestDocument } from "@/hooks/use-requests";
import { useRequestDocumentUploadQueue } from "@/hooks/use-request-document-upload-queue";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { RequestDocument, RequestReceiptReview, RequestRenditionReport } from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const actor: AuthUser = {
  id: "owner", firstName: "Persona", lastName: "Prueba", email: null,
  documentNumber: "00000000", role: { code: "SOLICITANTE_EPE", name: "Solicitante" },
  onboardingCompleted: true, authSource: "LOCAL",
};
const request = makeEditor({ id: "request-1", requester_id: "owner", request_type: "ADVANCE_SETTLEMENT", status: "OBSERVED", allocations: [] });
function document(id = "confirmed", requestId = request.id): RequestDocument {
  return {
    id, payment_request_id: requestId, document_category: "OTHER",
    original_filename: `${id}.pdf`, safe_filename: `${id}.pdf`, mime_type: "application/pdf",
    size_bytes: 4, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-20T00:00:00Z",
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function json(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } });
}
function server(receipts: RequestReceiptReview[] = [], report: RequestRenditionReport | null = null) {
  const reads: ReturnType<typeof deferred<Response>>[] = [];
  const writes: { body: FormData; headers: Headers }[] = [];
  const upload = deferred<Response>();
  const uploads = [upload];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/documents") && init?.method === "POST") {
      if (!(init.body instanceof FormData)) throw new Error("Multipart requerido");
      writes.push({ body: init.body, headers: new Headers(init.headers) });
      const gate = uploads[writes.length - 1] ?? deferred<Response>();
      uploads[writes.length - 1] = gate;
      return gate.promise;
    }
    if (path.endsWith("/documents")) {
      const read = deferred<Response>();
      reads.push(read);
      // Ignora intencionalmente abort: la publicación también debe descartar una respuesta tardía.
      return read.promise;
    }
    if (path.endsWith("/receipts")) return json(receipts);
    if (path.endsWith("/rendition-report") && (!init?.method || init.method === "GET")) return json(report);
    throw new Error(`Ruta inesperada: ${path}`);
  });
  vi.stubGlobal("fetch", fetch);
  return { reads, writes, upload, uploads, fetch };
}
function ProvidedCard() {
  const resource = useRequestDocuments(request.id);
  return <RequestDocumentsCard request={request} documentsResource={resource} />;
}
const workspaceRequest = makeEditor({
  id: request.id, request_type: "ADVANCE_SETTLEMENT", status: "OBSERVED",
  allocations: makeEditor().allocations.map((allocation) => ({ ...allocation, payment_request_id: request.id })),
});
function ProvidedWorkspace() {
  const documents = useRequestDocuments(request.id);
  const receipts = useRequestReceiptReviews(request.id);
  const report = useRequestRenditionReport(request.id);
  return <>
    <RequestDocumentsCard request={workspaceRequest} documentsResource={documents} receiptsResource={receipts} reportResource={report} />
    <StructuredRenditionReportCard request={workspaceRequest} documentsResource={documents} receiptsResource={receipts} reportResource={report} />
  </>;
}
function emptyReport(): RequestRenditionReport {
  return {
    id: "report-1", request_id: request.id, status: "DRAFT", total_amount: 0, currency: "PEN",
    settlement_report_document_id: null, drive_sync_status: "SYNC_PENDING", drive_sync_error: null,
    submitted_at: null, exported_at: null, rows: [],
    totals: { total_amount: 0, by_allocation: [], missing_allocations: ["allocation-1"] }, allocation_coverage: [],
  };
}
function existingReceipt(): RequestReceiptReview {
  return {
    receipt: {
      id: "receipt-1", request_id: request.id, request_allocation_id: "allocation-1", document_id: "receipt-doc",
      receipt_type: "INVOICE", issuer_document_type: "RUC", issuer_document_number: "20123456789", issuer_name: "Proveedor de prueba",
      series: "F001", number: "123", issue_date: "2026-10-20", amount: 20, currency: "PEN", duplicate_status: "UNIQUE",
      ocr_status: "SUCCESS", corrected_fields: null, confirmed_by_id: "owner", confirmed_at: "2026-10-20T00:00:00Z",
    }, latest_extraction: null, duplicate_candidates: [],
  };
}
/** In an advance rendition OTHER files are manual-expense candidates listed with the receipts. */
function renditionReceipts() {
  return within(screen.getByTestId("settlement-receipt-groups"));
}
/** The card owns a report resource whose mount reconcile issues a second documents GET. */
async function resolveMountReads(fixture: ReturnType<typeof server>, documents: RequestDocument[] = []) {
  await waitFor(() => expect(fixture.reads).toHaveLength(2));
  await act(async () => { fixture.reads[0].resolve(json(documents)); fixture.reads[1].resolve(json(documents)); });
}
async function enqueueOther() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: /categoría/i }));
  await user.click(screen.getByRole("option", { name: /otro/i }));
  fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [new File(["test"], "confirmed.pdf", { type: "application/pdf" })] } });
  fireEvent.change(screen.getByLabelText("Título de confirmed.pdf"), { target: { value: "Sustento confirmado" } });
  await user.click(screen.getByRole("button", { name: "Agregar a la cola" }));
  await user.click(screen.getByRole("button", { name: /^Adjuntar$/ }));
  return user;
}

describe("phase03 3.2: documentos confirmados y lecturas reales simuladas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearQueryCache();
    useAuthStore.getState().setAuth(actor, "fixture-token", { sessionExpiresAt: "2099-01-01T00:00:00Z" });
    Element.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
    HTMLElement.prototype.setPointerCapture = vi.fn();
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useAuthStore.getState().clearAuth();
    clearQueryCache();
  });

  it.each([false, true])("phase03 3.3: OTHER PNG adjunta sin modal ni gasto automático; comprobante existente=%s", async (mixed) => {
    const fixture = server(mixed ? [existingReceipt()] : [], emptyReport());
    const initial = mixed ? [{ ...document("receipt-doc"), document_category: "RECEIPT" as const }] : [];
    const saved: RequestDocument = {
      ...document(), original_filename: "diagram.png", safe_filename: "diagram.png", mime_type: "image/png",
      metadata_json: { request_other_document_v1: { display_name: "Acta Ñ & reunión", display_filename: "Acta Ñ & reunión.png", original_filename: "diagram.png", title_source: "CUSTOM" } },
    };
    render(<ProvidedWorkspace />);
    // La tarjeta con reportResource reconcilia asignaciones POA al montar; ambas lecturas ya existen.
    await waitFor(() => expect(fixture.reads).toHaveLength(2));
    await act(async () => { fixture.reads[0].resolve(json(initial)); fixture.reads[1].resolve(json(initial)); });
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: /categoría/i }));
    await user.click(screen.getByRole("option", { name: /otro/i }));
    fireEvent.change(screen.getByLabelText(/^archivo$/i), { target: { files: [new File(["test"], "diagram.png", { type: "image/png" })] } });
    fireEvent.change(screen.getByLabelText("Título de diagram.png"), { target: { value: "Acta Ñ & reunión" } });
    await user.click(screen.getByRole("button", { name: "Agregar a la cola" }));
    await user.click(screen.getByRole("button", { name: /^Adjuntar$/ }));
    await act(async () => { fixture.upload.resolve(json(saved)); });
    await waitFor(() => expect(fixture.reads).toHaveLength(3));
    expect(renditionReceipts().getByText("Acta Ñ & reunión.png", { selector: "p.font-medium" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => { fixture.reads[2].resolve(json([...initial, saved])); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Proveedor *")).not.toBeInTheDocument();
    expect(screen.getByText("Aún no hay comprobantes agregados al informe.")).toBeInTheDocument();
    expect(renditionReceipts().getByText(/Archivo original: diagram.png/)).toBeInTheDocument();
    expect(fixture.writes).toHaveLength(1);
    expect(fixture.writes[0].body.get("document_category")).toBe("OTHER");
    expect(fixture.fetch.mock.calls.filter(([, init]) => init?.method && init.method !== "GET")).toHaveLength(1);
    if (mixed) {
      expect(screen.getByRole("heading", { name: "Comprobantes revisados por agregar" })).toBeInTheDocument();
      expect(screen.getAllByText(/Proveedor de prueba/).length).toBeGreaterThan(0);
    }

    await user.click(screen.getByRole("button", { name: "Registrar un gasto manual" }));
    const dialog = within(screen.getByRole("dialog", { name: "Registrar un gasto manual" }));
    expect(dialog.getByLabelText("Fecha *")).toBeInTheDocument();
    expect(dialog.getByLabelText("Proveedor *")).toHaveValue("");
    expect(dialog.getByLabelText("Monto *")).toHaveValue("");
    await user.click(dialog.getByRole("button", { name: "Guardar comprobante" }));
    expect(toast.error).toHaveBeenCalledWith("Completa documento, línea POA, fecha, proveedor, detalle y monto.");
    await user.click(dialog.getAllByRole("combobox")[1]);
    await user.click(screen.getByRole("option", { name: "Acta Ñ & reunión.png" }));
    expect(dialog.getAllByRole("combobox")[1]).toHaveTextContent("Acta Ñ & reunión.png");
    expect(fixture.fetch.mock.calls.filter(([, init]) => init?.method && init.method !== "GET")).toHaveLength(1);
  });

  it.each([false, true])("publica OTHER desde POST antes del GET de reconciliación; owner provisto=%s", async (provided) => {
    const fixture = server();
    render(provided ? <ProvidedCard /> : <RequestDocumentsCard request={request} />);
    await resolveMountReads(fixture);
    await enqueueOther();
    expect(renditionReceipts().queryByText("confirmed.pdf", { selector: "p.font-medium" })).not.toBeInTheDocument();
    expect(fixture.writes).toHaveLength(1);
    await act(async () => { fixture.upload.resolve(json(document())); });
    await waitFor(() => expect(fixture.reads).toHaveLength(3));
    // La lista de comprobantes es independiente del monitor de archivos en cola.
    expect(within(screen.getByTestId("settlement-unassigned-receipts")).getByText("confirmed.pdf", { selector: "p.font-medium" })).toBeInTheDocument();
    await act(async () => { fixture.reads[2].resolve(json([document()])); });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(fixture.writes[0].body.has("document_purpose")).toBe(false);
    expect(fixture.writes).toHaveLength(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("conserva el documento confirmado si falla GET y reintenta solo la lectura con aviso veraz", async () => {
    const fixture = server();
    render(<ProvidedCard />);
    await resolveMountReads(fixture);
    const user = await enqueueOther();
    await act(async () => { fixture.upload.resolve(json(document())); });
    await waitFor(() => expect(fixture.reads).toHaveLength(3));
    await act(async () => { fixture.reads[2].resolve(new Response(JSON.stringify({ message: "Lectura no disponible" }), { status: 503 })); });
    expect(await screen.findByText(/archivo guardado; sincronización pendiente/i)).toBeInTheDocument();
    expect(renditionReceipts().getByText("confirmed.pdf", { selector: "p.font-medium" })).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(fixture.reads).toHaveLength(4));
    await act(async () => { fixture.reads[3].resolve(json([document()])); });
    await waitFor(() => expect(screen.queryByText(/sincronización pendiente/i)).not.toBeInTheDocument());
    expect(fixture.writes).toHaveLength(1);
  });

  it("POST confirmado invalida GET previo; una lectura iniciada después sigue siendo autoritativa", async () => {
    const fixture = server();
    const { result } = renderHook(() => ({ resource: useRequestDocuments(request.id), upload: useUploadRequestDocument() }));
    let write!: Promise<void>;
    act(() => {
      write = result.current.upload.uploadDocument(request.id, { file: new File(["test"], "confirmed.pdf", { type: "application/pdf" }), document_category: "OTHER", request_type: "ADVANCE_SETTLEMENT" })
        .then((saved) => result.current.resource.upsertDocument(saved));
    });
    await act(async () => { fixture.upload.resolve(json(document())); await write; });
    expect(result.current.resource.documents).toEqual([document()]);
    await act(async () => { fixture.reads[0].resolve(json([])); });
    expect(result.current.resource.documents).toEqual([document()]);
    let read!: Promise<void>;
    act(() => { read = result.current.resource.refetch({ background: true }); });
    await act(async () => { fixture.reads[1].resolve(json([])); await read; });
    expect(result.current.resource.documents).toEqual([]);
    expect(fixture.writes).toHaveLength(1);
  });

  it("remove confirmado impide resurrección por GET viejo", async () => {
    const fixture = server();
    const { result } = renderHook(() => useRequestDocuments(request.id));
    await act(async () => { fixture.reads[0].resolve(json([document()])); });
    let read!: Promise<void>;
    act(() => { read = result.current.refetch({ background: true }); });
    act(() => result.current.removeDocument("confirmed"));
    await act(async () => { fixture.reads[1].resolve(json([document()])); await read; });
    expect(result.current.documents).toEqual([]);
    expect(fixture.writes).toHaveLength(0);
  });

  it("ignora callbacks de publicación de la solicitud anterior en la misma sesión", async () => {
    const fixture = server();
    const { result, rerender } = renderHook(({ id }) => useRequestDocuments(id), { initialProps: { id: request.id } });
    const oldUpsert = result.current.upsertDocument;
    rerender({ id: "request-2" });
    await act(async () => { fixture.reads[1].resolve(json([document("second", "request-2")])); });
    const oldRemove = result.current.removeDocument;
    act(() => oldUpsert(document()));
    expect(result.current.documents).toEqual([document("second", "request-2")]);
    await act(async () => { fixture.reads[0].resolve(json([document()])); });
    expect(result.current.documents).toEqual([document("second", "request-2")]);
    rerender({ id: "request-3" });
    await act(async () => { fixture.reads[2].resolve(json([document("second", "request-3")])); });
    act(() => oldRemove("second"));
    expect(result.current.documents).toEqual([document("second", "request-3")]);
  });

  it("rechaza metadata de otro request y publicaciones/lecturas de la sesión anterior", async () => {
    const fixture = server();
    const { result } = renderHook(() => useRequestDocuments(request.id));
    const previous = result.current.upsertDocument;
    act(() => result.current.upsertDocument(document("wrong", "request-other")));
    expect(result.current.documents).toEqual([]);
    act(() => useAuthStore.getState().setAuth({ ...actor, id: "new-owner" }, "other-session", { sessionExpiresAt: "2099-02-01T00:00:00Z" }));
    await act(async () => { fixture.reads[1].resolve(json([document("current")])); });
    act(() => previous(document("late")));
    await act(async () => { fixture.reads[0].resolve(json([document("late")])); });
    expect(result.current.documents).toEqual([document("current")]);
  });

  it("una carga fallida no publica metadata ni inventa un documento guardado", async () => {
    const fixture = server();
    render(<ProvidedCard />);
    await resolveMountReads(fixture);
    await enqueueOther();
    await act(async () => { fixture.upload.resolve(new Response(JSON.stringify({ message: "Carga rechazada" }), { status: 400 })); });
    await waitFor(() => expect(fixture.reads).toHaveLength(3));
    await act(async () => { fixture.reads[2].resolve(json([])); });
    expect(screen.queryByText("confirmed.pdf", { selector: "p.font-medium" })).not.toBeInTheDocument();
    expect(screen.getAllByText("Sin documentos adjuntos.").length).toBeGreaterThan(0);
    expect(toast.success).not.toHaveBeenCalled();
    expect(fixture.writes).toHaveLength(1);
  });

  it("tanda parcial: conserva primer commit, reintenta solo segundo con mismo File y clave y refresca una vez por tanda", async () => {
    const fixture = server();
    const { result } = renderHook(() => {
      const resource = useRequestDocuments(request.id);
      const queue = useRequestDocumentUploadQueue({
        requestId: request.id, requestType: "ADVANCE_SETTLEMENT", documents: resource.documents,
        upsertDocument: resource.upsertDocument, interFileDelayMs: 0,
        refreshDocuments: () => resource.refetch({ background: true, throwOnError: true }),
      });
      return { resource, queue };
    });
    await act(async () => { fixture.reads[0].resolve(json([])); });
    const files = [new File(["one"], "one.pdf", { type: "application/pdf" }), new File(["two"], "two.pdf", { type: "application/pdf" })];
    act(() => result.current.queue.enqueue(files, { category: "OTHER", displayName: "Sustentos" }));
    const second = result.current.queue.items[1];
    act(() => result.current.queue.start());
    await act(async () => { fixture.upload.resolve(json(document("first"))); });
    await waitFor(() => expect(fixture.writes).toHaveLength(2));
    await act(async () => { fixture.uploads[1].resolve(new Response(JSON.stringify({ message: "Fallo temporal" }), { status: 500 })); });
    await waitFor(() => expect(fixture.reads).toHaveLength(2));
    await act(async () => { fixture.reads[1].resolve(json([document("first")])); });
    await waitFor(() => expect(result.current.queue.isRunning).toBe(false));
    expect(result.current.resource.documents).toEqual([document("first")]);
    expect(result.current.queue.summary.errors).toBe(1);
    act(() => result.current.queue.retry(second.id));
    await waitFor(() => expect(fixture.writes).toHaveLength(3));
    expect(fixture.writes[1].body.get("file")).toBe(files[1]);
    expect(fixture.writes[2].body.get("file")).toBe(files[1]);
    const key = fixture.writes[1].headers.get("Idempotency-Key");
    expect(key).toBeTruthy();
    expect(fixture.writes[2].headers.get("Idempotency-Key")).toBe(key);
    await act(async () => { fixture.uploads[2].resolve(json(document("second"))); });
    await waitFor(() => expect(fixture.reads).toHaveLength(3));
    await act(async () => { fixture.reads[2].resolve(json([document("first"), document("second")])); });
    await waitFor(() => expect(result.current.queue.isRunning).toBe(false));
    expect(result.current.queue.summary.errors).toBe(0);
    expect(result.current.resource.documents.map((item) => item.id)).toEqual(["first", "second"]);
    expect(fixture.writes).toHaveLength(3);
  });
});
