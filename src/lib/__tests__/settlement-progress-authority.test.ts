import { describe, expect, it } from "vitest";
import { buildSettlementPreparationVm } from "@/lib/settlement-preparation-vm";
import { globalRefundReportSource, hasKnownNoRefund } from "@/lib/global-refund";
import { makeSettlementRegistrationInput } from "@/test-utils/settlement-registration";
import { emptyRefund } from "@/test-utils/global-refund";

function input() {
  const value = makeSettlementRegistrationInput();
  value.request.allocations!.splice(3, 1);
  value.request.allocations!.splice(1, 1);
  value.documents = value.documents.slice(4);
  value.receipts = [];
  value.report = { ...value.report!, status: "EXPORTED", settlement_report_document_id: "current-excel",
    totals: { ...value.report!.totals, missing_allocations: [] } };
  value.globalRefund = { data: { ...emptyRefund(), required: "0.00", pending: "0.00", status: "NOT_REQUIRED", can_finalize: true }, loading: false, error: null };
  return value;
}

describe("Tu avance: autoridad financiera y generación", () => {
  it("oculta la tarea de devolución con cero canónico coherente sin exigir root G2 ni afirmar EXACT", () => {
    const value = input();
    const vm = buildSettlementPreparationVm(value);
    expect(value.globalRefund!.data!.refund_id).toBeNull();
    expect(vm.progress?.noRefundRequired).toBe(true);
    expect(vm.progress?.tasks.some(task => task.id === "refund")).toBe(false);
    expect(vm.progress?.tasks.find(task => task.id === "report")).toMatchObject({ label: "Informe generado", state: "complete" });
    expect(vm.progress?.send).toMatchObject({ state: "review", label: "Por verificar" });
    expect(vm.progress?.send?.explanation).toContain("validación actual");
  });

  it.each(["loading", "error", "unknown", "diff", "currency", "reconciliation", "foreign"])("no declara no devolución con %s", kind => {
    const value = input();
    const resource = value.globalRefund!;
    if (kind === "loading") resource.loading = true;
    if (kind === "error") resource.error = "No se pudo leer la fuente";
    if (kind === "unknown") resource.data = null;
    if (resource.data && !resource.data.legacy_blocked) {
      if (kind === "diff") resource.data.coherence = { state: "DIFF", accepted_rows_coherent: false, rows: [] };
      if (kind === "currency") resource.data.currency = "USD";
      if (kind === "reconciliation") resource.data.reconciliation_required = true;
    }
    if (kind === "foreign") value.report!.request_id = "foreign";
    const progress = buildSettlementPreparationVm(value).progress!;
    expect(progress.noRefundRequired).toBe(false);
    expect(progress.tasks.some(task => task.id === "refund")).toBe(true);
    expect(progress.send?.state).not.toBe("complete");
  });

  it("no usa igualdad con asignación POA como resultado financiero", () => {
    const value = input();
    value.globalRefund = undefined;
    value.request.allocations!.forEach(item => { item.amount = 10; });
    const vm = buildSettlementPreparationVm(value);
    expect(vm.totals.differenceAmount).toBe(0);
    expect(vm.progress?.noRefundRequired).toBe(false);
    expect(vm.progress?.send?.state).toBe("review");
  });

  it("cambia envío solo con autoridad actual del servidor y preparación completa", () => {
    const value = input();
    const data = value.globalRefund!.data!;
    if (data.legacy_blocked) throw new Error("Expected current read");
    data.can_send = true;
    expect(buildSettlementPreparationVm(value).progress?.send).toMatchObject({ state: "complete", label: "Listo para enviar a revisión" });
    value.requestDataComplete = false;
    expect(buildSettlementPreparationVm(value).progress?.send?.state).toBe("review");
    value.requestDataComplete = true;
    value.report!.settlement_report_document_id = null;
    expect(buildSettlementPreparationVm(value).progress?.send?.state).toBe("review");
  });

  it.each([
    ["SUBMITTED", "Enviado a revisión"], ["IN_VALIDATION", "En revisión"], ["APPROVED", "Aprobado"], ["PAID", "Pagado"], ["CLOSED", "Cerrado"],
  ] as const)("refleja envío ya realizado en %s", (status, label) => {
    const value = input();
    value.request.status = status;
    expect(buildSettlementPreparationVm(value).progress?.send?.label).toBe(label);
  });

  it("OBSERVED exige nueva autoridad; no reutiliza la existencia del archivo como vigencia", () => {
    const value = input();
    value.request.status = "OBSERVED";
    expect(buildSettlementPreparationVm(value).progress?.send?.state).toBe("review");
    expect(buildSettlementPreparationVm(value).locks.isReportLocked).toBe(false);
    value.request.status = "DRAFT";
    expect(buildSettlementPreparationVm(value).locks.isReportLocked).toBe(true);
  });

  it("invalida la lectura financiera al cambiar el archivo generado", () => {
    const report = input().report!;
    expect(globalRefundReportSource(report)).not.toBe(globalRefundReportSource({ ...report, settlement_report_document_id: "next-excel" }));
    expect(hasKnownNoRefund({ ...emptyRefund(), required: "0.00", pending: "0.00" })).toBe(true);
  });
});
