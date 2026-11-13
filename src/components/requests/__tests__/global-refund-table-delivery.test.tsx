import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { refundEvidenceKey } from "@/lib/global-refund-draft";
import { api } from "@/lib/api-client";
import { GlobalRefundEditor, type GlobalRefundEditorDraft } from "../global-refund-editor";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead, PatchGlobalRefundEvidenceInput } from "@/types/global-refund";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, patch: vi.fn() } };
});
const proofs = ["one", "two", "three"].map(id => refundProof(id, { upload_status: "PERMANENT", original_filename: `${id}.pdf`, safe_filename: `${id}.pdf` }));
function data(multi = false): GlobalRefundCurrentRead {
  return { ...emptyRefund(), required: "42.00", pending: "42.00", sources: multi ? [refundSource("A", "20.00"), refundSource("B", "22.00")] : [{ ...refundSource("A", "42.00"), original_amount: "300.00" }],
    evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true } };
}
function note(code: string, text: string) {
  fireEvent.click(screen.getByRole("button", { name: `Justificación línea ${code}` }));
  fireEvent.change(screen.getByLabelText("Justificación por fuente"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
}
function openProofs() { fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" })); }
function openRowProofs(index = 0) { fireEvent.click(screen.getAllByRole("button", { name: "Seleccionar constancias" })[index]); }
function bankDetails() {
  fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
  for (const button of screen.queryAllByRole("button", { name: /^(Corregir importe|Indicar importe transferido)$/ })) fireEvent.click(button);
}
function expectOptionalBankManagement() {
  expect(screen.getAllByRole("button", { name: "Gestionar transferencias" })).toHaveLength(1);
  expect(within(screen.getByRole("table")).queryByRole("button", { name: /Gestionar transferencias|Importe transferencia|Añadir transferencia/ })).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Importe transferencia/)).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
}
function selectTransfer(index: number) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Transferencia de las constancias" }), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(`Transferencia ${index} ·`) }));
}
function closeProofs() { fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" })); }
function mount(current = data(), documents = proofs, known = true, storage?: { current: GlobalRefundEditorDraft | null }) {
  const refresh = vi.fn().mockResolvedValue(current); const manage = vi.fn();
  const props = { context: "global", requestId: "request", data: current, canWrite: true, unavailable: false, documents, documentsKnown: known, onRefresh: refresh, onManageDocuments: manage, draftStorage: storage, sourceUnitLabels: { unit: "Territorio Cajamarca" } };
  return { ...render(<GlobalRefundEditor {...props} />), props, refresh, manage };
}
describe("single global source table production editor", () => {
  beforeEach(() => {
    vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "1" });
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });
  function legacyTransfers(): GlobalRefundCurrentRead {
    return { ...data(), required: "10.00", registered: "10.00", pending: "0.00", refund_id: "saved", revision: "1", evidence_contract_version: 1,
      sources: [refundSource("A", "10.00")], movements: [4, 6].map((amount, index) => ({ id: `legacy-${index}`, actual_amount: `${amount}.00`, justification: `agrego${amount}`, operation_reference: null,
        document_ids: [proofs[index].id], splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: `${amount}.00`, amount_pen: `${amount}.00`, justification: null, justification_inherited: true }] })) };
  }
  it("legacy4+6 has one access and readonly inherited reasons; open/close/Escape preserve root1 and NULL notes", async () => {
    const user = userEvent.setup(); const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(legacyTransfers(), proofs, true, storage);
    const access = await screen.findByRole("button", { name: "Gestionar transferencias" });
    expect(screen.getAllByRole("button", { name: "Gestionar transferencias" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Distribuir entre transferencias" })).not.toBeInTheDocument();
    expect(screen.getByText("2 constancias en 2 transferencias")).toBeInTheDocument();
    expect(screen.getByText("Motivo transferencia 1 (S/ 4.00): agrego4")).toBeInTheDocument();
    const snapshot = JSON.stringify(storage.current);
    await user.click(access);
    const dialog = screen.getByRole("dialog", { name: "Transferencias bancarias" });
    expect(dialog).toHaveClass("flex", "flex-col", "overflow-hidden", "max-h-[85vh]");
    expect(dialog).not.toHaveClass("overflow-y-auto");
    const body = within(dialog).getByRole("group", { name: "Distribución transferencia 1" }).closest(".overflow-y-auto")!;
    expect(body).toHaveClass("min-h-0", "flex-1");
    expect(body).not.toContainElement(within(dialog).getByRole("heading"));
    expect(body).not.toContainElement(within(dialog).getByRole("button", { name: "Volver a la tabla" }));
    expect(within(dialog).getAllByRole("button", { name: "Cerrar" })).toHaveLength(1);
    expect(body).not.toContainElement(within(dialog).getByRole("button", { name: "Cerrar" }));
    expect(screen.getByText("Aplicado: S/4.00 · Pendiente de distribuir: S/0.00.")).toBeInTheDocument();
    await user.keyboard("{Escape}"); expect(access).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Justificación línea A" }));
    const notes = screen.getByRole("dialog", { name: "Justificación de la línea" });
    expect(within(notes).getByText("Transferencia 1 · S/ 4.00")).toBeInTheDocument();
    expect(within(notes).getByText("Transferencia 2 · S/ 6.00")).toBeInTheDocument();
    expect(within(notes).getByText("Motivo registrado: agrego4")).toBeInTheDocument();
    expect(within(notes).getByText("Motivo registrado: agrego6")).toBeInTheDocument();
    expect(within(notes).getAllByText("Se usa también para esta línea")).toHaveLength(2);
    expect(within(notes).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(notes).queryByRole("button", { name: "Aplicar al borrador" })).not.toBeInTheDocument();
    await user.click(within(notes).getByRole("button", { name: "Volver a la tabla" }));
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    expect(storage.current!.dirty).toBe(false); expect(storage.current!.baseline.revision).toBe("1");
    expect(storage.current!.evidence!.notes).toEqual({}); expect(api.patch).not.toHaveBeenCalled();
  });
  it("explicit inherited edit is local until Apply; Cancel/close discard typing and editing one preserves the other NULL", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null }; mount(legacyTransfers(), proofs, true, storage);
    await screen.findByRole("button", { name: "Justificación línea A" });
    const snapshot = JSON.stringify(storage.current);
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Justificación línea A" }));
    open(); fireEvent.click(screen.getAllByRole("button", { name: "Cambiar justificación" })[0]);
    expect(screen.getByLabelText("Justificación por fuente transferencia 1")).toHaveValue("agrego4");
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    fireEvent.change(screen.getByLabelText("Justificación por fuente transferencia 1"), { target: { value: "No guardar" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" })); expect(JSON.stringify(storage.current)).toBe(snapshot);
    open(); expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Cambiar justificación" })[0]);
    fireEvent.change(screen.getByLabelText("Justificación por fuente transferencia 1"), { target: { value: "Motivo explícito" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
    expect(storage.current!.evidence!.notes).toEqual({ [refundEvidenceKey("legacy-0", "source-A")]: { origin_execution_id: "execution-A", justification: "Motivo explícito" } });
    expect(storage.current!.rows.map(row => row.actual_amount)).toEqual(["4.00", "6.00"]);
    expect(storage.current!.dirty).toBe(true); expect(api.patch).not.toHaveBeenCalled();
  });
  it("shows real declared10/assigned9 and per-transfer4/3/missing1 without shrinking bank facts or duplicating access", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null }; mount(legacyTransfers(), proofs, true, storage);
    await screen.findByRole("button", { name: "Gestionar transferencias" }); bankDetails();
    fireEvent.change(screen.getByLabelText("Distribución A transferencia 1"), { target: { value: "3" } });
    expect(screen.getByText("Importe transferido: S/4.00")).toBeInTheDocument();
    expect(screen.getByText("Aplicado: S/3.00 · Pendiente de distribuir: S/1.00.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByText("Importe declarado: S/ 10.00 · asignado: S/ 9.00 · falta distribuir: S/ 1.00.")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("S/ 9.00")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Gestionar transferencias" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Revisar transferencia guardada" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(storage.current!.rows.map(row => row.actual_amount)).toEqual(["4.00", "6.00"]);
    bankDetails(); fireEvent.change(screen.getByLabelText("Distribución A transferencia 1"), { target: { value: "5" } });
    expect(screen.getByText("Importe transferido: S/4.00")).toBeInTheDocument();
    expect(screen.getByText("Aplicado: S/5.00 · Excede: S/1.00.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(storage.current!.dirty).toBe(false); expect(storage.current!.rows.map(row => row.splits[0].amount)).toEqual(["4.00", "6.00"]);
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("selector names the owning transfer and never suggests moving another bank proof", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null }; mount(legacyTransfers(), proofs, true, storage);
    await screen.findByRole("button", { name: "Seleccionar constancias generales" }); const snapshot = JSON.stringify(storage.current);
    openProofs(); expect(screen.getByText("Pertenece a transferencia 2 · S/ 6.00.")).toBeInTheDocument();
    expect(screen.getByText("Para verla, selecciona esa transferencia arriba.")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" })).toBeDisabled();
    expect(screen.queryByText(/cambia explícitamente el vínculo/)).not.toBeInTheDocument();
    closeProofs(); expect(JSON.stringify(storage.current)).toBe(snapshot); expect(api.patch).not.toHaveBeenCalled();
  });
  it("top-aligns all five cells with long POA text and keeps helpers below controls", async () => {
    const current = data(true);
    current.sources[0].resource_description = "Descripción POA extensa para varias líneas ".repeat(20);
    mount(current); await screen.findByLabelText("Importe asignado A");
    const table = screen.getByRole("table");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(5);
    for (const header of headers) {
      expect(header).toHaveClass("align-top", "text-left", "px-3", "py-2");
      expect(header).not.toHaveClass("align-middle");
    }
    for (const row of within(table).getAllByRole("row").slice(1)) {
      const cells = within(row).getAllByRole("cell");
      expect(cells).toHaveLength(5);
      for (const cell of cells) {
        expect(cell).toHaveClass("align-top", "px-3", "py-2");
        expect(cell).not.toHaveClass("align-middle");
      }
      for (const index of [2, 3, 4]) {
        expect(cells[index].firstElementChild).toHaveClass("flex", "flex-col", "items-start", "gap-1");
      }
      const amount = within(cells[2]).getByRole("textbox");
      expect(amount.nextElementSibling).toHaveTextContent("Pendiente de importe");
      const proof = within(cells[4]).getByRole("button", { name: "Seleccionar constancias" });
      expect(proof.nextElementSibling).toHaveTextContent("Selecciona archivos del Paso 2");
    }
    expect(within(table).getByText(/Descripción POA extensa/)).toHaveClass("font-medium", "break-words");
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("row context unions A+B for one proof, unchecking B retains A/pool; opening never mutates", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(data(true), proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    const initial = JSON.stringify(storage.current);
    openRowProofs(); expect(screen.getByRole("heading", { name: "Constancias por línea" })).toBeInTheDocument();
    expect(JSON.stringify(storage.current)).toBe(initial);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByText("Alcance")).not.toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })); closeProofs();
    const id = storage.current!.rows[0].id;
    openRowProofs(1); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" }));
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "one")].source_allocation_ids).toEqual(["source-A", "source-B"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" }));
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "one")].source_allocation_ids).toEqual(["source-A"]);
    expect(storage.current!.rows[0].document_ids).toEqual(["one"]);
    closeProofs(); openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" }));
    expect(storage.current!.rows[0].document_ids).toEqual([]);
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "one")]).toBeUndefined();
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("scopes are symmetric readonly; only removing all specific memberships permits explicit General selection", async () => {
    const user = userEvent.setup();
    const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(data(true), proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    openProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })); closeProofs();
    const snapshot = JSON.stringify(storage.current);
    openRowProofs(1);
    expect(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })).toBeDisabled();
    expect(screen.getByText("General · ya cubre esta línea")).toBeInTheDocument();
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Gestionar constancias generales" }));
    expect(screen.getByRole("heading", { name: "Constancias generales" })).toBeInTheDocument();
    const specific = screen.getByRole("checkbox", { name: "Seleccionar two.pdf" });
    expect(specific).toBeChecked(); expect(specific).toBeDisabled();
    expect(screen.getByText("Asignada por línea")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByText("B · Recurso B")).toBeInTheDocument();
    expect(screen.getByText(/Retira su asignación por línea/)).toBeInTheDocument();
    const id = storage.current!.rows[0].id;
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "two")].scope).toBe("SPECIFIC");
    const before = JSON.stringify(storage.current);
    fireEvent.click(specific); await user.click(screen.getByText("two.pdf"));
    fireEvent.click(specific.parentElement!.parentElement!); specific.focus(); await user.keyboard(" ");
    expect(JSON.stringify(storage.current)).toBe(before);
    // Quitar otra General no debe tocar la asignación SPECIFIC.
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" }));
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "two")].source_allocation_ids).toEqual(["source-B"]);
    closeProofs(); openRowProofs(1); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" })); closeProofs();
    expect(storage.current!.rows[0].document_ids).toEqual([]);
    openProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" }));
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "two")]).toMatchObject({ scope: "GLOBAL", source_allocation_ids: [] });
    expect(storage.current!.rows).toHaveLength(1);
    expect(storage.current!.rows[0].document_ids).toEqual(["two"]);
    closeProofs(); openRowProofs();
    expect(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" })).toBeDisabled(); closeProofs();
    openProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" })); closeProofs();
    openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" }));
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(id, "two")]).toMatchObject({ scope: "SPECIFIC", source_allocation_ids: ["source-A"] });
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("project Checkbox supports Tab/Space and clickable Label once, with invariant text-sm filename", async () => {
    const user = userEvent.setup();
    mount(); await screen.findByLabelText("Importe asignado A"); openProofs();
    const checkbox = screen.getByRole("checkbox", { name: "Seleccionar one.pdf" });
    const label = screen.getByText("one.pdf");
    const classes = label.className;
    expect(checkbox).toHaveAttribute("data-slot", "checkbox");
    expect(label).toHaveAttribute("for", checkbox.id);
    expect(label).toHaveClass("text-sm", "font-medium");
    checkbox.focus(); await user.tab({ shift: true }); await user.tab(); expect(checkbox).toHaveFocus();
    await user.keyboard(" "); expect(checkbox).toBeChecked(); expect(label.className).toBe(classes);
    await user.click(label); expect(checkbox).not.toBeChecked(); expect(label.className).toBe(classes);
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("single NEW with two General and one Specific proof keeps bank management optional and never creates another transfer from files", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(data(), proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    const firstId = storage.current!.rows[0].id;
    expectOptionalBankManagement();
    openProofs();
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" })); closeProofs();
    openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar three.pdf" })); closeProofs();
    expect(storage.current!.rows).toHaveLength(1); expect(storage.current!.rows[0].id).toBe(firstId);
    expect(storage.current!.rows[0].document_ids).toEqual(["one", "two", "three"]);
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(firstId, "one")].scope).toBe("GLOBAL");
    expect(storage.current!.evidence!.coverage[refundEvidenceKey(firstId, "three")].scope).toBe("SPECIFIC");
    expectOptionalBankManagement();
    expect(screen.queryByRole("button", { name: /Añadir transferencia/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("new blank note/proof preparation shows pending guide, not an imaginary saved-bank mismatch", async () => {
    mount(); await screen.findByLabelText("Importe asignado A"); note("A", "Preparada antes del importe");
    openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })); closeProofs();
    expect(screen.getByText("Completa importe por línea.")).toBeInTheDocument();
    expect(screen.queryByText(/editar las fuentes no cambia el importe real guardado/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
  });
  it("single NEW with one proof requires no banking capture and preserves IDs, notes and selections across close/remount", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    const view = mount(data(), [proofs[0]], true, storage); await screen.findByLabelText("Importe asignado A");
    expectOptionalBankManagement();
    const initial = JSON.stringify(storage.current);
    bankDetails();
    expect(JSON.stringify(storage.current)).toBe(initial);
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(JSON.stringify(storage.current)).toBe(initial);
    expect(screen.queryByRole("button", { name: /Ver detalles bancarios|Quitar transferencia/ })).not.toBeInTheDocument();
    note("A", "Mi justificación"); openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" }));
    const snapshot = JSON.stringify(storage.current);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    openProofs(); closeProofs(); expect(JSON.stringify(storage.current)).toBe(snapshot);
    expect(screen.queryByRole("button", { name: /Ver detalles bancarios|Quitar transferencia/ })).not.toBeInTheDocument();
    view.unmount(); mount(data(), [proofs[0]], true, storage);
    await screen.findByText("Mi justificación"); expect(JSON.stringify(storage.current)).toBe(snapshot);
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("long POA context wraps below short title with reserved close space; footer uses responsive gap", async () => {
    const current = data(); current.sources[0].resource_description = "Contexto POA muy largo ".repeat(25);
    mount(current); await screen.findByLabelText("Importe asignado A");
    const manage = screen.getByRole("button", { name: "Ir al Paso 2 para adjuntar constancias" });
    expect(manage.parentElement).toHaveClass("flex", "flex-wrap", "gap-3");
    openRowProofs();
    const title = screen.getByRole("heading", { name: "Constancias por línea" });
    expect(title).toHaveClass("min-w-0", "break-words"); expect(title.parentElement).toHaveClass("pr-12", "min-w-0", "break-words");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-labelledby", title.id);
    const description = document.getElementById(dialog.getAttribute("aria-describedby")!);
    expect(description).toHaveClass("break-words", "min-w-0"); expect(description).toHaveTextContent("Contexto POA muy largo");
    expect(within(dialog).getAllByRole("button", { name: "Cerrar" })).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "Cerrar" })).toHaveClass("absolute", "right-4", "top-4");
  });
  it("two saved transfers keep details and explicit retirement confirmation; closing never retires or merges", async () => {
    const current: GlobalRefundCurrentRead = { ...data(), refund_id: "saved", movements: [20, 22].map((amount, index) => ({ id: `saved-${index}`, actual_amount: `${amount}.00`, justification: `Historia ${index}`, operation_reference: `ref-${index}`, document_ids: [proofs[index].id], splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: `${amount}.00`, amount_pen: `${amount}.00` }] })) };
    const storage = { current: null as GlobalRefundEditorDraft | null }; mount(current, proofs, true, storage);
    await screen.findByRole("button", { name: "Gestionar transferencias" }); const snapshot = JSON.stringify(storage.current);
    expect(storage.current!.rows.map(row => row.id)).toEqual(["saved-0", "saved-1"]);
    expect(storage.current!.rows.map(row => row.actual_amount)).toEqual(["20.00", "22.00"]);
    bankDetails(); fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 1" }));
    expect(screen.getByRole("heading", { name: "Retirar transferencia" })).toBeInTheDocument();
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    fireEvent.click(screen.getByRole("button", { name: "Conservar operación" }));
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(JSON.stringify(storage.current)).toBe(snapshot); expect(api.patch).not.toHaveBeenCalled();
  });
  it("preserves saved bank42 when assigning2; only an explicit secondary bank edit permits partial Save2/pending40", async () => {
    const current: GlobalRefundCurrentRead = { ...data(), refund_id: "saved", revision: "1", registered: "42.00", pending: "0.00", evidence_contract_version: 2,
      movements: [{ id: "saved-bank", actual_amount: "42.00", operation_reference: "00042", justification: "Historia bancaria original", document_ids: ["one"],
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00", justification: "Nota histórica", justification_inherited: false }],
        document_coverage: [{ document_id: "one", scope: "GLOBAL", source_allocation_ids: [] }] }] };
    const storage = { current: null as GlobalRefundEditorDraft | null };
    const view = mount(current, proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    expect(screen.getByLabelText("Importe asignado A")).toHaveValue("42.00");
    expectOptionalBankManagement();
    expect(screen.queryByText(/referencia.*(?:falta|obligatoria)|falta.*referencia/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "2" } });
    expect(storage.current!.rows[0].actual_amount).toBe("42.00");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByText(/Distribuir no modifica el importe de la transferencia/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.click(screen.getByRole("button", { name: "Corregir importe" }));
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("42.00");
    expect(storage.current!.rows[0].actual_amount).toBe("42.00");
    expect(screen.getByLabelText("Justificación operación 1")).toHaveValue("Historia bancaria original");
    fireEvent.change(screen.getByLabelText("Importe transferencia 1"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByText("Nota histórica")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    view.refresh.mockResolvedValue({ ...current, revision: "2", registered: "2.00", pending: "40.00", movements: [{ ...current.movements[0], actual_amount: "2.00", splits: [{ ...current.movements[0].splits[0], amount: "2.00", amount_pen: "2.00" }] }] });
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput;
    expect(body.movements[0]).toMatchObject({ id: "saved-bank", actual_amount: "2.00", operation_reference: "00042", justification: "Historia bancaria original", splits: [{ amount: "2.00", justification: "Nota histórica" }] });
    expect(storage.current!.baseline.pending).toBe("40.00");
  });
  it("new blank single transfer derives42 from the row with note and General proof, without a second bank input", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(data(), proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    expect(storage.current!.rows[0].actual_amount).toBe("");
    note("A", "Saldo no utilizado"); openProofs();
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })); closeProofs();
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "42" } });
    expect(storage.current!.rows[0]).toMatchObject({ actual_amount: "42.00", justification: "Saldo no utilizado", document_ids: ["one"] });
    expect(screen.getByText(/Motivo de la transferencia \(misma justificación por fuente\)/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ver detalles bancarios/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
  });
  it("COMBINED two sources and two saved transfers render one table; preserve distinct banking fields and mixed exclusive evidence", async () => {
    const fourth = refundProof("four", { upload_status: "PERMANENT", safe_filename: "four.pdf", original_filename: "four.pdf" });
    const current: GlobalRefundCurrentRead = { ...data(true), refund_id: "saved", revision: "1", registered: "42.00", pending: "0.00", evidence_contract_version: 2,
      movements: [0, 1].map(index => ({ id: `bank-${index}`, actual_amount: index ? "22.00" : "20.00", operation_reference: `000${index}`, justification: `Original banco ${index}`,
        document_ids: index ? ["four"] : ["one", "two", "three"],
        splits: ["A", "B"].map(code => ({ source_allocation_id: `source-${code}`, origin_execution_id: `execution-${code}`, amount: index ? "11.00" : "10.00", amount_pen: index ? "11.00" : "10.00", justification: `Nota ${code} banco ${index}`, justification_inherited: false })),
        document_coverage: index ? [{ document_id: "four", scope: "GLOBAL", source_allocation_ids: [] }] : [{ document_id: "one", scope: "GLOBAL", source_allocation_ids: [] }, { document_id: "two", scope: "GLOBAL", source_allocation_ids: [] }, { document_id: "three", scope: "SPECIFIC", source_allocation_ids: ["source-A"] }] })) };
    // Los topes provienen del servidor; ambas fuentes admiten las atribuciones 10+11.
    current.sources = [refundSource("A", "21.00"), refundSource("B", "21.00")];
    const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(current, [...proofs, fourth], true, storage); await screen.findByRole("button", { name: "Gestionar transferencias" });
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(3);
    expect(within(screen.getByRole("table")).getAllByText("S/ 21.00")).toHaveLength(4);
    bankDetails();
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("20.00");
    expect(screen.getByLabelText("Importe transferencia 2")).toHaveValue("22.00");
    expect(screen.getByLabelText("Distribución A transferencia 1")).toHaveValue("10.00");
    expect(screen.getByLabelText("Distribución A transferencia 2")).toHaveValue("11.00");
    fireEvent.change(screen.getByLabelText("Referencia operación 1"), { target: { value: "0000-editada" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    openProofs();
    expect(screen.getByRole("checkbox", { name: "Seleccionar four.pdf" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })).toBeChecked(); expect(screen.getByRole("checkbox", { name: "Seleccionar two.pdf" })).toBeChecked(); expect(screen.getByRole("checkbox", { name: "Seleccionar three.pdf" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Seleccionar three.pdf" })).toBeDisabled();
    expect(screen.getByText("Asignada por línea")).toBeInTheDocument();
    selectTransfer(2);
    expect(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })).toBeDisabled(); closeProofs();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput;
    expect(body.movements.map(row => [row.id, row.actual_amount, row.operation_reference, row.justification])).toEqual([["bank-0", "20.00", "0000-editada", "Original banco 0"], ["bank-1", "22.00", "0001", "Original banco 1"]]);
    expect(body.movements[0].document_coverage).toEqual([...current.movements[0].document_coverage!].sort((a, b) => a.document_id.localeCompare(b.document_id)));
    expect(body.movements.map(row => row.splits.map(split => split.justification))).toEqual([["Nota A banco 0", "Nota B banco 0"], ["Nota A banco 1", "Nota B banco 1"]]);
    expect(body.movements.flatMap(row => row.document_ids)).toHaveLength(4);
    expect(new Set(body.movements.flatMap(row => row.document_ids)).size).toBe(4);
  });
  it("renders ONE five-column table for 2 POAs and opens notes before any amount; Cancel preserves note", async () => {
    mount(data(true)); await screen.findByLabelText("Importe asignado A");
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(within(screen.getByRole("table")).getAllByRole("columnheader")).toHaveLength(5);
    expect(screen.getAllByText("Territorio Cajamarca")).toHaveLength(2);
    expect(screen.getAllByText("Pendiente de importe")).toHaveLength(2);
    note("A", "Nota antes del importe");
    fireEvent.click(screen.getByRole("button", { name: "Justificación línea A" }));
    fireEvent.change(screen.getByLabelText("Justificación por fuente"), { target: { value: "No aplicar" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.getByText("Nota antes del importe")).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("selects 2 GENERAL files and a SPECIFIC third before amount on ONE transfer; Save exact sum and bounded visible derived reason", async () => {
    mount(data(true)); await screen.findByLabelText("Importe asignado A"); openProofs();
    for (const id of ["one", "two"]) fireEvent.click(screen.getByRole("checkbox", { name: `Seleccionar ${id}.pdf` }));
    closeProofs(); openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar three.pdf" })); closeProofs();
    note("A", "A".repeat(1000)); note("B", "B".repeat(1000));
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Importe asignado B"), { target: { value: "22" } });
    expect(screen.getByText(/Motivo de la transferencia · Resumen derivado/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput;
    expect(body.movements).toHaveLength(1); expect(body.movements[0].actual_amount).toBe("42.00");
    expect(body.movements[0].justification.length).toBeLessThanOrEqual(1000);
    expect(body.movements[0].splits.map(split => split.amount)).toEqual(["20.00", "22.00"]);
    expect(body.movements[0].document_coverage).toEqual([{ document_id: "one", scope: "GLOBAL", source_allocation_ids: [] }, { document_id: "three", scope: "SPECIFIC", source_allocation_ids: ["source-A"] }, { document_id: "two", scope: "GLOBAL", source_allocation_ids: [] }]);
  });
  it("retains note and specific coverage across explicit zero/readd, amount2 and remount via draft storage", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    const view = mount(data(), proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    note("A", "Nota persistente"); openRowProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })); closeProofs();
    const input = screen.getByLabelText("Importe asignado A"); fireEvent.change(input, { target: { value: "42" } }); fireEvent.change(input, { target: { value: "0" } });
    expect(input).toHaveValue("0"); fireEvent.blur(input);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("El importe debe ser mayor que cero");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    view.unmount(); mount(data(), proofs, true, storage);
    expect(await screen.findByLabelText("Importe asignado A")).toHaveValue("0");
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "2" } });
    expect(screen.getByText("Nota persistente")).toBeInTheDocument(); openRowProofs();
    expect(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })).toBeChecked(); closeProofs();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
  });
  it("keeps 2 real movements IDs/amounts/proofs/original notes, one POA row, explicit secondary distribution and sum mismatch gate", async () => {
    const current: GlobalRefundCurrentRead = { ...data(), refund_id: "saved", revision: "1", movements: [20, 22].map((amount, index) => ({ id: `op${index}`, actual_amount: `${amount}.00`, justification: `Original ${index}`, operation_reference: `bank${index}`, document_ids: [proofs[index].id],
      splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: `${amount}.00`, amount_pen: `${amount}.00`, justification: `Nota ${index}`, justification_inherited: false }], document_coverage: [{ document_id: proofs[index].id, scope: "GLOBAL", source_allocation_ids: [] }] })), evidence_contract_version: 2 };
    mount(current); await screen.findByRole("button", { name: "Gestionar transferencias" });
    expect(screen.getAllByRole("table")).toHaveLength(1); expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Justificación línea A" }));
    expect(screen.getByLabelText("Justificación por fuente transferencia 1")).toHaveValue("Nota 0"); expect(screen.getByLabelText("Justificación por fuente transferencia 2")).toHaveValue("Nota 1"); fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    bankDetails();
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("20.00"); expect(screen.getByLabelText("Importe transferencia 2")).toHaveValue("22.00");
    expect(screen.getByLabelText("Justificación operación 1")).toHaveValue("Original 0"); expect(screen.getByRole("button", { name: "Añadir transferencia bancaria distinta" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Distribución A transferencia 1"), { target: { value: "19" } });
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("20.00"); fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    bankDetails(); fireEvent.change(screen.getByLabelText("Distribución A transferencia 1"), { target: { value: "20.00" } });
    fireEvent.change(screen.getByLabelText("Referencia operación 1"), { target: { value: "Nueva referencia" } }); fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput;
    expect(body.movements.map(row => [row.id, row.actual_amount, row.justification, row.document_ids])).toEqual([["op0", "20.00", "Original 0", ["one"]], ["op1", "22.00", "Original 1", ["two"]]]);
  });
  it("known missing and unknown proofs retain direct selector and Step2 CTA, money/save/add blocked, notes still editable", async () => {
    const view = mount(data(), [], true); expect(await screen.findByLabelText("Importe asignado A")).toBeDisabled();
    note("A", "Preparación sin importe"); openProofs(); expect(screen.getByText(/No hay constancias permanentes elegibles/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Ir al Paso 2 para adjuntar constancias" })); expect(view.manage).toHaveBeenCalledOnce();
    view.rerender(<GlobalRefundEditor {...view.props} documents={proofs} documentsKnown={false} />);
    expect(screen.getByLabelText("Importe asignado A")).toBeDisabled(); expect(screen.getByText(/no se asume que no existen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ver detalles bancarios/ })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("overcap blocks Save and additional transfer requires free proof even with residual", async () => {
    mount(data(), [proofs[0]]); await screen.findByLabelText("Importe asignado A"); note("A", "Motivo"); openProofs(); fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })); closeProofs();
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "43" } }); expect(screen.getByText(/supera el disponible de esta fuente/)).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "2" } });
    expect(screen.queryByRole("button", { name: /Ver detalles bancarios/ })).not.toBeInTheDocument(); expect(api.patch).not.toHaveBeenCalled();
  });
  it("single saved42 with Specific proof and no reference stays coherent without a banking workflow step", async () => {
    const storage = { current: null as GlobalRefundEditorDraft | null };
    const current: GlobalRefundCurrentRead = { ...data(), refund_id: "saved", revision: "1", registered: "42.00", pending: "0.00", evidence_contract_version: 2,
      movements: [{ id: "saved-bank", actual_amount: "42.00", operation_reference: null, justification: "Saldo no utilizado", document_ids: ["one"],
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00", justification: "Saldo no utilizado", justification_inherited: false }],
        document_coverage: [{ document_id: "one", scope: "SPECIFIC", source_allocation_ids: ["source-A"] }] }] };
    mount(current, proofs, true, storage); await screen.findByLabelText("Importe asignado A");
    const snapshot = JSON.stringify(storage.current);
    expect(screen.getByLabelText("Importe asignado A")).toHaveValue("42.00");
    expectOptionalBankManagement();
    expect(screen.queryByRole("button", { name: /Añadir transferencia/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/referencia/i)).not.toBeInTheDocument();
    openRowProofs(); expect(screen.getByRole("checkbox", { name: "Seleccionar one.pdf" })).toBeChecked(); closeProofs();
    expect(JSON.stringify(storage.current)).toBe(snapshot);
    expect(storage.current!.rows[0]).toMatchObject({ id: "saved-bank", actual_amount: "42.00", justification: "Saldo no utilizado", document_ids: ["one"] });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });
  it("direct selector counts only eligible permanent files and enforces 5-proof limit without multiplying operations", async () => {
    const six = Array.from({ length: 6 }, (_, index) => refundProof(`file${index}`, { upload_status: "PERMANENT", safe_filename: `file${index}.pdf`, original_filename: `file${index}.pdf` }));
    const storage = { current: null as GlobalRefundEditorDraft | null };
    mount(data(), [...six, refundProof("transient"), refundProof("foreign", { upload_status: "PERMANENT", payment_request_id: "other" })], true, storage);
    await screen.findByLabelText("Importe asignado A"); openProofs(); expect(screen.getAllByRole("checkbox")).toHaveLength(6);
    for (let index = 0; index < 5; index++) fireEvent.click(screen.getByRole("checkbox", { name: `Seleccionar file${index}.pdf` }));
    expect(screen.getByRole("checkbox", { name: "Seleccionar file5.pdf" })).toBeDisabled();
    expect(storage.current!.rows).toHaveLength(1); expect(storage.current!.rows[0].actual_amount).toBe("");
    expect(api.patch).not.toHaveBeenCalled();
  });
});
