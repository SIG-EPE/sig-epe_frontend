import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettlementPendingPanel } from "@/components/requests/settlement-preparation/settlement-pending-panel";
import type { SettlementPreparationProgress } from "@/lib/settlement-preparation-vm";
import { buildSettlementPreparationVm } from "@/lib/settlement-preparation-vm";
import { makeSettlementRegistrationInput } from "@/test-utils/settlement-registration";

const totals = { allocatedAmount: 200, reportedAmount: 190, differenceAmount: 10, currency: "PEN" };
const progress: SettlementPreparationProgress = {
  resourcesReady: true,
  tasks: [
    { id: "data", label: "Datos y documentos requeridos", state: "complete", explanation: "Información requerida disponible." },
    { id: "receipts", label: "Comprobantes confirmados", state: "complete", explanation: "Confirmación registrada." },
    { id: "refund", label: "Revisar estado de devolución", state: "review", explanation: "La validación global no está disponible en este resumen." },
    { id: "report", label: "Generar o actualizar informe", state: "pending", explanation: "Falta generar el informe." },
  ],
};

describe("Tu avance compacto", () => {
  it("proyecta el VM real: registro verde 4/4 y 2/2, inclusión ámbar 2/4 y Rendido 20", async () => {
    const input = makeSettlementRegistrationInput();
    const panel = (value = input) => {
      const vm = buildSettlementPreparationVm(value);
      return <SettlementPendingPanel items={vm.pendingItems} totals={vm.totals} progress={vm.progress} lineTasks={vm.lineTasks} />;
    };
    const { rerender } = render(panel());
    const registered = screen.getByLabelText("Comprobantes y gastos registrados: Completado");
    expect(registered).toHaveClass("bg-emerald-50", "text-emerald-800");
    expect(registered.querySelector("svg")).toHaveClass("lucide-check");
    expect(within(registered).getByRole("status", { name: "Comprobantes fiscales confirmados" })).toHaveTextContent("4/4");
    expect(within(registered).getByRole("status", { name: "Gastos manuales registrados" })).toHaveTextContent("2/2");
    expect(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).toHaveClass("bg-amber-50");
    expect(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).toHaveTextContent("2/4");
    expect(screen.getByText("Rendido").nextSibling).toHaveTextContent("20.00");
    await userEvent.setup().click(screen.getByRole("button", { name: "Ver detalle" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Comprobantes y gastos registrados: Completado")).toHaveClass("bg-emerald-50");
    expect(within(dialog).getByText(/Registro completo; falta incluir comprobantes en el informe/)).toBeVisible();
    expect(within(dialog).getAllByRole("button")).toHaveLength(1);
    rerender(panel({ ...input, receipts: input.receipts.map((review, index) => index ? review : { ...review, receipt: { ...review.receipt, confirmed_at: null } }) }));
    expect(within(dialog).getByLabelText("Comprobantes y gastos registrados: Pendiente")).toHaveClass("bg-amber-50");
    expect(within(dialog).getByRole("status", { name: "Comprobantes fiscales confirmados" })).toHaveTextContent("3/4");
    rerender(panel({ ...input, report: input.report && { ...input.report, rows: input.report.rows.slice(0, 1) } }));
    expect(within(dialog).getByLabelText("Comprobantes y gastos registrados: Pendiente")).toHaveClass("bg-amber-50");
    expect(within(dialog).getByRole("status", { name: "Gastos manuales registrados" })).toHaveTextContent("1/2");
    rerender(panel({ ...input, progressResourcesReady: false }));
    expect(within(dialog).getByLabelText("Comprobantes y gastos registrados: Revisando…")).toHaveClass("bg-slate-100");
    expect(within(dialog).queryByLabelText("Comprobantes y gastos registrados: Completado")).not.toBeInTheDocument();
  });

  it("muestra las mismas fracciones por archivo en resumen y detalle, y estados vacíos o desconocidos neutrales", async () => {
    const metrics = [
      { id: "fiscal", label: "Comprobantes fiscales confirmados", emptyLabel: "Sin comprobantes fiscales", completed: 2, total: 3, requiresReview: false },
      { id: "manual", label: "Gastos manuales registrados", emptyLabel: "Sin gastos manuales", completed: 2, total: 2, requiresReview: false },
    ];
    const counted = { ...progress, tasks: progress.tasks.map(task => task.id === "receipts" ? { ...task, metrics } : task) };
    const { rerender } = render(<SettlementPendingPanel items={[]} totals={totals} progress={counted} />);
    expect(screen.getByRole("status", { name: metrics[0].label })).toHaveTextContent("Comprobantes fiscales confirmados: 2/3");
    expect(screen.getByRole("status", { name: metrics[1].label })).toHaveTextContent("Gastos manuales registrados: 2/2");
    await userEvent.setup().click(screen.getByRole("button", { name: "Ver detalle" }));
    expect(within(screen.getByRole("dialog")).getByRole("status", { name: metrics[0].label })).toHaveTextContent("2/3");
    expect(within(screen.getByRole("dialog")).getByRole("status", { name: metrics[1].label })).toHaveTextContent("2/2");
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...counted, tasks: counted.tasks.map(task => ({ ...task, metrics: task.metrics?.map(metric => ({ ...metric, completed: 0, total: 0 })) })) }} />);
    expect(within(screen.getByRole("dialog")).getByText(/Sin comprobantes fiscales/)).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText(/Sin gastos manuales/)).toBeVisible();
    expect(screen.queryByText(/0\/0/)).not.toBeInTheDocument();
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...counted, resourcesReady: false, tasks: counted.tasks.map(task => ({ ...task, state: "checking" })) }} />);
    expect(within(screen.getByRole("dialog")).getByRole("status", { name: metrics[0].label })).toHaveTextContent("Revisando…");
    expect(within(screen.getByRole("dialog")).getByRole("status", { name: metrics[1].label })).not.toHaveTextContent("2/2");
  });
  it("muestra todas las líneas, estados y motivos sin acciones por línea y conserva apertura y cierre", async () => {
    const user = userEvent.setup();
    const lineTasks = [
      { id: "a", label: "POA-001 — Nombre completo de la línea terminada", amount: 100, state: "complete" as const, nextAction: null, blocker: null },
      { id: "b", label: "POA-002 — Nombre completo de la línea pendiente", amount: 100, state: "needs-report-row" as const, nextAction: "Registrar gasto", blocker: "Falta guardar el gasto manual." },
      { id: "c", label: "POA-003 — Nombre completo de la línea sin comprobante", amount: 100, state: "needs-receipt" as const, nextAction: "Adjunta un comprobante", blocker: "Falta un comprobante." },
      { id: "d", label: "POA-004 — Nombre completo de la línea por revisar", amount: 100, state: "needs-confirmation" as const, nextAction: "Revisar línea", blocker: "Falta confirmar el comprobante." },
    ];
    const item = { id: "line-b", label: lineTasks[1].label, message: lineTasks[1].blocker!, allocationId: "b", targetStep: "register-receipts" as const };
    const go = vi.fn();
    const items = lineTasks.slice(1).map(task => ({ ...item, id: `line-${task.id}`, label: task.label, allocationId: task.id, message: task.blocker! }));
    render(<SettlementPendingPanel items={items} totals={totals} progress={{ ...progress, assignedLines: 3, includedLines: 1, lines: [
      { id: "a", assigned: true, included: true, label: "Incluido en el informe", explanation: null },
      { id: "b", assigned: true, included: false, label: "Confirmado · falta incluir en el informe", explanation: lineTasks[1].blocker },
      { id: "c", assigned: false, included: false, label: "Sin sustento asignado", explanation: lineTasks[2].blocker },
      { id: "d", assigned: true, included: false, label: "Asignado · falta revisar/confirmar", explanation: lineTasks[3].blocker },
    ] }} lineTasks={lineTasks} onGoToTask={go} />);
    expect(screen.getByRole("status", { name: "líneas POA con sustento asignado" })).toHaveTextContent("3/4 líneas POA con sustento asignado");
    expect(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).toHaveTextContent("1/4 líneas POA incluidas en el informe");
    expect(screen.queryByText(/líneas POA completadas/)).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", { name: "Ver detalle" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Tu avance" });
    const detail = within(screen.getByRole("region", { name: "Detalle de líneas POA" }));
    expect(detail.getAllByRole("listitem")).toHaveLength(4);
    lineTasks.forEach(task => {
      expect(detail.getByText(task.label)).toBeVisible();
      if (task.blocker) expect(detail.getByText(task.blocker)).toBeVisible();
    });
    expect(detail.getByText("Incluido en el informe")).toBeVisible();
    expect(detail.getByText("Sin sustento asignado")).toBeVisible();
    expect(detail.getByText("Confirmado · falta incluir en el informe")).toBeVisible();
    expect(detail.getByText("Asignado · falta revisar/confirmar")).toBeVisible();
    expect(detail.queryByRole("button")).not.toBeInTheDocument();
    expect(detail.queryByRole("link")).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole("button")).toEqual([within(dialog).getByRole("button", { name: "Cerrar" })]);
    await user.click(within(dialog).getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(go).not.toHaveBeenCalled();
  });

  it("da contraste ámbar al contador pendiente, verde al completo y neutral al desconocido o vacío", () => {
    const lineTasks = Array.from({ length: 4 }, (_, index) => ({ id: `line-${index}`, label: `POA-00${index + 1}`, amount: 50, state: "needs-receipt" as const, nextAction: "Adjunta un comprobante", blocker: "Falta un comprobante." }));
    const { rerender } = render(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, assignedLines: 4, includedLines: 0 }} lineTasks={lineTasks} />);
    const counter = screen.getByRole("status", { name: "líneas POA incluidas en el informe" });
    expect(screen.getByRole("status", { name: "líneas POA con sustento asignado" })).toHaveClass("bg-emerald-50");
    expect(counter).toHaveTextContent("0/4 líneas POA incluidas en el informe");
    expect(counter).toHaveAttribute("aria-live", "polite");
    expect(counter).toHaveClass("inline-flex", "rounded-md", "bg-amber-50", "text-amber-900", "dark:bg-amber-950", "dark:text-amber-200");
    expect(counter.className).not.toMatch(/red|destructive/);
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, assignedLines: 4, includedLines: 4 }} lineTasks={lineTasks.map(task => ({ ...task, state: "complete", nextAction: null, blocker: null }))} />);
    expect(counter).toHaveTextContent("4/4 líneas POA incluidas en el informe");
    expect(counter).toHaveClass("bg-emerald-50", "text-emerald-800", "dark:bg-emerald-950", "dark:text-emerald-200");
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, resourcesReady: false, completedLines: null }} lineTasks={lineTasks} />);
    expect(counter).toHaveTextContent("Revisando…");
    expect(counter).toHaveClass("bg-muted", "text-foreground");
    expect(counter).not.toHaveTextContent(/\d\/\d/);
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={progress} lineTasks={[]} />);
    expect(counter).toHaveTextContent("Sin líneas POA");
    expect(counter).toHaveClass("bg-muted", "text-foreground");
    expect(counter.className).not.toMatch(/emerald|amber/);
  });
  afterEach(() => vi.restoreAllMocks());
  it("sigue el scroll solo en escritorio amplio sin overlay y muestra checklist y métricas", () => {
    render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} />);
    const panel = screen.getByTestId("settlement-pending-panel");
    expect(panel).toHaveClass("w-full", "min-w-0", "2xl:sticky", "2xl:top-4", "2xl:self-start");
    expect(panel.className).not.toMatch(/fixed|absolute|z-10/);
    expect(within(panel).getAllByRole("listitem")).toHaveLength(4);
    expect(within(panel).getByLabelText("Comprobantes confirmados: Completado")).toBeInTheDocument();
    expect(screen.getByText("Anticipo").nextSibling).toHaveTextContent(/200\.00/);
    expect(screen.getByText("Rendido").nextSibling).toHaveTextContent(/190\.00/);
    expect(screen.getByText("Diferencia").nextSibling).toHaveTextContent(/10\.00/);
    expect(screen.queryByText(/0 pendientes|No hay pendientes|Listo para enviar/i)).not.toBeInTheDocument();
    expect(screen.getByText("Envío: Por verificar")).toBeInTheDocument();
  });

  it("minimiza y restaura con teclado sin perder datos, enviar ni consultar la red", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const onSubmit = vi.fn((event) => event.preventDefault());
    const { rerender } = render(<form onSubmit={onSubmit}><input aria-label="Borrador" defaultValue="Conservar" /><SettlementPendingPanel items={[]} totals={totals} progress={progress} /></form>);
    const minimize = screen.getByRole("button", { name: "Minimizar Tu avance" });
    expect(minimize).toHaveAttribute("aria-expanded", "true");
    minimize.focus();
    await user.keyboard("{Enter}");
    expect(minimize).toHaveFocus();
    expect(minimize).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(minimize.getAttribute("aria-controls")!)).toHaveAttribute("hidden");
    expect(screen.getByTestId("settlement-pending-panel")).toHaveAttribute("data-minimized", "true");
    expect(screen.queryByRole("list", { name: "Tareas de preparación" })).not.toBeInTheDocument();
    expect(screen.getByText("Envío: Por verificar")).toBeVisible();
    await user.type(screen.getByRole("textbox"), " editado");
    minimize.focus();
    rerender(<form onSubmit={onSubmit}><input aria-label="Borrador" defaultValue="Conservar" /><SettlementPendingPanel items={[]} totals={{ ...totals, reportedAmount: 180 }} progress={progress} /></form>);
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Minimizar Tu avance" })).toHaveFocus();
    expect(screen.getByText("Rendido").nextSibling).toHaveTextContent(/180\.00/);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByRole("textbox")).toHaveValue("Conservar editado");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("distingue estados con texto e iconos además de colores conservadores", () => {
    render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} />);
    expect(screen.getByLabelText("Comprobantes confirmados: Completado")).toHaveClass("text-emerald-800");
    expect(screen.getByLabelText("Revisar estado de devolución: Por verificar")).toHaveClass("text-amber-900");
    expect(screen.getByLabelText("Generar o actualizar informe: Pendiente")).toHaveClass("text-amber-900");
    expect(screen.getByText("Envío: Por verificar")).toHaveClass("text-amber-900");
    screen.getAllByRole("listitem").forEach((task) => {
      expect(task.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    });
  });

  it("permite consultar detalle minimizado y devuelve el foco sin restaurar el panel", async () => {
    const user = userEvent.setup();
    render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} />);
    await user.click(screen.getByRole("button", { name: "Minimizar Tu avance" }));
    const trigger = screen.getByRole("button", { name: "Ver detalle" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Tu avance" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(4);
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(screen.getByTestId("settlement-pending-panel")).toHaveAttribute("data-minimized", "true");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("abre consulta sin submit ni navegación, contiene foco y cierra con Escape devolviendo foco", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Red no permitida en esta consulta"));
    const onSubmit = vi.fn((event) => event.preventDefault());
    render(<form onSubmit={onSubmit}><input aria-label="Borrador local" defaultValue="Sin guardar" /><SettlementPendingPanel items={[]} totals={totals} progress={progress} /></form>);
    await user.type(screen.getByRole("textbox"), " todavía");
    const trigger = screen.getByRole("button", { name: "Ver detalle" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Tu avance" });
    expect(within(dialog).getByText("La validación global no está disponible en este resumen.")).toBeVisible();
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(4);
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("textbox")).toHaveValue("Sin guardar todavía");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cierra por backdrop y botón Cerrar sin perder el borrador", async () => {
    const user = userEvent.setup();
    render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} />);
    await user.click(screen.getByRole("button", { name: "Ver detalle" }));
    fireEvent.click(screen.getByRole("dialog").previousSibling!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ver detalle" }));
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("no convierte recursos ausentes/cargando en checks ni ceros financieros", () => {
    const { rerender } = render(<SettlementPendingPanel items={[]} totals={totals} />);
    expect(screen.queryByLabelText(/: Completado/)).not.toBeInTheDocument();
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, resourcesReady: false, tasks: progress.tasks.map((task) => ({ ...task, state: "checking" })) }} />);
    expect(screen.getAllByText("Revisando…").length).toBeGreaterThan(0);
    expect(screen.getByRole("list")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText(/200\.00/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/: Completado/)).not.toBeInTheDocument();
  });

  it("actualiza checklist y detalle desde las mismas props al revocar confirmación", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} />);
    await user.click(screen.getByRole("button", { name: "Ver detalle" }));
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, tasks: progress.tasks.map((task) => task.id === "receipts" ? { ...task, state: "pending", explanation: "Debes confirmar de nuevo." } : task) }} />);
    expect(screen.queryByLabelText("Comprobantes confirmados: Completado")).not.toBeInTheDocument();
    expect(screen.getAllByLabelText("Comprobantes confirmados: Pendiente")).toHaveLength(2);
    expect(within(screen.getByRole("dialog")).getByText("Debes confirmar de nuevo.")).toBeVisible();
  });

  it("no presenta totales por defecto como importes reales cuando no existe informe", () => {
    render(<SettlementPendingPanel items={[]} totals={{ ...totals, reportedAmount: 0 }} progress={{ ...progress, totalsAvailable: false }} />);
    expect(screen.getByText("Rendido").nextSibling).toHaveTextContent("—");
    expect(screen.queryByText(/0\.00/)).not.toBeInTheDocument();
  });
});
