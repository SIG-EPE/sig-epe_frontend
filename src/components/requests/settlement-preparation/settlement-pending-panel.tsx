"use client";

import { useId, useState, type ReactNode } from "react";
import { Check, ChevronDown, Circle, Clock3, CircleHelp, Menu, Minus, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatRequestCurrency } from "@/lib/requests";
import { cn } from "@/lib/utils";
import type { SettlementLineTask, SettlementPendingItem, SettlementPreparationProgress, SettlementPreparationTotals, SettlementProgressTask } from "@/lib/settlement-preparation-vm";
import { guidedItemKey, NO_REFUND_OWED_MESSAGE, REFUND_PROVISIONAL_MESSAGE } from "@/lib/rendition-guided-preparation";

interface SettlementPendingPanelProps {
  items: SettlementPendingItem[];
  totals: SettlementPreparationTotals;
  progress?: SettlementPreparationProgress;
  disabled?: boolean;
  lineTasks?: SettlementLineTask[];
  onGoToTask?: (item: SettlementPendingItem) => void;
}

const STATE_LABEL = {
  complete: "Completado",
  pending: "Pendiente",
  checking: "Revisando…",
  review: "Por verificar",
} as const;

const STATE_STYLE = {
  complete: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  pending: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  checking: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  review: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
} as const;

const STATE_ICON = { complete: Check, pending: Circle, checking: Clock3, review: CircleHelp } as const;

// Ubicación en el wizard: datos, documentos y generación, respectivamente.
const TASK_STEP_LABEL: Readonly<Partial<Record<string, string>>> = {
  data: "Pasos 1 y 2",
  receipts: "Paso 2",
  "refund-proof": "Paso 2",
  refund: "Paso 3",
  report: "Paso 3",
};

function StepLocation({ label }: { label: string }) {
  return <span className="inline-flex shrink-0 rounded border border-current/20 px-1.5 py-0.5 text-xs font-normal text-muted-foreground whitespace-nowrap">{label}</span>;
}

function ProgressTasks({ tasks, detail = false, disabled = false, onGoToTask }: { tasks: SettlementProgressTask[]; detail?: boolean; disabled?: boolean; onGoToTask?: (item: SettlementPendingItem) => void }) {
  return (
    <ul className="space-y-2" aria-label="Tareas de preparación" aria-busy={tasks.some((task) => task.state === "checking")}>
      {tasks.map((task) => {
        const Icon = STATE_ICON[task.state];
        const stepLabel = task.action ? task.action.targetStep === "register-receipts" ? "Paso 2"
          : task.action.targetStep === "generate-and-submit" ? "Paso 3" : "Paso 1" : TASK_STEP_LABEL[task.id];
        const actionable = !detail && onGoToTask && task.action && task.state !== "complete" && task.state !== "checking";
        const Task = actionable ? "button" : "div";
        return (
          <li key={task.id} className={cn("rounded-md text-sm", STATE_STYLE[task.state], !actionable && "p-2")} aria-label={`${task.label}: ${STATE_LABEL[task.state]}`}>
            <Task {...(actionable ? { type: "button" as const, "aria-label": task.label, disabled,
              onClick: () => onGoToTask!(task.action!) } : {})}
              className={cn("flex min-w-0 items-start gap-2", actionable && "min-h-11 w-full rounded-md p-2 text-left no-underline transition-colors enabled:cursor-pointer enabled:hover:bg-amber-100 dark:enabled:hover:bg-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-default")}>
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">
              <span className={cn("block line-clamp-2", actionable && "font-medium")} title={task.label}>{task.label}</span>
              <span className="mt-1 flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
              {task.metrics?.length ? <span className="min-w-0 basis-36 grow">{task.metrics.map(metric => {
                const value = task.state === "checking" || metric.completed === null || metric.total === null ? "Revisando…"
                  : metric.total === 0 ? metric.emptyLabel : `${metric.completed}/${metric.total}`;
                return <span key={metric.id} role="status" aria-label={metric.label} className="block text-xs text-muted-foreground">
                  {metric.label}: <span className="font-semibold">{value}</span>{metric.requiresReview && task.state !== "checking" ? " · Requiere revisión" : null}
                </span>;
              })}</span> : null}
                <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-right" data-task-status>
                  <span className="text-sm font-semibold">{STATE_LABEL[task.state]}</span>
                  {stepLabel ? <StepLocation label={stepLabel} /> : null}
                </span>
              </span>
              {detail ? <span className="mt-1 block text-sm text-muted-foreground">{task.explanation}</span> : null}
              {detail && task.id === "refund" ? <span className="mt-1 block text-xs text-muted-foreground">Constancias: adjúntalas en Documentos (Paso 2).</span> : null}
            </span>
            </Task>
          </li>
        );
      })}
    </ul>
  );
}

