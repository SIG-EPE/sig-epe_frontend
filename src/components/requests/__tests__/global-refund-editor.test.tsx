import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError } from "@/lib/api-client";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { GlobalRefundEditor, type GlobalRefundEditorDraft } from "@/components/requests/global-refund-editor";
import { canonicalRefundDraft, refundCents, refundDraftError, refundDraftFromRead } from "@/lib/global-refund-draft";
import { parseGlobalRefundRead } from "@/lib/global-refund";
import { emptyRefund as legacyEmptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead, GlobalRefundRead, PatchGlobalRefundEvidenceInput, PatchGlobalRefundInput } from "@/types/global-refund";
import type { RefundDraftGuidance } from "@/lib/rendition-guided-preparation";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn() } };
});
// El editor actual exige lectura conocida, archivos permanentes y capacidad v2 real.
function emptyRefund(): GlobalRefundCurrentRead {
  return { ...legacyEmptyRefund(), evidence_contract_version: 1,
    evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true } };
}
const proofs = ["proof1", "proof2", "proof3"].map(id => refundProof(id, { upload_status: "PERMANENT" }));
const forbidden = [refundProof("extra", { document_purpose: "EXTRA" }), refundProof("payment", { document_category: "PAYMENT_PROOF" }),
  refundProof("foreign", { payment_request_id: "other" }), refundProof("deleted", { deleted_at: "2026-10-20" }),
  refundProof("legacy", { scope_type: "ALLOCATION", request_allocation_id: "target-C" })].map(proof => ({ ...proof, upload_status: "PERMANENT" }));
