"use client";

import { useId, useState } from "react";
import { Check, Circle, Clock3, CircleHelp, Minus, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatRequestCurrency } from "@/lib/requests";
import { cn } from "@/lib/utils";
import type { SettlementLineTask, SettlementPendingItem, SettlementPreparationProgress, SettlementPreparationTotals, SettlementProgressTask } from "@/lib/settlement-preparation-vm";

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

function ProgressTasks({ tasks, detail = false }: { tasks: SettlementProgressTask[]; detail?: boolean }) {
  return (
    <ul className="space-y-2" aria-label="Tareas de preparación" aria-busy={tasks.some((task) => task.state === "checking")}>
      {tasks.map((task) => {
        const Icon = STATE_ICON[task.state];
        return (
          <li key={task.id} className={cn("flex min-w-0 items-start gap-2 rounded-md p-2 text-sm", STATE_STYLE[task.state])} aria-label={`${task.label}: ${STATE_LABEL[task.state]}`}>
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 break-words">
              <div className="flex flex-wrap justify-between gap-x-2">
                <span>{task.label}</span>
                <span className="text-sm font-semibold">{STATE_LABEL[task.state]}</span>
              </div>
              {task.metrics?.map(metric => {
                const value = task.state === "checking" || metric.completed === null || metric.total === null ? "Revisando…"
                  : metric.total === 0 ? metric.emptyLabel : `${metric.completed}/${metric.total}`;
                return <p key={metric.id} role="status" aria-label={metric.label} className="mt-1 text-xs text-muted-foreground">
                  {metric.label}: <span className="font-semibold">{value}</span>{metric.requiresReview && task.state !== "checking" ? " · Requiere revisión" : null}
                </p>;
              })}
              {detail ? <p className="mt-1 text-sm text-muted-foreground">{task.explanation}</p> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ProgressTotals({ totals, ready }: { totals: SettlementPreparationTotals; ready: boolean }) {
  const metrics = [
    { label: "Anticipo", value: totals.allocatedAmount },
    { label: "Rendido", value: totals.reportedAmount },
    { label: "Diferencia", value: totals.differenceAmount },
  ];
  return (
    <dl className="grid min-w-0 grid-cols-3 gap-2 text-sm">
      {metrics.map(({ label, value }) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words font-semibold">{ready && Number.isFinite(value) ? formatRequestCurrency(value, totals.currency) : "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SettlementPendingPanel({ items, totals, progress, disabled = false, lineTasks }: SettlementPendingPanelProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const contentId = useId();
  const ready = progress?.resourcesReady === true;
  const totalsReady = ready && progress?.totalsAvailable !== false;
  const counterStyle = (count: number | null | undefined) => !ready || count == null || !lineTasks?.length
    ? "bg-muted text-foreground"
    : count === lineTasks.length ? STATE_STYLE.complete : STATE_STYLE.pending;
  const counters = [
    { label: "líneas POA con sustento asignado", count: progress?.assignedLines },
    { label: "líneas POA incluidas en el informe", count: progress?.includedLines },
  ];
  const tasks = progress?.tasks ?? [{
    id: "review",
    label: "Revisar preparación",
    state: "review" as const,
    explanation: "Todavía no hay información suficiente para confirmar el avance.",
  }];

  return (
    <aside className="w-full min-w-0 space-y-3 rounded-lg border bg-card p-3 2xl:sticky 2xl:top-4 2xl:col-start-2 2xl:row-start-1 2xl:self-start" aria-label="Resumen de la rendición" data-testid="settlement-pending-panel" data-minimized={minimized}>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-sm font-semibold">Tu avance</h2>
        <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11" title={minimized ? "Restaurar" : "Minimizar"} aria-label={minimized ? "Restaurar Tu avance" : "Minimizar Tu avance"} aria-expanded={!minimized} aria-controls={contentId} onClick={() => setMinimized((value) => !value)}>
          {minimized ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
        </Button>
      </div>
      <div id={contentId} hidden={minimized} className="space-y-3">
        {lineTasks ? <div className="space-y-2">{counters.map(counter => <p key={counter.label} role="status" aria-label={counter.label} aria-live="polite" className={cn("inline-flex rounded-md px-2 py-1 text-sm font-semibold", counterStyle(counter.count))}>{!ready ? "Revisando…" : lineTasks.length === 0 ? "Sin líneas POA" : counter.count == null ? "Revisando…" : `${counter.count}/${lineTasks.length} ${counter.label}`}</p>)}</div> : null}
        <ProgressTotals totals={totals} ready={totalsReady} />
        <ProgressTasks tasks={tasks} />
      </div>
      <p className="rounded-md bg-amber-50 px-2 py-1 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">Envío: Por verificar</p>
      <Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0" aria-haspopup="dialog" aria-expanded={detailOpen} disabled={disabled} onClick={() => setDetailOpen(true)}>
        Ver detalle
      </Button>
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader className="pr-10">
            <DialogTitle>Tu avance</DialogTitle>
            <DialogDescription>Consulta de preparación. Asignar un sustento no lo incluye automáticamente en el informe. Solo cuentan como incluidas las líneas con evidencia válida en el informe; una fila pendiente de validar no basta. Incluye declaraciones sin gasto válidas en ambas etapas. Este resumen no confirma que la rendición esté lista para enviar.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-5 break-words">
            <ProgressTotals totals={totals} ready={totalsReady} />
            <ProgressTasks tasks={tasks} detail />
            {lineTasks ? <section aria-label="Detalle de líneas POA" className="space-y-2">
              <h3 className="text-sm font-semibold">Líneas POA</h3>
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
            {ready && items.length > 0 ? (
              <section className="space-y-2" aria-label="Pendientes de preparación conocidos">
                <h3 className="text-sm font-semibold">Pendientes de preparación conocidos</h3>
                {items.filter(item => !lineTasks || !item.allocationId).map((item) => <p key={item.id} className="text-sm"><span className="font-medium">{item.label}: </span>{item.message}</p>)}
              </section>
            ) : null}
            <p className="text-sm text-muted-foreground">Los bloqueos de validación y envío se revisan en el paso Genera y envía.</p>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
