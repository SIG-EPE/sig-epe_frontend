import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestDocumentsCard } from "../request-documents-card";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport } from "@/hooks/use-requests";
import { getDetailManualRow, partitionDetailReports } from "@/lib/submitted-detail-documents";
import { isAcceptedFileManualRow } from "@/lib/file-manual-expense";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { RequestDocument, RequestReadRequest, RequestReceiptReview, RequestRenditionReport, RequestRenditionRow } from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const actor: AuthUser = { id: "owner", firstName: "Prueba", lastName: "Detalle", email: null, documentNumber: "00000000",
  role: { code: "ADMIN_SISTEMA", name: "Administrador" }, onboardingCompleted: true, authSource: "LOCAL" };
const base = makeEditor({ id: "submitted-request", requester_id: actor.id, request_type: "ADVANCE_SETTLEMENT", status: "SUBMITTED", currency: "PEN" });
const request = { ...base, allocations: base.allocations.map(allocation => ({ ...allocation, payment_request_id: base.id, currency: "PEN" as const })) };
function document(overrides: Partial<RequestDocument> = {}): RequestDocument {
  return { id: "manual-file", payment_request_id: request.id, document_category: "PROFESSIONAL_FEE_RECEIPT", scope_type: "REQUEST",
    request_allocation_id: null, original_filename: "sustento-manual.jpg", safe_filename: "sustento-manual.jpg", mime_type: "image/jpeg",
    size_bytes: 4, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-26T12:00:00Z", ...overrides };
}
function row(overrides: Partial<RequestRenditionRow> = {}): RequestRenditionRow {
  return { id: "manual-row", report_id: "current-report", request_id: request.id, request_document_id: "manual-file",
    request_allocation_id: request.allocations[0].id!, request_receipt_id: null, request_ocr_extraction_id: null,
    row_type: "MANUAL_EXTRA", purchase_date: "2026-10-26", provider_name: "Proveedor manual", detail: "Concepto registrado",
    receipt_number: null, amount: 300, currency: "PEN", review_status: "SUBMIT_READY",
    source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: "manual-file",
      request_allocation_id: request.allocations[0].id!, currency: "PEN" }, created_at: "2026-10-26", updated_at: "2026-10-31", ...overrides };
}
function report(overrides: Partial<RequestRenditionReport> = {}): RequestRenditionReport {
  return { id: "current-report", request_id: request.id, status: "SUBMITTED", total_amount: 300, currency: "PEN",
    settlement_report_document_id: "current-excel", drive_sync_status: "SYNCED", drive_sync_error: null,
    submitted_at: "2026-11-01T21:10:00Z", exported_at: "2026-11-01T21:04:00Z", rows: [row()],
    totals: { total_amount: 300, by_allocation: [], missing_allocations: [] }, allocation_coverage: [], ...overrides };
}
const currentExcel = document({ id: "current-excel", document_category: "SETTLEMENT_REPORT", original_filename: "actual.xlsx",
  metadata_json: { report_id: "current-report", generated_template_version: 2 }, drive_web_url: "https://drive.google.com/file/d/current/view" });
const historicalExcel = document({ id: "historical-excel", document_category: "SETTLEMENT_REPORT", original_filename: "anterior.xlsx",
  created_at: "2026-11-02T12:00:00Z", metadata_json: { generated_at: "2026-10-26T12:00:00Z" }, drive_web_url: "https://drive.google.com/file/d/old/view" });