function ProgressTotals({ totals, ready, pendingAmount }: { totals: SettlementPreparationTotals; ready: boolean; pendingAmount: number | null | undefined }) {
  const money = (value: number | null | undefined) => ready && value != null && Number.isFinite(value) && (totals.currency === "PEN" || totals.currency === "USD") ? formatRequestCurrency(value, totals.currency) : "Por verificar";
  // La devolución que ya informa el servidor manda; si no, lo asignado sin rendir, y nunca un saldo negativo.
  const overAssigned = !totals.refund && totals.reportedAmount > totals.allocatedAmount;
  const unassigned = Math.max(totals.allocatedAmount - totals.reportedAmount, 0);
  return (
    <div className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
      <section aria-label="Informe actual" className="space-y-2 rounded-md bg-muted/50 p-3">
        <h4 className="text-sm font-semibold">Informe actual</h4>
        <dl className="grid min-w-0 grid-cols-2 gap-3">
          <div className="min-w-0"><dt className="text-muted-foreground">Incluido en informe</dt><dd className="text-base font-semibold">{money(totals.reportedAmount)}</dd></div>
          {totals.refund ? <div className="min-w-0"><dt className="text-muted-foreground">Por devolver</dt><dd className="text-base font-semibold">{money(totals.refund.amount)}</dd></div>
            : overAssigned ? null
            : <div className="min-w-0"><dt className="text-muted-foreground">Asignado sin rendir</dt><dd className="text-base font-semibold">{money(unassigned)}</dd></div>}
        </dl>
        {overAssigned ? <p className="text-sm text-muted-foreground">Rendido por encima de lo asignado: <span className="font-semibold text-foreground">{money(totals.reportedAmount - totals.allocatedAmount)}</span></p> : null}
        {totals.refund?.provisional ? <p className="text-xs text-muted-foreground">{REFUND_PROVISIONAL_MESSAGE}</p> : null}
        <p className="text-xs text-muted-foreground">{totals.refund ? "La devolución se valida aparte." : "Asignado sin rendir es lo asignado que todavía no está incluido en el informe. La devolución se valida aparte."}</p>
      </section>
      <dl className="flex min-w-0 flex-wrap gap-x-1 text-xs text-muted-foreground"><dt>Monto asignado en las líneas POA</dt><dd>{money(totals.allocatedAmount)}</dd></dl>
      <p className="text-xs text-muted-foreground">Suma de los montos asignados a las líneas POA de esta solicitud.</p>
      <section aria-label="Pendiente de incorporar" className="space-y-1 rounded-md border p-3 text-muted-foreground">
        <h4 className="text-xs font-medium">Pendiente de incorporar</h4>
        <dl className="text-xs"><dt>Confirmado por incluir</dt><dd>{money(pendingAmount)}</dd></dl>
        <p className="text-xs">Aún no forma parte del informe. Se contabiliza solo al agregarlo.</p>
        <p className="text-xs">Solo comprobantes fiscales confirmados utilizables.</p>
      </section>
    </div>
  );
}

function ObservationBlock({ comments }: { comments: string[] }) {
  return <section aria-label="GIOF observó esta rendición" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
    <h3 className="font-semibold">GIOF observó esta rendición</h3>
    {comments.length > 0
      ? <ul className="list-disc space-y-1 pl-5">{comments.map((comment, index) => <li key={`${index}-${comment}`}>{comment}</li>)}</ul>
      : <p>Revisa las líneas y los comprobantes y vuelve a enviarla.</p>}
  </section>;
}

function ProgressSection({ title, description, summary, defaultOpen = true, children }: { title: string; description: string; summary?: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return <section aria-label={title} className="min-w-0 border-t pt-2 first:border-t-0 first:pt-0">
    <h3>
      <Button type="button" variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)} className="min-h-11 w-full min-w-0 gap-2 px-0 text-left text-sm font-semibold whitespace-normal">
        <Menu className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">{title}</span>
        <ChevronDown className={cn("size-4 shrink-0", open && "rotate-180")} aria-hidden="true" />
      </Button>
    </h3>
    {!open && summary ? <p className="break-words pb-1 text-xs text-muted-foreground">{summary}</p> : null}
    <div id={id} hidden={!open} className="space-y-2 pb-1">
      <p className="text-xs text-muted-foreground">{description}</p>
      {children}
    </div>
  </section>;
}