function Harness({ id = "request", canWrite = true, version = "one" }) {
  const resource = useGlobalRefund(id, true, version);
  return <GlobalRefundSummary {...resource} onRefresh={resource.refetch} editor={{ context: `${resource.context}:${canWrite}`, requestId: id,
    data: resource.data, canWrite, unavailable: resource.loading || Boolean(resource.error), documentsKnown: true, documents: [...proofs, ...forbidden], onRefresh: resource.refetch, onReadAfterSave: resource.refetchAfterWrite }} />;
}
function error409() { return new ApiRequestError(409, { statusCode: 409, message: "GLOBAL_REFUND_REVISION_STALE", error: "Conflict", timestamp: "", path: "" }); }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function prepareSourceReturn({ allocations, notes = {}, proofIds = [] }: { allocations: Record<string, string>; notes?: Record<string, string>; proofIds?: string[] }) {
  for (const [code, value] of Object.entries(allocations)) {
    const input = await screen.findByRole("textbox", { name: `Importe asignado ${code}` });
    expect(input).toBeEnabled();
    fireEvent.change(input, { target: { value } });
  }
  for (const [code, note] of Object.entries(notes)) await setSourceNote(code, note);
  if (!proofIds.length) return;
  fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
  const dialog = screen.getByRole("dialog");
  for (const id of proofIds) {
    const input = dialog.querySelector(`[id$="-${id}"]`);
    expect(input).not.toBeNull();
    expect(input).toHaveAccessibleName(/^Seleccionar /);
    fireEvent.click(input!);
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar selector" }));
}
async function openBankDetails() {
  const entry = screen.getByRole("button", { name: "Gestionar transferencias" });
  expect(entry).toBeEnabled();
  fireEvent.click(entry);
  for (const button of within(screen.getByRole("dialog")).queryAllByRole("button", { name: /^(Corregir importe|Indicar importe transferido)$/ })) fireEvent.click(button);
  return within(screen.getByRole("dialog"));
}
async function selectTransferProof(index: number, proofId: string, usedIds: string[] = []) {
  fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Transferencia de las constancias" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: new RegExp(`^Transferencia ${index} ·`) }));
  const dialog = screen.getByRole("dialog");
  for (const id of usedIds) expect(dialog.querySelector(`[id$="-${id}"]`)).toBeDisabled();
  const checkbox = dialog.querySelector(`[id$="-${proofId}"]`)!;
  expect(checkbox).toBeEnabled(); fireEvent.click(checkbox);
  fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar selector" }));
}
async function add(amount = "60") {
  // Una transferencia implícita; los importes se asignan por fuentes reales, no por archivo.
  const cents = refundCents(amount)!;
  const first = cents > BigInt(5000) ? BigInt(5000) : cents;
  const decimal = (value: bigint) => `${value / BigInt(100)}.${(value % BigInt(100)).toString().padStart(2, "0")}`;
  await prepareSourceReturn({ allocations: { C: cents <= BigInt(5000) ? amount : decimal(first), ...(cents > first ? { D: decimal(cents - first) } : {}) },
    notes: { C: "Saldo no utilizado", ...(cents > first ? { D: "Saldo no utilizado" } : {}) }, proofIds: ["proof1", "proof2"] });
}
async function setSourceNote(code: string, value = "", mode = "edit", movement?: number) {
  fireEvent.click(await screen.findByRole("button", { name: `Justificación línea ${code}` }));
  const dialog = within(screen.getByRole("dialog"));
  if (mode === "review") {
    fireEvent.click(dialog.getByRole("button", { name: /^(Volver a la tabla|Cancelar)$/ }));
    return;
  }
  const change = dialog.queryByRole("button", { name: "Cambiar justificación" });
  if (change) fireEvent.click(change);
  fireEvent.change(dialog.getByRole("textbox", { name: movement ? `Justificación por fuente transferencia ${movement}` : "Justificación por fuente" }), { target: { value } });
  fireEvent.click(dialog.getByRole("button", { name: mode === "cancel" ? "Cancelar" : "Aplicar al borrador" }));
}
function payload(): PatchGlobalRefundInput { return vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput; }
function saved(): GlobalRefundCurrentRead {
  const body = payload() as PatchGlobalRefundEvidenceInput;
  return { ...emptyRefund(), evidence_contract_version: 2, refund_id: "refund", revision: "1", registered: "60.00", pending: "40.00", captured_plan_fingerprint: "b".repeat(64),
    movements: body.movements.map(row => ({ ...row, operation_reference: row.operation_reference ?? null, splits: row.splits.map(split => ({ ...split, amount_pen: split.amount, justification_inherited: split.justification === null })) })) };
}
describe("C2a editor and explicit save, offline only", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    vi.mocked(api.get).mockReset().mockResolvedValue(emptyRefund());
    vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "old-receipt-not-graph" });
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NO_NETWORK"); }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("guided draft hints progress amount → justification → proof → save without network or exposing bank fields", async () => {
    const context = {};
    const data = { ...emptyRefund(), required: "42.00", pending: "42.00", sources: [refundSource("C", "42.00")] };
    const onGuidanceChange = vi.fn<(guidance: RefundDraftGuidance | null) => void>();
    render(<GlobalRefundEditor context="draft-guidance" requestId="request" data={data} documents={proofs} documentsKnown canWrite unavailable={false}
      onRefresh={vi.fn()} guidanceContext={context} onGuidanceChange={onGuidanceChange} />);
    const amount = await screen.findByRole("textbox", { name: "Importe asignado C" });
    expect(onGuidanceChange.mock.lastCall?.[0]).toBeNull();
    fireEvent.change(amount, { target: { value: "0" } });
    expect(onGuidanceChange.mock.lastCall?.[0]).toMatchObject({ context, reason: "amount" });
    expect(document.getElementById(onGuidanceChange.mock.lastCall![0]!.targetId)).toBe(amount);
    fireEvent.change(amount, { target: { value: "41" } });
    expect(onGuidanceChange.mock.lastCall?.[0]?.reason).toBe("justification");
    const count = onGuidanceChange.mock.calls.length;
    fireEvent.change(amount, { target: { value: "42" } });
    expect(onGuidanceChange).toHaveBeenCalledTimes(count);
    await setSourceNote("C", "synthetic-private-bank-description");
    expect(onGuidanceChange.mock.lastCall?.[0]?.reason).toBe("proof");
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    expect(onGuidanceChange.mock.lastCall?.[0]).toMatchObject({ reason: "save", targetId: "global-refund-save" });
    // Plain language: no mention of the server.
    expect(onGuidanceChange.mock.lastCall?.[0]?.explanation).toBe("Los datos están completos. Guarda la devolución.");
    expect(screen.getByText(/Diferencia frente al total por devolver/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    expect(JSON.stringify(onGuidanceChange.mock.calls)).not.toContain("synthetic-private-bank-description");
    expect(screen.queryByRole("textbox", { name: /Importe transferencia|Referencia operación|Justificación operación/ })).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
  });

  it("guided invalid distribution uses existing validation and resets hints on a new context", async () => {
    const callback = vi.fn<(guidance: RefundDraftGuidance | null) => void>();
    const data = emptyRefund();
    // Restauración local de una operación NUEVA sin reparto; no simula dinero guardado.
    const storage: { current: GlobalRefundEditorDraft | null } = { current: { context: "first", baseline: data, dirty: true,
      rows: [{ id: "local-new", actual_amount: "42", justification: "Saldo", document_ids: ["proof1"], splits: [] }] } };
    const props = { requestId: "request", data, documents: proofs, documentsKnown: true, canWrite: true, unavailable: false,
      draftStorage: storage, onRefresh: vi.fn(), onGuidanceChange: callback };
    const { rerender } = render(<GlobalRefundEditor {...props} context="first" guidanceContext={{}} />);
    expect(data.movements).toEqual([]);
    expect(await screen.findByRole("textbox", { name: "Importe asignado C" })).toHaveValue("");
    await setSourceNote("C", "Saldo explícito");
    expect(storage.current?.evidence?.notes[JSON.stringify(["local-new", "source-C"])]?.justification).toBe("Saldo explícito");
    expect(callback.mock.lastCall?.[0]?.reason).toBe("distribution");
    expect(document.getElementById(callback.mock.lastCall![0]!.targetId)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    const newContext = {};
    rerender(<GlobalRefundEditor {...props} context="second" guidanceContext={newContext} />);
    await waitFor(() => expect(callback.mock.lastCall?.[0]).toBeNull());
    expect(screen.queryByLabelText("Importe operación 1")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("");
    expect(storage.current?.context).toBe("second");
    expect(storage.current?.evidence?.notes).toEqual({});
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("owner actions: fresh operation has no alerts; blank blur shows only Ingresa el monto", async () => {
    render(<Harness />);
    expect(await screen.findByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Descartar cambios" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revisar cambios de devolución" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Consultar estado de devolución" })).not.toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "Importe asignado C" });
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" }).parentElement?.firstElementChild).toBe(screen.getByRole("button", { name: "Guardar devolución" }));
    fireEvent.blur(input);
    expect(input).toHaveAccessibleDescription("Ingresa el monto");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("owner actions: rejected letters on a blank field remain visible feedback and cannot save", async () => {
    render(<Harness />);
    const input = await screen.findByRole("textbox", { name: "Importe asignado C" });
    fireEvent.change(input, { target: { value: "abc" } });
    expect(input).toHaveValue("");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/Entrada rechazada/);
    fireEvent.blur(input);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("owner actions: discard clears only local edits without writes or a saved claim", async () => {
    render(<Harness />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Importe asignado C" }), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("");
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Descartar cambios" })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
    expect(api.get).toHaveBeenCalledOnce();
  });

  it("source edits, cancelled note and discarded proofs restore the clean baseline without writes", async () => {
    render(<Harness />);
    await prepareSourceReturn({ allocations: { C: "4" }, notes: { C: "Saldo" }, proofIds: ["proof1"] });
    await setSourceNote("C", "No aplicar", "cancel");
    expect(screen.queryByText("No aplicar")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("");
    expect(screen.queryByText("Saldo")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    expect(within(screen.getByRole("dialog")).queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Descartar cambios" })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("an empty restored draft without explicit removals cannot delete saved operations", async () => {
    const baseline: GlobalRefundCurrentRead = { ...emptyRefund(), refund_id: "refund", revision: "1", movements: [{
      id: "saved", actual_amount: "4.00", operation_reference: null, justification: "Saldo", document_ids: ["proof1"],
      splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "4.00", amount_pen: "4.00" }],
    }] };
    const storage = { current: { context: "same", baseline, rows: [], dirty: true } as GlobalRefundEditorDraft | null };
    render(<GlobalRefundEditor context="same" requestId="request" data={baseline} canWrite unavailable={false}
      documents={proofs} onRefresh={async () => baseline} draftStorage={storage} />);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByText(/No se confirmó la retirada/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("4.00");
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("owner actions: saved confirmation waits for authoritative readback and disappears on edit", async () => {
    const read = deferred<GlobalRefundRead>();
    vi.mocked(api.get).mockResolvedValueOnce(emptyRefund()).mockReturnValueOnce(read.promise);
    render(<Harness />); await add();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    await act(async () => read.resolve(saved()));
    expect(await screen.findByText("Devolución guardada")).toBeInTheDocument();
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    await setSourceNote("C", "Otra justificación");
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    expect(screen.getByText("Cambios sin guardar")).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledOnce();
  });

  it("owner actions: unavailable read retains manual retrieval", async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"));
    render(<Harness />);
    await screen.findByRole("alert");
    fireEvent.click(await screen.findByRole("button", { name: "Consultar estado de devolución" }));
    expect(await screen.findByRole("textbox", { name: "Importe asignado C" })).toBeEnabled();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([
    { status: "UNKNOWN" },
    { source_fingerprint: null },
    { reconciliation_required: true },
    { status: "CONFLICT" },
    { coherence: { state: "UNKNOWN", accepted_rows_coherent: false, rows: [] } },
  ])("owner actions: recovery retrieval remains available for %j", async facts => {
    const refresh = vi.fn().mockResolvedValue(null);
    render(<GlobalRefundSummary data={{ ...emptyRefund(), ...facts }} error={null} loading={false} onRefresh={refresh} />);
    fireEvent.click(screen.getByRole("button", { name: "Consultar estado de devolución" }));
    expect(refresh).toHaveBeenCalledOnce(); expect(api.patch).not.toHaveBeenCalled();
  });

  it("owner actions: ambiguous save plus new revision preserves edits, offers the safe retry and never repeats PATCH by itself", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline"));
    render(<Harness />); await add();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    expect(screen.getByRole("button", { name: "Descartar cambios" })).toBeDisabled();
    vi.mocked(api.get).mockResolvedValueOnce({ ...emptyRefund(), revision: "2" });
    fireEvent.click(screen.getByRole("button", { name: "Revisar cambios de devolución" }));
    // The new revision may be this user's own save, so it is not reported as someone else's change.
    await screen.findByText(/puede ser tu propio guardado/);
    expect(screen.queryByText(/El servidor tiene cambios/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cambió la versión del servidor/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar el mismo guardado" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("10.00");
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Descartar cambios" })).toBeEnabled();
    expect(api.patch).toHaveBeenCalledOnce();
  });

  it.each(["sadda", "1e2", "-1", "10.001", "1,2.3"])("rejects typed/pasted %s locally, retains the last amount and never PATCHes", async value => {
    render(<Harness />); await add("10");
    const input = screen.getByRole("textbox", { name: "Importe asignado C" });
    fireEvent.change(input, { target: { value } });
    expect(input).toHaveValue("10");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/coma o punto/);
    expect(screen.getByText(/Total de la devolución: pendiente de completar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "10,50" } });
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it.each([["10", "10.00"], ["10.5", "10.50"], ["10,50", "10.50"]])("saves %s as exact decimal %s", async (value, expected) => {
    render(<Harness />); await add(value);
    // Referencia opcional ausente aquí; ceros iniciales/retirada explícita siguen cubiertos en el caso SAVED.
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload().movements[0].actual_amount).toBe(expected);
    expect(payload().movements[0].splits[0].amount).toBe(expected);
    expect(payload().movements[0]).not.toHaveProperty("operation_reference");
  });

  it.each(["", "0", "10.", "10,"])("keeps editable incomplete/zero %s but blocks saving with a local error", async value => {
    render(<Harness />); await add("10");
    const input = screen.getByRole("textbox", { name: "Importe asignado C" });
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    expect(input).toHaveValue(value);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(input).toHaveAccessibleDescription(value === "" ? "Ingresa el monto" : value === "0" ? "El importe debe ser mayor que cero" : "Completa el importe con hasta dos decimales");
    if (value === "0") {
      fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado D" }), { target: { value: "0.01" } });
      expect(input).toHaveValue("0");
      expect(input).toHaveAttribute("aria-invalid", "false");
      expect(input).not.toHaveAttribute("aria-describedby");
      expect(screen.getByText("No participa en reparto")).toBeInTheDocument();
    }
    fireEvent.change(input, { target: { value: "10,50" } });
    expect(input).toHaveValue("10,50");
    expect(input).toHaveAttribute("aria-invalid", "false");
    expect(input).not.toHaveAttribute("aria-describedby");
  });

  function singleData(): GlobalRefundCurrentRead {
    return { ...emptyRefund(), required: "10.00", pending: "10.00", sources: [refundSource("C", "10.00")] };
  }
  function singleEditor(data = singleData(), storage?: { current: GlobalRefundEditorDraft | null }) {
    render(<GlobalRefundEditor context="single" requestId="request" data={data} canWrite unavailable={false}
      documents={[...proofs.slice(0, 2), ...forbidden]} documentsKnown draftStorage={storage} onRefresh={async () => null} />);
  }
  async function singleOperation(index: number, amount: string) {
    if (index === 1) {
      await prepareSourceReturn({ allocations: { C: amount }, notes: { C: "Saldo no utilizado" }, proofIds: ["proof1"] });
      return;
    }
    // No simular dos transferencias NUEVAS mediante una fixture de transferencias guardadas.
    await openBankDetails();
    fireEvent.click(await screen.findByRole("button", { name: "Añadir transferencia bancaria distinta" }));
    fireEvent.click(screen.getByRole("button", { name: "Indicar importe transferido" }));
    fireEvent.change(screen.getByLabelText(`Importe transferencia ${index}`), { target: { value: amount } });
    fireEvent.change(screen.getByLabelText(`Distribución C transferencia ${index}`), { target: { value: amount } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    await setSourceNote("C", "Saldo no utilizado", "edit", index);
    await selectTransferProof(index, `proof${index}`, ["proof1"]);
  }

  it("single source saves partial4of10 once, shows pending6 and actual selected/eligible count", async () => {
    singleEditor(); await singleOperation(1, "4");
    expect(screen.queryByLabelText("Distribución C operación 1")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("4");
    expect(screen.getByRole("row", { name: /C · Recurso C/ })).toHaveTextContent("S/ 10.00");
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(screen.getByRole("dialog")).getAllByRole("checkbox", { checked: true })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    expect(screen.getByText(/Total de la devolución.*S\/ 4.00/)).toHaveTextContent("S/ 6.00");
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload().movements[0]).toMatchObject({ actual_amount: "4.00", splits: [
      { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "4.00", justification: "Saldo no utilizado" }] });
    expect(screen.queryByRole("button", { name: /Generar informe/ })).not.toBeInTheDocument();
  });

  it("single source total cap allows6+4, blocks6+5 without clipping or touching the first operation", async () => {
    const storage: { current: GlobalRefundEditorDraft | null } = { current: null };
    singleEditor(singleData(), storage); await singleOperation(1, "6");
    const before = JSON.stringify(storage.current?.rows);
    const firstDetails = await openBankDetails();
    expect(JSON.stringify(storage.current?.rows)).toBe(before);
    expect(storage.current?.declaredAmountEdited).toBeUndefined();
    expect(firstDetails.queryByRole("button", { name: "Quitar transferencia 1" })).not.toBeInTheDocument();
    fireEvent.click(firstDetails.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado C" }), { target: { value: "10" } });
    expect(storage.current?.rows[0].actual_amount).toBe("10.00");
    const advanced = await openBankDetails();
    expect(advanced.getByRole("button", { name: "Añadir transferencia bancaria distinta" })).toBeDisabled();
    fireEvent.change(advanced.getByLabelText("Importe transferencia 1"), { target: { value: "6" } });
    expect(storage.current?.rows[0].splits[0].amount).toBe("10");
    fireEvent.click(advanced.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getAllByRole("button", { name: "Gestionar transferencias" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado C" }), { target: { value: "7" } });
    expect(storage.current?.rows[0].actual_amount).toBe("6");
    fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado C" }), { target: { value: "6" } });
    await singleOperation(2, "4");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    const details = await openBankDetails();
    fireEvent.change(details.getByLabelText("Importe transferencia 2"), { target: { value: "5" } });
    fireEvent.change(details.getByLabelText("Distribución C transferencia 2"), { target: { value: "5" } });
    expect(details.getByLabelText("Importe transferencia 1")).toHaveValue("6");
    expect(details.getByLabelText("Importe transferencia 2")).toHaveValue("5");
    expect(details.getByLabelText("Distribución C transferencia 1")).toHaveValue("6");
    fireEvent.click(details.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByRole("row", { name: /C · Recurso C/ })).toHaveTextContent("El importe supera el disponible");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect(api.patch).not.toHaveBeenCalled();
    const corrected = await openBankDetails();
    fireEvent.change(corrected.getByLabelText("Importe transferencia 2"), { target: { value: "4" } });
    fireEvent.change(corrected.getByLabelText("Distribución C transferencia 2"), { target: { value: "4" } });
    fireEvent.click(corrected.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload().movements.map(row => row.actual_amount).sort()).toEqual(["4.00", "6.00"]);
    expect(JSON.stringify(payload())).not.toMatch(/declaredAmountEdited|removalConfirmations|sourceEntries/);
  });

  it("single zero availability disables a fresh source without invented money or writes", async () => {
    singleEditor({ ...singleData(), sources: [refundSource("C", "0.00")] });
    expect(await screen.findByRole("textbox", { name: "Importe asignado C" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("restored single manual partial remains visible, unchanged and blocked until explicitly fixed", async () => {
    const data = singleData();
    singleEditor(data, { current: { context: "single", baseline: data, dirty: true, rows: [{ id: "manual", actual_amount: "4.00", justification: "Manual",
      document_ids: ["proof1"], splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "2.00" }] }] } });
    expect(await screen.findByRole("textbox", { name: "Importe asignado C" })).toHaveValue("2.00");
    await setSourceNote("C", "", "review");
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("2.00");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("matching saved single source reclaims its own TOTAL cap and keeps USD/historical PEN separate", async () => {
    const data = singleData();
    singleEditor({ ...data, currency: "USD", refund_id: "refund", registered: "4.00", pending: "6.00", sources: [{ ...data.sources[0], currency: "USD",
      original_amount_pen: "740.00", required_return_amount_pen: "37.00", registered_return_amount: "4.00", remaining_return_amount: "6.00" }],
      movements: [{ id: "saved", actual_amount: "4.00", justification: "Antes", document_ids: ["proof1"], operation_reference: "00012", splits: [
        { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "4.00", amount_pen: "14.80" }] }] });
    expect(await screen.findByRole("row", { name: /C · Recurso C/ })).toHaveTextContent("US$ 10.00");
    expect(screen.getByText(/valoración original PEN 740.00/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Importe asignado C" }), { target: { value: "10,00" } });
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    const details = await openBankDetails();
    expect(details.getByRole("textbox", { name: "Importe transferencia 1" })).toHaveValue("4.00");
    fireEvent.change(details.getByRole("textbox", { name: "Importe transferencia 1" }), { target: { value: "10,00" } });
    fireEvent.click(details.getByRole("button", { name: "Volver a la tabla" }));
    await setSourceNote("C", "Saldo revisado");
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload().movements[0]).toMatchObject({ actual_amount: "10.00", operation_reference: "00012", splits: [
      { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "10.00" }] });
    expect(JSON.stringify(payload())).not.toMatch(/amount_pen|740/);
  });

  it("NEW multi-source derives one bank total from manual 4+6 without multiplying proofs", async () => {
    render(<Harness />);
    expect(await screen.findByRole("textbox", { name: "Importe asignado C" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("");
    await prepareSourceReturn({ allocations: { C: "4", D: "6" }, notes: { C: "Saldo C", D: "Saldo D" }, proofIds: ["proof1", "proof2"] });
    expect(screen.getByText(/Total de la devolución.*S\/ 10.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload().movements).toHaveLength(1);
    expect(payload().movements[0]).toMatchObject({ actual_amount: "10.00", document_ids: ["proof1", "proof2"], splits: [
      { source_allocation_id: "source-C", amount: "4.00", justification: "Saldo C" }, { source_allocation_id: "source-D", amount: "6.00", justification: "Saldo D" }] });
  });

  it.each(["partial", "empty", "wrong-origin"])("restored %s single distribution is never silently replaced", async kind => {
    const data = singleData();
    const splits = kind === "empty" ? [] : [{ source_allocation_id: "source-C", origin_execution_id: kind === "wrong-origin" ? "other-execution" : "execution-C", amount: kind === "partial" ? "2.00" : "4.00" }];
    const storage: { current: GlobalRefundEditorDraft | null } = { current: { context: "single", baseline: data, dirty: true,
      rows: [{ id: "manual", actual_amount: "4.00", justification: "Manual", document_ids: ["proof1"], splits }] } };
    singleEditor(data, storage);
    await screen.findByRole("textbox", { name: "Importe asignado C" });
    const before = JSON.stringify(storage.current?.rows);
    await setSourceNote("C", "", "review");
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    expect(JSON.stringify(storage.current?.rows)).toBe(before);
    expect(storage.current?.rows[0].splits).toEqual(splits);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("partial save refresh reports registered4/pending6 and remains unready for final generation", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(singleData()).mockImplementationOnce(async () => ({ ...singleData(), refund_id: "refund", revision: "1",
      registered: "4.00", pending: "6.00", movements: payload().movements.map(row => ({ ...row, operation_reference: null,
        splits: row.splits.map(split => ({ ...split, amount_pen: split.amount })) })) }));
    render(<Harness />); await singleOperation(1, "4");
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    const summary = screen.getByRole("region", { name: "Devolución general del anticipo" });
    expect(within(summary).getByText("Total registrado").nextElementSibling).toHaveTextContent("4.00");
    expect(within(summary).getByText("Total pendiente").nextElementSibling).toHaveTextContent("6.00");
    expect(summary).toHaveTextContent("La devolución todavía no está habilitada para generar el informe.");
    expect(api.patch).toHaveBeenCalledOnce();
  });

  it("selector counts six actual eligible proofs and prevents selecting a sixth", async () => {
    render(<GlobalRefundEditor context="single" requestId="request" data={singleData()} canWrite unavailable={false}
      documents={Array.from({ length: 6 }, (_, index) => refundProof(`proof${index}`, { upload_status: "PERMANENT" }))} documentsKnown onRefresh={async () => null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Seleccionar constancias generales" }));
    screen.getAllByRole("checkbox").slice(0, 5).forEach(checkbox => fireEvent.click(checkbox));
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(5);
    expect(screen.getAllByRole("checkbox")).toHaveLength(6);
    expect(screen.getAllByRole("checkbox")[5]).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("manual split entry rejects exponent text without converting an existing financial value", async () => {
    render(<Harness />); await add("10");
    const input = screen.getByRole("textbox", { name: "Importe asignado C" });
    fireEvent.change(input, { target: { value: "1e2" } });
    expect(input).toHaveValue("10");
    expect(input).toHaveAccessibleDescription(/Entrada rechazada/);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("one cold GET, bank60 with2proofs counts60, manual C40/D20, one PATCH + authoritative GET", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(emptyRefund()).mockImplementationOnce(async () => saved());
    render(<Harness />); await add();
    expect(screen.getByRole("textbox", { name: "Importe asignado A" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Importe asignado B" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    await prepareSourceReturn({ allocations: { C: "40", D: "20" } });
    expect(screen.getByText(/Total de la devolución.*S\/ 60.00/)).toHaveTextContent("S/ 40.00");
    const summary = screen.getByRole("region", { name: "Devolución general del anticipo" });
    expect(within(summary).getByText("Total registrado").nextElementSibling).toHaveTextContent("0.00");
    expect(api.get).toHaveBeenCalledTimes(1); expect(api.patch).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Guardar devolución" });
    fireEvent.click(button); fireEvent.click(button);
    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledTimes(1); expect(api.get).toHaveBeenCalledTimes(2);
    const body = payload();
    expect(body).toMatchObject({ evidence_contract_version: 2, expected_report_revision: "a".repeat(64), expected_refund_revision: "0", idempotency_key: expect.stringMatching(/^[a-f0-9-]{36}$/),
      movements: [{ actual_amount: "60.00", justification: expect.any(String), document_ids: ["proof1", "proof2"],
        splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "40.00", justification: "Saldo no utilizado" }, { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "20.00", justification: "Saldo no utilizado" }] }], remove_movement_ids: [] });
    expect(body.movements).toHaveLength(1);
    expect(body.movements[0].justification).toMatch(/^Resumen derivado:/);
    expect((body as PatchGlobalRefundEvidenceInput).movements[0].document_coverage).toHaveLength(2);
    expect(JSON.stringify(body)).not.toMatch(/amount_pen|target-|fingerprint|registered|pending/);
    expect(within(summary).getByText("Total registrado").nextElementSibling).toHaveTextContent("60.00");
    expect(fetch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
  });

  it("source amount edits preserve other attribution and notes; source total cap blocks save", async () => {
    render(<Harness />); await add();
    await prepareSourceReturn({ allocations: { C: "40", D: "20" } });
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    await prepareSourceReturn({ allocations: { C: "60" } });
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("20");
    expect(screen.getAllByText("Saldo no utilizado")).toHaveLength(2);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("60");
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveAccessibleDescription(/disponible/);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("two actual operations 60+40 with 2+1 proofs distribute C50/D50 in one save", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(emptyRefund()).mockImplementationOnce(async () => ({ ...saved(), registered: "100.00", pending: "0.00" }));
    render(<Harness />); await add();
    expect(screen.getAllByRole("button", { name: "Gestionar transferencias" })).toHaveLength(1);
    await openBankDetails();
    fireEvent.click(screen.getByRole("button", { name: "Añadir transferencia bancaria distinta" }));
    fireEvent.click(screen.getByRole("button", { name: "Indicar importe transferido" }));
    fireEvent.change(screen.getByLabelText("Importe transferencia 2"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("Distribución D transferencia 2"), { target: { value: "40" } });
    expect(screen.getByRole("button", { name: "Añadir transferencia bancaria distinta" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    await setSourceNote("D", "Segunda transferencia", "edit", 2);
    await selectTransferProof(2, "proof3", ["proof1", "proof2"]);
    expect(screen.getByText(/Total de la devolución.*S\/ 100.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledOnce(); expect(api.get).toHaveBeenCalledTimes(2);
    expect(payload().movements).toEqual(expect.arrayContaining([
      expect.objectContaining({ actual_amount: "60.00", document_ids: ["proof1", "proof2"], splits: [
         { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "50.00", justification: "Saldo no utilizado" },
         { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "10.00", justification: "Saldo no utilizado" }] }),
      expect.objectContaining({ actual_amount: "40.00", document_ids: ["proof3"], splits: [
         { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "40.00", justification: "Segunda transferencia" }] }),
    ]));
  });

  it("semantic source-only refresh preserves draft and blocks stale save", async () => {
    const { rerender } = render(<Harness />); await add();
    vi.mocked(api.get).mockResolvedValueOnce({ ...emptyRefund(), source_fingerprint: "e".repeat(64) });
    rerender(<Harness version="two" />);
    await screen.findByText(/Cambió la versión del servidor/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("10.00");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("stored/current plan mismatch never guesses reconciliation false", async () => {
    vi.mocked(api.get).mockResolvedValue({ ...emptyRefund(), captured_plan_fingerprint: "f".repeat(64) });
    render(<Harness />); await screen.findByText(/La fuente requiere conciliación explícita/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  function timeoutEditor(storage: { current: GlobalRefundEditorDraft | null }, refresh = vi.fn().mockResolvedValue(emptyRefund())) {
    return render(<GlobalRefundEditor context="timeout" requestId="request" data={emptyRefund()} documents={proofs} documentsKnown canWrite unavailable={false} draftStorage={storage} onRefresh={refresh} />);
  }

  it("timeout offers «Reintentar el mismo guardado» without a review and resends the identical body and key", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce({ revision: "receipt" });
    const storage: { current: GlobalRefundEditorDraft | null } = { current: null };
    const refresh = vi.fn().mockResolvedValue(emptyRefund());
    timeoutEditor(storage, refresh);
    await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    const first = payload(); expect(storage.current?.pendingCommand).toEqual(first);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeDisabled();
    expect(refresh).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Reintentar el mismo guardado" }));

    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.patch).mock.calls[1][1]).toEqual(first);
    expect(refresh).toHaveBeenCalledOnce();
    await waitFor(() => expect(storage.current?.pendingCommand).toBeUndefined());
    expect(screen.queryByRole("button", { name: "Reintentar el mismo guardado" })).not.toBeInTheDocument();
  });

  it("timeout review with an unchanged revision keeps the retry and never asks to retype", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline"));
    const storage: { current: GlobalRefundEditorDraft | null } = { current: null };
    const refresh = vi.fn().mockResolvedValue(emptyRefund());
    timeoutEditor(storage, refresh);
    await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    const first = payload();
    fireEvent.click(screen.getByRole("button", { name: "Revisar cambios de devolución" }));
    await screen.findByText(/Todavía no vemos tu último guardado/);
    expect(refresh).toHaveBeenCalledOnce();
    expect(storage.current?.pendingCommand).toEqual(first);
    expect(screen.queryByText(/descarta los cambios y vuelve a registrarlos/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar el mismo guardado" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(storage.current?.pendingCommand).toBeUndefined();
    expect(storage.current?.dirty).toBe(false);
    expect(api.patch).toHaveBeenCalledOnce();
  });

  it("a retry answered with 409 shows the conflict, keeps the draft and drops the retry", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline")).mockRejectedValueOnce(error409());
    timeoutEditor({ current: null });
    await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    fireEvent.click(screen.getByRole("button", { name: "Reintentar el mismo guardado" }));
    await screen.findByText(/La rendición cambió mientras guardabas/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.queryByRole("button", { name: "Reintentar el mismo guardado" })).not.toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledTimes(2);
  });

  it("a second network failure keeps the same key and still offers the retry", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline")).mockRejectedValueOnce(new TypeError("offline"));
    timeoutEditor({ current: null });
    await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    fireEvent.click(screen.getByRole("button", { name: "Reintentar el mismo guardado" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Reintentar el mismo guardado" })).toBeEnabled();
    const calls = vi.mocked(api.patch).mock.calls as Array<[string, PatchGlobalRefundInput]>;
    expect(calls[1][1].idempotency_key).toBe(calls[0][1].idempotency_key);
    expect(screen.getByText(/No pudimos confirmar el guardado/)).toBeInTheDocument();
  });

  it("after a reload the retry sends the persisted pending command without a new key", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce({ revision: "receipt" });
    const storage: { current: GlobalRefundEditorDraft | null } = { current: null };
    const first = timeoutEditor(storage);
    await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText(/No pudimos confirmar el guardado/);
    const pending = payload();
    first.unmount();
    timeoutEditor(storage);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar el mismo guardado" }));
    await screen.findByText("Devolución guardada");
    const resent = vi.mocked(api.patch).mock.calls[1][1] as PatchGlobalRefundInput;
    expect(resent).toEqual(pending);
    expect(resent.idempotency_key).toBe(pending.idempotency_key);
  });

  it("409 keeps draft and review never repeats PATCH or merges new server operations", async () => {
    vi.mocked(api.patch).mockRejectedValueOnce(error409()); render(<Harness />); await add();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await screen.findByText(/La rendición cambió mientras guardabas/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("10.00");
    vi.mocked(api.get).mockResolvedValueOnce({ ...emptyRefund(), revision: "2" });
    fireEvent.click(screen.getByRole("button", { name: "Revisar cambios de devolución" })); await screen.findByText(/El servidor tiene cambios/);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled(); expect(api.patch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Reintentar el mismo guardado" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue(""); expect(api.patch).toHaveBeenCalledTimes(1);
  });

  it("PATCH success + GET failure says saved/read pending, retry reads only", async () => {
    render(<Harness />); await add(); vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await screen.findByText(/Guardado recibido; confirmación de lectura pendiente/);
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      const save = screen.queryByRole("button", { name: "Guardar devolución" });
      if (save) expect(save).toBeDisabled();
      else expect(screen.getByRole("button", { name: "Consultar estado de devolución" })).toBeEnabled();
    });
    vi.mocked(api.get).mockImplementationOnce(async () => saved());
    fireEvent.click(await screen.findByRole("button", { name: /^(Revisar cambios de devolución|Consultar estado de devolución)$/ }));
    await screen.findByRole("textbox", { name: "Importe asignado C" });
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(api.patch).toHaveBeenCalledTimes(1);
  });

  it("read-only capability never exposes mutation buttons", async () => {
    vi.mocked(api.get).mockResolvedValue({ ...emptyRefund(), refund_id: "saved-root", registered: "60.00", pending: "40.00",
      movements: [40, 20].map((amount, index) => ({ id: `saved-${index}`, actual_amount: `${amount}.00`, justification: "Saldo registrado", operation_reference: null,
        document_ids: [`proof${index + 1}`], splits: [{ source_allocation_id: `source-${index ? "D" : "C"}`, origin_execution_id: `execution-${index ? "D" : "C"}`, amount: `${amount}.00`, amount_pen: `${amount}.00` }] })) });
    render(<Harness canWrite={false} />); await screen.findByText(/Solo lectura: tu contexto/);
    expect(screen.queryByRole("button", { name: "Gestionar transferencias" })).not.toBeInTheDocument();
    expect(screen.getByText("Operaciones guardadas (solo lectura)")).toBeInTheDocument();
    expect(screen.getByText(/Operación 1:/)).toBeInTheDocument(); expect(screen.getByText(/Operación 2:/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Quitar transferencia|Guardar devolución|Añadir transferencia/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Agregar (otra )?operación$/ })).not.toBeInTheDocument(); expect(api.patch).not.toHaveBeenCalled();
  });

  it("current plan reconciliation is not silently adopted by saving", async () => {
    vi.mocked(api.get).mockResolvedValue({ ...emptyRefund(), reconciliation_required: true });
    render(<Harness />); await screen.findByText(/La fuente requiere conciliación explícita/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled(); expect(api.patch).not.toHaveBeenCalled();
  });

  it("unknown source blocks editing explicitly without inventing a zero cap", async () => {
    vi.mocked(api.get).mockResolvedValue({ ...emptyRefund(), source_fingerprint: null });
    render(<Harness />); await screen.findByText(/La fuente original está pendiente de lectura/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("a selected proof becoming EXTRA preserves typed fields and prevents PATCH", async () => {
    const props = { context: "proof-update", requestId: "request", data: emptyRefund(), canWrite: true, unavailable: false,
      documents: proofs, documentsKnown: true, onRefresh: async (): Promise<GlobalRefundRead | null> => emptyRefund() };
    const view = render(<GlobalRefundEditor {...props} />); await add();
    view.rerender(<GlobalRefundEditor {...props} documents={proofs.map(proof => proof.id === "proof1" ? { ...proof, document_purpose: "EXTRA" } : proof)} />);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("10.00");
    expect(screen.getByText(/alguna ya no es elegible/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("duplicate proof across draft operations is a client error with zero writes", async () => {
    const row = { id: "movement1", actual_amount: "25.00", justification: "Saldo", operation_reference: null, document_ids: ["proof1"],
      splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "25.00", amount_pen: "25.00" }] };
    vi.mocked(api.get).mockResolvedValue({ ...emptyRefund(), refund_id: "refund", movements: [row, { ...row, id: "movement2" }] });
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Gestionar transferencias" }));
    const first = within(screen.getByRole("group", { name: "Transferencia 1" }));
    fireEvent.change(first.getByRole("textbox", { name: "Justificación operación 1" }), { target: { value: "Revisada" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByText(/Una constancia no puede vincularse a dos operaciones/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); expect(api.patch).not.toHaveBeenCalled();
  });

  it("same-context source refresh keeps dirty draft but blocks stale save", async () => {
    const { rerender } = render(<Harness />); await add();
    vi.mocked(api.get).mockResolvedValueOnce({ ...emptyRefund(), report_revision: "d".repeat(64) });
    rerender(<Harness version="two" />); await screen.findByText(/Cambió la versión del servidor/);
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("10.00"); expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
  });

  it("role/request change fences late PATCH callback and resets draft", async () => {
    const patch = deferred<unknown>(); vi.mocked(api.patch).mockReturnValueOnce(patch.promise);
    const { rerender } = render(<Harness />); await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    rerender(<Harness id="other" canWrite={false} />); await screen.findByText(/Solo lectura: tu contexto/);
    await act(async () => patch.resolve({ revision: "receipt" }));
    expect(screen.queryByText("Devolución guardada")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Importe operación 1")).not.toBeInTheDocument(); expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("document navigation and remount retain in-memory draft with no automatic writes", async () => {
    const storage: { current: GlobalRefundEditorDraft | null } = { current: null }; const manage = vi.fn();
    const props = { context: "same", requestId: "request", data: emptyRefund(), canWrite: true, unavailable: false, documents: proofs,
      documentsKnown: true, onRefresh: async (): Promise<GlobalRefundRead | null> => emptyRefund(), draftStorage: storage, onManageDocuments: manage };
    const view = render(<GlobalRefundEditor {...props} />); await add();
    fireEvent.click(screen.getByRole("button", { name: "Ir al Paso 2 para adjuntar constancias" })); expect(manage).toHaveBeenCalledOnce(); view.unmount();
    render(<GlobalRefundEditor {...props} />);
    expect(await screen.findByRole("textbox", { name: "Importe asignado C" })).toHaveValue("50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado D" })).toHaveValue("10.00"); expect(api.patch).not.toHaveBeenCalled();
  });

  it("editing saved movements reclaims own source allocation, preserves leading-zero reference, explicit removal does not delete files", async () => {
    const data: GlobalRefundCurrentRead = { ...emptyRefund(), refund_id: "refund", revision: "1", registered: "60.00", pending: "40.00", sources: emptyRefund().sources.map(source => ({ ...source, remaining_return_amount: "0.00" })),
      movements: [{ id: "movement", operation_reference: "0000035", actual_amount: "60.00", justification: "Antes", document_ids: ["proof1"], splits: [
        { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "40.00", amount_pen: "40.00" }, { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "20.00", amount_pen: "20.00" }] }] };
    vi.mocked(api.get).mockResolvedValueOnce(data)
      .mockResolvedValueOnce({ ...data, revision: "2", movements: data.movements.map(row => ({ ...row, operation_reference: "000123" })) })
      .mockResolvedValueOnce({ ...data, revision: "3", registered: "0.00", pending: "100.00", movements: [],
        sources: data.sources.map(source => ({ ...source, registered_return_amount: "0.00", remaining_return_amount: source.required_return_amount })) });
    render(<Harness />);
    await screen.findByRole("textbox", { name: "Importe asignado C" });
    expect(screen.getByRole("row", { name: /C · Recurso C/ })).toHaveTextContent("S/ 50.00");
    expect(screen.getByRole("textbox", { name: "Importe asignado C" })).toBeEnabled();
    const details = await openBankDetails();
    fireEvent.change(details.getByLabelText("Referencia operación 1"), { target: { value: "000123" } });
    fireEvent.click(details.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await waitFor(() => expect(api.patch).toHaveBeenCalledOnce());
    expect(payload().movements[0].operation_reference).toBe("000123");
    expect(payload().movements[0].splits.map(split => split.amount)).toEqual(["40.00", "20.00"]);
    await screen.findByText("Devolución guardada");
    await openBankDetails();
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 1" }));
    const cancelled = within(screen.getAllByRole("dialog").at(-1)!);
    fireEvent.change(cancelled.getByRole("textbox", { name: "Motivo de retirada" }), { target: { value: "No aplicar" } });
    fireEvent.click(cancelled.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
    fireEvent.click(cancelled.getByRole("button", { name: "Conservar operación" }));
    expect(api.patch).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Quitar transferencia 1" }));
    const retirement = within(screen.getAllByRole("dialog").at(-1)!);
    expect(retirement.getByRole("textbox", { name: "Motivo de retirada" })).toHaveValue("");
    expect(retirement.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" })).not.toBeChecked();
    expect(retirement.getByRole("button", { name: "Confirmar quitar operación" })).toBeDisabled();
    fireEvent.change(retirement.getByRole("textbox", { name: "Motivo de retirada" }), { target: { value: "Declaración de prueba sin transferencia real" } });
    expect(retirement.getByRole("button", { name: "Confirmar quitar operación" })).toBeDisabled();
    fireEvent.click(retirement.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar quitar operación" }));
    expect(api.patch).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.patch).mock.calls[1][1]).toMatchObject({ evidence_contract_version: 2, command_intent: "RETIREMENT_ONLY", reconcile_plan_fingerprint: data.plan_fingerprint,
      expected_refund_revision: "2", expected_report_revision: data.report_revision,
      movements: [], remove_movement_ids: ["movement"], retirement_confirmations: [{ movement_id: "movement", reason: "Declaración de prueba sin transferencia real", confirmed_not_bank_transfer: true }] });
    await screen.findByText("Devolución guardada");
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
  });

  it("requires proofs; caps5 per operation, no shared proof and max50 operations", () => {
    const permanentProofs = proofs.map(proof => ({ ...proof, upload_status: "PERMANENT" }));
    const row = { id: "move", actual_amount: "60.00", justification: "Saldo", document_ids: ["proof1"], splits: [
      { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "40.00" }, { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "20.00" }] };
    expect(refundDraftError([{ ...row, document_ids: [] }], emptyRefund(), proofs, "request")).toMatch(/entre 1 y 5/);
    expect(refundDraftError([{ ...row, document_ids: Array(6).fill("proof1") }], emptyRefund(), proofs, "request")).toMatch(/entre 1 y 5/);
    expect(refundDraftError([row, { ...row, id: "move2" }], emptyRefund(), permanentProofs, "request")).toMatch(/dos operaciones/);
    expect(refundDraftError(Array(51).fill(row), emptyRefund(), proofs, "request")).toMatch(/50 operaciones/);
    expect(canonicalRefundDraft([{ ...row, document_ids: ["proof2", "proof1"] }])[0].document_ids).toEqual(["proof1", "proof2"]);
  });

  it.each(["-1", "1e2", "NaN", "1.001", "01.00", "10000000000.00"])("strict money rejects %s", value => expect(refundCents(value)).toBeNull());

  it("parser rejects missing reference/source caps/fingerprints, does not turn absent scalars into zero", () => {
    expect(() => parseGlobalRefundRead({ ...emptyRefund(), sources: [{ ...emptyRefund().sources[0], required_return_amount: undefined }] })).toThrow();
    expect(() => parseGlobalRefundRead({ ...emptyRefund(), source_fingerprint: undefined })).toThrow();
    expect(() => parseGlobalRefundRead({ ...emptyRefund(), movements: [{ id: "movement", actual_amount: "1.00", justification: "a", document_ids: [], splits: [] }] })).toThrow();
    expect(refundDraftFromRead({ ...emptyRefund(), movements: [] })).toEqual([]);
  });
});
