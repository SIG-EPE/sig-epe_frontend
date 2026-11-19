import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SettlementPendingPanel } from "@/components/requests/settlement-preparation/settlement-pending-panel";
import { SettlementPreparationFlow } from "@/components/requests/settlement-preparation/settlement-preparation-flow";
import {
  SETTLEMENT_PREPARATION_CTA,
  SETTLEMENT_PREPARATION_STEP,
  type SettlementPendingItem,
  type SettlementPreparationProgress,
  type SettlementPreparationVm,
} from "@/lib/settlement-preparation-vm";

const lineItem: SettlementPendingItem = { id: "line-a", label: "Línea 1: Taller", message: "Falta al menos un comprobante asociado a esta línea POA.",
  targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: "a", targetId: "settlement-documents-a", instruction: "Adjunta un comprobante en Línea 1: Taller" };

function makeVm(activeStep: SettlementPreparationVm["activeStep"], tasks: SettlementPreparationProgress["tasks"], pendingItems: SettlementPendingItem[] = []): SettlementPreparationVm {
  return {
    activeStep,
    steps: Object.values(SETTLEMENT_PREPARATION_STEP).map(id => ({ id, label: id, state: id === activeStep ? "current" as const : "pending" as const })),
    lineTasks: [{ id: "a", label: "Línea 1: Taller", amount: 100, state: "needs-receipt", nextAction: "Adjunta un comprobante", blocker: "Falta" }],
    pendingItems,
    readiness: { isReady: false, pendingCount: pendingItems.length },
    totals: { allocatedAmount: 100, reportedAmount: 0, differenceAmount: 100, currency: "PEN" },
    locks: { isEditable: true, isReportLocked: false, canUpload: true, canGenerate: false, canSubmit: false },
    extras: { hasBlocker: false },
    cta: { kind: SETTLEMENT_PREPARATION_CTA.CONTINUE, label: "Continuar", targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, disabled: false, reason: null },
    progress: { resourcesReady: true, tasks },
  };
}

function renderFlow(vm: SettlementPreparationVm, onGoToTask = vi.fn()) {
  render(<SettlementPreparationFlow vm={vm} onStepChange={vi.fn()} onGoToTask={onGoToTask}
    reviewAdvance={<div>Contenido anticipo</div>} registerReceipts={<div>Contenido comprobantes</div>} generateAndSubmit={<div>Contenido generación</div>} />);
  return onGoToTask;
}

const action: SettlementPendingItem = { id: "report-action", label: "Generar informe", message: "Genera el informe", targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, allocationId: null, targetId: "rendition-generate" };

describe("TA2: Siguiente acción en los pasos 2 y 3", () => {
  it("also shows the next action in step 3", async () => {
    const onGo = renderFlow(makeVm(SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, [{ id: "report", label: "Generar informe", state: "pending", explanation: "Falta", action }]));
    const step3 = within(screen.getByTestId("settlement-preparation-view-generate-and-submit"));
    await userEvent.setup().click(step3.getByRole("button", { name: /Siguiente acción/ }));
    expect(onGo).toHaveBeenCalledWith(action);
  });

  it("falls back to the first pending item with a target when the task has no action, naming the POA line", async () => {
    const onGo = renderFlow(makeVm(SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, [{ id: "receipts", label: "Comprobantes y gastos registrados", state: "pending", explanation: "Falta" }], [lineItem]));
    const next = within(screen.getByTestId("settlement-preparation-view-register-receipts")).getByRole("button", { name: /Siguiente acción/ });
    expect(next).toHaveTextContent("Adjunta un comprobante en Línea 1: Taller");
    expect(next).not.toHaveTextContent("Comprobantes y gastos registrados");
    await userEvent.setup().click(next);
    expect(onGo).toHaveBeenCalledWith(lineItem);
  });

  it("points to Enviar a revisión when every task is complete", async () => {
    const onGo = renderFlow(makeVm(SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, [{ id: "data", label: "Datos y documentos requeridos", state: "complete", explanation: "Listo" }]));
    const next = within(screen.getByTestId("settlement-preparation-view-register-receipts")).getByRole("button", { name: /Siguiente acción/ });
    expect(next).toHaveTextContent("Enviar a revisión");
    await userEvent.setup().click(next);
    expect(onGo).toHaveBeenCalledWith(expect.objectContaining({ targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT }));
  });

  it("does not show the next action in step 1", () => {
    renderFlow(makeVm(SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE, [{ id: "report", label: "Generar informe", state: "pending", explanation: "Falta", action }]));
    expect(screen.queryByRole("button", { name: /Siguiente acción/ })).not.toBeInTheDocument();
  });
});