export function SettlementPendingPanel({ items, totals, progress, disabled = false, lineTasks, onGoToTask }: SettlementPendingPanelProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const contentId = useId();
  const ready = progress?.resourcesReady === true;
  const totalsReady = ready && progress?.totalsAvailable !== false;
  const counterStyle = (count: number | null | undefined) => !ready || count == null || !lineTasks?.length
    ? "bg-muted text-foreground"
    : count === lineTasks.length ? STATE_STYLE.complete : STATE_STYLE.pending;
  const counters = [
    { label: "líneas POA con sustento asignado", shortLabel: "Sustento", count: progress?.assignedLines, step: "Paso 2" },
    { label: "líneas POA incluidas en el informe", shortLabel: "Informe", count: progress?.includedLines, step: "Paso 3" },
  ];
  const counterValue = (count: number | null | undefined) => !ready ? "Revisando…"
    : !lineTasks?.length ? "Sin líneas POA" : count == null ? "Revisando…" : `${count}/${lineTasks.length}`;
  const amountText = totalsReady && Number.isFinite(totals.reportedAmount) && (totals.currency === "PEN" || totals.currency === "USD")
    ? formatRequestCurrency(totals.reportedAmount, totals.currency) : "Por verificar";
  const amounts = <section aria-label="Montos" className="space-y-2">
    <div><h3 className="text-sm font-semibold">Montos</h3><p className="text-xs text-muted-foreground">Asignación POA y gastos en {totals.currency === "PEN" || totals.currency === "USD" ? totals.currency : "moneda por verificar"}.</p></div>
    <ProgressTotals totals={totals} ready={totalsReady} pendingAmount={progress?.pendingInclusionAmount} />
  </section>;
  // Los pendientes de una línea POA ya se ven en «Avance por POA»; sin otros, no se muestra el título.
  const knownItems = items.filter(item => !lineTasks || !item.allocationId);
  const tasks = progress?.tasks ?? [{
    id: "review",
    label: "Revisar preparación",
    state: "review" as const,
    explanation: "Todavía no hay información suficiente para confirmar el avance.",
  }];

  return (
    // Reserva la barra superior (h-14), el desplazamiento sticky y el margen inferior.
    <aside className="flex w-full min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 @min-[60rem]:sticky @min-[60rem]:top-4 @min-[60rem]:col-start-2 @min-[60rem]:row-start-1 @min-[60rem]:max-h-[calc(100dvh-6rem)] @min-[60rem]:self-start" aria-label="Resumen de la rendición" data-testid="settlement-pending-panel" data-minimized={minimized}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-sm font-semibold">Tu avance</h2>
        <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" title={minimized ? "Restaurar" : "Minimizar"} aria-label={minimized ? "Restaurar Tu avance" : "Minimizar Tu avance"} aria-expanded={!minimized} aria-controls={contentId} onClick={() => setMinimized((value) => !value)}>
          {minimized ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
        </Button>
      </div>
      {minimized ? <div className="space-y-1 text-xs" aria-label="Avance resumido">
        {lineTasks ? <p className="flex min-w-0 flex-wrap gap-x-1 gap-y-1">{counters.map((counter, index) => <span key={counter.label} aria-label={counter.label}><span aria-hidden="true">{index ? " · " : ""}</span>{counter.shortLabel} <span className="font-semibold">{counterValue(counter.count)}</span></span>)}</p> : null}
        <p className="break-words text-muted-foreground">Informe: <span className="font-semibold text-foreground">{amountText}</span></p>
      </div> : null}
      <div id={contentId} hidden={minimized} role="region" aria-label="Contenido de Tu avance" tabIndex={0} className="min-h-0 min-w-0 space-y-3 [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @min-[60rem]:flex-1 @min-[60rem]:overflow-y-auto @min-[60rem]:overscroll-contain @min-[60rem]:[scrollbar-gutter:stable]" data-testid="settlement-progress-scroll">
        {progress?.observation ? <ObservationBlock comments={progress.observation.comments} /> : null}
        <ProgressSection title="Preparación" description="Estado y paso donde revisar cada tarea.">
          {!ready ? <div aria-busy={!progress?.resourceError} aria-label="Preparación por verificar" className="space-y-2">
            {progress?.resourceError ? <p className="text-sm text-muted-foreground">Lectura no disponible. Reintenta la lectura en Genera y envía; no se confirma que falten archivos.</p> : <><span className="sr-only">Revisando datos</span><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></>}
          </div> : <ProgressTasks tasks={tasks} onGoToTask={onGoToTask} disabled={disabled} />}
          {progress?.noRefundRequired ? <p className="text-xs text-muted-foreground">No requiere devolución.</p> : null}
        </ProgressSection>
        <ProgressSection title="Avance por POA" description="Asignar sustento e incluir gastos son etapas distintas.">
          {lineTasks ? <>
          {counters.map(counter => <p key={counter.label} role="status" aria-label={counter.label} aria-live="polite" className={cn("inline-flex w-full max-w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md px-2 py-1 text-sm font-semibold", counterStyle(counter.count))}><span className="min-w-0 flex-1">{ready && lineTasks.length > 0 && counter.count != null ? `${counterValue(counter.count)} ${counter.label}` : counterValue(counter.count)}</span><StepLocation label={counter.step} /></p>)}
          </> : <p className="text-xs text-muted-foreground">Por verificar</p>}
        </ProgressSection>
        <ProgressSection title="Montos" description={`Asignación POA y gastos en ${totals.currency === "PEN" || totals.currency === "USD" ? totals.currency : "moneda por verificar"}.`} summary={`Informe actual: ${amountText}`} defaultOpen={false}>
          <ProgressTotals totals={totals} ready={totalsReady} pendingAmount={progress?.pendingInclusionAmount} />
        </ProgressSection>
      </div>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2" data-testid="settlement-progress-footer">
        <p className={cn("rounded-md px-2 py-1 text-sm font-medium", STATE_STYLE[progress?.send?.state ?? "review"])} title={progress?.send?.explanation}>Envío: {progress?.send?.label ?? "Por verificar"}</p>
        <Button id="rendition-guided-checklist" data-guided-detail type="button" variant="ghost" size="sm" className="min-h-11 shrink-0" aria-haspopup="dialog" aria-expanded={detailOpen} disabled={disabled} onClick={() => setDetailOpen(true)}>
          Ver detalle
        </Button>
      </div>
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader className="pr-10">
            <DialogTitle>Tu avance</DialogTitle>
            <DialogDescription>Consulta de preparación. Asignar un sustento no lo incluye automáticamente en el informe. Solo cuentan como incluidas las líneas con evidencia válida en el informe; una fila pendiente de validar no basta. Incluye declaraciones sin gasto válidas en ambas etapas. El envío depende de la validación actual del servidor.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-5 break-words">
            {amounts}
            {lineTasks ? <section aria-label="Detalle de líneas POA" className="space-y-2">
              <h3 className="text-sm font-semibold">Avance por POA</h3>
              <ul className="divide-y">
                {lineTasks.map(task => (
                  <li key={task.id} className="space-y-1 py-3 text-sm [overflow-wrap:anywhere]">
                    <p className="font-medium">{task.label}</p>
                    <p>{!ready ? "Revisando…" : progress?.lines?.find(line => line.id === task.id)?.label ?? "Revisando…"}</p>
                    {ready && (progress?.lines?.find(line => line.id === task.id)?.explanation ?? task.blocker) ? <p className="text-muted-foreground">{progress?.lines?.find(line => line.id === task.id)?.explanation ?? task.blocker}</p> : null}
                  </li>
                ))}
              </ul>
              {ready && lineTasks.length === 0 ? <p className="text-sm">Sin líneas POA</p> : null}
            </section> : null}
            <section aria-label="Preparación" className="space-y-2"><h3 className="text-sm font-semibold">Preparación</h3><ProgressTasks tasks={tasks.filter(task => task.id !== "refund-proof")} detail /></section>
            {progress?.noRefundRequired ? <p>{NO_REFUND_OWED_MESSAGE}</p> : null}
            {progress?.send ? <section aria-label="Estado de envío"><h3 className="text-sm font-semibold">Envío: {progress.send.label}</h3><p className="text-sm text-muted-foreground">{progress.send.explanation}</p></section> : null}
            {ready && progress?.guided ? <section aria-label="Bloqueos y advertencias del informe" className="space-y-2">
              <h3 className="text-sm font-semibold">Bloqueos y advertencias del informe</h3>
              <ul className="space-y-3">{progress.guided.detail.map(item => <li key={guidedItemKey(item)} className="rounded-md border p-3 text-sm">
                <p className="font-medium">{item.title}</p>
                <p>{item.description}</p>
                <p className="text-xs text-muted-foreground">{item.status === "blocker" ? "Bloqueo" : item.status === "warning" ? "Advertencia" : "Informativo"} · {item.responsible}</p>
                {/* Solo la línea POA por su nombre: nunca códigos ni identificadores internos. */}
                {lineTasks?.find(line => line.id === item.allocationId) ? <p className="text-xs text-muted-foreground">Línea POA: {lineTasks.find(line => line.id === item.allocationId)?.label}</p> : null}
              </li>)}</ul>
            </section> : null}
            {ready && knownItems.length > 0 ? (
              <section className="space-y-2" aria-label="Pendientes de preparación conocidos">
                <h3 className="text-sm font-semibold">Pendientes de preparación conocidos</h3>
                {knownItems.map((item) => <p key={item.id} className="text-sm"><span className="font-medium">{item.label}: </span>{item.message}</p>)}
              </section>
            ) : null}
            <p className="text-sm text-muted-foreground">Los bloqueos de validación y envío se revisan en el paso Genera y envía.</p>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
