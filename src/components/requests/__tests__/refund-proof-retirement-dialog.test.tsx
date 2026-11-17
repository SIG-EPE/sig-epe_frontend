import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileManualExpenseDialog } from "../file-manual-expense-dialog";
import { api } from "@/lib/api-client";
import { parseGlobalRefundRead } from "@/lib/global-refund";
import { useAuthStore } from "@/stores/auth-store";
import { clearQueryCache } from "@/lib/query-cache";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import { makeEditor } from "./fixtures/editor-fixtures";
import type { AuthUser } from "@/types/auth";
import type { useRequestRenditionReport } from "@/hooks/use-requests";
import type { RequestDocument, RequestRenditionReport, RequestRenditionRow } from "@/types/requests";

const actions = vi.hoisted(() => ({ updateRow: vi.fn(), createManualRow: vi.fn() }));
vi.mock("@/hooks/use-requests", () => ({ useRequestRenditionReportActions: () => actions }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const actor = { id: "owner", role: { code: "SOLICITANTE_EPE" } } as AuthUser;
const base = makeEditor({ id: "request", requester_id: "owner", request_type: "ADVANCE_SETTLEMENT", status: "OBSERVED", currency: "PEN" });
const request = { ...base, allocations: base.allocations.map(a => ({ ...a, payment_request_id: "request", currency: "PEN" as const })) };
const document = { id: "expense", payment_request_id: "request", document_category: "CASH_RECEIPT", safe_filename: "gasto.pdf", original_filename: "gasto.pdf", upload_status: "PERMANENT" } as RequestDocument;
const row = { id: "row", request_id: "request", request_document_id: "expense", request_allocation_id: request.allocations[0].id,
  row_type: "MANUAL_EXTRA", purchase_date: "2026-10-22", provider_name: "Beneficiario", detail: "Movilidad", receipt_number: null,
  amount: 258, currency: "PEN" } as RequestRenditionRow;

interface SaveOptions { reload?: boolean; outcome?: "RETURN" | "EXACT" | "EXCESS" | null; failOnce?: boolean; positive?: boolean; holdFinal?: boolean; lostReceipt?: boolean; sourceLabels?: boolean; filename?: string; multiple?: boolean; postDeleteNullOnce?: boolean; retirementFailure?: "legacy-stale" | "typed-stale" | "network" | "other-conflict" }
function setup(linked = true, message = "Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar.", options: SaveOptions = {}) {
  let report = { id: "report", request_id: "request", currency: "PEN", status: "OBSERVED", rows: [row], allocation_coverage: [] } as unknown as RequestRenditionReport;
  let documents = [refundProof("proof", { upload_status: "PERMANENT", safe_filename: "generated-unique-prefix-constancia.pdf", original_filename: options.filename ?? "constancia.pdf" }), document,
    refundProof("payment", { document_category: "PAYMENT_PROOF", upload_status: "PERMANENT" })];
  let refund = { ...emptyRefund(), current_outcome: "RETURN" as "RETURN" | "EXACT" | "EXCESS" | null, refund_id: linked ? "root" : null, revision: linked ? "1" : "0",
    sources: [{ ...refundSource("A", "42.00"), ...(options.sourceLabels === false ? { line_code: null, resource_description: null } : {}) }], required: "42.00", registered: linked ? "42.00" : "0.00", pending: linked ? "0.00" : "42.00",
    evidence_contract_version: 2, evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY" as const, rollout_ready: true },
    movements: linked ? [{ id: "op42", actual_amount: "42.00", justification: "Declaración errónea", operation_reference: null, document_ids: ["proof"],
      splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00", justification: "Nota", justification_inherited: false }],
      document_coverage: [{ document_id: "proof", scope: "SPECIFIC" as const, source_allocation_ids: ["source-A"] }] }] : [] };
  if (options.multiple && linked) {
    const movement = refund.movements[0];
    refund.movements = [movement, { ...movement, id: "op-second", document_ids: ["proof-second"],
      document_coverage: [{ document_id: "proof-second", scope: "SPECIFIC" as const, source_allocation_ids: ["source-A"] }] }]
      .map(m => ({ ...m, actual_amount: "21.00", splits: m.splits.map(s => ({ ...s, amount: "21.00", amount_pen: "21.00" })) }));
    documents.push(refundProof("proof-second", { upload_status: "PERMANENT", original_filename: "segunda-constancia.pdf" }));
  }
  const trace: string[] = [];
  let retired = Boolean(options.reload);
  let failed = false;
  let normalPatched = false;
  let postDeleteNull = false;
  let deletionCount = 0;
  let releaseFinal: (() => void) | undefined;
  let settlementStatus = "OBSERVED";
  if (options.reload) {
    documents = documents.filter(d => d.id !== "proof");
    refund = { ...refund, revision: "2", movements: [], registered: "0.00", captured_plan_fingerprint: "d".repeat(64) };
  }
  const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    trace.push(`${method}:${path}`);
    if (method === "PATCH" && path.endsWith("/rows/row")) {
      if (!retired) return new Response(JSON.stringify({ statusCode: 409, code: "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", message }), { status: 409 });
      const payload = JSON.parse(String(init?.body)) as Partial<RequestRenditionRow>;
      report = { ...report, rows: [{ ...row, ...payload }] };
      const outcome = options.outcome === undefined ? "EXACT" : options.outcome;
      refund = { ...refund, current_outcome: outcome, report_revision: "e".repeat(64), plan_fingerprint: "f".repeat(64),
        reconciliation_required: true, captured_plan_fingerprint: "d".repeat(64), required: outcome === "RETURN" ? "42.00" : "0.00",
        pending: outcome === "RETURN" ? "42.00" : "0.00", registered: options.positive ? "42.00" : "0.00" };
      return json(report.rows[0]);
    }
    if (method === "PATCH" && path.endsWith("/refunds")) {
      const command = JSON.parse(String(init?.body)) as { command_intent?: string; reconcile_plan_fingerprint: string };
      if (command.command_intent === "RETIREMENT_ONLY") {
        if (options.retirementFailure && !failed) {
          failed = true;
          if (options.retirementFailure === "network") throw new TypeError("Synthetic lost receipt");
          if (options.retirementFailure === "other-conflict") return new Response(JSON.stringify({ code: "CONFLICT", message: "Otro conflicto" }), { status: 409 });
          refund = { ...refund, report_revision: "c".repeat(64), plan_fingerprint: "d".repeat(64) };
          return new Response(JSON.stringify({ code: options.retirementFailure === "typed-stale" ? "GLOBAL_REFUND_REVISION_STALE" : "CONFLICT",
            message: options.retirementFailure === "typed-stale" ? "Revision changed" : "GLOBAL_REFUND_REVISION_STALE", retryable: false }), { status: 409 });
        }
        refund = { ...refund, revision: "2", movements: [], registered: "0.00", pending: "42.00", captured_plan_fingerprint: command.reconcile_plan_fingerprint }; retired = true;
      } else {
        if (options.failOnce && !failed) { failed = true; throw new TypeError("Synthetic network failure"); }
        refund = { ...refund, revision: "3", reconciliation_required: false, captured_plan_fingerprint: command.reconcile_plan_fingerprint };
        normalPatched = true;
        if (options.lostReceipt && !failed) { failed = true; throw new TypeError("Synthetic lost receipt"); }
      }
      return json({ revision: refund.revision });
    }
    if (method === "DELETE") {
      documents = documents.filter(d => d.id !== path.split("/").at(-1));
      deletionCount++;
      // Semántica GET del servidor: las pruebas activas participan en los tres hashes.
      refund = { ...refund, source_fingerprint: String(deletionCount).repeat(64), plan_fingerprint: "e".repeat(64),
        report_revision: "f".repeat(64), reconciliation_required: true };
      postDeleteNull = Boolean(options.postDeleteNullOnce);
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/refunds")) {
      if (postDeleteNull) { postDeleteNull = false; return json({ ...refund, current_outcome: null }); }
      if (options.holdFinal && normalPatched) await new Promise<void>(resolve => { releaseFinal = resolve; });
      return json(refund);
    }
    if (path.endsWith("/documents")) return json(documents);
    if (path.endsWith("/rendition-report")) return json(report);
    if (path.endsWith("/settlement-context")) return json({ settlement: { id: "request", request_type: "ADVANCE_SETTLEMENT", status: settlementStatus, currency: "PEN" }, original_advance: { id: "advance" }, rexan: { outcome: "DEVOLUCION" } });
    throw new Error(`Unexpected ${method}:${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  actions.updateRow.mockImplementation((id: string, rowId: string, payload: unknown) => api.patch(`/requests/${id}/rendition-report/rows/${rowId}`, payload));
  const reportResource = { report, isLoading: false, isRefreshing: false, error: null, refetchOrThrow: vi.fn(async () => api.get<RequestRenditionReport>("/requests/request/rendition-report")) } as unknown as ReturnType<typeof useRequestRenditionReport>;
  const onClose = vi.fn();
  render(<FileManualExpenseDialog request={request} document={document} row={row} lockedAllocationId={row.request_allocation_id} reportResource={reportResource} onClose={onClose} />);
  fireEvent.change(screen.getByLabelText("Monto *"), { target: { value: "300" } });
  return { trace, fetchMock, onClose, documents: () => documents, releaseFinal: () => releaseFinal?.(),
    setRefund: (patch: Partial<typeof refund>) => { refund = { ...refund, ...patch }; },
    setSettlementStatus: (status: string) => { settlementStatus = status; } };
}
async function openRetirement(filename = "constancia.pdf") {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
  const trigger = await screen.findByRole("button", { name: "Retirar constancias" });
  expect(trigger).toHaveAttribute("data-variant", "destructive");
  await user.click(trigger);
  const child = screen.getByRole("dialog", { name: "Retirar constancias" });
  await within(child).findByText(filename);
  return { user, child };
}
beforeEach(() => {
  clearQueryCache(); vi.clearAllMocks(); useAuthStore.setState({ user: actor, accessToken: "synthetic", isLoading: false });
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
});
afterEach(() => { cleanup(); clearQueryCache(); vi.unstubAllGlobals(); });

describe("retirement is not offered to admin or auditor on a REXAN they do not own", () => {
  it.each(["ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("%s non-owner sees the financial rejection without «Retirar constancias»", async role => {
    useAuthStore.setState({ user: { id: "oversight-1", role: { code: role } } as AuthUser });
    setup();
    await userEvent.setup().click(screen.getByRole("button", { name: "Guardar gasto" }));
    expect(await screen.findByText(/Quedaría en EXACTO/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retirar constancias" })).not.toBeInTheDocument();
  });

  it("an owner ADMIN keeps «Retirar constancias» on its own REXAN", async () => {
    useAuthStore.setState({ user: { id: "owner", role: { code: "ADMIN_SISTEMA" } } as AuthUser });
    setup();
    await userEvent.setup().click(screen.getByRole("button", { name: "Guardar gasto" }));
    expect(await screen.findByRole("button", { name: "Retirar constancias" })).toBeInTheDocument();
  });
});

describe("retirement errors stay in plain language", () => {
  const technicalText = /v2|PATCH|snapshot|TOTAL|EXACT|EXCESS|servidor/;
  const noWrite = { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [1], storage_state: "READY" as const, rollout_ready: true };

  it("a preview that cannot be verified asks to refresh without technical words", async () => {
    const h = setup(); const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    h.setSettlementStatus("DRAFT");
    await user.click(await screen.findByRole("button", { name: "Retirar constancias" }));
    const child = screen.getByRole("dialog", { name: "Retirar constancias" });
    expect(await within(child).findByText("No pudimos verificar el retiro. Actualiza la página y vuelve a intentarlo.")).toBeVisible();
    expect(child.textContent).not.toMatch(technicalText);
  });

  it("disables «Confirmar retiro» with a plain reason when the linked return cannot be retired yet", async () => {
    const h = setup(); h.setRefund({ evidence_capability: noWrite });
    const { user, child } = await openRetirement();
    expect(within(child).getByText("Este retiro todavía no está disponible. Avisa a Finanzas (GIOF).")).toBeVisible();
    const confirm = within(child).getByRole("button", { name: "Confirmar retiro" });
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription("Este retiro todavía no está disponible. Avisa a Finanzas (GIOF).");
    await user.click(confirm);
    expect(child.textContent).not.toMatch(technicalText);
    expect(h.trace.filter(t => t.startsWith("PATCH:") && t.endsWith("/refunds"))).toHaveLength(0);
  });

  it("a write capability lost after the preview blocks with a plain message and no write", async () => {
    const h = setup(); const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "Registro equivocado" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    h.setRefund({ evidence_capability: noWrite });
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    expect(await within(child).findByText("Este retiro todavía no está disponible. Avisa a Finanzas (GIOF).")).toBeVisible();
    expect(child.textContent).not.toMatch(technicalText);
    expect(h.trace.some(t => (t.startsWith("PATCH:") && t.endsWith("/refunds")) || t.startsWith("DELETE:"))).toBe(false);
  });
});

describe("Step2 actual mounted retirement UI + production client fetch", () => {
  it("post-DELETE null retains truthful committed progress; Verify only reads and returns to unsaved300", async () => {
    const h = setup(true, undefined, { postDeleteNullOnce: true });
    const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "motivo retiro 42" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await within(child).findByText(/Registro de devolución retirado.*Archivos retirados: 1\. Pendientes: 0/);
    expect(within(child).getByText("Devolución retirada: S/ 42.00")).toBeVisible();
    expect(within(child).queryByRole("button", { name: "Confirmar retiro" })).not.toBeInTheDocument();
    const before = h.trace.length;
    await user.click(within(child).getByRole("button", { name: "Verificar de nuevo" }));
    await screen.findByText("Constancias retiradas. El gasto editado sigue sin guardar.");
    expect(h.trace.slice(before)).toHaveLength(4);
    expect(h.trace.slice(before).every(t => t.startsWith("GET:"))).toBe(true);
    expect(h.trace.filter(t => t.startsWith("DELETE:"))).toHaveLength(1);
    expect(h.trace.filter(t => t.startsWith("PATCH:") && t.endsWith("/refunds"))).toHaveLength(1);
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    expect(actions.updateRow).toHaveBeenCalledTimes(1); expect(h.onClose).not.toHaveBeenCalled();
  });
  it.each(["legacy-stale", "typed-stale"] as const)("%s refreshes reads only and requires renewed consent and a new command", async retirementFailure => {
    const h = setup(true, undefined, { retirementFailure }); const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "motivo01" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await within(child).findByText("Los datos cambiaron. Actualiza la confirmación antes de retirar las constancias.");
    expect(within(child).getByText(/No se retiraron constancias\. Pendientes: 1/)).toBeVisible();
    expect(within(child).queryByText(/GLOBAL_REFUND_|BLOCKED|Cerrar no revierte/)).not.toBeInTheDocument();
    expect(within(child).queryByRole("button", { name: "Verificar de nuevo" })).not.toBeInTheDocument();
    const commands = () => h.fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH").map(([, init]) => JSON.parse(String(init?.body)));
    expect(commands()).toHaveLength(1); expect(h.trace.some(t => t.startsWith("DELETE:"))).toBe(false);
    const before = h.trace.length;
    await user.click(within(child).getByRole("button", { name: "Actualizar confirmación" }));
    await waitFor(() => expect(within(child).getByLabelText("Motivo del retiro")).toBeEnabled());
    expect(h.trace.slice(before).length).toBeGreaterThan(0);
    expect(h.trace.slice(before).every(t => t.startsWith("GET:"))).toBe(true);
    expect(commands()).toHaveLength(1);
    expect(within(child).getByRole("checkbox")).not.toBeChecked();
    expect(within(child).getByLabelText("Motivo del retiro")).toHaveValue("");
    expect(within(child).getByRole("button", { name: "Confirmar retiro" })).toBeDisabled();
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "Confirmación renovada" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await screen.findByText("Constancias retiradas. El gasto editado sigue sin guardar.");
    expect(commands()).toHaveLength(2);
    expect(commands()[1]).toMatchObject({ expected_report_revision: "c".repeat(64), expected_refund_revision: "1", reconcile_plan_fingerprint: "d".repeat(64) });
    expect(commands()[1].idempotency_key).not.toBe(commands()[0].idempotency_key);
    expect(actions.updateRow).toHaveBeenCalledTimes(1); expect(h.onClose).not.toHaveBeenCalled();
  });
  it.each(["network", "other-conflict"] as const)("%s cannot discard the captured retirement through stale refresh", async retirementFailure => {
    const h = setup(true, undefined, { retirementFailure }); const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "motivo01" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await within(child).findByRole("button", { name: "Verificar de nuevo" });
    expect(within(child).queryByRole("button", { name: "Actualizar confirmación" })).not.toBeInTheDocument();
    expect(h.trace.some(t => t.startsWith("DELETE:"))).toBe(false);
  });
  it("closing after rejected stale retirement does not claim a retirement was applied", async () => {
    const h = setup(true, undefined, { retirementFailure: "legacy-stale" }); const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "motivo01" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await within(child).findByRole("button", { name: "Actualizar confirmación" });
    await user.click(within(child).getByRole("button", { name: "Cancelar" }));
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.getByText("Al cerrar se descarta el gasto aún no guardado. Pulsa Cancelar otra vez para cerrar.")).toBeVisible();
    expect(screen.queryByText(/El retiro ya realizado/)).not.toBeInTheDocument();
    expect(h.trace.some(t => t.startsWith("DELETE:"))).toBe(false);
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    expect(h.onClose).not.toHaveBeenCalled();
  });
  it("cancel keeps300 and makes no retirement write or delete", async () => {
    const h = setup(); const { user, child } = await openRetirement();
    await user.click(within(child).getByRole("button", { name: "Cancelar" }));
    expect(screen.getByRole("dialog", { name: "Editar gasto" })).toBeVisible();
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    expect(h.trace.filter(t => !t.startsWith("GET:"))).toEqual(["PATCH:/requests/request/rendition-report/rows/row"]);
    expect(h.onClose).not.toHaveBeenCalled();
  });
  it("requires one explicit no-bank-transfer ACK and non-whitespace reason before any mutation", async () => {
    const h = setup(); const { user, child } = await openRetirement();
    const confirm = within(child).getByRole("button", { name: "Confirmar retiro" });
    expect(confirm).toHaveAttribute("data-variant", "destructive");
    expect(confirm).toHaveClass("bg-destructive", "text-white");
    const ack = within(child).getByRole("checkbox", { name: "Confirmo que este registro no corresponde a una transferencia bancaria realizada." });
    expect(within(child).getAllByRole("checkbox")).toHaveLength(1);
    expect(ack).not.toBeChecked();
    expect(ack).toHaveAttribute("data-slot", "checkbox");
    expect(within(child).queryByText(/DEMO|Sí hubo/)).not.toBeInTheDocument();
    expect(within(child).getByText("Si el dinero sí fue transferido, no continúes con este retiro.")).toBeVisible();
    expect(within(child).getByLabelText("Motivo del retiro")).toBeRequired();
    expect(within(child).getByLabelText("Motivo del retiro")).toHaveAttribute("maxlength", "1000");
    expect(confirm).toBeDisabled();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "Registro equivocado" } });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "   " } });
    await user.click(ack);
    expect(ack).toBeChecked();
    expect(confirm).toBeDisabled();
    await user.keyboard("[Space]");
    expect(ack).not.toBeChecked();
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(h.trace.filter(t => t.startsWith("PATCH:") || t.startsWith("DELETE:"))).toHaveLength(1);
  });
  it("confirmed linked cascade verifies DELETE, protects other files and retains unsaved300 without row replay", async () => {
    const h = setup(); const { user, child } = await openRetirement();
    expect(within(child).getByText("Devolución vinculada: S/ 42.00")).toBeVisible();
    expect(within(child).getByText("A — Recurso A: S/ 42.00")).toBeVisible();
    expect(within(child).queryByText(/op42|source-A|execution-A|Declaración errónea|Nota|generated-unique-prefix/)).not.toBeInTheDocument();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "  Registro equivocado, sin transferencia real.  " } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    expect(within(child).getByRole("button", { name: "Confirmar retiro" })).toBeEnabled();
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await screen.findByText("Constancias retiradas. El gasto editado sigue sin guardar.");
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    expect(screen.getByLabelText("Concepto del gasto *")).toHaveValue("Movilidad");
    expect(h.onClose).not.toHaveBeenCalled(); expect(actions.updateRow).toHaveBeenCalledTimes(1);
    expect(h.documents().map(d => d.id)).toEqual(["expense", "payment"]);
    const financial = h.fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH")!;
    expect(JSON.parse(String(financial[1]!.body))).toMatchObject({ command_intent: "RETIREMENT_ONLY", remove_movement_ids: ["op42"], retirement_confirmations: [{ movement_id: "op42", reason: "Registro equivocado, sin transferencia real.", confirmed_not_bank_transfer: true }] });
    const patchIndex = h.trace.findIndex(t => t.startsWith("PATCH:") && t.endsWith("/refunds"));
    const deleteIndex = h.trace.findIndex(t => t.startsWith("DELETE:"));
    expect(h.trace.slice(patchIndex + 1, deleteIndex).some(t => t.endsWith("/refunds"))).toBe(true);
    expect(h.trace.slice(deleteIndex + 1).some(t => t.endsWith("/documents"))).toBe(true);
    expect(h.trace.filter(t => t.startsWith("GET:"))).toHaveLength(16);
  });
  it("unlinked proof asks confirmation only and does not create financial root", async () => {
    const h = setup(false); const { user, child } = await openRetirement();
    expect(within(child).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(child).queryByText(/Devolución vinculada|registro de devolución/)).not.toBeInTheDocument();
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await screen.findByText("Constancias retiradas. El gasto editado sigue sin guardar.");
    expect(h.trace.some(t => t.startsWith("PATCH:") && t.endsWith("/refunds"))).toBe(false);
    expect(h.onClose).not.toHaveBeenCalled();
  });
  it("keeps the full original filename and omits technical source IDs when labels are unavailable", async () => {
    const filename = "Constancia_original_con_nombre_significativo_muy_largo_sin_recortar_identidad_del_archivo.pdf";
    setup(true, undefined, { sourceLabels: false, filename });
    const { child } = await openRetirement(filename);
    expect(within(child).getByText(filename)).toHaveAttribute("title", filename);
    expect(within(child).getByText(filename)).toHaveClass("break-words");
    expect(within(child).getByText("Importe distribuido: S/ 42.00")).toBeVisible();
    expect(within(child).queryByText(/source-A|execution-A|op42|Recurso A|generated-unique-prefix/)).not.toBeInTheDocument();
  });
  it("closing and reopening resets the reason and ACK without retirement writes", async () => {
    const h = setup(); const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "Registro equivocado" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Cancelar" }));
    await user.click(screen.getByRole("button", { name: "Retirar constancias" }));
    const reopened = screen.getByRole("dialog", { name: "Retirar constancias" });
    await within(reopened).findByText("constancia.pdf");
    expect(within(reopened).getByRole("checkbox")).not.toBeChecked();
    expect(within(reopened).getByLabelText("Motivo del retiro")).toHaveValue("");
    expect(within(reopened).getByRole("button", { name: "Confirmar retiro" })).toBeDisabled();
    expect(h.trace.filter(t => !t.startsWith("GET:"))).toEqual(["PATCH:/requests/request/rendition-report/rows/row"]);
  });
  it("lists each linked return and applies the single explicit consent to all of them", async () => {
    const h = setup(true, undefined, { multiple: true }); const { user, child } = await openRetirement();
    expect(within(child).getByText("Devolución 1: S/ 21.00")).toBeVisible();
    expect(within(child).getByText("Devolución 2: S/ 21.00")).toBeVisible();
    expect(within(child).getByText("segunda-constancia.pdf")).toBeVisible();
    expect(within(child).getByText("La confirmación se aplica a todas las devoluciones listadas.")).toBeVisible();
    expect(within(child).getAllByRole("checkbox")).toHaveLength(1);
    expect(within(child).queryByText(/op42|op-second|source-A|42.00/)).not.toBeInTheDocument();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "Ambos registros fueron equivocados." } });
    await user.click(within(child).getByText("Confirmo que este registro no corresponde a una transferencia bancaria realizada."));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await screen.findByText("Constancias retiradas. El gasto editado sigue sin guardar.");
    const financial = h.fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH")!;
    expect(JSON.parse(String(financial[1]!.body))).toMatchObject({ remove_movement_ids: ["op42", "op-second"], retirement_confirmations: [
      { movement_id: "op42", reason: "Ambos registros fueron equivocados.", confirmed_not_bank_transfer: true },
      { movement_id: "op-second", reason: "Ambos registros fueron equivocados.", confirmed_not_bank_transfer: true },
    ] });
    expect(h.documents().map(d => d.id)).toEqual(["expense", "payment"]);
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    expect(actions.updateRow).toHaveBeenCalledTimes(1);
  });
  it("unknown canonical outcome does not expose retirement action", async () => {
    setup(true, "Conflict Exception"); const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Retirar constancias" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
  });
  it("parser normalizes legacy outcome to null and rejects unknown enum", () => {
    expect(parseGlobalRefundRead(emptyRefund()).current_outcome).toBeNull();
    expect(() => parseGlobalRefundRead({ ...emptyRefund(), current_outcome: "DEVOLUCION" })).toThrow();
    expect(parseGlobalRefundRead({ ...emptyRefund(), current_outcome: "EXACT" }).current_outcome).toBe("EXACT");
  });
  it("normal Guardar after linked retirement awaits fresh empty reconciliation before closing", async () => {
    const h = setup(true, undefined, { holdFinal: true }); const { user, child } = await openRetirement();
    fireEvent.change(within(child).getByLabelText("Motivo del retiro"), { target: { value: "Declaración errónea, sin transferencia" } });
    await user.click(within(child).getByRole("checkbox", { name: /Confirmo/ }));
    await user.click(within(child).getByRole("button", { name: "Confirmar retiro" }));
    await screen.findByText("Constancias retiradas. El gasto editado sigue sin guardar.");
    expect(actions.updateRow).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(h.fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH")).toHaveLength(2));
    expect(h.onClose).not.toHaveBeenCalled();
    const commands = h.fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH").map(([, init]) => JSON.parse(String(init?.body)));
    expect(commands[1]).toMatchObject({ evidence_contract_version: 2, movements: [], remove_movement_ids: [], expected_refund_revision: "2", expected_report_revision: "e".repeat(64), reconcile_plan_fingerprint: "f".repeat(64) });
    expect(commands[1]).not.toHaveProperty("command_intent"); expect(commands[1]).not.toHaveProperty("retirement_confirmations");
    expect(commands[1].idempotency_key).not.toBe(commands[0].idempotency_key);
    expect(screen.queryByRole("button", { name: /Confirmar conciliación/ })).not.toBeInTheDocument();
    h.releaseFinal(); await waitFor(() => expect(h.onClose).toHaveBeenCalledTimes(1));
    expect(actions.updateRow).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])("postsave unknown retries only reconciliation, same key; lost receipt=%s", async lostReceipt => {
    const h = setup(true, undefined, { reload: true, failOnce: !lostReceipt, lostReceipt }); const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await screen.findByText("El gasto se guardó; falta confirmar la conciliación.");
    expect(screen.getByLabelText("Monto *")).toHaveValue("300");
    expect(screen.getByLabelText("Concepto del gasto *")).toHaveValue("Movilidad");
    expect(h.onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Verificar de nuevo" }));
    await waitFor(() => expect(h.onClose).toHaveBeenCalledTimes(1));
    expect(actions.updateRow).toHaveBeenCalledTimes(1);
    const commands = h.fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/refunds") && init?.method === "PATCH").map(([, init]) => init?.body);
    expect(commands).toHaveLength(lostReceipt ? 1 : 2);
    if (!lostReceipt) expect(commands[0]).toEqual(commands[1]);
  });
  it.each(["EXACT", "EXCESS", "RETURN"] as const)("reload recovery on explicit Guardar uses current %s, never historical RETURN", async outcome => {
    const h = setup(true, undefined, { reload: true, outcome }); const user = userEvent.setup();
    expect(h.trace).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(h.onClose).toHaveBeenCalledTimes(1));
    expect(actions.updateRow).toHaveBeenCalledTimes(1);
    expect(h.trace.filter(t => t.startsWith("PATCH:") && t.endsWith("/refunds"))).toHaveLength(outcome === "RETURN" ? 0 : 1);
    expect(h.trace.some(t => t.startsWith("DELETE:"))).toBe(false);
  });
  it.each(["null", "positive"])("postsave %s blocks final success without inferring from history", async failure => {
    const h = setup(true, undefined, { reload: true, outcome: failure === "null" ? null : "EXACT", positive: failure === "positive" }); const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Guardar gasto" }));
    await screen.findByText("El gasto se guardó; falta confirmar la conciliación.");
    expect(h.onClose).not.toHaveBeenCalled();
    expect(h.trace.filter(t => t.startsWith("PATCH:") && t.endsWith("/refunds"))).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Verificar de nuevo" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Verificar de nuevo" })).toBeEnabled());
    expect(actions.updateRow).toHaveBeenCalledTimes(1);
  });
});
