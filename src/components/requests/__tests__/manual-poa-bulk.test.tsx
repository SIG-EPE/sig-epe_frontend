import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestDocumentsCard } from "../request-documents-card";
import { RequestPoaSelect } from "../request-poa-select";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport } from "@/hooks/use-requests";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { RequestDocument, RequestReceiptReview, RequestRenditionReport, RequestRenditionRow } from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";
import { emptyRefund } from "@/test-utils/global-refund";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const base = makeEditor({ id: "request-bulk", requester_id: "owner", request_type: "ADVANCE_SETTLEMENT", status: "DRAFT", currency: "USD" });
const allocation = { ...base.allocations[0], payment_request_id: base.id, currency: "USD" as const };
const request = { ...base, allocations: [allocation, { ...allocation, id: "poa-2" }] };
function document(id: string, category: RequestDocument["document_category"]): RequestDocument {
  return { id, payment_request_id: request.id, document_category: category, scope_type: "REQUEST", original_filename: `${id}.pdf`, safe_filename: `${id}.pdf`, mime_type: "application/pdf", size_bytes: 4, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-22" };
}
function Workspace({ current = request }) {
  const documents = useRequestDocuments(current.id);
  const receipts = useRequestReceiptReviews(current.id);
  const report = useRequestRenditionReport(current.id);
  return <RequestDocumentsCard request={current} documentsResource={documents} receiptsResource={receipts} reportResource={report} />;
}
function server(mixed = false, failFiscal = false, missingReport = false) {
  const documents = [document("rhe", "PROFESSIONAL_FEE_RECEIPT"), document(mixed ? "invoice" : "cash", mixed ? "INVOICE" : "CASH_RECEIPT")];
  const receipts: RequestReceiptReview[] = mixed ? [{ receipt: { id: "invoice-reading", request_id: request.id, document_id: "invoice", receipt_type: "INVOICE", request_allocation_id: null, confirmed_at: null, confirmed_by_id: null, issuer_document_type: "RUC", issuer_document_number: "20100000001", issuer_name: "Proveedor", series: "F001", number: "1", issue_date: "2026-10-22", amount: 10, currency: "USD", duplicate_status: "CLEAR", ocr_status: "SUCCESS", corrected_fields: null }, latest_extraction: null, duplicate_candidates: [] }] : [];
  const report: RequestRenditionReport = { id: "report", request_id: request.id, status: "DRAFT", total_amount: 0, currency: "USD", settlement_report_document_id: null, drive_sync_status: "SYNC_PENDING", drive_sync_error: null, submitted_at: null, exported_at: null, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] };
  const writes: { path: string; method: string; body: Record<string, unknown> }[] = [];
  const json = (value: unknown) => new Response(JSON.stringify({ data: value }), { headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    if (method === "POST" || method === "PATCH") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      writes.push({ path, method, body });
      if (path.includes("/receipts/")) {
        if (failFiscal) return new Response(JSON.stringify({ message: "No se pudo asignar" }), { status: 500 });
        receipts[0].receipt.request_allocation_id = String(body.request_allocation_id);
        return json(receipts[0]);
      }
      const row = { ...body, id: `row-${writes.length}`, request_id: request.id, report_id: report.id, row_type: "MANUAL_EXTRA", currency: "USD", request_receipt_id: null, request_ocr_extraction_id: null } as RequestRenditionRow;
      report.rows = method === "PATCH" ? report.rows.map(previous => previous.request_document_id === row.request_document_id ? { ...previous, ...row, id: previous.id } : previous) : [...report.rows, row];
      return json(row);
    }
    if (path.endsWith("/documents")) return json(documents);
    if (path.endsWith("/receipts")) return json(receipts);
    if (path.endsWith("/rendition-report")) return json(missingReport ? null : report);
    // Guardar verifica también estos recursos; raíz ausente no requiere PATCH de conciliación.
    if (path.endsWith("/refunds")) return json({ ...emptyRefund(), currency: "USD",
      sources: emptyRefund().sources.map(source => ({ ...source, currency: "USD" })) });
    if (path.endsWith("/settlement-context")) return json({ settlement: { id: request.id, request_type: "ADVANCE_SETTLEMENT", status: "DRAFT", currency: "USD" }, original_advance: { id: "original-advance" } });
    return new Response("{}", { status: 404 });
  }));
  return { writes, documents, receipts, report };
}
function existingRow(): RequestRenditionRow {
  return { id: "existing-rhe", report_id: "report", request_id: request.id, request_document_id: "rhe", request_allocation_id: allocation.id!, request_receipt_id: null, request_ocr_extraction_id: null, row_type: "MANUAL_EXTRA", purchase_date: "2026-10-21", provider_name: "Anterior", detail: "Concepto anterior", receipt_number: null, amount: 37.5, currency: "USD", review_status: "REVIEWED", source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: "rhe", request_allocation_id: allocation.id!, currency: "USD" }, created_at: "2026-10-21", updated_at: "2026-10-21" };
}
beforeEach(() => {
  clearQueryCache();
  useAuthStore.setState({ user: { id: "owner", firstName: "Prueba", lastName: "Manual", email: null, documentNumber: "00000000", role: { code: "SOLICITANTE_EPE", name: "Solicitante" }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic-token", isLoading: false });
  // Radix necesita las propiedades de MouseEvent en los eventos pointer de jsdom.
  vi.stubGlobal("PointerEvent", MouseEvent);
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { value: vi.fn(), configurable: true });
});
it("Select real: ArrowDown, typeahead, Enter y Escape restauran foco y conservan título completo", async () => {
  function Selector() {
    const [value, setValue] = useState("");
    return <RequestPoaSelect allocations={request.allocations} value={value} onValueChange={setValue} label="POA teclado" />;
  }
  render(<Selector />);
  const user = userEvent.setup();
  const trigger = screen.getByRole("combobox", { name: "POA teclado" });
  trigger.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("listbox")).toBeVisible();
  const second = screen.getByRole("option", { name: /Línea 2:/ });
  expect(second).toHaveClass("whitespace-normal", "break-words");
  await user.keyboard("Línea 2");
  await waitFor(() => expect(second).toHaveFocus());
  const fullTitle = second.getAttribute("title");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(trigger).toHaveTextContent("Línea 2:");
  expect(trigger).toHaveAttribute("title", fullTitle);
  expect(trigger).toHaveAccessibleDescription(fullTitle!);
  await user.keyboard("{ArrowDown}{ArrowUp}{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(trigger).toHaveTextContent("Línea 2:");
});
afterEach(() => { cleanup(); clearQueryCache(); vi.unstubAllGlobals(); });
async function stageBoth() {
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getAllByRole("checkbox", { name: /para asignar POA/ })).toHaveLength(2));
  await waitFor(() => expect(screen.getAllByRole("checkbox", { name: /para asignar POA/ })[0]).toBeEnabled());
  for (const checkbox of screen.getAllByRole("checkbox", { name: /para asignar POA/ })) await user.click(checkbox);
  expect(screen.getByText("2 comprobantes seleccionados")).toBeVisible();
  await user.click(screen.getByRole("combobox", { name: "POA para seleccionados" }));
  const content = screen.getByRole("listbox");
  expect(content.style.width).toBe("var(--radix-select-trigger-width)");
  expect(content.style.maxHeight).toContain("--radix-select-content-available-height");
  expect(content.style.maxWidth).toContain("100vw");
  const option = screen.getByRole("option", { name: /Línea 2:/ });
  expect(option).toHaveClass("whitespace-normal", "break-words");
  await user.click(option);
  await user.click(screen.getByRole("button", { name: "Asignar POA a seleccionados" }));
  return user;
}
it("prepara RHE y CASH juntos sin escrituras; cada formulario crea exactamente su gasto y recibe POA readonly", async () => {
  const api = server(); render(<Workspace />);
  const user = await stageBoth();
  expect(screen.getByText("POA preparada para 2 archivos. Se guardará al registrar cada gasto.")).toBeVisible();
  expect(api.writes).toHaveLength(0);
  for (const name of ["rhe.pdf", "cash.pdf"]) {
    const selector = screen.getByRole("combobox", { name: `POA de ${name}` });
    expect(selector).toHaveTextContent("Línea 2:");
    expect(selector.getAttribute("title")).toContain("Mes:");
    expect(selector).toHaveClass("min-w-0", "max-w-full");
  }
  for (let index = 0; index < 2; index++) {
    await user.click(screen.getAllByRole("button", { name: "Registrar gasto" })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 2:");
    for (const [label, value] of [["Fecha *", "2026-10-22"], ["Proveedor o beneficiario *", "Persona"], ["Concepto del gasto *", "Movilidad"], ["Monto *", "12.50"]]) fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    await user.click(within(dialog).getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.writes).toHaveLength(index + 1);
  }
  expect(api.writes.map(write => write.method)).toEqual(["POST", "POST"]);
  expect(new Set(api.writes.map(write => write.body.request_document_id))).toEqual(new Set(["rhe", "cash"]));
  expect(api.writes.every(write => write.body.request_allocation_id === "poa-2")).toBe(true);
});
it.each([false, true])("lote mixto sólo PATCH fiscal y prepara manual; fallo fiscal=%s conserva selección fallida", async fail => {
  const api = server(true, fail); render(<Workspace />);
  await stageBoth();
  await waitFor(() => expect(api.writes).toHaveLength(1));
  expect(api.writes[0]).toMatchObject({ path: expect.stringContaining("/receipts/invoice-reading"), method: "PATCH", body: { request_allocation_id: "poa-2" } });
  expect(screen.getByText("POA preparada para 1 archivos. Se guardará al registrar cada gasto.")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "POA de rhe.pdf" })).toHaveTextContent("Línea 2:");
  if (fail) {
    await waitFor(() => expect(screen.getByRole("button", { name: "Reintentar POA fallidos" })).toBeEnabled());
    expect(screen.getByRole("checkbox", { name: /Seleccionar invoice.pdf/ })).toBeChecked();
    expect(screen.queryByText(/POA fiscal guardada y verificada/)).not.toBeInTheDocument();
  } else await screen.findByText("POA fiscal guardada y verificada en 1 comprobantes.");
  expect(api.writes).toHaveLength(1);
});
it.each([false, true])("manual existente en lote mixto: sólo Save individual reasigna sin cambiar finanzas; fallo fiscal=%s", async fail => {
  const api = server(true, fail);
  const saved = existingRow();
  api.report.rows = [saved];
  const view = render(<Workspace />);
  const user = await stageBoth();
  await waitFor(() => expect(api.writes).toHaveLength(1));
  expect(api.writes[0].path).toContain("/receipts/invoice-reading");
  expect(api.report.rows).toEqual([saved]);
  if (fail) {
    await waitFor(() => expect(screen.getByRole("button", { name: "Reintentar POA fallidos" })).toBeEnabled());
    expect(screen.getByRole("checkbox", { name: /Seleccionar invoice.pdf/ })).toBeChecked();
  } else await screen.findByText("POA fiscal guardada y verificada en 1 comprobantes.");
  await user.click(screen.getByRole("button", { name: "Editar gasto" }));
  let dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
  expect(within(dialog).getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 2:");
  expect(within(dialog).getByLabelText("Monto *")).toHaveValue("37.5");
  fireEvent.change(within(dialog).getByLabelText("Monto *"), { target: { value: "999" } });
  await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  expect(api.writes).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Editar gasto" }));
  dialog = screen.getByRole("dialog");
  expect(within(dialog).getByLabelText("Monto *")).toHaveValue("37.5");
  expect(within(dialog).getByLabelText("Línea POA del gasto")).toHaveTextContent("Línea 2:");
  await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  // Salir de la tarjeta descarta la preparación local y recupera la POA guardada.
  view.unmount();
  render(<Workspace />);
  expect(await screen.findByRole("combobox", { name: "POA de rhe.pdf" })).toHaveTextContent("Línea 1:");
  await stageBoth();
  await user.click(screen.getByRole("button", { name: "Editar gasto" }));
  dialog = screen.getByRole("dialog");
  const beforeSave = api.writes.length;
  expect(api.writes.every(write => write.path.includes("/receipts/"))).toBe(true);
  await user.click(within(dialog).getByRole("button", { name: "Guardar gasto" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(api.writes).toHaveLength(beforeSave + 1);
  expect(api.writes.at(-1)).toMatchObject({ method: "PATCH", path: expect.stringContaining("/rows/existing-rhe"), body: { request_document_id: "rhe", request_allocation_id: "poa-2", amount: 37.5, provider_name: "Anterior", detail: "Concepto anterior", purchase_date: "2026-10-21" } });
  expect(api.writes.some(write => write.method === "POST")).toBe(false);
}, 15000);
it.each(["foreign", "deleted", "EXTRA", "duplicate", "missing-report"] as const)("selección global manual falla cerrada: %s", async guard => {
  const api = server(false, false, guard === "missing-report");
  if (guard === "foreign") api.documents[0].payment_request_id = "foreign";
  if (guard === "deleted") api.documents[0].deleted_at = "2026-10-22";
  if (guard === "EXTRA") api.documents[0].document_purpose = "EXTRA";
  if (guard === "duplicate") api.report.rows = [existingRow(), { ...existingRow(), id: "duplicate-row" }];
  render(<Workspace />);
  await screen.findByRole("combobox", { name: "POA para seleccionados" });
  if (guard === "missing-report") await screen.findAllByText("No se pudo verificar el informe y las lecturas del archivo.");
  else await waitFor(() => expect(screen.getByRole("checkbox", { name: /Seleccionar cash.pdf/ })).toBeEnabled());
  await waitFor(() => {
    const checkbox = screen.queryByRole("checkbox", { name: /Seleccionar rhe.pdf/ });
    if (checkbox) expect(checkbox).toBeDisabled();
    else expect(screen.queryByRole("checkbox", { name: /Seleccionar rhe.pdf/ })).not.toBeInTheDocument();
  });
  expect(screen.getByRole("button", { name: "Asignar POA a seleccionados" })).toBeDisabled();
  expect(api.writes).toHaveLength(0);
});
it.each(["lease", "request", "actor"])("cambio de %s limpia preselección y POA preparada", async context => {
  const api = server(); const view = render(<Workspace />); await stageBoth();
  if (context === "actor") act(() => useAuthStore.setState({ user: { ...useAuthStore.getState().user!, id: "another-actor" }, accessToken: "another-synthetic-session" }));
  else view.rerender(<Workspace current={context === "request" ? { ...request, id: "another-request" } : { ...request, giof_work: { ...request.giof_work!, assignmentVersion: "99" } }} />);
  await waitFor(() => expect(screen.queryByText(/POA preparada para/)).not.toBeInTheDocument());
  const selector = screen.queryByRole("combobox", { name: "POA de rhe.pdf" });
  if (selector) expect(selector).toHaveTextContent("Sin POA asignado");
  if (context === "actor") expect(screen.queryByRole("combobox", { name: "POA para seleccionados" })).not.toBeInTheDocument();
  else expect(screen.getByText("0 comprobantes seleccionados")).toBeVisible();
  expect(api.writes).toHaveLength(0);
});
