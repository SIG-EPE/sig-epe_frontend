import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettlementPendingPanel } from "@/components/requests/settlement-preparation/settlement-pending-panel";
import type { SettlementPreparationProgress } from "@/lib/settlement-preparation-vm";
import { buildSettlementPreparationVm } from "@/lib/settlement-preparation-vm";
import { makeSettlementRegistrationInput } from "@/test-utils/settlement-registration";
import { NO_REFUND_OWED_MESSAGE, projectRenditionGuidance, type RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";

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
  it("la tarjeta generadora completa es un botón Paso 3, sin subrayado y con teclado; completada y detalle son pasivos", async () => {
    const user = userEvent.setup();
    const go = vi.fn();
    const submit = vi.fn(event => event.preventDefault());
    const action = { id: "generate", label: "Generar informe", message: "Genera desde el control existente",
      targetStep: "generate-and-submit" as const, targetId: "rendition-generate", allocationId: null };
    const task = { id: "report", label: "Generar informe", state: "pending" as const, explanation: "Pendiente", action };
    const view = render(<form onSubmit={submit}><SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, tasks: [task] }} onGoToTask={go} /></form>);
    const button = screen.getByRole("button", { name: "Generar informe" });
    expect(button).toHaveClass("w-full", "min-h-11", "no-underline", "enabled:cursor-pointer", "enabled:hover:bg-amber-100", "dark:enabled:hover:bg-amber-900", "focus-visible:ring-2");
    expect(button.className).not.toMatch(/(?:^|\s)(?:hover:)?underline(?:\s|$)/);
    expect(within(button).queryByRole("button")).not.toBeInTheDocument();
    await user.click(within(button).getByText("Paso 3"));
    button.focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(go).toHaveBeenCalledTimes(3);
    expect(go).toHaveBeenLastCalledWith(action);
    expect(submit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Ver detalle" }));
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    view.rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, tasks: [{ ...task, state: "complete" }] }} onGoToTask={go} />);
    const complete = screen.getByRole("listitem", { name: "Generar informe: Completado" });
    expect(within(complete).queryByRole("button")).not.toBeInTheDocument();
    expect(complete.innerHTML).not.toMatch(/cursor-pointer|hover:bg/);
  });

  it("el informe bloqueado conserva Paso 3 mientras la constancia y el registro mantienen sus destinos reales", () => {
    const snapshot: RenditionGuidedSnapshot = { requestId: "request", context: {}, frame: "1", items: [],
      canEdit: true, canWriteRefund: true, canGenerate: false, generated: false, generatedAligned: false,
      proof: { loading: false, persistedEligibleCount: 0 },
      finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false, reconciliationRequired: false,
        noRefundRequired: false, required: "42.00", pending: "42.00", currency: "PEN", eligibleProofCount: 0, canFinalize: false, canSend: null } };
    const panel = () => { const guided = projectRenditionGuidance(snapshot); return <SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, tasks: [guided.proof!, guided.refund, guided.report] }} onGoToTask={vi.fn()} />; };
    const view = render(panel());
    expect(screen.getByRole("button", { name: "Adjuntar constancia de devolución" })).toHaveTextContent("Paso 2");
    expect(screen.getByRole("listitem", { name: "Generar informe: Pendiente" })).toHaveTextContent("Paso 3");
    expect(screen.queryByRole("button", { name: "Generar informe" })).not.toBeInTheDocument();
    snapshot.finance.eligibleProofCount = 1;
    snapshot.proof!.persistedEligibleCount = 1;
    view.rerender(panel());
    expect(screen.getByRole("button", { name: /Distribuir devolución:/ })).toHaveTextContent("Paso 3");
    const proof = screen.getByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" });
    expect(proof).toHaveTextContent("Paso 2");
    expect(within(proof).queryByRole("button")).not.toBeInTheDocument();
  });

  it("guided all-item detail keeps unknown codes, duplicate contexts and warnings once, with main native actions only", async () => {
    const first = { id: "a", code: "FUTURE_CODE", title: "Revisión A", description: "Motivo A", responsible: "GIOF", status: "warning" as const, allocationId: "A", rowId: "row-A", documentId: "doc-A" };
    const snapshot: RenditionGuidedSnapshot = { requestId: "request", context: {}, frame: "1", items: [first, { ...first, id: "duplicate" },
      { ...first, id: "b", allocationId: "B", rowId: "row-B", description: "Motivo B" },
      { ...first, id: "blocker", code: "SOURCE_VERSION_UNKNOWN", status: "blocker", description: "Fuente por revisar" },
      { ...first, id: "ok", code: "validation-ok", status: "ok", description: "Validación informativa" }],
      canEdit: true, canWriteRefund: true, canGenerate: false, generated: false, generatedAligned: false,
      proof: { loading: false, persistedEligibleCount: 0 },
      finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false, reconciliationRequired: false,
        noRefundRequired: false, required: "42.00", pending: "42.00", currency: "PEN", eligibleProofCount: 0, canFinalize: false, canSend: null } };
    const guided = projectRenditionGuidance(snapshot);
    const go = vi.fn();
    render(<SettlementPendingPanel items={[]} totals={totals} progress={{ resourcesReady: true, tasks: [guided.proof!, guided.refund, guided.report], guided }} onGoToTask={go} />);
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia de devolución" }));
    expect(go).toHaveBeenCalledWith(guided.proof?.action);
    await userEvent.click(screen.getByRole("button", { name: "Ver detalle" }));
    const detail = within(screen.getByRole("region", { name: "Bloqueos y advertencias del informe" }));
    expect(within(screen.getByRole("dialog")).queryByText("Adjuntar constancia de devolución")).not.toBeInTheDocument();
    expect(detail.getAllByRole("listitem")).toHaveLength(4);
    for (const message of ["Motivo A", "Motivo B", "Fuente por revisar", "Validación informativa"]) expect(detail.getAllByText(message)).toHaveLength(1);
    expect(detail.queryByText("FUTURE_CODE")).not.toBeInTheDocument();
    expect(detail.queryByText(/row-B|doc-A/)).not.toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: /Adjuntar constancia|Generar informe|Revisar pendiente/ })).not.toBeInTheDocument();
  });
  it("actualiza envío y explica no devolución sin una tarea pendiente ficticia", async () => {
    const current: SettlementPreparationProgress = { ...progress, noRefundRequired: true,
      tasks: progress.tasks.filter(task => task.id !== "refund"),
      send: { id: "send", label: "Listo para enviar a revisión", state: "complete", explanation: "Autoridad actual del servidor." } };
    const view = render(<SettlementPendingPanel items={[]} totals={totals} progress={current} />);
    expect(screen.getByText("Envío: Listo para enviar a revisión")).toBeInTheDocument();
    expect(screen.getByText("No requiere devolución.")).toBeInTheDocument();
    expect(screen.queryByText("Revisar estado de devolución")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ver detalle" }));
    expect(within(screen.getByRole("dialog")).getByText(NO_REFUND_OWED_MESSAGE)).toBeInTheDocument();
    view.rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...current, send: { ...current.send!, label: "Por verificar", state: "review" } }} />);
    expect(screen.getAllByText("Envío: Por verificar").length).toBeGreaterThan(0);
  });
  it("etiqueta la suma POA aunque el monto solicitado y el anticipo original sean distintos", () => {
    const input = makeSettlementRegistrationInput();
    const request = { ...input.request, requested_amount: 900, amount_disbursed: 800,
      relatedRequest: { requested_amount: 1200, amount_disbursed: 1100 } };
    const vm = buildSettlementPreparationVm({ ...input, request });
    render(<SettlementPendingPanel items={vm.pendingItems} totals={vm.totals} progress={vm.progress} />);
    expect(screen.getByText("Monto asignado en las líneas POA").nextSibling).toHaveTextContent("60.00");
    expect(screen.getByText("Asignado sin rendir").nextSibling).toHaveTextContent("40.00");
    expect(screen.queryByText(/900\.00|800\.00|1[,.]200\.00|1[,.]100\.00/)).not.toBeInTheDocument();
  });

  it("ordena secciones y conserva dos líneas útiles al minimizar sin añadir acciones", async () => {
    const vm = buildSettlementPreparationVm(makeSettlementRegistrationInput());
    render(<SettlementPendingPanel items={vm.pendingItems} totals={vm.totals} progress={vm.progress} lineTasks={vm.lineTasks} />);
    const panel = within(screen.getByTestId("settlement-pending-panel"));
    expect(panel.getByRole("heading", { level: 2 })).toHaveTextContent("Tu avance");
    expect(panel.getAllByRole("heading", { level: 3 }).map(item => item.textContent)).toEqual(["Preparación", "Avance por POA", "Montos"]);
    expect(panel.getByText("Confirmado por incluir").nextSibling).toHaveTextContent("40.00");
    expect(panel.getByText("Asignado sin rendir").nextSibling).toHaveTextContent("40.00");
    await userEvent.setup().click(panel.getByRole("button", { name: "Minimizar Tu avance" }));
    const summary = panel.getByLabelText("Avance resumido");
    expect(summary).toHaveTextContent("Sustento 4/4 · Informe 2/4");
    expect(summary).toHaveTextContent(/Informe:.*20\.00/);
    expect(summary.children).toHaveLength(2);
    expect(panel.getAllByRole("button")).toHaveLength(2);
    expect(panel.getByText("Envío: Por verificar")).toBeVisible();
    expect(panel.getByRole("button", { name: "Ver detalle" })).toBeVisible();
  });

  it("distingue pendientes desconocidos y cero conocido, sin presentar USD como soles", () => {
    const { rerender } = render(<SettlementPendingPanel items={[]} totals={{ ...totals, currency: "USD" }} progress={{ ...progress, pendingInclusionAmount: null }} />);
    expect(screen.getByText("Confirmado por incluir").nextSibling).toHaveTextContent("Por verificar");
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/USD|\$/);
    expect(screen.getByText("Incluido en informe").nextSibling).not.toHaveTextContent("S/");
    rerender(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, pendingInclusionAmount: 0 }} />);
    expect(screen.getByText("Confirmado por incluir").nextSibling).toHaveTextContent("0.00");
    rerender(<SettlementPendingPanel items={[]} totals={{ ...totals, currency: null }} progress={{ ...progress, pendingInclusionAmount: 0 }} />);
    expect(screen.getByText("Confirmado por incluir").nextSibling).toHaveTextContent("Por verificar");
  });

  it("ubica tareas y contadores en los pasos reales sin añadir acciones ni cambiar sus estados", async () => {
    const input = makeSettlementRegistrationInput();
    const vm = buildSettlementPreparationVm(input);
    expect(vm.steps.map(step => step.label)).toEqual(["Revisa el anticipo", "Registra comprobantes", "Genera y envía"]);
    const { rerender } = render(<SettlementPendingPanel items={vm.pendingItems} totals={vm.totals} progress={vm.progress} lineTasks={vm.lineTasks} />);
    const locations = [
      ["Datos y documentos requeridos", "Pasos 1 y 2"],
      ["Comprobantes y gastos registrados", "Paso 2"],
      ["Revisar estado de devolución", "Paso 3"],
      ["Generar o actualizar informe", "Paso 3"],
    ];
    const checkTasks = (scope: ReturnType<typeof within>) => {
      locations.forEach(([label, step]) => {
        const task = scope.getByRole("listitem", { name: new RegExp(`^${label}:`) });
        const badge = within(task).getByText(step);
        expect(badge.tagName).toBe("SPAN");
        expect(badge).not.toHaveAttribute("tabindex");
         expect(badge.parentElement).toHaveClass("flex-wrap", "min-w-0", "justify-end", "text-right");
         expect(badge.parentElement).toHaveTextContent(new RegExp(`(Completado|Pendiente|Por verificar|Revisando…)${step}`));
         expect(badge.parentElement).toHaveAttribute("data-task-status");
        expect(within(task).queryByRole("button")).not.toBeInTheDocument();
        expect(within(task).queryByRole("link")).not.toBeInTheDocument();
      });
    };
    const panel = screen.getByTestId("settlement-pending-panel");
    checkTasks(within(panel));
    for (const [label, step] of [["líneas POA con sustento asignado", "Paso 2"], ["líneas POA incluidas en el informe", "Paso 3"]]) {
      const counter = screen.getByRole("status", { name: label });
      expect(within(counter).getByText(step)).toBeVisible();
      expect(counter).toHaveClass("flex-wrap", "max-w-full");
    }
    expect(within(panel).getAllByRole("listitem")).toHaveLength(4);
    expect(within(panel).getAllByRole("button")).toHaveLength(5);
    expect(screen.getByLabelText("Comprobantes y gastos registrados: Completado")).toHaveClass("bg-emerald-50");
    await userEvent.setup().click(screen.getByRole("button", { name: "Ver detalle" }));
    checkTasks(within(screen.getByRole("dialog")));
    expect(within(screen.getByRole("dialog")).getByText("Constancias: adjúntalas en Documentos (Paso 2).")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getAllByRole("button")).toHaveLength(1);
    const loading = buildSettlementPreparationVm({ ...input, progressResourcesReady: false });
    rerender(<SettlementPendingPanel items={loading.pendingItems} totals={loading.totals} progress={loading.progress} lineTasks={loading.lineTasks} disabled />);
    const loadingTasks = within(screen.getByRole("dialog")).getByRole("list", { name: "Tareas de preparación" });
    expect(loadingTasks).toHaveAttribute("aria-busy", "true");
    expect(within(loadingTasks).getAllByRole("listitem")).toHaveLength(4);
    expect(within(loadingTasks).getByRole("listitem", { name: "Informe por verificar: Revisando…" })).toHaveTextContent("Paso 3");
    expect(within(loadingTasks).queryByRole("button")).not.toBeInTheDocument();
    expect(within(loadingTasks).queryByRole("listitem", { name: /^Generar o actualizar informe:/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Preparación por verificar")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByLabelText(/: Completado/)).not.toBeInTheDocument();
    expect(within(screen.getByRole("status", { name: "líneas POA con sustento asignado" })).getByText("Paso 2")).toBeInTheDocument();
    expect(within(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).getByText("Paso 3")).toBeInTheDocument();
  });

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
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent("20.00");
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
    expect(panel).toHaveClass("w-full", "min-w-0", "@min-[60rem]:sticky", "@min-[60rem]:top-4", "@min-[60rem]:self-start");
    expect(panel.className).not.toMatch(/fixed|absolute|z-10/);
    expect(within(panel).getAllByRole("listitem")).toHaveLength(4);
    expect(within(panel).getByLabelText("Comprobantes confirmados: Completado")).toBeInTheDocument();
    expect(screen.getByText("Monto asignado en las líneas POA").nextSibling).toHaveTextContent(/200\.00/);
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/190\.00/);
    expect(screen.getByText("Asignado sin rendir").nextSibling).toHaveTextContent(/10\.00/);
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
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/180\.00/);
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
    const preparation = screen.getByLabelText("Preparación por verificar");
    expect(preparation).toHaveAttribute("aria-busy", "true");
    expect(within(preparation).getByText("Revisando datos")).toBeInTheDocument();
    expect(preparation.querySelectorAll(".animate-pulse")).toHaveLength(3);
    expect(screen.queryByRole("list", { name: "Tareas de preparación" })).not.toBeInTheDocument();
    expect(within(preparation).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Adjuntar constancia|Distribuir devolución|Generar informe/ })).not.toBeInTheDocument();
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
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent("Por verificar");
    expect(screen.queryByText(/0\.00/)).not.toBeInTheDocument();
  });

  it("separa el informe actual de los pendientes sin sumarlos ni limitar el importe pendiente", async () => {
    const user = userEvent.setup();
    render(<SettlementPendingPanel items={[]} totals={{ allocatedAmount: 60, reportedAmount: 20, differenceAmount: 40, currency: "PEN" }} progress={{ ...progress, pendingInclusionAmount: 80.30 }} />);
    const panel = within(screen.getByTestId("settlement-pending-panel"));
    expect(panel.getByRole("button", { name: "Montos" })).toHaveAttribute("aria-expanded", "false");
    expect(panel.queryByRole("region", { name: "Informe actual" })).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Montos" }));
    const actual = panel.getByRole("region", { name: "Informe actual" });
    const pending = panel.getByRole("region", { name: "Pendiente de incorporar" });
    expect(within(actual).getByText("Incluido en informe").nextSibling).toHaveTextContent("20.00");
    expect(within(actual).getByText("Asignado sin rendir").nextSibling).toHaveTextContent("40.00");
    expect(panel.getByText("Monto asignado en las líneas POA").nextSibling).toHaveTextContent("60.00");
    expect(panel.getByText("Suma de los montos asignados a las líneas POA de esta solicitud.")).toBeVisible();
    expect(panel.queryByText(/Fondo asignado|anticipo pagado|monto inicial/i)).not.toBeInTheDocument();
    const pendingValue = within(pending).getByText("Confirmado por incluir").nextSibling;
    expect(pendingValue).toHaveTextContent("80.30");
    expect(pendingValue).not.toHaveClass("font-semibold", "text-base");
    expect(pending).toHaveClass("border", "text-muted-foreground");
    expect(pending.className).not.toMatch(/red|destructive/);
    expect(pending).toHaveTextContent("Aún no forma parte del informe. Se contabiliza solo al agregarlo.");
    expect(within(actual).queryByText(/80\.30/)).not.toBeInTheDocument();
    expect(panel.queryByText(/100\.30|90\.00/)).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Montos" }));
    expect(panel.getByText(/Informe actual:.*20\.00/)).toBeVisible();
    expect(pending).not.toBeVisible();
    expect(panel.queryByRole("region", { name: "Pendiente de incorporar" })).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Ver detalle" }));
    const detail = within(screen.getByRole("dialog"));
    expect(detail.getByRole("region", { name: "Informe actual" })).toHaveTextContent("20.00");
    expect(detail.getByRole("region", { name: "Pendiente de incorporar" })).toHaveTextContent("80.30");
  });

  it("abre y cierra los tres acordeones independientemente con teclado y conserva su estado al minimizar", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(event => event.preventDefault());
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const vm = buildSettlementPreparationVm(makeSettlementRegistrationInput());
    render(<form onSubmit={onSubmit}><SettlementPendingPanel items={vm.pendingItems} totals={vm.totals} progress={vm.progress} lineTasks={vm.lineTasks} /></form>);
    const buttons = ["Montos", "Avance por POA", "Preparación"].map(name => screen.getByRole("button", { name }));
    // Montos starts collapsed; Avance por POA and Preparación start open.
    expect(buttons.map(button => button.getAttribute("aria-expanded"))).toEqual(["false", "true", "true"]);
    for (const button of buttons) {
      const wasOpen = button.getAttribute("aria-expanded") === "true";
      button.focus();
      await user.keyboard("{Enter}");
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute("aria-expanded", String(!wasOpen));
      const region = document.getElementById(button.getAttribute("aria-controls")!)!;
      if (wasOpen) expect(region).toHaveAttribute("hidden"); else expect(region).not.toHaveAttribute("hidden");
    }
    expect(screen.queryByRole("list", { name: "Tareas de preparación" })).not.toBeInTheDocument();
    buttons[1].focus();
    await user.keyboard(" ");
    expect(buttons[1]).toHaveAttribute("aria-expanded", "true");
    expect(buttons[0]).toHaveAttribute("aria-expanded", "true");
    expect(buttons[2]).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Minimizar Tu avance" }));
    await user.click(screen.getByRole("button", { name: "Restaurar Tu avance" }));
    expect(buttons[0]).toHaveAttribute("aria-expanded", "true");
    expect(buttons[1]).toHaveAttribute("aria-expanded", "true");
    expect(buttons[2]).toHaveAttribute("aria-expanded", "false");
    await user.click(buttons[2]);
    buttons.forEach(button => expect(button).toHaveAttribute("aria-expanded", "true"));
    expect(screen.getByRole("list", { name: "Tareas de preparación" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Tú avance" })).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("limita el panel sticky al viewport y permite scroll del cuerpo manteniendo cabecera y pie fuera", async () => {
    const user = userEvent.setup();
    const longLabel = `POA — ${"NombreExtenso".repeat(40)}`;
    const longTasks = Array.from({ length: 30 }, (_, index) => ({ ...progress.tasks[index % progress.tasks.length], id: `task-${index}`, label: `${longLabel} ${index}` }));
    render(<SettlementPendingPanel items={[]} totals={totals} progress={{ ...progress, tasks: longTasks }} />);
    const panel = screen.getByTestId("settlement-pending-panel");
    const body = screen.getByTestId("settlement-progress-scroll");
    const footer = screen.getByTestId("settlement-progress-footer");
    expect(panel).toHaveClass("flex", "flex-col", "@min-[60rem]:max-h-[calc(100dvh-6rem)]");
    expect(body).toHaveClass("min-h-0", "min-w-0", "@min-[60rem]:overflow-y-auto", "@min-[60rem]:overscroll-contain", "[overflow-wrap:anywhere]");
    expect(body).not.toHaveClass("max-h-screen", "overflow-hidden", "overflow-y-auto");
    expect(body).toHaveAttribute("tabindex", "0");
    expect(body).toHaveAccessibleName("Contenido de Tu avance");
    expect(footer).toHaveClass("shrink-0", "flex-wrap");
    expect(body).not.toContainElement(footer);
    expect(body).not.toContainElement(screen.getByRole("heading", { name: "Tu avance" }));
    expect(within(body).getAllByRole("listitem")).toHaveLength(30);
    expect(within(body).getByText(`${longLabel} 29`)).toBeVisible();
    body.focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Preparación" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Preparación" }));
    expect(within(body).queryByRole("list")).not.toBeInTheDocument();
    expect(within(footer).getByRole("button", { name: "Ver detalle" })).toBeVisible();
    expect(within(footer).getByText("Envío: Por verificar")).toBeVisible();
  });
});