describe("TA4: detalle de pendientes", () => {
  it("does not render the known-pending heading when every pending item belongs to a POA line", async () => {
    const vm = makeVm(SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, [], [lineItem]);
    render(<SettlementPendingPanel items={[lineItem]} lineTasks={vm.lineTasks} totals={vm.totals} progress={{ resourcesReady: true, tasks: [] }} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Ver detalle" }));
    expect(within(screen.getByRole("dialog")).queryByRole("heading", { name: "Pendientes de preparación conocidos" })).not.toBeInTheDocument();
  });
});

describe("TA3: saldo que no contradice la devolución", () => {
  const progress: SettlementPreparationProgress = { resourcesReady: true, totalsAvailable: true, tasks: [] };
  const panel = (totals: SettlementPreparationVm["totals"]) => render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} lineTasks={[]} />);

  it("shows the refund to return with the provisional wording instead of a balance when the global read provides it", () => {
    panel({ allocatedAmount: 100, reportedAmount: 20, differenceAmount: 80, currency: "PEN", refund: { amount: 42, provisional: true } });
    expect(screen.getByText("Por devolver").nextSibling).toHaveTextContent("42.00");
    expect(screen.queryByText("Saldo actual")).not.toBeInTheDocument();
    expect(screen.queryByText("Asignado sin rendir")).not.toBeInTheDocument();
    expect(screen.getByText(/Monto provisional: se calcula solo con los comprobantes agregados al informe/)).toBeInTheDocument();
  });

  it("shows Asignado sin rendir as the unassigned remainder otherwise", () => {
    panel({ allocatedAmount: 100, reportedAmount: 20, differenceAmount: 80, currency: "PEN" });
    expect(screen.getByText("Asignado sin rendir").nextSibling).toHaveTextContent("80.00");
    expect(screen.queryByText("Por devolver")).not.toBeInTheDocument();
  });

  it("never shows a negative balance: explains the amount above the assigned total", () => {
    panel({ allocatedAmount: 100, reportedAmount: 130, differenceAmount: -30, currency: "PEN" });
    expect(screen.getByText(/Rendido por encima de lo asignado:/)).toHaveTextContent(/S\/\s*30\.00/);
    expect(screen.queryByText("Asignado sin rendir")).not.toBeInTheDocument();
    expect(screen.queryByText(/-\s*S\/|S\/\s*-/)).not.toBeInTheDocument();
  });
});

describe("TA7: motivo de la observación", () => {
  const render7 = (observation?: SettlementPreparationProgress["observation"]) =>
    render(<SettlementPendingPanel items={[]} lineTasks={[]} totals={{ allocatedAmount: 0, reportedAmount: 0, differenceAmount: 0, currency: "PEN" }}
      progress={{ resourcesReady: true, tasks: [], ...(observation ? { observation } : {}) }} />);

  it("shows the GIOF observation text at the top of Tu avance", () => {
    render7({ comments: ["Falta el RUC en la línea 1", "Sube de nuevo la factura ilegible"] });
    const block = screen.getByRole("region", { name: "GIOF observó esta rendición" });
    expect(within(block).getByText("Falta el RUC en la línea 1")).toBeInTheDocument();
    expect(within(block).getByText("Sube de nuevo la factura ilegible")).toBeInTheDocument();
    const content = screen.getByTestId("settlement-progress-scroll");
    expect(content.firstElementChild).toBe(block);
  });

  it("shows a short generic line when no observation text is available", () => {
    render7({ comments: [] });
    const block = screen.getByRole("region", { name: "GIOF observó esta rendición" });
    expect(within(block).getByText(/Revisa las líneas y los comprobantes y vuelve a enviarla/)).toBeInTheDocument();
  });

  it("shows no observation block when the rendition is not observed", () => {
    render7();
    expect(screen.queryByRole("region", { name: "GIOF observó esta rendición" })).not.toBeInTheDocument();
  });
});
