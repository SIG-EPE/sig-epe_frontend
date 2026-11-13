"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "@/lib/api-client";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { canonicalRefundDraft, eligibleRefundProof, refundCents, refundDecimal, refundSourceLabel } from "@/lib/global-refund-draft";
import { LEGACY_SNAPSHOT_BLOCKER, legacyRefundDetails, legacyRefundSplits, legacyRefundPreparationError } from "@/lib/global-refund-legacy";
import { getRequestDocumentBusinessDisplayName } from "@/lib/requests";
import type { GlobalRefundLegacyConversion, GlobalRefundLegacyRead, GlobalRefundMovementInput, GlobalRefundRead, PatchGlobalRefundInput } from "@/types/global-refund";
import type { GlobalRefundEditorProps } from "./global-refund-editor";

interface Preparation {
  baseline: GlobalRefundLegacyRead;
  snapshot: string;
  rows: GlobalRefundMovementInput[];
  conversion: GlobalRefundLegacyConversion;
}

/** Snapshot capturado solo por revisión explícita; GET nunca adopta registros. */
export function GlobalRefundLegacyReconciliation({ context, data, canWrite, unavailable, documents, requestId, onRefresh, onReadAfterSave, onBusyChange, onDirtyChange }: GlobalRefundEditorProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Preparation | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hold, setHold] = useState<"conflict" | "uncertain" | "saved" | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const command = useRef<PatchGlobalRefundInput | null>(null);
  const payloadKey = useRef<{ payload: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const namespace = getQueryCacheAuthNamespace();
  const latest = useRef({ context, canWrite, namespace, epoch: 0 });
  if (latest.current.context !== context || latest.current.canWrite !== canWrite || latest.current.namespace !== namespace)
    latest.current = { context, canWrite, namespace, epoch: latest.current.epoch + 1 };
  const epoch = latest.current.epoch;
  const active = () => mounted.current && latest.current.context === context && latest.current.canWrite
    && latest.current.epoch === epoch && namespace === getQueryCacheAuthNamespace() && latest.current.namespace === namespace;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => { if (!canWrite) { setDraft(null); setOpen(false); setConfirmOpen(false); setBusy(false); inFlight.current = false; command.current = null; payloadKey.current = null; } }, [canWrite]);
  const signature = (value: GlobalRefundRead) => JSON.stringify([value.report_revision, value.revision, value.plan_fingerprint,
    value.source_fingerprint, value.legacy_snapshot_fingerprint, documents.map(doc => [doc.id, doc.document_category, doc.document_purpose, doc.scope_type, doc.request_allocation_id, doc.deleted_at, doc.upload_status])]);
  const changed = Boolean(draft && data && draft.snapshot !== signature(data));
  const blocked = !canWrite || unavailable || !data?.legacy_blocked || changed || busy || hold !== null;
  const visible = data?.legacy_blocked ? data : !unavailable ? draft?.baseline : null;
  const records = visible ? legacyRefundDetails(visible) ?? [] : [];
  const draftRecords = draft ? legacyRefundDetails(draft.baseline) ?? [] : [];
  useEffect(() => { onDirtyChange?.(draft !== null); }, [draft, onDirtyChange]);
  useEffect(() => { if (changed) { setConfirmed(false); setConfirmOpen(false); } }, [changed]);
  const error = draft ? legacyRefundPreparationError(draft.baseline, [], draft.rows, draft.conversion, documents, requestId) : null;

  async function review(reset = false) {
    if (inFlight.current || !active() || reset && (hold === "uncertain" || hold === "saved")) return;
    inFlight.current = true; setBusy(true);
    try {
      const fresh = await onRefresh().catch(() => null);
      if (!active()) return;
      if (!fresh) { setMessage("No pudimos consultar el estado. Consulta el estado antes de volver a activar."); return; }
      setReviewed(true);
      if (!fresh.legacy_blocked) { setOpen(false); return; }
      if (reset && data && signature(fresh) !== signature(data)) {
        setConfirmed(false); setMessage("Cambió nuevamente el estado vigente. Revisa las diferencias antes de reiniciar la revisión."); return;
      }
      if (!draft || reset) {
        if (!legacyRefundDetails(fresh)) { setMessage(LEGACY_SNAPSHOT_BLOCKER); return; }
        setDraft({ baseline: fresh, snapshot: signature(fresh), rows: draft?.rows ?? [],
          conversion: { justification: draft?.conversion.justification ?? "", groups: draft?.conversion.groups ?? [], expected_snapshot_fingerprint: fresh.legacy_snapshot_fingerprint! } });
        command.current = null; setHold(null); setConfirmed(false); setConfirmOpen(false); setMessage(null); setOpen(true);
      }
    } finally { if (active()) { inFlight.current = false; setBusy(false); } }
  }
  async function activate() {
    if (!active() || inFlight.current || blocked || !draft || error || !confirmed || !confirmOpen || command.current) return;
    inFlight.current = true; setBusy(true); setConfirmOpen(false); setReviewed(false);
    const payload: Omit<PatchGlobalRefundInput, "idempotency_key"> = {
      expected_report_revision: draft.baseline.report_revision, expected_refund_revision: draft.baseline.revision,
      reconcile_plan_fingerprint: draft.baseline.plan_fingerprint,
      movements: canonicalRefundDraft(draft.rows), remove_movement_ids: [],
      legacy_conversion: { ...draft.conversion, groups: draft.conversion.groups.map(group => ({ ...group, legacy_record_ids: [...group.legacy_record_ids].sort() })).sort((a, b) => a.movement_id.localeCompare(b.movement_id)) },
    };
    const serialized = JSON.stringify(payload);
    if (payloadKey.current?.payload !== serialized) payloadKey.current = { payload: serialized, key: crypto.randomUUID() };
    const body: PatchGlobalRefundInput = { ...payload, idempotency_key: payloadKey.current.key };
    command.current = body;
    try {
      await api.patch<unknown>(`/requests/${requestId}/rendition-report/refunds`, body);
      if (!active()) return;
      setHold("saved"); setMessage("Registro confirmado. Consulta el estado antes de volver a activar.");
      // Una lectura causal tras el recibo; un fallo nunca vuelve al PATCH.
      const fresh = await (onReadAfterSave ?? onRefresh)().catch(() => null);
      if (!active()) return;
      if (fresh && !fresh.legacy_blocked) setOpen(false);
    } catch (error: unknown) {
      if (!active()) return;
      if (error instanceof ApiRequestError && [400, 401, 403, 404, 409, 503].includes(error.status)) {
        setHold("conflict"); setMessage(error.status === 403 ? "No tienes permiso vigente. Consulta el estado antes de continuar." : "Conflicto de revisión o vínculos: revisa los cambios antes de continuar; se conserva el borrador sin repetir el PATCH.");
      } else { setHold("uncertain"); setMessage("Resultado sin confirmar. Consulta el estado antes de volver a activar. Conservamos el comando; solo se permite consultar."); }
    } finally { if (active()) { inFlight.current = false; setBusy(false); } }
  }

  function edit(rows: GlobalRefundMovementInput[], conversion = draft?.conversion) {
    if (blocked || !draft || !conversion) return;
    setConfirmed(false); setConfirmOpen(false);
    setDraft({ ...draft, rows, conversion });
  }
  function update(id: string, patch: Partial<GlobalRefundMovementInput>) {
    if (draft) edit(draft.rows.map(row => row.id === id ? { ...row, ...patch } : row));
  }
  function assign(movementId: string, legacyId: string, selected: boolean) {
    if (!draft) return;
    const groups = draft.conversion.groups.filter(group => group.movement_id !== movementId);
    const previous = draft.conversion.groups.find(group => group.movement_id === movementId)?.legacy_record_ids ?? [];
    const ids = selected ? [...previous, legacyId] : previous.filter(id => id !== legacyId);
    const selectedRecords = draftRecords.filter(record => ids.includes(record.id));
    const rows = draft.rows.map(row => {
      if (row.id !== movementId) return row;
      const extra = row.document_ids.filter(id => !draftRecords.some(record => record.document_id === id));
      return { ...row, document_ids: [...new Set([...extra, ...selectedRecords.map(record => record.document_id!)])], splits: legacyRefundSplits(draft.baseline, ids) };
    });
    edit(rows, { ...draft.conversion, groups: ids.length ? [...groups, { movement_id: movementId, legacy_record_ids: ids }] : groups });
  }

  return <section aria-label="Conciliación de registros anteriores" className="space-y-3 rounded-md border p-4 text-sm">
    <h4 className="font-semibold">Registros anteriores: solo lectura</h4>
    <p>Se conservan sus importes, justificaciones y vínculos. La activación global conservaría estos registros como históricos y bloquearía su escritura por línea; no los borra, mueve ni cuenta dos veces.</p>
    <ul className="space-y-2">{records.map((record, index) => <li key={record.id} className="rounded-md border p-2">
      <p>Registro {index + 1} · {visible?.sources.find(source => source.source_allocation_id === record.source_allocation_id)?.line_code || "Fuente original"}</p>
      <p>Importe anterior: {record.amount} {visible?.currency} · {record.justification}</p>
      <p>Constancia: {documents.find(doc => doc.id === record.document_id) ? getRequestDocumentBusinessDisplayName(documents.find(doc => doc.id === record.document_id)!) : "Pendiente de lectura"}</p>
    </li>)}</ul>
    {!records.length ? <p role="alert">Falta el detalle de los registros anteriores. Actualiza el informe antes de preparar grupos.</p> : null}
    {!records.length ? <p role="alert">{LEGACY_SNAPSHOT_BLOCKER}</p> : null}
    {!canWrite ? <p>Solo lectura: la solicitud y el informe deben ser editables y el actor debe tener permiso vigente.</p> : null}
    {message && !open ? <p role="status">{message}</p> : null}
    {canWrite ? <Button type="button" variant="outline" disabled={busy || unavailable || !data?.legacy_blocked || !records.length} onClick={() => { if (draft) setOpen(true); else void review(); }}>Preparar conciliación explícita</Button> : null}
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader>
      <DialogTitle>Conciliar operaciones bancarias existentes</DialogTitle>
      <DialogDescription>Declara solo transferencias realmente realizadas. El número y el importe no se deducen de las líneas ni de sus archivos. No se envía ninguna escritura al preparar o revisar este borrador.</DialogDescription>
    </DialogHeader>
      {message ? <p role="status">{message}</p> : null}
      {!data && unavailable && !busy ? <p role="alert">La lectura autorizada no está disponible; el borrador permanece bloqueado hasta consultar el estado.</p> : null}
      {draft && (data || busy) ? <div className="space-y-4">
        {changed ? <p role="alert">Cambió la lectura del informe, la fuente o los documentos. Conservamos la preparación; revisa las diferencias y reinicia explícitamente la revisión.</p> : null}
        {(changed || hold === "conflict") && data?.legacy_blocked ? <div aria-label="Diferencias de revisión"><p>Revisión capturada frente al estado vigente (no reemplaza importes bancarios):</p>{data.legacy_references.map((record, index) => {
          const before = draftRecords.find(row => row.id === record.id);
          return <p key={record.id}>Registro {index + 1}: {before?.amount} → {record.amount}; {before?.justification} → {record.justification}{before?.document_id !== record.document_id ? "; cambió la constancia" : ""}{before?.source_allocation_id !== record.source_allocation_id || before?.origin_execution_id !== record.origin_execution_id ? "; cambió la fuente original" : ""}</p>;
        })}</div> : null}
        <label>Motivo de conciliación<Textarea aria-label="Motivo de conciliación" disabled={blocked} maxLength={1000} value={draft.conversion.justification} onChange={event => edit(draft.rows, { ...draft.conversion, justification: event.target.value })} /></label>
        <p>Requerido vigente: {draft.baseline.currency} {draft.baseline.required}. Total bancario declarado (sin guardar): {refundDecimal(draft.rows.reduce((total, row) => total + (refundCents(row.actual_amount) ?? BigInt(0)), BigInt(0)))}.</p>
        {(data || busy ? draft.rows : []).map((row, index) => <fieldset key={row.id} disabled={blocked} className="space-y-3 rounded-md border p-3">
          <legend>Movimiento real {index + 1}</legend>
          <label>Importe bancario real<Input aria-label={`Importe real ${index + 1}`} inputMode="decimal" value={row.actual_amount} onChange={event => update(row.id, { actual_amount: event.target.value })} /></label>
          <label>Referencia bancaria (opcional)<Input aria-label={`Referencia real ${index + 1}`} maxLength={200} value={row.operation_reference ?? ""} onChange={event => update(row.id, { operation_reference: event.target.value || undefined })} /></label>
          <label>Justificación<Textarea aria-label={`Justificación real ${index + 1}`} maxLength={1000} value={row.justification} onChange={event => update(row.id, { justification: event.target.value })} /></label>
          <p>Registros que corresponden a esta transferencia (selección explícita):</p>
          {draftRecords.map((record, recordIndex) => {
            const selected = draft.conversion.groups.some(group => group.movement_id === row.id && group.legacy_record_ids.includes(record.id));
            const elsewhere = draft.conversion.groups.some(group => group.movement_id !== row.id && group.legacy_record_ids.includes(record.id));
            const proofElsewhere = draft.rows.some(other => other.id !== row.id && other.document_ids.includes(record.document_id!));
            const proofLimit = row.document_ids.length >= 5 && !row.document_ids.includes(record.document_id!);
            return <label key={record.id} className="flex items-center gap-2"><Checkbox aria-label={`Registro ${record.id} movimiento ${index + 1}`} checked={selected} disabled={blocked || elsewhere || !selected && (proofElsewhere || proofLimit)} onCheckedChange={checked => assign(row.id, record.id, checked === true)} />Registro {recordIndex + 1} · importe anterior {record.amount}</label>;
          })}
          <p>{row.document_ids.length}/5 constancias. Las constancias de los registros seleccionados se conservan como evidencia; no suman dinero.</p>
          <ul>{row.document_ids.map(id => <li key={id}>{documents.find(doc => doc.id === id) ? getRequestDocumentBusinessDisplayName(documents.find(doc => doc.id === id)!) : "Constancia pendiente de lectura"}</li>)}</ul>
          {documents.filter(doc => eligibleRefundProof(doc, requestId, row.id, draft.baseline)).map(doc => {
            const selected = row.document_ids.includes(doc.id);
            const elsewhere = draft.rows.some(other => other.id !== row.id && other.document_ids.includes(doc.id));
            return <label key={doc.id} className="flex items-center gap-2"><Checkbox aria-label={`Constancia adicional ${doc.id} movimiento ${index + 1}`} checked={selected} disabled={blocked || !selected && (elsewhere || row.document_ids.length >= 5)} onCheckedChange={checked => update(row.id, { document_ids: checked === true ? [...row.document_ids, doc.id] : row.document_ids.filter(id => id !== doc.id) })} />{getRequestDocumentBusinessDisplayName(doc)}</label>;
          })}
          <p>Distribución entre fuentes originales: topes TOTAL del servidor, no las líneas legacy.</p>
          {draft.baseline.sources.map((source, sourceIndex) => <label key={source.source_allocation_id} className="block">{refundSourceLabel(source, sourceIndex)} · tope {source.required_return_amount}
            <Input aria-label={`Fuente ${source.line_code || sourceIndex + 1} movimiento ${index + 1}`} inputMode="decimal" disabled={blocked || refundCents(source.required_return_amount) === BigInt(0)} value={row.splits.find(split => split.source_allocation_id === source.source_allocation_id)?.amount ?? ""} onChange={event => {
              const retained = row.splits.filter(split => split.source_allocation_id !== source.source_allocation_id);
              update(row.id, { splits: event.target.value === "" || refundCents(event.target.value) === BigInt(0) ? retained : [...retained, { source_allocation_id: source.source_allocation_id, origin_execution_id: source.origin_execution_id, amount: event.target.value }] });
            }} />
          </label>)}
          <Button type="button" variant="outline" disabled={blocked} onClick={() => update(row.id, { splits: legacyRefundSplits(draft.baseline, draft.conversion.groups.find(group => group.movement_id === row.id)?.legacy_record_ids ?? []) })}>Proponer distribución movimiento {index + 1}</Button>
          <Button type="button" variant="outline" disabled={blocked} onClick={() => edit(draft.rows.filter(other => other.id !== row.id), { ...draft.conversion, groups: draft.conversion.groups.filter(group => group.movement_id !== row.id) })}>Quitar movimiento {index + 1} del borrador</Button>
        </fieldset>)}
        <Button type="button" variant="outline" disabled={blocked || draft.rows.length >= 50} onClick={() => edit([...draft.rows, { id: crypto.randomUUID(), actual_amount: "", justification: "", document_ids: [], splits: [] }])}>Agregar movimiento real</Button>
        {error ? <p role="alert">{error}</p> : null}
        <label className="flex items-center gap-2"><Checkbox aria-label="Confirmo los movimientos reales y sus grupos" checked={confirmed} disabled={blocked || Boolean(error)} onCheckedChange={checked => setConfirmed(checked === true)} />He revisado los importes bancarios reales, sus grupos y los topes; no estoy sumando archivos ni suponiendo una transferencia por línea.</label>
        {confirmed && !error ? <div aria-label="Resumen de conciliación revisada"><p>Resumen local revisado. No se ha activado G2.</p>{draft.conversion.groups.map(group => <p key={group.movement_id}>Movimiento {draft.rows.findIndex(row => row.id === group.movement_id) + 1}: {draft.rows.find(row => row.id === group.movement_id)?.actual_amount} · registros {group.legacy_record_ids.map(id => draftRecords.findIndex(record => record.id === id) + 1).join(", ")}</p>)}</div> : null}
      </div> : null}
      <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cerrar preparación</Button><Button type="button" variant="outline" disabled={busy || command.current !== null} onClick={() => { setDraft(null); setConfirmed(false); setOpen(false); }}>Descartar preparación</Button><Button type="button" disabled={blocked || Boolean(error) || !confirmed} onClick={() => setConfirmOpen(true)}>Activar devolución global</Button></DialogFooter>
      <Button type="button" variant="outline" disabled={busy} onClick={() => void review()}>Consultar estado antes de activar</Button>
      <Button type="button" variant="outline" disabled={busy || unavailable || !data?.legacy_blocked || hold === "uncertain" || hold === "saved" || hold === "conflict" && !reviewed} onClick={() => void review(true)}>Reiniciar revisión con estado vigente</Button>
      <Dialog open={confirmOpen && !blocked && !error && confirmed} onOpenChange={setConfirmOpen}><DialogContent><DialogHeader><DialogTitle>Activar devolución global: confirmar registros</DialogTitle><DialogDescription>Se registran transferencias ya realizadas. No se realiza ni revierte un pago bancario. Los registros anteriores se conservan como históricos de solo lectura.</DialogDescription></DialogHeader>
        {draft?.rows.map((row, index) => <div key={row.id}><p>Movimiento {index + 1}: {row.actual_amount} {draft.baseline.currency}; referencia {row.operation_reference ?? "Sin referencia"}; {row.justification}</p><p>Registros anteriores: {draft.conversion.groups.find(group => group.movement_id === row.id)?.legacy_record_ids.map(id => draftRecords.findIndex(record => record.id === id) + 1).join(", ")}</p>{row.document_ids.map(id => <p key={id}>{documents.find(doc => doc.id === id) ? getRequestDocumentBusinessDisplayName(documents.find(doc => doc.id === id)!) : "Constancia pendiente de lectura"}</p>)}{row.splits.map(split => <p key={split.source_allocation_id}>{draft.baseline.sources.find(source => source.source_allocation_id === split.source_allocation_id)?.line_code || "Fuente original"}: {split.amount}</p>)}</div>)}
        <DialogFooter><Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>Volver a revisar</Button><Button type="button" disabled={blocked || Boolean(error) || !confirmed} onClick={() => void activate()}>Confirmar activación</Button></DialogFooter>
      </DialogContent></Dialog>
    </DialogContent></Dialog>
  </section>;
}
