import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api-client";
import { GlobalRefundEditor } from "@/components/requests/global-refund-editor";
import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { REFUND_LINE_CAP_MESSAGE, REFUND_TOTAL_CAP_MESSAGE } from "@/lib/global-refund-draft";
import { formatRequestCurrency } from "@/lib/requests";
import { refundProof, refundSource, registeredRefundRead } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead, PatchGlobalRefundInput } from "@/types/global-refund";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn() } };
});

afterEach(cleanup);

const soles = (amount: number) => formatRequestCurrency(amount, "PEN").replace(/\s/g, " ");
const CONFLICT_WORDING = /conflicto/i;

/** Saved refund read after the requester added or changed receipts: the server returns the new required amount. */
function afterReceipt(required: string, registered: string): GlobalRefundCurrentRead {
  const base = registeredRefundRead({ registered });
  const over = Number(registered) > Number(required);
  const pending = over ? "0.00" : (Number(required) - Number(registered)).toFixed(2);
  return { ...base, required, registered, pending, plan_fingerprint: "d".repeat(64), reconciliation_required: true,
    status: over ? "OVER_REGISTERED" : pending === "0.00" ? "COMPLETE" : "PENDING",
    blockers: over ? ["GLOBAL_REFUND_OVER_REGISTERED", "GLOBAL_REFUND_PLAN_CHANGED"] : ["GLOBAL_REFUND_PLAN_CHANGED"],
    can_finalize: false, can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY" };
}

/**
 * Exactly what the server returns when a receipt lowers the amount to return below a saved transfer:
 * 100.00 was saved as C 50.00 + D 50.00; a receipt of 10.00 on line D leaves its cap at 40.00 (required 90.00).
 * The saved operation comes back with its stored distribution, as registered.
 */
function overRead(adopted = false): GlobalRefundCurrentRead {
  const base = registeredRefundRead({ registered: "100.00" });
  return { ...base, required: "90.00", registered: "100.00", pending: "0.00", status: "OVER_REGISTERED",
    sources: [refundSource("A", "0.00"), refundSource("B", "0.00"), refundSource("C", "50.00"), refundSource("D", "40.00")],
    plan_fingerprint: adopted ? base.plan_fingerprint : "d".repeat(64), reconciliation_required: !adopted,
    blockers: adopted ? ["GLOBAL_REFUND_OVER_REGISTERED"] : ["GLOBAL_REFUND_OVER_REGISTERED", "GLOBAL_REFUND_PLAN_CHANGED"],
    can_finalize: false, can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY",
    movements: base.movements.map(row => ({ ...row, splits: [
      { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "50.00", amount_pen: "50.00" },
      { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "50.00", amount_pen: "50.00" },
    ] })) };
}

function renderSummary(data: GlobalRefundCurrentRead) {
  render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={vi.fn()} />);
  return screen.getByRole("region", { name: "Devolución general del anticipo" });
}

