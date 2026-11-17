import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError } from "@/lib/api-client";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { parseGlobalRefundRead } from "@/lib/global-refund";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import { GlobalRefundEditor } from "../global-refund-editor";
import type { GlobalRefundCurrentRead, PatchGlobalRefundEvidenceInput, PatchGlobalRefundInput } from "@/types/global-refund";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn() } };
});
const proof = refundProof("proof", { upload_status: "PERMANENT" });
function initial(): GlobalRefundCurrentRead {
  return { ...emptyRefund(), required: "42.00", pending: "42.00", sources: [refundSource("A", "42.00")],
    evidence_contract_version: 1, evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true } };
}
function saved(body: PatchGlobalRefundEvidenceInput, note = "Nota canónica del servidor"): GlobalRefundCurrentRead {
  const amount = body.movements[0].actual_amount;
  return { ...initial(), refund_id: "saved", revision: "1", evidence_contract_version: 2,
    registered: amount, pending: amount === "42.00" ? "0.00" : "40.00", can_generate_report: false,
    movements: body.movements.map(row => ({ ...row, operation_reference: row.operation_reference ?? null,
      splits: row.splits.map(split => ({ ...split, amount_pen: split.amount, justification: note, justification_inherited: false })) })) };
}
function Harness({ requestId = "request" }: { requestId?: string }) {
  const read = useGlobalRefund(requestId, true, "stable");
  return <><output aria-label="Estado servidor">{JSON.stringify(read.data)}</output>
    <button disabled={!read.data || read.data.legacy_blocked || !read.data.can_generate_report}>Generar informe</button>
    <GlobalRefundEditor context={read.context} requestId={requestId} data={read.data} canWrite unavailable={read.loading || Boolean(read.error)}
      documents={[proof]} documentsKnown onRefresh={read.refetch} onReadAfterSave={read.refetchAfterWrite} /></>;
}
async function add(amount = "42.00", specific = false) {
  fireEvent.change(await screen.findByLabelText("Importe asignado A"), { target: { value: amount } });
  fireEvent.click(screen.getByRole("button", { name: specific ? "Seleccionar constancias" : "Seleccionar constancias generales" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Seleccionar Constancia.pdf/ }));
  fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
  fireEvent.click(screen.getByRole("button", { name: "Justificación línea A" }));
  fireEvent.change(screen.getByLabelText("Justificación por fuente"), { target: { value: "Nota fuente" } });
  fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
}
describe("actual hook GET/editor PATCH v2 wire", () => {
  beforeEach(() => { vi.mocked(api.get).mockReset(); vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "1" }); vi.mocked(api.post).mockReset(); });

  it("serializes actual v2 CAS command and hydrates authoritative GET notes/revision, then preserves same-source note on amount edit", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(initial()).mockImplementationOnce(async () => saved(vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput));
    render(<Harness />); await add("42.00", true);
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledWith("/requests/request/rendition-report/refunds", {
      evidence_contract_version: 2, expected_report_revision: "a".repeat(64), expected_refund_revision: "0", idempotency_key: expect.any(String), remove_movement_ids: [],
      movements: [{ id: expect.any(String), actual_amount: "42.00", justification: "Nota fuente", document_ids: ["proof"],
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", justification: "Nota fuente" }],
        document_coverage: [{ document_id: "proof", scope: "SPECIFIC", source_allocation_ids: ["source-A"] }] }],
    });
    expect(screen.getByText("Nota canónica del servidor")).toBeInTheDocument();
    expect(screen.queryByText("Nota fuente")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Estado servidor")).toHaveTextContent('"pending":"0.00"');
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias" }));
    expect(screen.getByRole("checkbox", { name: /Seleccionar Constancia.pdf/ })).toBeChecked();
    expect(screen.getByText("Específica de esta línea")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "2.00" } });
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.click(screen.getByRole("button", { name: "Corregir importe" }));
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("42.00");
    fireEvent.change(screen.getByLabelText("Importe transferencia 1"), { target: { value: "2.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    vi.mocked(api.get).mockImplementationOnce(async () => ({ ...saved(vi.mocked(api.patch).mock.calls[1][1] as PatchGlobalRefundEvidenceInput), revision: "2" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByLabelText("Estado servidor")).toHaveTextContent('"revision":"2"'));
    expect(vi.mocked(api.patch).mock.calls[1][1]).toMatchObject({ expected_refund_revision: "1", movements: [{ actual_amount: "2.00", splits: [{ justification: "Nota canónica del servidor" }] }] });
    expect(screen.getByLabelText("Estado servidor")).toHaveTextContent('"pending":"40.00"');
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
  });

  it("partial Save2 keeps GLOBAL coverage and authoritative pending40, never generates or posts", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(initial()).mockImplementationOnce(async () => saved(vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput));
    render(<Harness />); await add("2.00"); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    expect(vi.mocked(api.patch).mock.calls[0][1]).toMatchObject({ evidence_contract_version: 2, movements: [{ document_coverage: [{ document_id: "proof", scope: "GLOBAL", source_allocation_ids: [] }] }] });
    expect(screen.getByLabelText("Estado servidor")).toHaveTextContent('"pending":"40.00"');
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled(); expect(api.post).not.toHaveBeenCalled();
  });

  it("native provider false blocks PATCH with capability reason, not a zero-proof explanation", async () => {
    const data = initial(); data.evidence_capability = { ...data.evidence_capability!, writable_versions: [], rollout_ready: false };
    vi.mocked(api.get).mockResolvedValue(data); render(<Harness />); await add();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.getByText(/Todavía no se puede guardar este detalle de la devolución/).textContent).not.toMatch(/writable_versions|rollout_ready|PATCH|\bv[12]\b/); expect(api.patch).not.toHaveBeenCalled();
    expect(screen.queryByText(/Adjunta una constancia permanente elegible/)).not.toBeInTheDocument();
  });

  it("preserves v1 unchanged-graph safe payload without metadata, NULL label is never authored text", async () => {
    const base: GlobalRefundCurrentRead = { ...initial(), refund_id: "old", revision: "1", movements: [{ id: "op", actual_amount: "42.00", justification: "General heredada", operation_reference: null,
      document_ids: ["proof"], splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00" }] }] };
    delete base.evidence_capability;
    vi.mocked(api.get).mockResolvedValue(base); render(<Harness />);
    fireEvent.change(await screen.findByLabelText("Importe asignado A"), { target: { value: "2.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    expect(screen.getByLabelText("Justificación operación 1")).toHaveValue("General heredada");
    fireEvent.change(screen.getByLabelText("Referencia operación 1"), { target: { value: "Referencia nueva" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "42.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await screen.findByText("Devolución guardada");
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
    expect(body).not.toHaveProperty("evidence_contract_version"); expect(body.movements[0]).not.toHaveProperty("document_coverage");
    expect(body.movements[0].splits[0]).not.toHaveProperty("justification");
  });

  it("409 unavailable retains note draft and GET review never automatically resubmits", async () => {
    vi.mocked(api.get).mockResolvedValue(initial());
    vi.mocked(api.patch).mockRejectedValue(new ApiRequestError(409, { statusCode: 409, code: "GLOBAL_REFUND_EVIDENCE_UNAVAILABLE", message: "Unavailable", error: "Conflict", timestamp: "", path: "" }));
    render(<Harness />); await add(); fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    expect((await screen.findByText(/No se pudo guardar este detalle de la devolución/)).textContent).not.toMatch(/PATCH|\bv[12]\b/); expect(screen.getByText("Nota fuente")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Revisar cambios de devolución" }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2)); expect(api.patch).toHaveBeenCalledOnce(); expect(api.post).not.toHaveBeenCalled();
  });

  it("v2 inherited NULL roundtrip stays raw NULL; changing its amount requires a new authored note", async () => {
    const base: GlobalRefundCurrentRead = { ...initial(), refund_id: "old", revision: "1", evidence_contract_version: 2,
      movements: [{ id: "op", actual_amount: "42.00", justification: "General heredada", operation_reference: null, document_ids: ["proof"],
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00", justification: null, justification_inherited: true }],
        document_coverage: [{ document_id: "proof", scope: "GLOBAL", source_allocation_ids: [] }] }] };
    vi.mocked(api.get).mockResolvedValue(base); render(<Harness />);
    fireEvent.change(await screen.findByLabelText("Importe asignado A"), { target: { value: "2.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.change(screen.getByLabelText("Referencia operación 1"), { target: { value: "Referencia" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "42.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" })); await screen.findByText("Devolución guardada");
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput;
    expect(body.movements[0].splits[0].justification).toBeNull(); expect(body).not.toHaveProperty("verified_legacy_sources");
    expect(screen.getByText(/Motivo transferencia 1.*General heredada/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Importe asignado A"), { target: { value: "2.00" } });
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    fireEvent.click(screen.getByRole("button", { name: "Corregir importe" }));
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("42.00");
    fireEvent.change(screen.getByLabelText("Importe transferencia 1"), { target: { value: "2.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByText(/Completa la justificación de cada línea positiva/)).toBeInTheDocument(); expect(api.patch).toHaveBeenCalledOnce();
  });

  it("unknown version or malformed coverage/capability fails closed, no fake zero", () => {
    expect(() => parseGlobalRefundRead({ ...initial(), evidence_contract_version: 9 })).toThrow();
    expect(() => parseGlobalRefundRead({ ...initial(), evidence_capability: { ...initial().evidence_capability, writable_versions: ["2"] } })).toThrow();
    const current = saved({ movements: [{ id: "op", actual_amount: "42.00", justification: "General", document_ids: ["proof"], splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", justification: "Nota" }], document_coverage: [] }] } as unknown as PatchGlobalRefundEvidenceInput);
    expect(() => parseGlobalRefundRead(current)).toThrow();
  });

  it("late GET from previous request cannot replace the new request evidence baseline", async () => {
    let resolveOld!: (value: GlobalRefundCurrentRead) => void;
    vi.mocked(api.get).mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; })).mockResolvedValueOnce(initial());
    const { rerender } = render(<Harness requestId="old" />); rerender(<Harness requestId="request" />);
    await screen.findByLabelText("Importe asignado A");
    await act(async () => resolveOld({ ...initial(), revision: "99" }));
    expect(screen.getByLabelText("Estado servidor")).toHaveTextContent('"revision":"0"'); expect(api.patch).not.toHaveBeenCalled();
  });
});
