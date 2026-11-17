import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalRefundEditor } from "@/components/requests/global-refund-editor";
import { legacyRefundPreparationError, LEGACY_SNAPSHOT_BLOCKER } from "@/lib/global-refund-legacy";
import { api, ApiRequestError } from "@/lib/api-client";
import { emptyRefund, refundProof } from "@/test-utils/global-refund";
import type { GlobalRefundLegacyRead, GlobalRefundMovementInput, GlobalRefundLegacyConversion } from "@/types/global-refund";
import type { RequestDocument, RequestRenditionAllocationCoverage } from "@/types/requests";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, patch: vi.fn(), post: vi.fn(), delete: vi.fn() } };
});
const coverage: RequestRenditionAllocationCoverage[] = [50, 50].map((amount, index) => ({
  request_allocation_id: `target-${index}`, planned_amount: 200, row_total_amount: 150, row_count: 1, has_rows: true,
  line_return: { id: `legacy-${index}`, returned_amount: amount, justification: "Histórico intacto", return_proof_document_id: `proof-${index}`,
    return_proof_filename: `Anterior-${index}.pdf`, status: "DRAFT", validated_at: null },
}));
const docs = coverage.map((line, index) => refundProof(`proof-${index}`, { scope_type: "ALLOCATION", request_allocation_id: line.request_allocation_id }));
function legacy(): GlobalRefundLegacyRead {
  return { ...emptyRefund(), refund_id: null, revision: "0", legacy_blocked: true, legacy_count: 2,
    legacy_snapshot_fingerprint: "d".repeat(64),
    legacy_references: coverage.map((line, index) => ({ id: line.line_return!.id, amount: "50.00", currency: "PEN", justification: "Histórico intacto", status: "DRAFT",
      document_id: `proof-${index}`, settlement_allocation_id: line.request_allocation_id, source_allocation_id: `source-${index ? "D" : "C"}`, origin_execution_id: `execution-${index ? "D" : "C"}` })), reconciliation_required: true,
    sources: emptyRefund().sources.map(source => ({ ...source, registered_return_amount: null, remaining_return_amount: null })) };
}
const conversion: GlobalRefundLegacyConversion = { expected_snapshot_fingerprint: "d".repeat(64), justification: "Dos registros corresponden a una transferencia declarada", groups: [{ movement_id: "movement", legacy_record_ids: ["legacy-0", "legacy-1"] }] };
function movement(): GlobalRefundMovementInput {
  return { id: "movement", actual_amount: "100.00", justification: "Importe real confirmado por el operador", document_ids: ["proof-0", "proof-1"],
    splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "50.00" }, { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "50.00" }] };
}
function props() { return { context: "request:owner:observed", requestId: "request", data: legacy(), canWrite: true, unavailable: false,
  documents: docs, legacyCoverage: coverage, onRefresh: vi.fn(async () => legacy()) }; }

