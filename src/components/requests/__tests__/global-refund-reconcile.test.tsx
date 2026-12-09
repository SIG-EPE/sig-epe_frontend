import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError } from "@/lib/api-client";
import { GlobalRefundEditor } from "@/components/requests/global-refund-editor";
import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { formatRequestCurrency } from "@/lib/requests";
import { emptyRefund as baseRefund, refundProof } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead, PatchGlobalRefundEvidenceInput } from "@/types/global-refund";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn() } };
});

const CURRENT_PLAN = "d".repeat(64);
const SAVED_PLAN = "b".repeat(64);
const proofs = ["proof1", "proof2"].map(id => refundProof(id, { upload_status: "PERMANENT" }));
const capability: NonNullable<GlobalRefundCurrentRead["evidence_capability"]> = { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true };

/** A saved refund whose plan changed after saving: the server asks for reconciliation. */
function changedPlanRefund(operations: 1 | 2 = 1): GlobalRefundCurrentRead {
  const base = baseRefund();
  const split = (code: string, amount: string) => ({ source_allocation_id: `source-${code}`, origin_execution_id: `execution-${code}`, amount, amount_pen: amount });
  return { ...base, evidence_contract_version: 2, evidence_capability: capability, refund_id: "refund", revision: "1", registered: "60.00", pending: "40.00",
    plan_fingerprint: CURRENT_PLAN, captured_plan_fingerprint: SAVED_PLAN, reconciliation_required: true, status: "PENDING", blockers: ["GLOBAL_REFUND_PLAN_CHANGED"],
    sources: base.sources.map(source => ({ ...source, remaining_return_amount: "0.00" })),
    movements: operations === 1
      ? [{ id: "movement-1", operation_reference: null, actual_amount: "60.00", justification: "Antes", document_ids: ["proof1"], splits: [split("C", "40.00"), split("D", "20.00")] }]
      : [
        { id: "movement-1", operation_reference: null, actual_amount: "40.00", justification: "Antes", document_ids: ["proof1"], splits: [split("C", "40.00")] },
        { id: "movement-2", operation_reference: null, actual_amount: "20.00", justification: "Antes", document_ids: ["proof2"], splits: [split("D", "20.00")] },
      ] };
}
function renderEditor(data = changedPlanRefund(1)) {
  return render(<GlobalRefundEditor context="reconcile" requestId="request" data={data} documents={proofs} documentsKnown canWrite unavailable={false}
    onRefresh={vi.fn().mockResolvedValue(data)} />);
}
function payload(index = 0) { return vi.mocked(api.patch).mock.calls[index][1] as PatchGlobalRefundEvidenceInput; }
async function editReference() {
  fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
  fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Referencia operación 1"), { target: { value: "000123" } });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Volver a la tabla" }));
}
const EXPLANATION = "Los gastos cambiaron después de guardar la devolución. Revisa los importes y vuelve a guardar para actualizarla.";

describe("saved refund that needs reconciliation", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    vi.mocked(api.get).mockReset();
    vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "2" });
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NO_NETWORK"); }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is editable, explains the change and sends the current plan fingerprint only when the user saves", async () => {
    renderEditor();
    expect(await screen.findByText(EXPLANATION)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("40.00");
    expect(api.patch).not.toHaveBeenCalled();
    await editReference();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload()).toMatchObject({ reconcile_plan_fingerprint: CURRENT_PLAN, expected_refund_revision: "1", remove_movement_ids: [] });
    expect(payload().movements.map(row => row.id)).toEqual(["movement-1"]);
    expect(payload().movements[0].operation_reference).toBe("000123");
  });

  it("lets the owner adopt the current plan with the saved operations unchanged", async () => {
    renderEditor();
    await screen.findByText(EXPLANATION);
    const save = screen.getByRole("button", { name: "Guardar devolución" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload()).toMatchObject({ reconcile_plan_fingerprint: CURRENT_PLAN });
    expect(payload().movements.map(row => [row.id, row.actual_amount])).toEqual([["movement-1", "60.00"]]);
  });

  it("deletes a saved operation and saves it with the current plan fingerprint", async () => {
    renderEditor(changedPlanRefund(2));
    await screen.findByText(EXPLANATION);
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 2" }));
    const retirement = within(screen.getAllByRole("dialog").at(-1)!);
    fireEvent.change(retirement.getByRole("textbox", { name: "Motivo de retirada" }), { target: { value: "No hubo transferencia real" } });
    fireEvent.click(retirement.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
    fireEvent.click(retirement.getByRole("button", { name: "Confirmar quitar operación" }));
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload()).toMatchObject({ reconcile_plan_fingerprint: CURRENT_PLAN, remove_movement_ids: ["movement-2"] });
    expect(payload().movements.map(row => row.id)).toEqual(["movement-1"]);
  });

  it("keeps every validation: an amount over the line's available balance cannot be saved", async () => {
    renderEditor();
    await screen.findByText(EXPLANATION);
    fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado C" }), { target: { value: "999" } });
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([
    ["GLOBAL_REFUND_SOURCE_CAP_EXCEEDED", "El monto de una línea supera lo que corresponde devolver en esa línea. Revisa los montos."],
    ["GLOBAL_REFUND_OVER_REGISTERED", "El monto registrado supera lo que tienes que devolver. Revisa los montos."],
  ])("an %s rejection shows the amount message and lets the user correct and save again", async (code, text) => {
    vi.mocked(api.patch).mockRejectedValueOnce(new ApiRequestError(409, { statusCode: 409, message: text, code, error: "Conflict", timestamp: "", path: "" }));
    renderEditor();
    await screen.findByText(EXPLANATION);
    await editReference();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/La rendición cambió mientras guardabas/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
    expect(payload(1).idempotency_key).not.toBe(payload(0).idempotency_key);
  });

  it("a real concurrent change keeps the concurrency message", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new ApiRequestError(409, { statusCode: 409, message: "x", code: "GLOBAL_REFUND_REVISION_STALE", error: "Conflict", timestamp: "", path: "" }));
    renderEditor();
    await screen.findByText(EXPLANATION);
    await editReference();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect(await screen.findByText(/La rendición cambió mientras guardabas/)).toBeInTheDocument();
  });

  it("an empty refund pending reconciliation stays locked", async () => {
    render(<GlobalRefundEditor context="locked" requestId="request" data={{ ...baseRefund(), evidence_capability: capability, reconciliation_required: true }} documents={proofs} documentsKnown canWrite unavailable={false} onRefresh={vi.fn()} />);
    await screen.findByText(/La fuente requiere conciliación explícita/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
  });

  it("the summary states the new amount to return instead of leaving a dead end", () => {
    const soles = (amount: number) => formatRequestCurrency(amount, "PEN").replace(/\s/g, " ");
    render(<GlobalRefundSummary data={changedPlanRefund(1)} error={null} loading={false} onRefresh={vi.fn()} />);
    expect(screen.getByText(`Agregaste o cambiaste comprobantes: ahora corresponde devolver ${soles(100)}. Ya registraste ${soles(60)}; falta registrar ${soles(40)}.`)).toBeInTheDocument();
    expect(screen.queryByText(/conciliar explícitamente/)).not.toBeInTheDocument();
  });
});
