"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasKnownNoRefund } from "@/lib/global-refund";
import { formatRequestCurrency } from "@/lib/requests";
import type { GlobalRefundRead } from "@/types/global-refund";
import { refundSourceLabel } from "@/lib/global-refund-draft";
import { GlobalRefundEditor, type GlobalRefundEditorProps } from "./global-refund-editor";

interface GlobalRefundSummaryProps {
  data: GlobalRefundRead | null;
  error: string | null;
  loading: boolean;
  onRefresh: () => Promise<unknown>;
  canRefresh?: boolean;
  editor?: GlobalRefundEditorProps;
  editorPending?: boolean;
  editorError?: boolean;
}

export function GlobalRefundSummary({ data, error, loading, onRefresh, canRefresh = true, editor, editorPending = false, editorError = false }: GlobalRefundSummaryProps) {
  const [editorBusy, setEditorBusy] = useState(false);
  const current = data && !data.legacy_blocked ? data : null;
  const editableOperations = Boolean(editor?.canWrite && current && !(editor.legacyCoverage?.some(line => line.line_return) && !current.refund_id));
  const needsReadRecovery = !data || Boolean(error) || loading || data.legacy_blocked || current?.source_fingerprint === null
    || current?.reconciliation_required || current?.status === "CONFLICT" || current?.status === "UNKNOWN" || current?.coherence.state !== "COHERENT"
    || current?.accepted_rows_coherent === false
    || current?.captured_plan_fingerprint !== null && current?.captured_plan_fingerprint !== current?.plan_fingerprint;
  const amount = (value: string | undefined) => value === undefined || !data ? "Pendiente de lectura" : formatRequestCurrency(Number(value), data.currency);
  return (
    <section aria-label="Devolución global" aria-busy={loading || editorPending} className="space-y-3 rounded-md border p-4 text-sm">
      <h3 className="font-semibold">Devolución general del anticipo</h3>
      <p>Una operación bancaria se registra una sola vez, aunque tenga varias constancias o distribuciones POA.</p>
      {loading ? <span className="sr-only" role="status">Consultando devolución global…</span> : null}
      {!canRefresh ? <p>La lectura global estará disponible cuando cargue el informe.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {editableOperations ? <p className="text-muted-foreground">Totales guardados. Los cambios de las operaciones se aplican al guardar la devolución.</p> : null}
      <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt>Total requerido por el servidor</dt><dd>{loading ? <Skeleton className="mt-1 h-5 w-24" /> : amount(data?.required)}</dd></div>
        <div><dt>Total registrado</dt><dd>{loading ? <Skeleton className="mt-1 h-5 w-24" /> : amount(current?.registered)}</dd></div>
        <div><dt>Total pendiente</dt><dd>{loading ? <Skeleton className="mt-1 h-5 w-24" /> : amount(current?.pending)}</dd></div>
      </dl>
      {data?.legacy_blocked ? <p role="alert">GLOBAL_REFUND_LEGACY_REVIEW_REQUIRED: Hay {data.legacy_count} registro(s) anterior(es) que requieren conciliación explícita. Se conservan en solo lectura; no se crean nuevas operaciones ni se convierten automáticamente.</p> : null}
      {current?.coherence.state === "DIFF" ? <p role="alert">Hay diferencias entre las filas del informe y sus comprobantes. Revisa los cambios y corrige la fuente antes de continuar. No se sincronizan importes automáticamente.</p> : null}
      {current && (!current.accepted_rows_coherent || current.coherence.state === "UNKNOWN") && current.coherence.state !== "DIFF" ? <p role="alert">Coherencia de la fuente pendiente de revisión. Estos importes no confirman que el informe esté listo.</p> : null}
      {current?.status === "CONFLICT" ? <p role="alert">Las operaciones guardadas entran en conflicto con la fuente vigente. Revisa los cambios; no se descartan ni se reducen automáticamente.</p> : null}
      {current?.blockers.includes("GLOBAL_REFUND_PLAN_CHANGED") ? <p role="alert">Cambió la distribución de la fuente. Se requiere revisar los cambios y conciliar explícitamente antes de continuar.</p> : null}
      {current ? <p>{current.can_generate_report && current.can_finalize && current.accepted_rows_coherent && current.coherence.state === "COHERENT"
        ? "El servidor informa que los datos y vínculos de devolución permiten generar el informe."
        : "La devolución todavía no está habilitada para generar el informe."}</p> : null}
      {!editableOperations && current && current.movements.length > 0 ? <p className="font-medium">Operaciones guardadas (solo lectura)</p> : null}
      {!editableOperations && current?.movements.map((movement, index) => (
        <details key={movement.id} className="rounded-md border p-3">
          <summary>Operación {index + 1}: {amount(movement.actual_amount)}</summary>
          <p>Justificación: {movement.justification}</p>
          <p>{movement.document_ids.length} constancia(s) vinculada(s). Validación de datos y vínculos; no verificación bancaria.</p>
           <p>Referencia bancaria: {movement.operation_reference ?? "Sin referencia"}</p>
           {movement.splits.map(split => {
             const index = data!.sources.findIndex(source => source.source_allocation_id === split.source_allocation_id);
             return <p key={split.source_allocation_id}>{index >= 0 ? refundSourceLabel(data!.sources[index], index) : "Fuente original pendiente de lectura"}: {amount(split.amount)} (valoración PEN {split.amount_pen})</p>;
           })}
        </details>
      ))}
      {!loading && !error && hasKnownNoRefund(current) ? <p>No requiere devolución</p> : null}
      {editorPending ? <div className="space-y-2" aria-label="Revisando datos de devolución"><Skeleton className="h-8 w-full" /><Skeleton className="h-16 w-full" /></div> : null}
      {editor ? <div id="global-refund-legacy" tabIndex={-1} hidden={loading || Boolean(error) || editorPending || editorError || hasKnownNoRefund(current)}><GlobalRefundEditor key={editor.context} {...editor} onBusyChange={setEditorBusy} /></div> : null}
      {needsReadRecovery ? <Button id="global-refund-refresh" type="button" variant="outline" disabled={loading || editorBusy || !canRefresh} onClick={() => void onRefresh()}>Consultar estado de devolución</Button> : null}
    </section>
  );
}