describe("C2c explicit preparation with actual legacy_conversion contract and fail-closed activation", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("mount and opening create no movements, money, imports or writes, even one unambiguous legacy10", async () => {
    const data = { ...legacy(), legacy_count: 1, legacy_references: [{ ...legacy().legacy_references[0], amount: "10.00" }], required: "10.00" };
    const one = { ...props(), data, onRefresh: vi.fn(async () => data), legacyCoverage: [{ ...coverage[0], line_return: { ...coverage[0].line_return!, returned_amount: 10 } }] };
    render(<GlobalRefundEditor {...one} />);
    expect(screen.getByRole("region", { name: "Conciliación de registros anteriores" })).toHaveTextContent("Importe anterior: 10");
    expect(api.patch).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preparar conciliación explícita" })); });
    expect(screen.queryByLabelText("Importe real 1")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Total bancario declarado (sin guardar): 0.00");
    expect(screen.getByRole("button", { name: /Activar devolución global/ })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled(); expect(api.delete).not.toHaveBeenCalled();
  });

  it("user groups50+50 into ONE actual operation, enters money manually; activation requires separate confirmation", async () => {
    render(<GlobalRefundEditor {...props()} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preparar conciliación explícita" })); });
    fireEvent.change(screen.getByLabelText("Motivo de conciliación"), { target: { value: conversion.justification } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar movimiento real" }));
    fireEvent.click(screen.getByLabelText("Registro legacy-0 movimiento 1"));
    fireEvent.click(screen.getByLabelText("Registro legacy-1 movimiento 1"));
    expect(screen.getByLabelText("Importe real 1")).toHaveValue("");
    expect(screen.getByRole("dialog")).toHaveTextContent("2/5 constancias");
    fireEvent.change(screen.getByLabelText("Importe real 1"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Justificación real 1"), { target: { value: "Una transferencia real" } });
    fireEvent.click(screen.getByRole("button", { name: "Proponer distribución movimiento 1" }));
    expect(screen.getByLabelText("Fuente C movimiento 1")).toHaveValue("50.00");
    expect(screen.getByLabelText("Fuente D movimiento 1")).toHaveValue("50.00");
    fireEvent.click(screen.getByLabelText("Confirmo los movimientos reales y sus grupos"));
    expect(screen.getByLabelText("Resumen de conciliación revisada")).toHaveTextContent("registros 1, 2");
    const activate = screen.getByRole("button", { name: /Activar devolución global/ });
    expect(activate).toBeEnabled(); fireEvent.click(activate);
    expect(screen.getByRole("button", { name: "Confirmar activación" })).toBeEnabled();
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Volver a revisar" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar movimiento real" }));
    expect(screen.getByLabelText("Registro legacy-0 movimiento 2")).toBeDisabled();
    expect(screen.getByLabelText("Importe real 2")).toHaveValue("");
  });

  it.each([
    ["conflict", new ApiRequestError(409, { statusCode: 409, code: "GLOBAL_REFUND_REVISION_STALE", message: "stale" } as never)],
    ["lost response", new TypeError("Failed to fetch")],
  ])("an activation %s explains the next step without technical words", async (_kind, failure) => {
    vi.mocked(api.patch).mockRejectedValueOnce(failure);
    render(<GlobalRefundEditor {...props()} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preparar conciliación explícita" })); });
    fireEvent.change(screen.getByLabelText("Motivo de conciliación"), { target: { value: conversion.justification } });
    fireEvent.click(screen.getByRole("button", { name: "Agregar movimiento real" }));
    fireEvent.click(screen.getByLabelText("Registro legacy-0 movimiento 1"));
    fireEvent.click(screen.getByLabelText("Registro legacy-1 movimiento 1"));
    fireEvent.change(screen.getByLabelText("Importe real 1"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Justificación real 1"), { target: { value: "Una transferencia real" } });
    fireEvent.click(screen.getByRole("button", { name: "Proponer distribución movimiento 1" }));
    fireEvent.click(screen.getByLabelText("Confirmo los movimientos reales y sus grupos"));
    fireEvent.click(screen.getByRole("button", { name: /Activar devolución global/ }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirmar activación" })); });
    const status = await screen.findByText(/Consulta el estado/);
    expect(status.textContent).not.toMatch(/PATCH|comando|snapshot|Conflicto de revisión/);
    expect(api.patch).toHaveBeenCalledTimes(1);
  });

  it("explains missing previous records without technical words", () => {
    render(<GlobalRefundEditor {...props()} data={{ ...legacy(), legacy_count: 3 }} />);
    const region = screen.getByRole("region", { name: "Conciliación de registros anteriores" });
    expect(region.textContent).not.toMatch(/snapshot|TOTAL|servidor/);
    expect(LEGACY_SNAPSHOT_BLOCKER).not.toMatch(/snapshot/);
  });

  it.each(["source", "legacy"])("changed %s snapshot preserves draft and blocks its review", async kind => {
    const initial = props(); const view = render(<GlobalRefundEditor {...initial} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preparar conciliación explícita" })); });
    fireEvent.click(screen.getByRole("button", { name: "Agregar movimiento real" }));
    fireEvent.change(screen.getByLabelText("Importe real 1"), { target: { value: "10" } });
    view.rerender(<GlobalRefundEditor {...initial}
      data={kind === "source" ? { ...initial.data, source_fingerprint: "e".repeat(64) } : { ...initial.data, legacy_snapshot_fingerprint: "e".repeat(64) }}
      legacyCoverage={kind === "legacy" ? coverage.map(line => ({ ...line, line_return: { ...line.line_return!, returned_amount: 99 } })) : coverage} />);
    expect(screen.getByLabelText("Importe real 1")).toHaveValue("10");
    expect(screen.getByLabelText("Importe real 1")).toBeDisabled();
    expect(screen.getByText(/Cambió la lectura del informe/)).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([false, true])("read-only or unavailable state cannot open preparation (unavailable=%s)", unavailable => {
    render(<GlobalRefundEditor {...props()} canWrite={unavailable} unavailable={unavailable} />);
    const button = screen.queryByRole("button", { name: "Preparar conciliación explícita" });
    if (unavailable) expect(button).toBeDisabled(); else expect(button).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("distinct-proof grouped records accepted only with exact authorized splits", () => {
    expect(legacyRefundPreparationError(legacy(), coverage, [movement()], conversion, docs, "request")).toBeNull();
  });

  it("shared proof deduplicates evidence within one group, never money200->100", () => {
    const shared = { ...legacy(), legacy_references: legacy().legacy_references.map(row => ({ ...row, document_id: "proof-0" })) };
    expect(legacyRefundPreparationError(shared, [], [{ ...movement(), document_ids: ["proof-0"] }], conversion, docs, "request")).toBeNull();
    const ambiguous = { ...shared, legacy_references: shared.legacy_references.map(row => ({ ...row, amount: "100.00" })) };
    expect(legacyRefundPreparationError(ambiguous, [], [{ ...movement(), document_ids: ["proof-0"] }], conversion, docs, "request")).toMatch(/diferencia requiere revisión/);
  });

  it("missing, duplicated, unknown IDs and wrong movement mapping cannot ignore legacy rows", () => {
    for (const groups of [[], [{ movement_id: "movement", legacy_record_ids: ["legacy-0"] }],
      [{ movement_id: "movement", legacy_record_ids: ["legacy-0", "legacy-0"] }],
      [{ movement_id: "movement", legacy_record_ids: ["legacy-0", "foreign"] }],
      [{ movement_id: "missing", legacy_record_ids: ["legacy-0", "legacy-1"] }]]) {
      expect(legacyRefundPreparationError(legacy(), coverage, [movement()], { ...conversion, groups }, docs, "request")).toMatch(/exactamente una vez/);
    }
    expect(legacyRefundPreparationError({ ...legacy(), legacy_count: 3 }, coverage, [movement()], conversion, docs, "request")).toBe(LEGACY_SNAPSHOT_BLOCKER);
  });

  it("canonical TOTAL source caps cannot be ignored even when total100 matches", () => {
    const row = movement(); row.splits[0].amount = "60.00"; row.splits[1].amount = "40.00";
    expect(legacyRefundPreparationError(legacy(), coverage, [row], conversion, docs, "request")).toMatch(/distribución exacta/);
    expect(legacyRefundPreparationError({ ...legacy(), sources: legacy().sources.map(source => ({ ...source, required_return_amount: "40.00" })) }, coverage, [movement()], conversion, docs, "request")).toMatch(/supera lo que corresponde devolver en esa línea/);
    expect(legacyRefundPreparationError(legacy(), coverage, [{ ...movement(), actual_amount: "99.00" }], conversion, docs, "request")).toMatch(/diferencia requiere revisión/);
  });

  it("proofs must be explicitly mapped, eligible and not reused across operations; max5", () => {
    expect(legacyRefundPreparationError(legacy(), coverage, [{ ...movement(), document_ids: ["proof-0"] }], conversion, docs, "request")).toMatch(/Conserva las constancias/);
    const invalid: Partial<RequestDocument>[] = [{ document_purpose: "EXTRA" }, { payment_request_id: "foreign" }, { deleted_at: "2026-10-21" }, { request_allocation_id: "other" }];
    for (const bad of invalid) {
      expect(legacyRefundPreparationError(legacy(), coverage, [movement()], conversion, [refundProof("proof-0", { ...docs[0], ...bad }), docs[1]], "request")).toMatch(/no es elegible/);
    }
    const row = { ...movement(), document_ids: ["proof-0", "proof-1", "a", "b", "c", "d"] };
    expect(legacyRefundPreparationError(legacy(), coverage, [row], conversion, docs, "request")).toMatch(/1 y 5/);
    const extra = refundProof("extra");
    const rows = [movement(), { ...movement(), id: "second", document_ids: ["proof-0"] }];
    expect(legacyRefundPreparationError(legacy(), coverage, rows, conversion, [...docs, extra], "request")).toMatch(/dos operaciones/);
  });
});