describe("«Devolución general del anticipo» after receipts changed on a saved refund", () => {
  it("proposes the new amount and what is still missing, without calling it a conflict", () => {
    const region = renderSummary(afterReceipt("90.00", "60.00"));
    expect(screen.getByText(`Agregaste o cambiaste comprobantes: ahora corresponde devolver ${soles(90)}. Ya registraste ${soles(60)}; falta registrar ${soles(30)}.`)).toBeInTheDocument();
    expect(within(region).getByText("Total por devolver").nextElementSibling).toHaveTextContent(soles(90));
    expect(within(region).getByText("Total registrado").nextElementSibling).toHaveTextContent(soles(60));
    expect(within(region).getByText("Total pendiente").nextElementSibling).toHaveTextContent(soles(30));
    expect(region).not.toHaveTextContent(CONFLICT_WORDING);
  });

  it("an upload that keeps the required amount only reports the same totals", () => {
    const region = renderSummary(afterReceipt("100.00", "100.00"));
    expect(screen.getByText(`Agregaste o cambiaste comprobantes: ahora corresponde devolver ${soles(100)}. Ya registraste ${soles(100)}; no falta registrar nada.`)).toBeInTheDocument();
    expect(region).not.toHaveTextContent(CONFLICT_WORDING);
  });

  it("over the new required amount, shows what was registered of more and leaves it to GIOF, never asking to lower it", () => {
    const region = renderSummary(afterReceipt("90.00", "100.00"));
    expect(screen.getByText(`Registraste ${soles(100)} y ahora corresponde devolver ${soles(90)}. La diferencia de ${soles(10)} la resuelve GIOF: comunícate con GIOF antes de enviar la rendición.`)).toBeInTheDocument();
    expect(within(region).getByText("Registrado de más").nextElementSibling).toHaveTextContent(soles(10));
    expect(within(region).queryByText("Total pendiente")).not.toBeInTheDocument();
    expect(region).not.toHaveTextContent(CONFLICT_WORDING);
    expect(region).not.toHaveTextContent(/Revisa los importes/);
    expect(screen.queryByText(REFUND_TOTAL_CAP_MESSAGE)).not.toBeInTheDocument();
  });

  it("keeps the over-registered message after the plan was adopted by a save", () => {
    renderSummary({ ...afterReceipt("90.00", "100.00"), plan_fingerprint: "b".repeat(64), reconciliation_required: false, blockers: ["GLOBAL_REFUND_OVER_REGISTERED"] });
    expect(screen.getByText(`Registraste ${soles(100)} y ahora corresponde devolver ${soles(90)}. La diferencia de ${soles(10)} la resuelve GIOF: comunícate con GIOF antes de enviar la rendición.`)).toBeInTheDocument();
  });

  it("an unchanged saved refund shows no plan-change message", () => {
    renderSummary(registeredRefundRead({ registered: "60.00", pending: "40.00" }));
    expect(screen.queryByText(/Agregaste o cambiaste comprobantes/)).not.toBeInTheDocument();
    expect(screen.queryByText(/la resuelve GIOF/)).not.toBeInTheDocument();
  });

});

describe("«Distribuir devolución» when a saved transfer is over the new amount to return", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "2" });
  });
  async function renderEditor(data: GlobalRefundCurrentRead) {
    render(<GlobalRefundEditor context="over" requestId="request" data={data} documents={[refundProof("refund-proof-1", { upload_status: "PERMANENT" })]}
      documentsKnown canWrite unavailable={false} onRefresh={vi.fn().mockResolvedValue(data)} />);
    return screen.findByRole("region", { name: "Registro de operaciones bancarias" });
  }

  it.each([false, true])("keeps the saved transfer as registered, without a redistribution alert or a cap message (plan adopted: %s)", async adopted => {
    const editor = await renderEditor(overRead(adopted));
    expect(editor).toHaveTextContent("Total de la devolución: S/ 100.00.");
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("50.00");
    expect(editor).not.toHaveTextContent(/no coincide con el importe bancario|falta distribuir|Revisa los importes|Revisa los montos/);
    expect(screen.queryByText(REFUND_TOTAL_CAP_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByText(REFUND_LINE_CAP_MESSAGE)).not.toBeInTheDocument();
    // Before adoption the save adopts the current plan; afterwards there is nothing to save until something changes.
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toHaveProperty("disabled", adopted);
  });

  it("does not flag the saved line above its new cap as an amount to lower", async () => {
    await renderEditor(overRead());
    expect(screen.queryByText(/supera/)).not.toBeInTheDocument();
  });

  it("still flags new money that puts more on a line than its cap and than the saved transfer had there", async () => {
    await renderEditor(overRead());
    // Line D: cap 40.00, saved 50.00. Raising it to 55.00 is new money on that line.
    fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado D" }), { target: { value: "55.00" } });
    expect(await screen.findByText("El importe supera el disponible de esta fuente.")).toBeInTheDocument();
    // Line C keeps its saved 50.00 within its 50.00 cap: not flagged.
    expect(screen.getAllByText("El importe supera el disponible de esta fuente.")).toHaveLength(1);
  });

  it("saving adopts the current plan and sends the saved transfer exactly as registered", async () => {
    await renderEditor(overRead());
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
    expect(body).toMatchObject({ reconcile_plan_fingerprint: "d".repeat(64), remove_movement_ids: [] });
    expect(body.movements.map(row => [row.id, row.actual_amount, row.splits.map(split => [split.source_allocation_id, split.amount])]))
      .toEqual([["movement-1", "100.00", [["source-C", "50.00"], ["source-D", "50.00"]]]]);
    expect(screen.queryByText(REFUND_TOTAL_CAP_MESSAGE)).not.toBeInTheDocument();
  });
});
