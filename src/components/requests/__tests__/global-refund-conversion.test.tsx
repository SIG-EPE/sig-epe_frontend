import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalRefundEditor } from "../global-refund-editor";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { api, ApiRequestError } from "@/lib/api-client";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import { parseGlobalRefundRead } from "@/lib/global-refund";
import { legacyRefundDetails, legacyRefundPreparationError } from "@/lib/global-refund-legacy";
import { emptyRefund, refundProof } from "@/test-utils/global-refund";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn() } };
});
const fp = "d".repeat(64);
function legacy() {
  return { ...emptyRefund(), legacy_blocked: true as const, legacy_count: 2, reconciliation_required: true,
    legacy_snapshot_fingerprint: fp, required: "60.00",
    sources: emptyRefund().sources.map(source => ({ ...source, registered_return_amount: null, remaining_return_amount: null })),
    legacy_references: [40, 20].map((amount, index) => ({ id: `legacy-${index}`, amount: `${amount}.00`, currency: "PEN",
      justification: "Antecedente autorizado", status: "DRAFT", document_id: "proof", settlement_allocation_id: `target-${index}`,
      source_allocation_id: `source-${index ? "D" : "C"}`, origin_execution_id: `execution-${index ? "D" : "C"}` })) };
}
const documents = [refundProof("proof", { scope_type: "ALLOCATION", request_allocation_id: "target-0" })];
function Harness({ version = 0, canWrite = true, requestId = "request" }) {
  const resource = useGlobalRefund(requestId, true, "source", version);
  return <GlobalRefundEditor context={resource.context} requestId={requestId} data={resource.data} canWrite={canWrite}
    unavailable={resource.loading || Boolean(resource.error)} documents={documents}
    onRefresh={resource.refetch} onReadAfterSave={resource.refetchAfterWrite} />;
}
async function prepare() {
  const start = await screen.findByRole("button", { name: "Preparar conciliación explícita" });
  await waitFor(() => expect(start).toBeEnabled());
  await act(async () => { fireEvent.click(start); });
  await screen.findByLabelText("Motivo de conciliación");
  fireEvent.change(screen.getByLabelText("Motivo de conciliación"), { target: { value: "Agrupación revisada" } });
  fireEvent.click(screen.getByRole("button", { name: "Agregar movimiento real" }));
  fireEvent.click(screen.getByLabelText("Registro legacy-0 movimiento 1"));
  fireEvent.click(screen.getByLabelText("Registro legacy-1 movimiento 1"));
  fireEvent.change(screen.getByLabelText("Importe real 1"), { target: { value: "60" } });
  fireEvent.change(screen.getByLabelText("Referencia real 1"), { target: { value: "000031" } });
  fireEvent.change(screen.getByLabelText("Justificación real 1"), { target: { value: "Una transferencia registrada" } });
  fireEvent.click(screen.getByLabelText("Confirmo los movimientos reales y sus grupos"));
}
async function confirm() {
  fireEvent.click(screen.getByRole("button", { name: "Activar devolución global" }));
  const button = await screen.findByRole("button", { name: "Confirmar activación" });
  await act(async () => { fireEvent.click(button); });
}
function active() { return { ...emptyRefund(), refund_id: "global", revision: "1", legacy_count: 2, legacy_snapshot_fingerprint: fp }; }
describe("C2c actual UI and shared hook conversion network boundary", () => {
  beforeEach(() => { vi.mocked(api.get).mockReset().mockResolvedValue(legacy()); vi.mocked(api.patch).mockReset().mockResolvedValue({}); });

  it("reads at review start; explicit shared-proof40+20 activation sends one exact PATCH then one GET, never on mount/open/close", async () => {
    render(<Harness />);
    await prepare();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Fuente C movimiento 1")).toHaveValue("40.00");
    expect(screen.getByLabelText("Fuente D movimiento 1")).toHaveValue("20.00");
    expect(screen.getByRole("dialog")).toHaveTextContent("1/5 constancias");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar preparación" }));
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Preparar conciliación explícita" }));
    vi.mocked(api.get).mockResolvedValueOnce(active());
    await confirm();
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(api.patch).toHaveBeenCalledTimes(1);
    const body = vi.mocked(api.patch).mock.calls[0][1];
    expect(body).toEqual({ expected_report_revision: "a".repeat(64), expected_refund_revision: "0", idempotency_key: expect.any(String),
      reconcile_plan_fingerprint: "b".repeat(64), remove_movement_ids: [],
      legacy_conversion: { expected_snapshot_fingerprint: fp, justification: "Agrupación revisada", groups: [{ movement_id: expect.any(String), legacy_record_ids: ["legacy-0", "legacy-1"] }] },
      movements: [{ id: expect.any(String), actual_amount: "60.00", operation_reference: "000031", justification: "Una transferencia registrada", document_ids: ["proof"],
        splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "40.00" }, { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "20.00" }] }] });
    expect(screen.queryByRole("button", { name: "Activar devolución global" })).not.toBeInTheDocument();
  });

  it("background fingerprint change keeps old draft locked until explicit diff review/reset recaptures", async () => {
    const view = render(<Harness />); await prepare();
    const changed = { ...legacy(), legacy_snapshot_fingerprint: "e".repeat(64), legacy_references: legacy().legacy_references.map(row => ({ ...row, justification: "Cambio autorizado" })) };
    vi.mocked(api.get).mockResolvedValue(changed); view.rerender(<Harness version={1} />);
    await waitFor(() => expect(screen.getByText(/Cambió la lectura/)).toBeInTheDocument());
    expect(screen.getByLabelText("Importe real 1")).toHaveValue("60");
    expect(screen.getByRole("button", { name: "Activar devolución global" })).toBeDisabled();
    expect(screen.getByLabelText("Diferencias de revisión")).toHaveTextContent("Cambio autorizado");
    fireEvent.click(screen.getByRole("button", { name: "Reiniciar revisión con estado vigente" }));
    await waitFor(() => expect(screen.getByLabelText("Importe real 1")).toBeEnabled());
    expect(screen.getByLabelText("Confirmo los movimientos reales y sus grupos")).not.toBeChecked();
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Confirmo los movimientos reales y sus grupos"));
    await confirm();
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.patch).mock.calls[0][1]).toMatchObject({ legacy_conversion: { expected_snapshot_fingerprint: "e".repeat(64) } });
  });

  it("409 stale legacy blocks writes and shows review without a PATCH loop", async () => {
    vi.mocked(api.patch).mockRejectedValue(new ApiRequestError(409, { statusCode: 409, code: "GLOBAL_REFUND_LEGACY_CHANGED", message: "GLOBAL_REFUND_LEGACY_CHANGED", error: "Conflict", timestamp: "", path: "" }));
    render(<Harness />); await prepare(); await confirm();
    expect(await screen.findByText(/Los datos cambiaron mientras trabajabas.*revisa los cambios/)).toBeInTheDocument();
    expect(screen.getByLabelText("Importe real 1")).toHaveValue("60");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Consultar estado antes de activar" })); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Activar devolución global" })).toBeDisabled();
  });

  it("confirmed PATCH with failed read-back keeps its key and only retries GET until G2 is active", async () => {
    render(<Harness />); await prepare(); vi.mocked(api.get).mockRejectedValueOnce(new TypeError("offline"));
    await confirm(); await screen.findByText(/Consulta el estado antes de volver a activar/);
    const body = vi.mocked(api.patch).mock.calls[0][1]; expect(body).toHaveProperty("idempotency_key");
    expect(api.patch).toHaveBeenCalledTimes(1); expect(api.get).toHaveBeenCalledTimes(3);
    vi.mocked(api.get).mockResolvedValueOnce(active());
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Consultar estado antes de activar" })); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Activar devolución global" })).not.toBeInTheDocument();
  });

  it("transport unknown result preserves command and GET-only recovery, even when unchanged", async () => {
    vi.mocked(api.patch).mockRejectedValue(new TypeError("timeout")); render(<Harness />); await prepare(); await confirm();
    await screen.findByText(/Consulta el estado antes de volver a activar/);
    const body = vi.mocked(api.patch).mock.calls[0][1];
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Consultar estado antes de activar" })); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("button", { name: "Activar devolución global" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reiniciar revisión con estado vigente" })).toBeDisabled();
    expect(vi.mocked(api.patch).mock.calls[0][1]).toBe(body); expect(api.patch).toHaveBeenCalledTimes(1);
  });

  it("late previous-session PATCH never reads back or publishes into the new actor/request", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(api.patch).mockReturnValue(new Promise(done => { resolve = done; }));
    const view = render(<Harness />); await prepare(); await confirm();
    act(() => { bumpQueryCacheSessionGeneration(); useAuthStore.setState({ accessToken: null }); view.rerender(<Harness requestId="other" canWrite={false} />); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    await act(async () => resolve({}));
    expect(api.get).toHaveBeenCalledTimes(3); expect(api.patch).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("000031")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Preparar conciliación explícita" })).not.toBeInTheDocument();
  });

  it("same proof across groups and200->100 cannot bypass monetary reconciliation; readonly PAID cannot activate", async () => {
    const view = render(<Harness />); await prepare();
    fireEvent.click(screen.getByRole("button", { name: "Agregar movimiento real" }));
    expect(screen.getByLabelText("Registro legacy-1 movimiento 2")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Quitar movimiento 2 del borrador" }));
    fireEvent.change(screen.getByLabelText("Importe real 1"), { target: { value: "30" } });
    expect(screen.getByText(/Los registros seleccionados deben reconciliarse; diferencia requiere revisión/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Activar devolución global" })).toBeDisabled();
    view.rerender(<Harness canWrite={false} />);
    expect(screen.queryByRole("button", { name: "Confirmar activación" })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("role revocation ignores late activation even if write eligibility returns in the same context", async () => {
    let resolve!: (value: unknown) => void;
    vi.mocked(api.patch).mockReturnValue(new Promise(done => { resolve = done; }));
    const view = render(<Harness />); await prepare(); await confirm();
    view.rerender(<Harness canWrite={false} />); view.rerender(<Harness canWrite />);
    await act(async () => resolve({}));
    expect(api.get).toHaveBeenCalledTimes(2); expect(api.patch).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("000031")).not.toBeInTheDocument();
  });

  it("GET403 hides previous bank draft and authorized legacy details without a write fallback", async () => {
    const view = render(<Harness />); await prepare();
    vi.mocked(api.get).mockRejectedValueOnce(new ApiRequestError(403, { statusCode: 403, message: "Forbidden", error: "Forbidden", timestamp: "", path: "" }));
    view.rerender(<Harness version={1} />);
    await screen.findByText(/La lectura autorizada no está disponible/);
    expect(screen.queryByDisplayValue("000031")).not.toBeInTheDocument();
    expect(screen.queryByText("Antecedente autorizado")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Activar devolución global" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("unchanged payload after definitive conflict and explicit re-review keeps its idempotency UUID", async () => {
    vi.mocked(api.patch).mockRejectedValue(new ApiRequestError(409, { statusCode: 409, message: "Conflict", error: "Conflict", timestamp: "", path: "" }));
    render(<Harness />); await prepare(); await confirm();
    const first = vi.mocked(api.patch).mock.calls[0][1];
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Consultar estado antes de activar" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reiniciar revisión con estado vigente" })); });
    fireEvent.click(screen.getByLabelText("Confirmo los movimientos reales y sus grupos")); await confirm();
    expect(api.patch).toHaveBeenCalledTimes(2); expect(vi.mocked(api.patch).mock.calls[1][1]).toEqual(first);
  });
});

