import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestDocumentsCard } from "../request-documents-card";
import { FileManualExpenseDialog } from "../file-manual-expense-dialog";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport } from "@/hooks/use-requests";
import { buildSettlementPreparationVm, SETTLEMENT_PREPARATION_STEP } from "@/lib/settlement-preparation-vm";
import { clearQueryCache } from "@/lib/query-cache";
import { ApiRequestError } from "@/lib/api-client";
import { API_ERROR_GENERIC_MESSAGE } from "@/lib/requests";
import { toast } from "sonner";
import { isAcceptedFileManualRow, isFileManualEligible, isStrictExpenseDay, strictExpenseAmount } from "@/lib/file-manual-expense";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { RequestDocument, RequestReadRequest, RequestReceiptReview, RequestRenditionReport, RequestRenditionRow } from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";
import { emptyRefund } from "@/test-utils/global-refund";
import * as retirement from "@/lib/global-refund-retirement";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const actor: AuthUser = { id: "owner", firstName: "Prueba", lastName: "Manual", email: null, documentNumber: "00000000", role: { code: "SOLICITANTE_EPE", name: "Solicitante" }, onboardingCompleted: true, authSource: "LOCAL" };
const base = makeEditor({ id: "request-1", requester_id: "owner", request_type: "ADVANCE_SETTLEMENT", status: "DRAFT", currency: "USD" });
const request = { ...base, allocations: base.allocations.map(item => ({ ...item, payment_request_id: base.id, currency: "USD" as const })) };
function document(category: RequestDocument["document_category"] = "PROFESSIONAL_FEE_RECEIPT"): RequestDocument {
  return { id: "manual-file", payment_request_id: request.id, document_category: category, original_filename: "sustento.pdf", safe_filename: "sustento.pdf", mime_type: "application/pdf", size_bytes: 4, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-22T00:00:00Z" };
}
function report(): RequestRenditionReport {
  return { id: "report-1", request_id: request.id, status: "DRAFT", total_amount: 0, currency: "USD", settlement_report_document_id: null, drive_sync_status: "SYNC_PENDING", drive_sync_error: null, submitted_at: null, exported_at: null, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] };
}
function row(amount = 120.5, allocationId = request.allocations[0].id!): RequestRenditionRow {
  return { id: "row-1", report_id: "report-1", request_id: request.id, request_document_id: "manual-file", request_allocation_id: allocationId, request_receipt_id: null, request_ocr_extraction_id: null, row_type: "MANUAL_EXTRA", purchase_date: "2026-10-22", provider_name: "Beneficiario", detail: "Movilidad", receipt_number: null, amount, currency: "USD", review_status: "REVIEWED", source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: "manual-file", request_allocation_id: allocationId, currency: "USD" }, created_at: "2026-10-22", updated_at: "2026-10-22" };
}
function review(overrides: Partial<RequestReceiptReview> = {}): RequestReceiptReview {
  return { receipt: { id: "old-reading", request_id: request.id, document_id: "manual-file", receipt_type: "FEE_RECEIPT", request_allocation_id: null, confirmed_at: null, confirmed_by_id: null, issuer_document_type: null, issuer_document_number: null, issuer_name: null, series: null, number: null, issue_date: null, amount: null, currency: null, duplicate_status: "POSSIBLE_DUPLICATE", ocr_status: "REQUIRES_REVIEW", corrected_fields: null }, latest_extraction: null, duplicate_candidates: [], ...overrides };
}
function Workspace({ currentRequest = request }: { currentRequest?: RequestReadRequest }) {
  const documents = useRequestDocuments(request.id);
  const receipts = useRequestReceiptReviews(request.id);
  const report = useRequestRenditionReport(request.id);
  return <RequestDocumentsCard request={currentRequest} documentsResource={documents} receiptsResource={receipts} reportResource={report} />;
}
function server(category: RequestDocument["document_category"] = "PROFESSIONAL_FEE_RECEIPT", initial: RequestRenditionRow[] = [], receipts: RequestReceiptReview[] = []) {
  let current = { ...report(), rows: initial };
  const writes: { method: string; body: Record<string, unknown> }[] = [];
  let mode = "success";
  let writeError: ApiRequestError | undefined;
  let completeWrite: (() => void) | undefined;
  let refund = { ...emptyRefund(), currency: "USD", sources: emptyRefund().sources.map(source => ({ ...source, currency: "USD" })) };
  const json = (value: unknown) => new Response(JSON.stringify({ data: value }), { headers: { "Content-Type": "application/json" } });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    if (path.endsWith("/documents")) return json([document(category)]);
    if (path.endsWith("/receipts")) return json(receipts);
    if (path.endsWith("/rendition-report")) return json(current);
    if (path.endsWith("/refunds")) {
      if (method === "PATCH") {
        if (mode === "reconcile-conflict") return new Response(JSON.stringify({ code: "GLOBAL_REFUND_PLAN_CHANGED", message: "Fuentes cambiadas" }), { status: 409 });
        refund = { ...refund, revision: "3", reconciliation_required: false, captured_plan_fingerprint: refund.plan_fingerprint };
        return json({ revision: "3" });
      }
      return json(refund);
    }
    if (path.endsWith("/settlement-context")) return json({ settlement: { id: request.id, request_type: "ADVANCE_SETTLEMENT", status: "DRAFT", currency: "USD" }, original_advance: { id: "advance" } });
    if (path.includes("/rows/") && (method === "POST" || method === "PATCH")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      writes.push({ method, body });
      if (writeError) return new Response(JSON.stringify(writeError.body), { status: writeError.status });
      if (mode === "unknown") throw new TypeError("Network failed");
      const saved = { ...row(Number(body.amount), String(body.request_allocation_id)), ...body } as RequestRenditionRow;
      if (mode === "delayed") await new Promise<void>(resolve => { completeWrite = resolve; });
      if (mode === "stale") return json(saved);
      current = { ...current, rows: [saved], total_amount: saved.amount, totals: { ...current.totals, total_amount: saved.amount } };
      if (mode.startsWith("conflict")) {
        const conflict = mode;
        current = { ...current, rows: [{ ...row(9), purchase_date: "2026-01-01", provider_name: "Anterior", detail: "Anterior" }] };
        if (conflict === "conflict-wrong-document") current.rows[0].request_document_id = "another-file";
        if (conflict === "conflict-duplicate") current.rows.push({ ...row(), id: "row-2" });
        if (conflict === "conflict-fiscal") current.rows[0].row_type = "RECEIPT";
        mode = "success";
        return new Response(JSON.stringify({ code: "RENDITION_DOCUMENT_ALREADY_REGISTERED", row_id: conflict === "conflict-missing" ? undefined : conflict === "conflict-mismatch" ? "row-other" : "row-1", message: "Ya registrado" }), { status: 409 });
      }
      return json(saved);
    }
    return new Response(JSON.stringify({ message: "No disponible en prueba" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetch);
  return { writes, fetch, completeWrite: () => completeWrite?.(), setMode: (value: string) => { mode = value; }, setWriteError: (value: ApiRequestError) => { writeError = value; },
    reconcile: () => { refund = { ...refund, refund_id: "root", revision: "2", required: "0.00", pending: "0.00", current_outcome: "EXACT",
      reconciliation_required: true, evidence_contract_version: 2,
      evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true } }; } };
}
async function openAndFill(allocationLine?: number) {
  const user = userEvent.setup();
  if (allocationLine) {
    await user.click(await screen.findByRole("combobox", { name: /POA de/ }));
    await user.click(await screen.findByRole("option", { name: new RegExp(`Línea ${allocationLine}:`) }));
  }
  await user.click(await screen.findByRole("button", { name: "Registrar gasto" }));
  const dialog = screen.getByRole("dialog", { name: "Registrar gasto" });
  fireEvent.change(within(dialog).getByLabelText("Fecha *"), { target: { value: "2026-10-22" } });
  fireEvent.change(within(dialog).getByLabelText("Proveedor o beneficiario *"), { target: { value: "Beneficiario" } });
  fireEvent.change(within(dialog).getByLabelText("Concepto del gasto *"), { target: { value: "Movilidad" } });
  fireEvent.change(within(dialog).getByLabelText("Monto *"), { target: { value: "120.50" } });
  return { user, dialog };
}
beforeEach(() => {
  clearQueryCache(); useAuthStore.setState({ user: actor, accessToken: "synthetic-token", isLoading: false });
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
});
afterEach(() => { cleanup(); clearQueryCache(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("gasto manual desde archivo REXAN", () => {
  it.each([true, false])("Guardar real con helpers reales: baseline=%s cuenta 13→9 GET por método/ruta", async baseline => {
    if (baseline) vi.spyOn(retirement, "reconcileExpenseSave").mockImplementation(async (io, signal, previous, command, expectedIntent) => {
      const prepared = await retirement.prepareExpenseSaveReconciliation(io, signal, previous, command, expectedIntent);
      const intent = expectedIntent ?? prepared;
      if (!prepared || !intent) return { intent, result: null };
      return { intent, result: await retirement.reconcileEmptyRootAfterExpenseSave(io, intent, true, signal, command) };
    });
    const api = server("CASH_RECEIPT", [row(258)]); api.reconcile();
    const close = vi.fn();
    function Dialog() {
      const resource = useRequestRenditionReport(request.id);
      return <FileManualExpenseDialog request={request} document={document("CASH_RECEIPT")} row={row(258)} reportResource={resource} onClose={close} />;
    }
    render(<Dialog />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar gasto" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Monto *"), { target: { value: "300" } });
    const start = api.fetch.mock.calls.length;
    await userEvent.setup().click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    const calls = api.fetch.mock.calls.slice(start).map(([url, init]) => ({ method: init?.method ?? "GET", path: new URL(String(url)).pathname }));
    const gets = calls.filter(call => call.method === "GET");
    expect(gets).toHaveLength(baseline ? 13 : 9);
    for (const resource of ["refunds", "documents", "settlement-context", "rendition-report"]) {
      expect(gets.filter(call => call.path.endsWith(`/${resource}`))).toHaveLength((baseline ? 3 : 2) + (resource === "rendition-report" ? 1 : 0));
    }
    expect(calls.filter(call => call.method === "PATCH").map(call => call.path)).toEqual([
      `/requests/${request.id}/rendition-report/rows/row-1`, `/requests/${request.id}/rendition-report/refunds`,
    ]);
    expect(calls.filter(call => call.method === "DELETE")).toEqual([]);
  });

  it("409 de conciliación conserva el gasto guardado y Verificar no repite el PATCH de fila", async () => {
    const api = server("CASH_RECEIPT", [row(258)]); api.reconcile(); api.setMode("reconcile-conflict");
    const close = vi.fn();
    function Dialog() {
      const resource = useRequestRenditionReport(request.id);
      return <FileManualExpenseDialog request={request} document={document("CASH_RECEIPT")} row={row(258)} reportResource={resource} onClose={close} />;
    }
    render(<Dialog />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Guardar gasto" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Monto *"), { target: { value: "300" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Guardar gasto" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("El gasto se guardó; falta confirmar la conciliación.");
    expect(close).not.toHaveBeenCalled();
    expect(api.writes).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole("button", { name: "Verificar de nuevo" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Verificar de nuevo" })).toBeEnabled());
    expect(api.writes).toHaveLength(1);
    const commands = api.fetch.mock.calls.filter(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH").map(([, init]) => JSON.parse(String(init?.body)));
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual(commands[0]);
    expect(api.fetch.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });
  it.each([
    ["REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", 300, "Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar."],
    ["REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", 301, "Quedaría en EXCESO: no admite constancias de devolución. Revisa las existentes antes de guardar."],
    ["REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", 300, "Conflict Exception"],
    ["UNKNOWN_CONFLICT", 300, "Conflict Exception"],
  ] as const)("409 %s conserva el borrador%s con mensaje %s", async (code, amount, message) => {
    vi.mocked(toast.error).mockClear();
    const api = server("CASH_RECEIPT", [row(258)]);
    api.setWriteError(new ApiRequestError(409, {
      statusCode: 409, code, message, error: "CONFLICT",
      retryable: false, timestamp: "2026-10-29T00:00:00Z", path: "/requests/request-1/rendition-report/rows/row-1",
    }));
    render(<Workspace />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Editar gasto" }));
    const dialog = screen.getByRole("dialog", { name: "Editar gasto" });
    fireEvent.change(within(dialog).getByLabelText("Monto *"), { target: { value: String(amount) } });
    await user.click(within(dialog).getByRole("button", { name: "Guardar gasto" }));
    const alert = await within(dialog).findByRole("alert");
    if (code === "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED") {
        expect(alert.textContent).toBe(message === "Conflict Exception"
          ? "Revisa la devolución y sus constancias antes de guardar este cambio." : amount === 300
            ? "Quedaría en EXACTO: no necesita constancias de devolución." : "Quedaría en EXCESO: no admite constancias de devolución.");
      expect(alert).not.toHaveTextContent("Conflict Exception");
    } else {
      // Un mensaje en inglés del servidor nunca llega al usuario: se muestra el genérico con el código.
      expect(alert).toHaveTextContent(API_ERROR_GENERIC_MESSAGE);
      expect(alert).toHaveTextContent("Código: UNKNOWN_CONFLICT");
      expect(alert).not.toHaveTextContent("Conflict Exception");
    }
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expect(within(dialog).getByLabelText("Monto *")).toHaveValue(String(amount));
    expect(within(dialog).getByLabelText("Concepto del gasto *")).toHaveValue("Movilidad");
    expect(within(dialog).getByRole("button", { name: "Guardar gasto" })).toBeEnabled();
    const retirement = within(dialog).queryByRole("button", { name: "Retirar constancias" });
    if (code === "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED" && message !== "Conflict Exception") expect(retirement).toBeVisible();
    else expect(retirement).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.writes).toHaveLength(1);
    expect(api.writes[0]).toMatchObject({ method: "PATCH", body: { amount } });
    expect(api.fetch.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });

  it("conserva el selector del diálogo cuando otro padre no bloquea la POA", async () => {
    server();
    function StandaloneDialog() {
      const resource = useRequestRenditionReport(request.id);
      return <FileManualExpenseDialog request={request} document={document()} reportResource={resource} onClose={() => undefined} />;
    }
    render(<StandaloneDialog />);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Línea POA del gasto" })).toBeEnabled());
  });

  it("alinea los controles de carga sin depender de la altura del helper", async () => {
    server(); render(<Workspace />);
    await screen.findByRole("button", { name: "Registrar gasto" });
    const input = screen.getByLabelText("Archivo", { exact: true });
    const grid = input.parentElement?.parentElement;
    expect(grid).toHaveClass("items-start", "md:grid-cols-[250px_minmax(0,1fr)_auto]");
    expect(within(grid!).getByRole("button", { name: "Adjuntar" })).toHaveClass("md:mt-7");
    expect(screen.getByText(/Máximo 10 MB por archivo/)).toBeVisible();
  });

  it.each(["PROFESSIONAL_FEE_RECEIPT", "CASH_RECEIPT"] as const)("registra %s en moneda nativa, conserva al recargar y edita con PATCH", async category => {
    const api = server(category); const view = render(<Workspace />);
    const { user, dialog } = await openAndFill();
    expect(within(dialog).getByLabelText("Moneda *")).toHaveValue("USD");
    expect(within(dialog).queryByLabelText("Nro. comprobante")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 1:");
    await user.click(within(dialog).getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.writes).toEqual([{ method: "POST", body: { request_document_id: "manual-file", request_allocation_id: request.allocations[0].id, purchase_date: "2026-10-22", provider_name: "Beneficiario", receipt_number: null, detail: "Movilidad", amount: 120.5 } }]);
    view.unmount(); render(<Workspace />);
    await user.click(await screen.findByRole("button", { name: "Editar gasto" }));
    expect(screen.getByLabelText("Monto *")).toHaveValue("120.5");
    fireEvent.change(screen.getByLabelText("Monto *"), { target: { value: "140.25" } });
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(api.writes).toHaveLength(2));
    expect(api.writes[1].method).toBe("PATCH");
    expect(api.writes[1].body.amount).toBe(140.25);
    expect(api.fetch.mock.calls.filter(([url]) => String(url).includes("/rows/manual"))).toHaveLength(1);
  });

  it("recupera 409 conservando el borrador y sólo edita tras elección explícita, sin otro POST", async () => {
    const api = server(); api.setMode("conflict"); render(<Workspace />);
    const { user } = await openAndFill();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await screen.findByRole("button", { name: "Editar gasto existente con estos datos" });
    expect(screen.getByRole("dialog", { name: "Registrar gasto" })).toBeVisible();
    expect(screen.getByLabelText("Fecha *")).toHaveValue("2026-10-22");
    expect(screen.getByLabelText("Monto *")).toHaveValue("120.50");
    expect(screen.getByLabelText("Concepto del gasto *")).toHaveValue("Movilidad");
    expect(screen.getByLabelText("Proveedor o beneficiario *")).toHaveValue("Beneficiario");
    expect(api.writes).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Editar gasto existente con estos datos" }));
    expect(screen.getByRole("dialog", { name: "Editar gasto" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(api.writes).toHaveLength(2));
    expect(api.writes.map(item => item.method)).toEqual(["POST", "PATCH"]);
    expect(api.writes[1].body.amount).toBe(120.5);
  });

  it.each(["missing", "mismatch", "wrong-document", "duplicate", "fiscal"])("409 %s no carga otra fila ni descarta el borrador al releer", async failure => {
    const api = server(); api.setMode(`conflict-${failure}`); render(<Workspace />);
    const { user } = await openAndFill();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await screen.findByRole("button", { name: "Actualizar informe" });
    await user.click(screen.getByRole("button", { name: "Actualizar informe" }));
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(/Conservamos tus datos/));
    expect(screen.queryByRole("button", { name: "Editar gasto existente con estos datos" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Fecha *")).toHaveValue("2026-10-22");
    expect(screen.getByLabelText("Monto *")).toHaveValue("120.50");
    expect(screen.getByLabelText("Concepto del gasto *")).toHaveValue("Movilidad");
    expect(api.writes).toHaveLength(1);
  });

  it("409 conserva la POA elegida aunque la fila existente use otra", async () => {
    const api = server(); api.setMode("conflict");
    const first = request.allocations[0];
    render(<Workspace currentRequest={{ ...request, allocations: [first, { ...first, id: "allocation-2" }] }} />);
    const { user } = await openAndFill(2);
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await user.click(await screen.findByRole("button", { name: "Editar gasto existente con estos datos" }));
    expect(screen.getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 2:");
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(api.writes).toHaveLength(2));
    expect(api.writes[1]).toMatchObject({ method: "PATCH", body: { request_allocation_id: "allocation-2" } });
  });

  it.each(["2026-02-29", "2026-04-31", "2024-02-30"])("no guarda fecha inexistente %s", async value => {
    const api = server(); render(<Workspace />); const { user } = await openAndFill();
    fireEvent.change(screen.getByLabelText("Fecha *"), { target: { value } });
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("Completa línea POA");
    expect(api.writes).toHaveLength(0);
  });

  it.each(["2024-02-29", "2000-02-29", "2026-12-31"])("acepta día real %s", value => expect(isStrictExpenseDay(value)).toBe(true));
  it.each(["1900-02-29", "2100-02-29", "2026-00-10", "2026-13-01", "2026-01-00", "2026-1-01", "2026-01-01T00:00:00Z"])("rechaza día no estricto %s", value => expect(isStrictExpenseDay(value)).toBe(false));

  it.each(["duplicate-manual", "duplicate-fiscal", "invalid-date", "provenance", "currency"])("readiness bloquea %s sin progreso verde", failure => {
    const saved = row(); const rows = [saved];
    if (failure.startsWith("duplicate")) rows.push({ ...row(), id: "second", row_type: failure === "duplicate-fiscal" ? "RECEIPT" : "MANUAL_EXTRA" });
    if (failure === "invalid-date") saved.purchase_date = "2026-02-29";
    if (failure === "provenance") saved.source_snapshot = { source: "MANUAL_EXTRA" };
    if (failure === "currency") saved.currency = "PEN";
    expect(isAcceptedFileManualRow(saved, document(), "USD", undefined, rows)).toBe(false);
    const vm = buildSettlementPreparationVm({ request, report: { ...report(), rows }, documents: [document()], receipts: [], activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true });
    expect(vm.lineTasks[0].state).not.toBe("complete");
  });

  it("filas manual y fiscal del mismo archivo bloquean la acción de la tarjeta", async () => {
    server("CASH_RECEIPT", [row(), { ...row(), id: "fiscal", row_type: "RECEIPT" }]); render(<Workspace />);
    expect(await screen.findByText(/Hay más de una fila para este archivo/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Registrar gasto" })).toBeDisabled();
  });

  it("una actualización del mismo contexto conserva todos los valores escritos", async () => {
    server(); const view = render(<Workspace />); await openAndFill();
    view.rerender(<Workspace currentRequest={{ ...request, concept: "actualización" }} />);
    expect(screen.getByLabelText("Fecha *")).toHaveValue("2026-10-22");
    expect(screen.getByLabelText("Monto *")).toHaveValue("120.50");
    expect(screen.getByLabelText("Concepto del gasto *")).toHaveValue("Movilidad");
  });

  it("resultado desconocido sólo permite lectura, sin POST automático ni al reintentar", async () => {
    const api = server(); api.setMode("unknown"); render(<Workspace />);
    const { user } = await openAndFill(); await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await user.click(await screen.findByRole("button", { name: "Actualizar informe" }));
    expect(api.writes).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it.each(["", "1e2", "a12", "0", "1.234", "-3"])("rechaza monto inválido %j sin escribir", async value => {
    const api = server(); render(<Workspace />); const { user } = await openAndFill();
    fireEvent.change(screen.getByLabelText("Monto *"), { target: { value } });
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent("Completa línea POA"); expect(api.writes).toHaveLength(0);
  });

  it("no oculta coincidencia fiscal ni ofrece registro", async () => {
    server("PROFESSIONAL_FEE_RECEIPT", [], [review({ duplicate_classification_reason: "FISCAL_MATCH" })]); render(<Workspace />);
    expect(await screen.findByText(/Existe una coincidencia fiscal/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Registrar gasto" })).not.toBeInTheDocument();
  });

  it("mantiene confirmación histórica y categorías fiscales fuera de la vía manual", () => {
    const confirmed = review(); confirmed.receipt.confirmed_at = "2026-10-20";
    expect(isFileManualEligible(document(), confirmed)).toBe(false);
    expect(isFileManualEligible(document("INVOICE"))).toBe(false);
    expect(isFileManualEligible(document("SALES_RECEIPT"))).toBe(false);
    expect(isFileManualEligible(document("RECEIPT"))).toBe(false);
    expect(strictExpenseAmount("1e2")).toBeNull();
    expect(isFileManualEligible({ ...document(), document_category_normalized: "INVOICE" })).toBe(false);
    expect(isFileManualEligible({ ...document(), document_category_normalized: "UNKNOWN_FISCAL" })).toBe(false);
    expect(isFileManualEligible({ ...document(), deleted_at: "2026-10-22" })).toBe(false);
    expect(isFileManualEligible({ ...document(), document_purpose: "EXTRA" })).toBe(false);
  });

  it("Tu avance cuenta fila manual una vez sin inventar confirmación OCR", () => {
    const saved = row(); const current = { ...report(), rows: [saved], totals: { ...report().totals, total_amount: 120.5 } };
    const historical = review();
    const vm = buildSettlementPreparationVm({ request, report: current, documents: [document()], receipts: [historical], activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true });
    expect(vm.lineTasks[0].state).toBe("complete"); expect(vm.totals.reportedAmount).toBe(120.5);
    expect(vm.progress?.tasks.find(item => item.id === "receipts")?.label).toBe("Comprobantes y gastos registrados");
  });

  it("selecciona otra POA entre varias, muestra el archivo una sola vez y reasigna por PATCH", async () => {
    const api = server("CASH_RECEIPT");
    const first = request.allocations[0];
    const multi = { ...request, allocations: [first, ...[2, 3, 4].map(index => ({ ...first, id: `allocation-${index}`, budget_planning_line_id: `planning-${index}` }))] };
    const view = render(<Workspace currentRequest={multi} />);
    expect(await screen.findByRole("button", { name: "Registrar gasto" })).toBeDisabled();
    expect(screen.getByText("Selecciona una línea POA para registrar el gasto.")).toBeVisible();
    const { user, dialog } = await openAndFill(2);
    expect(api.writes).toHaveLength(0);
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 2:");
    expect(screen.getByText(/Asignación pendiente. Se asignará al guardar el gasto/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.writes[0].body.request_allocation_id).toBe("allocation-2");
    expect(screen.getAllByRole("button", { name: "Editar gasto" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Guardar POA de/ })).not.toBeInTheDocument();
    view.unmount(); render(<Workspace currentRequest={multi} />);
    expect(await screen.findByRole("combobox", { name: /POA de/ })).toHaveTextContent("Línea 2:");
    await user.click(screen.getByRole("combobox", { name: /POA de/ }));
    await user.click(await screen.findByRole("option", { name: /Línea 1:/ }));
    expect(api.writes).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Editar gasto" }));
    expect(screen.getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 1:");
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(api.writes).toHaveLength(2));
    expect(api.writes[1].method).toBe("PATCH");
    expect(api.writes[1].body.request_allocation_id).toBe(first.id);
    expect(api.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH" && !String(init.body).includes("request_document_id"))).toHaveLength(0);
  });

  it.each(["session", "lease"] as const)("limpia la selección pendiente de tarjeta al cambiar %s", async change => {
    server();
    const multi = { ...request, allocations: [request.allocations[0], { ...request.allocations[0], id: "allocation-2" }] };
    const view = render(<Workspace currentRequest={multi} />); const user = userEvent.setup();
    await user.click(await screen.findByRole("combobox", { name: /POA de/ }));
    await user.click(await screen.findByRole("option", { name: /Línea 2:/ }));
    expect(screen.getByRole("button", { name: "Registrar gasto" })).toBeEnabled();
    if (change === "lease") view.rerender(<Workspace currentRequest={{ ...multi, giof_work: { pool: "REXAN", assignmentVersion: "new-lease", canAcquire: false, canEdit: true, readOnly: false } }} />);
    else act(() => { useAuthStore.getState().setAuth(actor, "new-session-token"); });
    await waitFor(() => expect(screen.getByRole("combobox", { name: /POA de/ })).toHaveTextContent("Sin POA asignado"));
    expect(screen.getByRole("button", { name: "Registrar gasto" })).toBeDisabled();
  });

  it("no cierra ni anuncia éxito con lectura posterior sin la fila guardada", async () => {
    const api = server(); api.setMode("stale"); render(<Workspace />);
    const { user } = await openAndFill(); await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await screen.findByRole("button", { name: "Actualizar informe" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Monto *")).toHaveValue("120.50");
    expect(api.writes).toHaveLength(1);
  });

  it("descarta respuesta tardía cuando cambia la sesión", async () => {
    const api = server(); api.setMode("delayed"); render(<Workspace />);
    const { user } = await openAndFill(); await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(api.writes).toHaveLength(1));
    await act(async () => { useAuthStore.setState({ user: null, accessToken: null }); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const readsBefore = api.fetch.mock.calls.filter(([url]) => String(url).endsWith("/rendition-report")).length;
    await act(async () => { api.completeWrite(); });
    expect(api.fetch.mock.calls.filter(([url]) => String(url).endsWith("/rendition-report"))).toHaveLength(readsBefore);
    expect(api.writes).toHaveLength(1);
  });

  it.each(["actor", "relogin", "lease"] as const)("misma solicitud: cambio de %s limpia el diálogo y cerca el guardado tardío", async change => {
    useAuthStore.getState().setAuth(actor, "synthetic-token", { sessionExpiresAt: "2026-10-23T00:00:00Z" });
    const api = server(); api.setMode("delayed"); const view = render(<Workspace />);
    const { user } = await openAndFill();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(api.writes).toHaveLength(1));
    if (change === "lease") {
      view.rerender(<Workspace currentRequest={{ ...request, giof_work: { pool: "REXAN", assignmentVersion: "new-lease", canAcquire: false, canEdit: true, readOnly: false } }} />);
    } else {
      act(() => {
        // Un login nuevo del mismo actor cierra la sesión anterior antes de guardar la nueva.
        if (change === "relogin") useAuthStore.getState().clearAuth();
        useAuthStore.getState().setAuth({ ...actor, id: change === "actor" ? "other-owner" : actor.id }, "synthetic-token",
          { sessionExpiresAt: change === "relogin" ? "2026-10-24T00:00:00Z" : "2026-10-23T00:00:00Z" });
      });
    }
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const readsBefore = api.fetch.mock.calls.filter(([url]) => String(url).endsWith("/rendition-report")).length;
    await act(async () => { api.completeWrite(); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.fetch.mock.calls.filter(([url]) => String(url).endsWith("/rendition-report"))).toHaveLength(readsBefore);
    expect(api.writes).toHaveLength(1);
  });
});
