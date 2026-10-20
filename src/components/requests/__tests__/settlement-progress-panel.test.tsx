import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettlementPendingPanel } from "@/components/requests/settlement-preparation/settlement-pending-panel";
import type { SettlementPreparationProgress } from "@/lib/settlement-preparation-vm";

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
