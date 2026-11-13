import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api-client";
import { GlobalRefundSummary } from "../global-refund-summary";
import { GlobalRefundEditor, type GlobalRefundEditorDraft } from "../global-refund-editor";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead, PatchGlobalRefundInput } from "@/types/global-refund";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, patch: vi.fn(), delete: vi.fn() } };
});
const documents = ["proof1", "proof2"].map(id => refundProof(id, { upload_status: "PERMANENT", original_filename: `${id}.pdf` }));
function baseline(): GlobalRefundCurrentRead {
  return { ...emptyRefund(), refund_id: "refund", revision: "1", required: "10.00", registered: "10.00", pending: "0.00",
    evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true },
    sources: [refundSource("C", "10.00")], movements: ["4.00", "6.00"].map((amount, index) => ({
      id: `movement${index + 1}`, actual_amount: amount, operation_reference: null, justification: "Saldo",
      document_ids: [`proof${index + 1}`], splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount, amount_pen: amount }],
    })) };
}
function mount(canWrite = true, storage = { current: null as GlobalRefundEditorDraft | null }) {
  const data = baseline();
  const refresh = vi.fn(async () => data);
  const props = { context: "cards", requestId: "request", data, canWrite, unavailable: false, documents, documentsKnown: true, onRefresh: refresh, draftStorage: storage };
  return { ...render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={refresh} editor={props} />), props, refresh, storage };
}
function openTransfers(correctAmounts = true) {
  fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
  if (correctAmounts) for (const button of screen.queryAllByRole("button", { name: /^(Corregir importe|Indicar importe transferido)$/ })) fireEvent.click(button);
  return screen.getByRole("dialog", { name: "Transferencias bancarias" });
}
function transfer(number: number) { return screen.getByText(`Transferencia ${number}`, { selector: "legend" }).closest("fieldset")!; }
function closeTransfers() { fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" })); }
function removeFirst() {
  fireEvent.click(within(transfer(1)).getByRole("button", { name: "Quitar transferencia 1" }));
  const dialog = within(screen.getByRole("dialog", { name: "Retirar transferencia" }));
  const confirm = dialog.getByRole("button", { name: "Confirmar quitar operación" });
  expect(confirm).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox", { name: "Motivo de retirada" }), { target: { value: "Registro equivocado, sin transferencia real" } });
  expect(confirm).toBeDisabled();
  fireEvent.click(dialog.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
  expect(confirm).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar quitar operación" }));
}
describe("operation identity through the global source table", () => {
  beforeEach(() => {
    vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "2" });
    vi.mocked(api.delete).mockReset();
  });

  it("defaults to one contextual monetary input per bank and opening correction never changes the draft", () => {
    const { storage } = mount();
    const snapshot = JSON.stringify(storage.current);
    openTransfers(false);
    for (const [number, amount] of [[1, "4.00"], [2, "6.00"]] as const) {
      const bank = within(transfer(number));
      expect(bank.getByText(`Importe transferido: S/${amount}`)).toBeVisible();
      expect(bank.queryByLabelText(`Importe transferencia ${number}`)).not.toBeInTheDocument();
      expect(bank.getAllByRole("textbox").filter(input => input.getAttribute("inputmode") === "decimal")).toHaveLength(1);
      expect(bank.getByText("Parte de esta transferencia aplicada a Recurso C")).toBeVisible();
      expect(bank.getByText("Código POA: C")).toBeVisible();
      fireEvent.click(bank.getByRole("button", { name: "Corregir importe" }));
      expect(bank.getByLabelText(`Importe transferencia ${number}`)).toHaveValue(amount);
      expect(JSON.stringify(storage.current)).toBe(snapshot);
      fireEvent.click(bank.getByRole("button", { name: "Ocultar corrección de importe" }));
    }
    closeTransfers(); openTransfers(false); closeTransfers();
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("source4 to2 preserves bank4 and missing2; explicit bank2 preserves split4 and excess2; discard restores both", () => {
    const { storage } = mount(); openTransfers(false);
    const bank = within(transfer(1));
    fireEvent.change(bank.getByLabelText("Distribución C transferencia 1"), { target: { value: "2" } });
    expect(bank.getByText("Importe transferido: S/4.00")).toBeVisible();
    expect(bank.getByText("Aplicado: S/2.00 · Pendiente de distribuir: S/2.00.")).toBeVisible();
    expect(storage.current!.rows[0].actual_amount).toBe("4.00");
    closeTransfers();
    expect(within(screen.getByRole("table")).getByText("S/ 8.00")).toBeVisible();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" })); openTransfers(false);
    const restored = within(transfer(1));
    fireEvent.click(restored.getByRole("button", { name: "Corregir importe" }));
    fireEvent.change(restored.getByLabelText("Importe transferencia 1"), { target: { value: "2" } });
    expect(restored.getByLabelText("Distribución C transferencia 1")).toHaveValue("4.00");
    expect(restored.getByText("Aplicado: S/4.00 · Excede: S/2.00.")).toBeVisible();
    expect(restored.getByText("Importe transferido: S/2.00 (sin guardar)")).toBeVisible();
    closeTransfers();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" })); openTransfers(false);
    expect(screen.queryByLabelText("Importe transferencia 1")).not.toBeInTheDocument();
    expect(storage.current!.rows.map(row => [row.actual_amount, row.splits[0].amount])).toEqual([["4.00", "4.00"], ["6.00", "6.00"]]);
    expect(storage.current!.dirty).toBe(false);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("one bank leaves all source distribution only in the main table, with optional correction", () => {
    const current = { ...baseline(), movements: baseline().movements.slice(0, 1) };
    render(<GlobalRefundEditor context="one" requestId="request" data={current} canWrite unavailable={false} documents={documents} documentsKnown onRefresh={async () => current} />);
    expect(screen.getByLabelText("Importe asignado C")).toHaveValue("4.00");
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    const dialog = within(screen.getByRole("dialog", { name: "Detalles bancarios" }));
    expect(dialog.queryByRole("textbox", { name: /Distribución|Importe transferencia/ })).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Corregir importe" }));
    expect(dialog.getByLabelText("Importe transferencia 1")).toHaveValue("4.00");
    expect(dialog.queryByRole("group", { name: /Distribución transferencia/ })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("multiple sources expose contextual parts and neutral fallback, not extra bank fields", () => {
    const current = { ...baseline(), sources: [refundSource("C", "10.00"), { ...refundSource("D", "2.00"), resource_description: null }] };
    render(<GlobalRefundEditor context="multi" requestId="request" data={current} canWrite unavailable={false} documents={documents} documentsKnown onRefresh={async () => current} />);
    openTransfers(false);
    const bank = within(transfer(1));
    expect(bank.getByText("Parte de esta transferencia aplicada a Recurso C")).toBeVisible();
    expect(bank.getByText("Parte de esta transferencia aplicada a esta fuente")).toBeVisible();
    expect(bank.getByText("Código POA: D")).toBeVisible();
    expect(bank.getAllByRole("textbox").filter(input => input.getAttribute("inputmode") === "decimal")).toHaveLength(2);
    expect(bank.queryByLabelText("Importe transferencia 1")).not.toBeInTheDocument();
  });

  it("opening correction on a NEW single bank does not disable source-derived amount", () => {
    const current = { ...baseline(), movements: [], refund_id: null, registered: "0.00", pending: "10.00" };
    const storage = { current: null as GlobalRefundEditorDraft | null };
    render(<GlobalRefundEditor context="new" requestId="request" data={current} canWrite unavailable={false} documents={documents} documentsKnown draftStorage={storage} onRefresh={async () => current} />);
    const snapshot = JSON.stringify(storage.current);
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    expect(screen.getByText("Importe de la transferencia: Pendiente de indicar")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Indicar importe transferido" }));
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    closeTransfers();
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "4" } });
    expect(storage.current!.rows[0].actual_amount).toBe("4.00");
    expect(storage.current!.declaredAmountEdited).toBeUndefined();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("shows saved4/6 once in one source row and one global dialog without duplicate forms", () => {
    const { storage } = mount();
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
    expect(within(screen.getByRole("table")).getAllByText("S/ 10.00")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Gestionar transferencias" })).toHaveLength(1);
    const dialog = openTransfers();
    expect(within(transfer(1)).getByLabelText("Importe transferencia 1")).toHaveValue("4.00");
    expect(within(transfer(2)).getByLabelText("Importe transferencia 2")).toHaveValue("6.00");
    expect(within(dialog).getAllByRole("textbox", { name: /Importe transferencia/ })).toHaveLength(2);
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    closeTransfers();
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: "Seleccionar proof1.pdf" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Seleccionar proof2.pdf" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    expect(storage.current!.rows.map(row => row.document_ids)).toEqual([["proof1"], ["proof2"]]);
    expect(screen.getAllByRole("button", { name: "Guardar devolución" })).toHaveLength(1);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("confirmed removal retains a noneditable tombstone, transfer2 identity and total6; discard restores1/2", () => {
    const { storage } = mount(); openTransfers(); removeFirst();
    expect(screen.getByText(/Se quitará al guardar\./)).toHaveTextContent("Transferencia 1: S/ 4.00 — Se quitará al guardar");
    expect(screen.queryByLabelText("Importe transferencia 1")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Importe transferencia 2")).toHaveValue("6.00");
    closeTransfers();
    expect(screen.getByText(/Total de la devolución: S\/ 6.00/)).toBeInTheDocument();
    expect(screen.getByText("Total registrado").nextElementSibling).toHaveTextContent("10.00");
    expect(screen.getByText(/Totales guardados/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" })); openTransfers();
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("4.00");
    expect(screen.getByLabelText("Importe transferencia 2")).toHaveValue("6.00");
    expect(storage.current!.rows.map(row => row.id)).toEqual(["movement1", "movement2"]);
    expect(storage.current!.dirty).toBe(false);
    expect(screen.queryByText(/Se quitará al guardar/)).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("saves removeID1 with ID2 amount6 once and retains its source/proof after authoritative readback", async () => {
    const { refresh, storage } = mount(); openTransfers(); removeFirst(); closeTransfers();
    refresh.mockResolvedValue({ ...baseline(), revision: "2", registered: "6.00", pending: "4.00", movements: baseline().movements.slice(1) });
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalledOnce();
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
    expect(body.remove_movement_ids).toEqual(["movement1"]);
    expect(body).toMatchObject({ evidence_contract_version: 2, retirement_confirmations: [{ movement_id: "movement1", reason: "Registro equivocado, sin transferencia real", confirmed_not_bank_transfer: true }] });
    expect(api.delete).not.toHaveBeenCalled();
    expect(body.movements).toHaveLength(1);
    expect(body.movements[0]).toMatchObject({ id: "movement2", actual_amount: "6.00", document_ids: ["proof2"],
      splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "6.00" }] });
    expect(storage.current!.rows.map(row => row.id)).toEqual(["movement2"]);
    expect(screen.getByLabelText("Importe asignado C")).toHaveValue("6.00");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
  });

  it("new transfer visible ordinal is reused after removal/remount, but internal ID differs and saved IDs remain", () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    const current = { ...baseline(), required: "14.00", pending: "4.00", sources: [refundSource("C", "14.00")] };
    const props = { context: "ordinal", requestId: "request", data: current, canWrite: true, unavailable: false,
      documents: [...documents, refundProof("proof3", { upload_status: "PERMANENT" })], documentsKnown: true, onRefresh: vi.fn(async () => current), draftStorage: storage };
    const view = render(<GlobalRefundEditor {...props} />);
    openTransfers(); fireEvent.click(screen.getByRole("button", { name: "Añadir transferencia bancaria distinta" }));
    const firstId = storage.current!.rows[2].id;
    expect(screen.getByText("Transferencia 3", { selector: "legend" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 3" }));
    expect(screen.queryByText("Transferencia 3", { selector: "legend" })).not.toBeInTheDocument();
    view.unmount(); render(<GlobalRefundEditor {...props} />);
    openTransfers(); fireEvent.click(screen.getByRole("button", { name: "Añadir transferencia bancaria distinta" }));
    expect(screen.getByText("Transferencia 3", { selector: "legend" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quitar transferencia 3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar transferencia 4" })).not.toBeInTheDocument();
    expect(storage.current!.rows.map(row => row.id).slice(0, 2)).toEqual(["movement1", "movement2"]);
    expect(storage.current!.rows[2].id).not.toBe(firstId);
    expect(screen.getByLabelText("Importe transferencia 2")).toHaveValue("6.00");
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("readonly retains exactly2 saved cards and no editable amount/proof forms", () => {
    mount(false);
    const second = screen.getByText(/^Operación 2:/).closest("details")!;
    fireEvent.click(second.querySelector("summary")!);
    expect(document.querySelectorAll("details")).toHaveLength(2);
    expect(screen.getByText("Operaciones guardadas (solo lectura)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Importe (operación|transferencia|asignado)/)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Quitar transferencia|Guardar devolución/ })).not.toBeInTheDocument();
  });

  it("closing bank details preserves invalid amount feedback and blocks save without changing the other bank", () => {
    const { storage } = mount(); openTransfers();
    fireEvent.change(screen.getByLabelText("Importe transferencia 2"), { target: { value: "0" } });
    closeTransfers();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(storage.current!.rows.map(row => row.actual_amount)).toEqual(["4.00", "0"]);
    expect(screen.getByText(/La distribución no coincide/)).toBeInTheDocument();
    openTransfers(); expect(screen.getByLabelText("Importe transferencia 2")).toHaveValue("0");
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("4.00");
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("context change clears session labels and values without carrying a removal into the new request", () => {
    const view = mount(); openTransfers(); removeFirst(); closeTransfers();
    view.rerender(<GlobalRefundEditor {...view.props} context="other" requestId="other" data={{ ...baseline(), movements: baseline().movements.slice(1) }} />);
    expect(screen.getByLabelText("Importe asignado C")).toHaveValue("6.00");
    expect(screen.queryByText(/Se quitará al guardar/)).not.toBeInTheDocument();
    expect(view.storage.current!.confirmedRemovalIds).toBeUndefined();
    expect(view.storage.current!.context).toBe("other");
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("keyboard opens the global dialog; reference edits and reordered readback retain saved IDs/labels", async () => {
    const { refresh, storage } = mount(); const user = userEvent.setup();
    const access = screen.getByRole("button", { name: "Gestionar transferencias" });
    access.focus(); await user.keyboard("{Enter}");
    await user.click(screen.getByLabelText("Referencia operación 2")); await user.keyboard("00012");
    expect(screen.getByLabelText("Referencia operación 2")).toHaveValue("00012");
    expect(screen.getByLabelText("Referencia operación 1")).toHaveValue("");
    refresh.mockResolvedValue({ ...baseline(), revision: "2", movements: [...baseline().movements].reverse().map(row => row.id === "movement2" ? { ...row, operation_reference: "00012" } : row) });
    await user.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    await user.click(screen.getByRole("button", { name: "Guardar devolución" })); await screen.findByText("Devolución guardada");
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
    expect(body.movements.map(row => [row.id, row.actual_amount, row.operation_reference])).toEqual([["movement1", "4.00", undefined], ["movement2", "6.00", "00012"]]);
    expect(body).not.toHaveProperty("operationLabels");
    expect(storage.current!.operationLabels).toMatchObject({ movement1: 1, movement2: 2 });
    expect(api.patch).toHaveBeenCalledOnce();
  });

  it("empty flow uses the existing source row, authors its note and saves one real transfer with two proofs", async () => {
    const data = { ...baseline(), movements: [], refund_id: null, revision: "0", registered: "0.00", pending: "10.00" };
    const refresh = vi.fn(async (): Promise<GlobalRefundCurrentRead> => {
      const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
      return { ...baseline(), movements: body.movements.map(row => ({ ...row, operation_reference: null,
        splits: row.splits.map(split => ({ ...split, amount_pen: split.amount })) })) };
    });
    render(<GlobalRefundEditor context="empty" requestId="request" data={data} canWrite unavailable={false} documents={documents} documentsKnown onRefresh={refresh} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Justificación línea C" }));
    fireEvent.change(screen.getByLabelText("Justificación por fuente"), { target: { value: "Saldo" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    for (const id of ["proof1", "proof2"]) fireEvent.click(screen.getByRole("checkbox", { name: `Seleccionar ${id}.pdf` }));
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledOnce();
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
    expect(body.movements).toHaveLength(1);
    expect(body.movements[0]).toMatchObject({ actual_amount: "10.00", document_ids: ["proof1", "proof2"],
      splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "10.00", justification: "Saldo" }] });
    expect(body).not.toHaveProperty("operationLabels");
    expect(screen.getByLabelText("Importe asignado C")).toHaveValue("10.00");
  });
});
