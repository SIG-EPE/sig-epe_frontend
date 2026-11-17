"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { confirmRefundRetirement, previewRefundRetirement, RETIREMENT_UNAVAILABLE_MESSAGE, type RetirementIO, type RetirementPreview, type RetirementProgress, type RetirementSession } from "@/lib/global-refund-retirement";
import { canWriteRefundEvidence } from "@/lib/global-refund-draft";
import { formatRequestCurrency, getApiErrorMessage } from "@/lib/requests";
import { ApiRequestError } from "@/lib/api-client";

function rejectedStaleRetirement(progress: RetirementProgress | null): boolean {
  const error = progress?.error;
  return progress?.phase === "BLOCKED" && !progress.receiptKnown && progress.deletedDocumentIds.length === 0
    && error instanceof ApiRequestError && error.status === 409
    && (error.body.code === "GLOBAL_REFUND_REVISION_STALE"
      || (error.body.code === "CONFLICT" || error.body.code === undefined) && error.body.message === "GLOBAL_REFUND_REVISION_STALE");
}

const staleMessage = "Los datos cambiaron. Actualiza la confirmación antes de retirar las constancias.";

interface RefundProofRetirementDialogProps {
  open: boolean;
  io: RetirementIO;
  onClose(): void;
  onProgress(progress: RetirementProgress): void;
}