describe("C2c additive DTO and canonical source fail-closed guards", () => {
  it("round-trips authorized details and accepts null/absent additive facts for ordinary G2 reads only", () => {
    expect(parseGlobalRefundRead(legacy())).toEqual({ ...legacy(), current_outcome: null });
    expect(parseGlobalRefundRead({ ...emptyRefund(), legacy_snapshot_fingerprint: null })).toMatchObject({ legacy_snapshot_fingerprint: null });
    expect(parseGlobalRefundRead(emptyRefund())).toEqual({ ...emptyRefund(), current_outcome: null });
    const old = { ...legacy(), legacy_snapshot_fingerprint: undefined, legacy_references: [{ id: "legacy-0" }, { id: "legacy-1" }] };
    expect(parseGlobalRefundRead(old)).toEqual({ ...old, current_outcome: null }); expect(legacyRefundDetails(old)).toBeNull();
  });
  it("rejects malformed additive fields; exact original source/execution linkage cannot be derived from POA names", () => {
    for (const patch of [{ legacy_snapshot_fingerprint: "not-a-hash" }, { legacy_references: [{ ...legacy().legacy_references[0], amount: "1e2" }] },
      { legacy_references: [{ ...legacy().legacy_references[0], currency: "USD" }] }]) expect(() => parseGlobalRefundRead({ ...legacy(), ...patch })).toThrow();
    const unresolved = { ...legacy(), legacy_references: legacy().legacy_references.map(row => ({ ...row, source_allocation_id: "target-0" })) };
    expect(legacyRefundDetails(unresolved)).toBeNull();
    expect(legacyRefundDetails({ ...legacy(), legacy_snapshot_fingerprint: null })).toBeNull();
  });
  it("preserves every cent in200->100 and blocks positive/exact parsing and cross-operation shared proof", () => {
    const data = { ...legacy(), required: "200.00", legacy_references: legacy().legacy_references.map(row => ({ ...row, amount: "100.00" })) };
    const conversion = { expected_snapshot_fingerprint: fp, justification: "Revisión explícita", groups: [{ movement_id: "move", legacy_record_ids: ["legacy-0", "legacy-1"] }] };
    const row = { id: "move", actual_amount: "100.00", justification: "Transferencia declarada", document_ids: ["proof"], splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "100.00" }] };
    for (const actual_amount of ["100.00", "0", "-1", "1e2", "200.001"]) expect(legacyRefundPreparationError(data, [], [{ ...row, actual_amount }], conversion, documents, "request")).toMatch(/diferencia requiere revisión/);
    const groups = [{ movement_id: "one", legacy_record_ids: ["legacy-0"] }, { movement_id: "two", legacy_record_ids: ["legacy-1"] }];
    const rows = [40, 20].map((amount, index) => ({ ...row, id: index ? "two" : "one", actual_amount: `${amount}.00`, splits: [{ source_allocation_id: `source-${index ? "D" : "C"}`, origin_execution_id: `execution-${index ? "D" : "C"}`, amount: `${amount}.00` }] }));
    expect(legacyRefundPreparationError(legacy(), [], rows, { ...conversion, groups }, documents, "request")).toMatch(/dos operaciones/);
  });
});