function Workspace({ currentRequest = request, shared = true }: { currentRequest?: RequestReadRequest; shared?: boolean }) {
  const documents = useRequestDocuments(currentRequest.id);
  const receipts = useRequestReceiptReviews(currentRequest.id);
  const report = useRequestRenditionReport(currentRequest.id, shared);
  return <RequestDocumentsCard request={currentRequest} readOnly presentationContext="requester" documentsResource={documents}
    receiptsResource={receipts} reportResource={shared ? report : undefined} />;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function server(options: { documents?: RequestDocument[]; loadDocuments?: () => Promise<Response>; loadReport?: (path: string) => Promise<Response>; loadReceipts?: () => Promise<Response> } = {}) {
  const json = (value: unknown) => new Response(JSON.stringify({ data: value }), { headers: { "Content-Type": "application/json" } });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (init?.method && init.method !== "GET") throw new Error("El detalle no debe escribir");
    if (path.endsWith("/documents")) return options.loadDocuments ? options.loadDocuments() : json(options.documents ?? [document(), historicalExcel, currentExcel]);
    if (path.endsWith("/receipts")) return options.loadReceipts ? options.loadReceipts() : json([]);
    if (path.endsWith("/rendition-report")) return options.loadReport ? options.loadReport(path) : json(report());
    return json([]);
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, json };
}
beforeEach(() => { clearQueryCache(); useAuthStore.setState({ user: actor, accessToken: "synthetic-token", isLoading: false }); });
afterEach(() => { cleanup(); clearQueryCache(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("detalle enviado: documentos e informe actual", () => {
  it.each([true, false])("lee en solo lectura con recurso compartido=%s, sin GET duplicado ni mutaciones", async shared => {
    const api = server(); render(<Workspace shared={shared} />);
    const group = screen.getByTestId("settlement-receipt-group");
    await waitFor(() => expect(within(group).getByText("sustento-manual.jpg")).toBeVisible());
    expect(group).toHaveTextContent("Con comprobante");
    expect(group).toHaveTextContent("Concepto registrado");
    expect(screen.queryByTestId("settlement-unassigned-receipts")).not.toBeInTheDocument();
    expect(screen.queryByText("No se pudo verificar el informe y las lecturas del archivo.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Registrar gasto|Editar gasto|Eliminar|Generar/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Para cambiar documentos, ingresa/)).not.toBeInTheDocument();
    for (const suffix of ["documents", "receipts", "rendition-report"]) expect(api.fetch.mock.calls.filter(([url]) => String(url).endsWith(`/${suffix}`))).toHaveLength(1);
    expect(api.fetch.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("mantiene la fila manual con ámbito ALLOCATION histórico sin relajar el editor", async () => {
    const historicalScope = document({ scope_type: "ALLOCATION", request_allocation_id: "parent-advance-allocation" });
    server({ documents: [historicalScope] }); render(<Workspace />);
    await waitFor(() => expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("sustento-manual.jpg"));
    expect(historicalScope.request_allocation_id).toBe("parent-advance-allocation");
    expect(isAcceptedFileManualRow(row(), historicalScope, "PEN", undefined, [row()])).toBe(false);
  });

  it("espera el informe sin anunciar falta de documentos, POA o error", async () => {
    const pending = deferred<Response>(); const api = server({ loadReport: () => pending.promise }); render(<Workspace />);
    await screen.findByTestId("settlement-verifying-receipts");
    expect(screen.getByTestId("settlement-receipt-group")).not.toHaveTextContent("Pendiente");
    expect(within(screen.getByTestId("settlement-receipt-group")).queryByText("Sin documentos adjuntos.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("settlement-unassigned-receipts")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reintentar carga del gasto" })).not.toBeInTheDocument();
    await act(async () => pending.resolve(api.json(report())));
    await waitFor(() => expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Con comprobante"));
  });

  it("RHE aceptado no depende de una lectura OCR pendiente", async () => {
    const pending = deferred<Response>(); const api = server({ loadReceipts: () => pending.promise }); render(<Workspace />);
    await waitFor(() => expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Concepto registrado"));
    expect(screen.queryByRole("button", { name: "Reintentar carga del gasto" })).not.toBeInTheDocument();
    await act(async () => pending.resolve(api.json([])));
  });

  it("la primera carga de documentos no anuncia Pendiente ni ausencia de sustento", async () => {
    const pending = deferred<Response>(); const api = server({ loadDocuments: () => pending.promise }); render(<Workspace />);
    expect(screen.getByTestId("settlement-receipt-group")).not.toHaveTextContent("Pendiente");
    expect(within(screen.getByTestId("settlement-receipt-groups")).queryByText("Sin documentos adjuntos.")).not.toBeInTheDocument();
    await act(async () => pending.resolve(api.json([document()])));
    await waitFor(() => expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Con comprobante"));
  });

  it("A→B→A descarta la respuesta vieja del informe aunque coincida nuevamente el ID de solicitud", async () => {
    const old = deferred<Response>(); let readsA = 0;
    const api = server({ loadReport: async path => {
      if (path.includes(request.id) && ++readsA === 1) return old.promise;
      return api.json(report({ rows: [row({ detail: "Gasto actual confirmado" })] }));
    } });
    const view = render(<Workspace />);
    await waitFor(() => expect(readsA).toBe(1));
    view.rerender(<Workspace currentRequest={{ ...request, id: "request-B" }} />);
    view.rerender(<Workspace />);
    await screen.findByText(/Gasto actual confirmado/);
    await act(async () => old.resolve(api.json(report({ rows: [row({ detail: "Gasto viejo descartado" })] }))));
    expect(screen.queryByText(/Gasto viejo descartado/)).not.toBeInTheDocument();
    expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Gasto actual confirmado");
  });

  it("un fallo real ofrece reintento de lectura sin convertirlo en ausencia de POA", async () => {
    let failed = true;
    const api = server({ loadReport: async () => failed ? new Response(JSON.stringify({ message: "No autorizado" }), { status: 403 }) : api.json(report()) });
    render(<Workspace />);
    const retry = await screen.findByRole("button", { name: "Reintentar carga del gasto" });
    expect(screen.getByText("No se pudo verificar el informe y las lecturas del archivo.")).toBeVisible();
    expect(screen.queryByTestId("settlement-unassigned-receipts")).not.toBeInTheDocument();
    failed = false; fireEvent.click(retry);
    await waitFor(() => expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Con comprobante"));
    expect(api.fetch.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it("separa el ID generado actual de anteriores, sin declarar vigencia financiera ni enlaces originales personales", async () => {
    server(); render(<Workspace />);
    const reports = await screen.findByRole("region", { name: "Informes de rendición adjuntos" });
    await within(reports).findByText("actual.xlsx");
    expect(within(reports).getByText("Informes anteriores (1)").closest("details")).not.toHaveAttribute("open");
    expect(within(reports).getByText("anterior.xlsx").closest("details")).not.toBeNull();
    expect(within(reports).getByText("actual.xlsx").closest("details")).toBeNull();
    expect(within(reports).queryByText(/Vigente/)).not.toBeInTheDocument();
    expect(within(reports).queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(within(reports).getByText("Informes anteriores (1)"));
    expect(within(reports).getByText(/Histórico · Generado:/)).toHaveTextContent("26 oct. 2026");
    expect(screen.getAllByText("actual.xlsx")).toHaveLength(1);
  });

  it("una copia antigua anidada en la POA no resucita un archivo ausente del listado actual", async () => {
    const legacyRequest = { ...request, allocations: [{ ...request.allocations[0], documents: [document()] }] };
    server({ documents: [] }); render(<Workspace currentRequest={legacyRequest} />);
    await waitFor(() => expect(screen.getByTestId("settlement-receipt-group")).toHaveTextContent("Pendiente"));
    expect(screen.queryByText("sustento-manual.jpg")).not.toBeInTheDocument();
    expect(screen.queryByText("Con comprobante")).not.toBeInTheDocument();
  });

  it.each([
    ["otra solicitud", { request_id: "foreign" }], ["otro informe", { report_id: "foreign" }],
    ["otro archivo", { request_document_id: "foreign" }], ["fila sin revisar", { review_status: "DRAFT" }],
    ["importe incompleto", { amount: 0 }], ["moneda distinta", { currency: "USD" }],
    ["snapshot ajeno", { source_snapshot: { ...row().source_snapshot, document_id: "foreign" } }],
    ["sin procedencia manual", { source_snapshot: { ...row().source_snapshot, provenance: "LEGACY" } }],
  ] as const)("no asigna por importe ni por fila inválida: %s", (_, changes) => {
    const current = report({ rows: [row(changes)] });
    expect(getDetailManualRow(request.id, "PEN", document(), current)).toBeUndefined();
  });

  it("rechaza duplicados, documentos eliminados y coincidencias fiscales explícitas", () => {
    expect(getDetailManualRow(request.id, "PEN", document(), report({ rows: [row(), row({ id: "duplicate" })] }))).toBeUndefined();
    expect(getDetailManualRow(request.id, "PEN", document({ deleted_at: "2026-11-01" }), report())).toBeUndefined();
    const review = { receipt: { confirmed_at: null, receipt_type: "FEE_RECEIPT", duplicate_status: "DUPLICATE_CONFIRMED" }, duplicate_candidates: [] } as unknown as RequestReceiptReview;
    expect(getDetailManualRow(request.id, "PEN", document(), report(), review)).toBeUndefined();
    expect(getDetailManualRow(request.id, "PEN", document(), report({ request_id: "foreign" }))).toBeUndefined();
  });

  it("selecciona sólo por puntero y metadatos de informe, excluye eliminados y no toma el primer archivo", () => {
    expect(partitionDetailReports(request.id, [historicalExcel, currentExcel], report()).current?.id).toBe(currentExcel.id);
    expect(partitionDetailReports(request.id, [{ ...currentExcel, deleted_at: "2026-11-01" }, historicalExcel], report()).current).toBeUndefined();
    expect(partitionDetailReports(request.id, [{ ...currentExcel, metadata_json: { report_id: "foreign" } }], report()).current).toBeUndefined();
  });
});