/** Mantiene la sesión local incluso al cerrar: un cierre no revierte commits. */
export function RefundProofRetirementDialog({ open, io, onClose, onProgress }: RefundProofRetirementDialogProps) {
  const [preview, setPreview] = useState<RetirementPreview | null>(null);
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<RetirementProgress | null>(null);
  const session = useRef<RetirementSession | null>(null);
  const latest = useRef(io); latest.current = io;
  const alive = useRef(true);
  const contextKey = JSON.stringify(io.currentContext());
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    setAck(false);
    if (!open || session.current) return;
    const controller = new AbortController();
    setBusy(true); setError(null); setPreview(null); setReason("");
    void previewRefundRetirement(latest.current, controller.signal).then(value => {
      if (!controller.signal.aborted) setPreview(value);
    }).catch(cause => { if (!controller.signal.aborted) setError(getApiErrorMessage(cause)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [open, contextKey]);
  async function execute(action?: Parameters<RetirementSession["resume"]>[0]) {
    if (busy || !preview || JSON.stringify(preview.context) !== contextKey) return;
    if (!session.current && preview.movements.length && (!ack || !reason.trim())) return;
    setBusy(true); setError(null);
    try {
      if (!session.current) session.current = confirmRefundRetirement(latest.current, preview, {
        confirmed: true, reason: reason.trim(), confirmed_not_bank_transfer: ack,
        documentIds: preview.documents.map(d => d.id), movementIds: preview.movements.map(m => m.id),
      });
      const signal = new AbortController().signal;
      const result = action ? await session.current.resume(action, signal) : await session.current.run(signal);
      if (!alive.current) return;
      setProgress(result); onProgress(result);
      if (result.phase === "EXPENSE_UNSAVED") onClose();
      else setError(rejectedStaleRetirement(result) ? staleMessage : result.error ? getApiErrorMessage(result.error) : "Falta verificar el resultado del retiro. No se repetirá automáticamente.");
    } catch (cause) { if (alive.current) setError(getApiErrorMessage(cause)); }
    finally { if (alive.current) setBusy(false); }
  }
  async function refreshConfirmation() {
    if (busy || !rejectedStaleRetirement(progress)) return;
    setBusy(true); setError(null);
    try {
      // Solo lecturas: la sesión rechazada se descarta cuando existe otra vista válida.
      const value = await previewRefundRetirement(latest.current, new AbortController().signal);
      if (!alive.current) return;
      session.current = null;
      setPreview(value); setProgress(null); setReason(""); setAck(false);
    } catch (cause) { if (alive.current) setError(getApiErrorMessage(cause)); }
    finally { if (alive.current) setBusy(false); }
  }
  const linked = Boolean(preview?.movements.length);
  // A linked return is retired with a write the server may not accept yet: explain it before asking for consent.
  const writeUnavailable = linked && !session.current && !(preview?.snapshot.refund.refund_id && canWriteRefundEvidence(preview.snapshot.refund));
  const money = (amount: string) => formatRequestCurrency(Number(amount), preview?.snapshot.refund.currency ?? null);
  const staleRejected = rejectedStaleRetirement(progress);
  return <Dialog open={open} onOpenChange={value => { if (!value && !busy) onClose(); }}>
    <DialogContent className="max-w-xl" closeDisabled={busy}>
      <DialogHeader><DialogTitle className="pr-12">Retirar constancias</DialogTitle>
        <DialogDescription>{linked
          ? "Se retirarán las constancias seleccionadas y su registro de devolución. El historial se conserva y el gasto seguirá sin guardar."
          : "Se retirarán las constancias seleccionadas. El historial se conserva y el gasto seguirá sin guardar."}</DialogDescription></DialogHeader>
      {busy && <p role="status">Leyendo y verificando el retiro...</p>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {preview && <div className="max-h-[60vh] space-y-4 overflow-y-auto text-sm text-foreground">
        <p className="font-medium">Constancias seleccionadas:</p>
        <ul className="list-disc space-y-1 pl-5">{preview.documents.map(d => {
          const filename = d.original_filename?.trim() || d.safe_filename;
          return <li key={d.id} className="break-words" title={filename}>{filename}</li>;
        })}</ul>
        {preview.movements.map((m, index) => <div key={m.id} className="space-y-1 rounded-md border p-3">
          <p className="font-medium">{progress?.receiptKnown ? "Devolución retirada" : preview.movements.length === 1 ? "Devolución vinculada" : `Devolución ${index + 1}`}: {money(m.actual_amount)}</p>
          <ul className="space-y-1 text-muted-foreground">{m.splits.map(s => {
            const source = preview.snapshot.refund.sources.find(source => source.source_allocation_id === s.source_allocation_id && source.origin_execution_id === s.origin_execution_id);
            const label = [source?.line_code, source?.resource_description].filter(Boolean).join(" — ");
            return <li key={s.source_allocation_id} className="break-words">{label || "Importe distribuido"}: {money(s.amount)}</li>;
          })}</ul></div>)}
        {linked && <>
          <div className="space-y-2">
            <Label htmlFor="retirement-reason">Motivo del retiro *</Label>
            <textarea id="retirement-reason" aria-label="Motivo del retiro" required aria-required="true" maxLength={1000} placeholder="Explica por qué se retira este registro." value={reason} disabled={busy || !!session.current || writeUnavailable} onChange={event => setReason(event.target.value)} className="min-h-20 w-full rounded-md border border-input bg-background p-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50" />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox id="retirement-no-bank-transfer" checked={ack} required aria-required="true" aria-describedby="retirement-bank-help" disabled={busy || !!session.current || writeUnavailable} onCheckedChange={value => setAck(value === true)} />
            <Label htmlFor="retirement-no-bank-transfer" className="leading-5">Confirmo que este registro no corresponde a una transferencia bancaria realizada.</Label>
          </div>
          {preview.movements.length > 1 && <p className="text-muted-foreground">La confirmación se aplica a todas las devoluciones listadas.</p>}
          <p id="retirement-bank-help" className="text-sm text-muted-foreground">Si el dinero sí fue transferido, no continúes con este retiro.</p>
          {writeUnavailable && <p id="retirement-unavailable-help" className="font-medium">{RETIREMENT_UNAVAILABLE_MESSAGE}</p>}
        </>}
      </div>}
      {progress && <p role="status">{staleRejected
        ? `No se retiraron constancias. Pendientes: ${progress.pendingDocumentIds.length}. El gasto sigue sin guardar.`
        : `${progress.receiptKnown && progress.command ? "Registro de devolución retirado. " : ""}Retiro pendiente de verificación. Archivos retirados: ${progress.deletedDocumentIds.length}. Pendientes: ${progress.pendingDocumentIds.length}.${progress.receiptKnown || progress.deletedDocumentIds.length ? " Cerrar no revierte los cambios ya realizados." : ""}`}</p>}
      <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
        {!session.current ? <Button type="button" variant="destructive" aria-describedby={writeUnavailable ? "retirement-unavailable-help" : undefined} disabled={busy || !preview || JSON.stringify(preview.context) !== contextKey || !preview.documents.length || writeUnavailable || linked && (!ack || !reason.trim())} onClick={() => void execute()}>Confirmar retiro</Button>
          : staleRejected ? <Button type="button" disabled={busy} onClick={() => void refreshConfirmation()}>Actualizar confirmación</Button> : <>
            <Button type="button" disabled={busy} onClick={() => void execute("VERIFY")}>Verificar de nuevo</Button>
             {progress?.receiptKnown && progress.pendingDocumentIds.length > 0 && progress.current && <Button type="button" disabled={busy} onClick={() => void execute("RETRY_VERIFIED_DELETE")}>Continuar retiro de archivos</Button>}
             {progress?.phase === "UNKNOWN_COMMIT" && !progress.receiptKnown && <Button type="button" disabled={busy || !progress.current} onClick={() => void execute("REPLAY_IDENTICAL")}>Reenviar mismo retiro</Button>}
          </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
