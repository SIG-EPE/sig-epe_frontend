"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasKnownNoRefund, refundOverRegisteredCents } from "@/lib/global-refund";
import { formatRequestCurrency, REFUND_LEGACY_REVIEW_MESSAGE } from "@/lib/requests";
import type { GlobalRefundRead } from "@/types/global-refund";
import { refundDecimal, refundSourceLabel } from "@/lib/global-refund-draft";
import { NO_REFUND_OWED_MESSAGE } from "@/lib/rendition-guided-preparation";
import { isRefundNotOwed } from "@/lib/settlement-preparation-vm";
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
  const headingId = useId();
  const current = data && !data.legacy_blocked ? data : null;
  const editableOperations = Boolean(editor?.canWrite && current && !(editor.legacyCoverage?.some(line => line.line_return) && !current.refund_id));
  const needsReadRecovery = !data || Boolean(error) || loading || data.legacy_blocked || current?.source_fingerprint === null
    || current?.reconciliation_required || current?.status === "CONFLICT" || current?.status === "UNKNOWN" || current?.coherence.state !== "COHERENT"
    || current?.accepted_rows_coherent === false
    || current?.captured_plan_fingerprint !== null && current?.captured_plan_fingerprint !== current?.plan_fingerprint;
  // EXACT o EXCESS: solo se dice que no hay dinero por devolver; el editor sigue montado y oculto.
  const notOwed = !loading && !error && isRefundNotOwed(current);
  // Sin devolución guardada y con el informe incoherente, los totales son provisionales: no se ofrece distribuirlos.
  const provisional = Boolean(current) && !notOwed && !loading && !error && !current!.refund_id && current!.movements.length === 0
    && !editor?.legacyCoverage?.some(line => line.line_return)
    && (!current!.accepted_rows_coherent || current!.coherence.state !== "COHERENT");
  const amount = (value: string | undefined) => value === undefined || !data ? "Pendiente de lectura" : formatRequestCurrency(Number(value), data.currency);
  // Receipts added or changed after saving only move the required amount. The saved bank
  // amounts stay as registered: the difference is still to register or, when over, left to GIOF.
  const over = notOwed ? null : refundOverRegisteredCents(current);
  const planChanged = Boolean(current?.refund_id && current.movements.length > 0 && current.blockers.includes("GLOBAL_REFUND_PLAN_CHANGED"));
  const planChangeMessage = !current || notOwed ? null
    : over !== null ? `Registraste ${amount(current.registered)} y ahora corresponde devolver ${amount(current.required)}. La diferencia de ${amount(refundDecimal(over))} la resuelve GIOF: comunícate con GIOF antes de enviar la rendición.`
    : planChanged ? `Agregaste o cambiaste comprobantes: ahora corresponde devolver ${amount(current.required)}. Ya registraste ${amount(current.registered)}; ${current.pending === "0.00" ? "no falta registrar nada" : `falta registrar ${amount(current.pending)}`}.`
    : null;
  return (
    <section aria-labelledby={headingId} aria-busy={loading || editorPending} className="space-y-3 rounded-md border p-4 text-sm">
      <h3 id={headingId} className="font-semibold">Devolución general del anticipo</h3>
      {notOwed ? <p>{NO_REFUND_OWED_MESSAGE}</p> : <p>Una operación bancaria se registra una sola vez, aunque tenga varias constancias o distribuciones POA.</p>}
      {loading ? <span className="sr-only" role="status">Consultando devolución global…</span> : null}
      {!canRefresh ? <p>La lectura global estará disponible cuando cargue el informe.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {editableOperations && !notOwed ? <p className="text-muted-foreground">Totales guardados. Los cambios de las operaciones se aplican al guardar la devolución.</p> : null}
      {notOwed ? null : <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt>Total por devolver</dt><dd>{loading ? <Skeleton className="mt-1 h-5 w-24" /> : amount(data?.required)}</dd></div>
        <div><dt>Total registrado</dt><dd>{loading ? <Skeleton className="mt-1 h-5 w-24" /> : amount(current?.registered)}</dd></div>
        {!loading && over !== null ? <div><dt>Registrado de más</dt><dd>{amount(refundDecimal(over))}</dd></div>
          : <div><dt>Total pendiente</dt><dd>{loading ? <Skeleton className="mt-1 h-5 w-24" /> : amount(current?.pending)}</dd></div>}
      </dl>}
      {provisional ? <p className="text-muted-foreground">Monto provisional: se calcula solo con los comprobantes agregados al informe. Agrega los comprobantes de cada línea POA o márcala «Sin gasto en esta POA» antes de registrar la devolución.</p> : null}
      {data?.legacy_blocked ? <p role="alert">{REFUND_LEGACY_REVIEW_MESSAGE}</p> : null}
      {current?.coherence.state === "DIFF" && !notOwed ? <p role="alert">Hay diferencias entre las filas del informe y sus comprobantes. Revisa los cambios y corrige la fuente antes de continuar. No se sincronizan importes automáticamente.</p> : null}
      {current && !notOwed && (!current.accepted_rows_coherent || current.coherence.state === "UNKNOWN") && current.coherence.state !== "DIFF" ? <p role="alert">Falta confirmar que las filas del informe coinciden con sus comprobantes. Hasta entonces, estos montos son provisionales.</p> : null}
      {current?.status === "CONFLICT" ? <p role="alert">Las operaciones guardadas entran en conflicto con la fuente vigente. Revisa los cambios; no se descartan ni se reducen automáticamente.</p> : null}
      {planChangeMessage && !loading ? <p role="status">{planChangeMessage}</p> : null}
      {current?.blockers.includes("GLOBAL_REFUND_PLAN_CHANGED") && !notOwed && !planChangeMessage ? <p role="alert">Cambió la distribución de la fuente. Revisa los importes en «Distribuir devolución» y guarda la devolución para actualizarla.</p> : null}
      {current && !notOwed ? <p>{current.can_generate_report && current.can_finalize && current.accepted_rows_coherent && current.coherence.state === "COHERENT"
        ? "Ya puedes generar el informe."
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
             return <p key={split.source_allocation_id}>{index >= 0 ? refundSourceLabel(data!.sources[index], index) : "Fuente original pendiente de lectura"}: {amount(split.amount)}{data!.currency === "USD" ? ` (equivale a ${formatRequestCurrency(Number(split.amount_pen), "PEN")})` : ""}</p>;
           })}
        </details>
      ))}
      {editorPending ? <div className="space-y-2" aria-label="Revisando datos de devolución"><Skeleton className="h-8 w-full" /><Skeleton className="h-16 w-full" /></div> : null}
      {editor ? <div id="global-refund-legacy" tabIndex={-1} hidden={loading || Boolean(error) || editorPending || editorError || hasKnownNoRefund(current) || notOwed || provisional}><GlobalRefundEditor key={editor.context} {...editor} onBusyChange={setEditorBusy} /></div> : null}
      {needsReadRecovery && !notOwed ? <Button id="global-refund-refresh" type="button" variant="outline" disabled={loading || editorBusy || !canRefresh} onClick={() => void onRefresh()}>Consultar estado de devolución</Button> : null}
    </section>
  );
}
