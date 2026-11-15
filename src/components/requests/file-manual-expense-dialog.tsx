"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RequestPoaSelect } from "./request-poa-select";
import { useRequestRenditionReportActions, type useRequestRenditionReport } from "@/hooks/use-requests";
import { ApiRequestError } from "@/lib/api-client";
import { hasUniqueFileRow, isFileManualEligible, isStrictExpenseDay, strictExpenseAmount } from "@/lib/file-manual-expense";
import { getApiErrorMessage, getPlanningLineDisplay, getRequestDocumentBusinessDisplayName } from "@/lib/requests";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { isOwnerOnlyRequestRole } from "@/lib/role-capabilities";
import { useAuthStore } from "@/stores/auth-store";
import { REQUEST_RENDITION_ROW_TYPE, type CreateManualRenditionRowInput, type RequestDocument, type RequestReadRequest, type RequestReceiptReview, type RequestRenditionReport, type RequestRenditionRow } from "@/types/requests";
import { RenditionRowFields, type RenditionRowFormState } from "./rendition-row-fields";
import { reconcileExpenseSave, retirementApi, type RetirementContinuation, type RetirementIO, type RetirementProgress } from "@/lib/global-refund-retirement";
import type { PatchGlobalRefundEvidenceInput } from "@/types/global-refund";
import { RefundProofRetirementDialog } from "./refund-proof-retirement-dialog";

interface FileManualExpenseDialogProps {
  request: RequestReadRequest;
  document: RequestDocument;
  review?: RequestReceiptReview;
  row?: RequestRenditionRow;
  lockedAllocationId?: string;
  reportResource: ReturnType<typeof useRequestRenditionReport>;
  onClose: () => void;
  retirementAllowed?: boolean;
}

export function FileManualExpenseDialog({ request, document, review, row, lockedAllocationId, reportResource, onClose, retirementAllowed = true }: FileManualExpenseDialogProps) {
  const actions = useRequestRenditionReportActions();
  const actor = useAuthStore(state => state.user);
  const session = useAuthStore(() => getQueryCacheAuthNamespace());
  const context = JSON.stringify([session, actor?.id, actor?.role?.code, request.id, request.status, request.giof_work?.assignmentVersion, reportResource.report?.id, document.id]);
  const epoch = useRef({ key: context });
  if (epoch.current.key !== context) epoch.current = { key: context };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const inFlight = useRef(false);
  const writeEpoch = useRef<typeof epoch.current | null>(null);
  const pendingWrite = useRef<CreateManualRenditionRowInput | null>(null);
  const expenseCommitted = useRef<RequestRenditionRow | null>(null);
  const reconciliationIntent = useRef<RetirementContinuation | null>(null);
  const reconciliationCommand = useRef<PatchGlobalRefundEvidenceInput | undefined>(undefined);
  const conflictRowId = useRef<string | null | undefined>(undefined);
  const [conflictRow, setConflictRow] = useState<RequestRenditionRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastApiError, setLastApiError] = useState<ApiRequestError | null>(null);
  const [retirementOpen, setRetirementOpen] = useState(false);
  const [retirementProgress, setRetirementProgress] = useState<RetirementProgress | null>(null);
  const [closeWarning, setCloseWarning] = useState(false);
  const latestContext = useRef({ request, actor, context, retirementAllowed });
  latestContext.current = { request, actor, context, retirementAllowed };
  const retirementIO = useRef<RetirementIO>({ ...retirementApi, currentContext: () => {
    const current = latestContext.current;
    const liveActor = useAuthStore.getState().user;
    return { requestId: current.request.id, actorId: liveActor?.id ?? "", ownerId: current.request.requester_id,
      role: liveActor?.role?.code ?? "", status: current.request.status,
      epoch: JSON.stringify([current.context, getQueryCacheAuthNamespace()]),
      canWrite: mounted.current && current.retirementAllowed && current.request.request_type === "ADVANCE_SETTLEMENT" };
  } }).current;
  const authorizedRetirement = retirementAllowed && request.request_type === "ADVANCE_SETTLEMENT"
    && ["DRAFT", "OBSERVED"].includes(request.status)
    // Solo el dueño retira constancias: el solicitante, o admin y auditor en su propia REXAN.
    && isOwnerOnlyRequestRole(actor?.role?.code) && actor?.id === request.requester_id;
  const serverMessage = lastApiError?.body.message;
  const retirementOutcome = lastApiError?.status === 409 && lastApiError.body.code === "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED"
    && typeof serverMessage === "string" ? (
      ["Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar.", "Quedaría en EXACTO: no necesita constancias de devolución."].includes(serverMessage) ? "EXACT"
        : ["Quedaría en EXCESO: no admite constancias de devolución. Revisa las existentes antes de guardar.", "Quedaría en EXCESO: no admite constancias de devolución."].includes(serverMessage) ? "EXCESS" : null) : null;
  const retirementIncomplete = retirementProgress !== null && retirementProgress.phase !== "EXPENSE_UNSAVED";
  async function close() {
    if (retirementOpen || busy) return;
    if (pendingWrite.current && !expenseCommitted.current) {
      setError("Primero verifica el resultado del guardado; no se repetirá la escritura."); return;
    }
    if (expenseCommitted.current) {
      const operation = epoch.current;
      setBusy(true);
      try {
        await reportResource.refetchOrThrow({ background: true });
        if (mounted.current && operation === epoch.current && session === getQueryCacheAuthNamespace()) onClose();
      } catch { if (mounted.current && operation === epoch.current) setError("El gasto se guardó; falta confirmar la conciliación."); }
      finally { if (mounted.current && operation === epoch.current) setBusy(false); }
      return;
    }
    if (retirementProgress && !closeWarning) { setCloseWarning(true); return; }
    onClose();
  }
  const [reconcileOnly, setReconcileOnly] = useState(false);
  const [existingRow, setExistingRow] = useState(row);
  const allocations = (request.allocations ?? []).filter(item => item.id && (!item.payment_request_id || item.payment_request_id === request.id)
    && item.currency === request.currency && (!document.request_allocation_id || item.id === document.request_allocation_id));
  const makeForm = (value?: RequestRenditionRow): RenditionRowFormState => ({
    request_document_id: document.id,
    request_allocation_id: lockedAllocationId ?? value?.request_allocation_id ?? document.request_allocation_id ?? (allocations.length === 1 ? allocations[0].id! : ""),
    purchase_date: value?.purchase_date?.slice(0, 10) ?? "",
    provider_name: value?.provider_name ?? "", receipt_number: value?.receipt_number ?? "",
    detail: value?.detail ?? "", amount: value ? String(value.amount) : "",
  });
  const [form, setForm] = useState<RenditionRowFormState>(() => makeForm(row));
  const currentReport = reportResource.report;
  const available = isFileManualEligible(document, review) && currentReport?.request_id === request.id
    && !reportResource.error && !reportResource.isLoading && !reportResource.isRefreshing
    && (request.currency === "PEN" || request.currency === "USD") && currentReport.currency === request.currency
    && (currentReport.status === "DRAFT" || currentReport.status === "OBSERVED" || request.status === "OBSERVED");

  function recoverConflict(fresh: RequestRenditionReport | undefined) {
    setConflictRow(null);
    const found = fresh?.rows.find(item => item.id === conflictRowId.current);
    if (!conflictRowId.current || fresh?.request_id !== request.id || !found || found.request_id !== request.id
      || found.request_document_id !== document.id || !hasUniqueFileRow(found, fresh.rows)) {
      throw new Error("No se pudo verificar la fila indicada por el servidor para este archivo. Conservamos tus datos; actualiza el informe para volver a verificar.");
    }
    if (found.row_type !== REQUEST_RENDITION_ROW_TYPE.MANUAL_EXTRA) throw new Error("Este archivo ya está incluido por la vía fiscal. Conservamos tus datos; revisa la fila existente en el informe.");
    setConflictRow(found);
    setError("Este archivo ya tenía un gasto. Conservamos tus datos sin modificar el registro existente. Elige editarlo con estos datos o cancela para revisarlo en el informe.");
  }

  async function save() {
    if (inFlight.current || retirementOpen || retirementIncomplete || (!available && !reconcileOnly)) return;
    if (writeEpoch.current && writeEpoch.current !== epoch.current) {
      setError("Cambió el contexto; vuelve a abrir el gasto para verificarlo."); return;
    }
    const amount = strictExpenseAmount(form.amount);
    if (!reconcileOnly && (!allocations.some(item => item.id === form.request_allocation_id) || !isStrictExpenseDay(form.purchase_date)
      || !form.provider_name.trim() || !form.detail.trim() || amount === null)) {
      setError("Completa línea POA, fecha, proveedor o beneficiario, concepto y monto positivo con hasta dos decimales."); return;
    }
    const operation = epoch.current;
    const active = () => mounted.current && operation === epoch.current && session === getQueryCacheAuthNamespace();
    inFlight.current = true; setBusy(true); setError(null); setLastApiError(null);
    try {
      if (!reconcileOnly && !expenseCommitted.current) {
        const payload = { ...form, request_document_id: document.id, provider_name: form.provider_name.trim(), detail: form.detail.trim(), receipt_number: form.receipt_number.trim() || null, amount: amount! };
        pendingWrite.current = payload;
        writeEpoch.current = operation;
        if (existingRow) await actions.updateRow(request.id, existingRow.id, payload);
        else await actions.createManualRow(request.id, payload);
      }
      if (!active()) return;
      // Un resultado desconocido sólo se reconcilia por lectura; nunca repite POST.
      setReconcileOnly(true);
      const fresh = await reportResource.refetchOrThrow({ background: true });
      if (!active()) return;
      if (conflictRowId.current !== undefined) { recoverConflict(fresh); return; }
      const found = fresh?.rows.find(item => item.request_document_id === document.id);
      if (!found) throw new Error("Todavía no se pudo verificar el gasto. Actualiza el informe antes de continuar.");
      if (!hasUniqueFileRow(found, fresh!.rows)) throw new Error("Hay más de una fila para este archivo. Revisa el informe antes de continuar.");
      if (found.row_type !== REQUEST_RENDITION_ROW_TYPE.MANUAL_EXTRA) throw new Error("Este archivo ya está incluido por la vía fiscal. Revisa la fila existente en el informe.");
      const expected = pendingWrite.current;
      if (expected && (found.request_allocation_id !== expected.request_allocation_id || found.purchase_date.slice(0, 10) !== expected.purchase_date
        || found.provider_name !== expected.provider_name || found.detail !== expected.detail || Number(found.amount) !== expected.amount
        || found.currency !== request.currency)) throw new Error("La lectura todavía no confirma los valores guardados. Actualiza el informe para verificar el gasto.");
      setExistingRow(found);
      if (expected) {
        expenseCommitted.current = found;
        // Mantener el recibo conocido y el borrador durante una conciliación pendiente.
        if (request.request_type === "ADVANCE_SETTLEMENT") {
          const signal = new AbortController().signal;
          const { intent, result } = await reconcileExpenseSave(retirementIO, signal, retirementProgress?.current, reconciliationCommand.current, reconciliationIntent.current);
          if (!active()) return;
          if (intent && !reconciliationIntent.current) reconciliationIntent.current = intent;
          if (result) {
            if (result.command) reconciliationCommand.current = result.command;
            if (result.phase !== "RECONCILED" && result.phase !== "SKIPPED") throw result.error ?? new Error("Conciliación no verificada.");
          }
        }
        if (!active()) return;
        pendingWrite.current = null; setReconcileOnly(false);
        toast.success("Gasto guardado y verificado en el informe"); onClose();
      }
      else setError("Se recuperó el gasto existente. Puedes editarlo sin volver a registrarlo.");
    } catch (cause) {
      if (!active()) return;
      setReconcileOnly(true);
      if (expenseCommitted.current) {
        setLastApiError(null);
        setError("El gasto se guardó; falta confirmar la conciliación.");
        return;
      }
      if (cause instanceof ApiRequestError && cause.status === 409 && cause.body.code === "RENDITION_DOCUMENT_ALREADY_REGISTERED") {
        pendingWrite.current = null;
        conflictRowId.current = "row_id" in cause.body && typeof cause.body.row_id === "string" && cause.body.row_id ? cause.body.row_id : null;
        try {
          const fresh = await reportResource.refetchOrThrow({ background: true });
          if (!active()) return;
          recoverConflict(fresh);
        } catch (readError) { if (active()) setError(getApiErrorMessage(readError)); }
      } else {
        setLastApiError(cause instanceof ApiRequestError ? cause : null);
        if (cause instanceof ApiRequestError && cause.status >= 400 && cause.status < 500) { pendingWrite.current = null; setReconcileOnly(false); }
        setError(getApiErrorMessage(cause));
      }
    } finally { if (active()) { inFlight.current = false; setBusy(false); } }
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-w-3xl" closeDisabled={busy || retirementOpen || Boolean(pendingWrite.current && !expenseCommitted.current)}>
      <DialogHeader><DialogTitle>{existingRow ? "Editar gasto" : "Registrar gasto"}</DialogTitle><DialogDescription>Al guardar, este gasto se incluye en el informe. La moneda corresponde a la solicitud.</DialogDescription></DialogHeader>
      {error && <Alert variant="destructive"><AlertDescription>{retirementOutcome === "EXACT" ? "Quedaría en EXACTO: no necesita constancias de devolución." : retirementOutcome === "EXCESS" ? "Quedaría en EXCESO: no admite constancias de devolución." : error}</AlertDescription></Alert>}
      {authorizedRetirement && (retirementOutcome || retirementIncomplete) && <div className="space-y-2">
        <Button type="button" variant="destructive" disabled={busy} onClick={() => setRetirementOpen(true)}>Retirar constancias</Button>
      </div>}
      {retirementProgress?.phase === "EXPENSE_UNSAVED" && !expenseCommitted.current && <p role="status">Constancias retiradas. El gasto editado sigue sin guardar.</p>}
      {closeWarning && <Alert><AlertDescription>{retirementProgress && (retirementProgress.command && retirementProgress.receiptKnown || retirementProgress.deletedDocumentIds.length > 0)
        ? "El retiro ya realizado no se deshará. " : ""}Al cerrar se descarta el gasto aún no guardado. Pulsa Cancelar otra vez para cerrar.</AlertDescription></Alert>}
      {!available && !busy && <p role="status">El informe debe estar actualizado y tener la misma moneda de la solicitud para guardar.</p>}
      <RenditionRowFields form={form} onChange={value => { setForm(value); setLastApiError(null); setError(null); }} disabled={busy || retirementOpen || retirementIncomplete || !available || reconcileOnly} prefix="file-manual" fileManual currency={request.currency ?? "Pendiente"}
        documentField={<p>{getRequestDocumentBusinessDisplayName(document)}</p>}
        allocationField={lockedAllocationId !== undefined ? <p aria-label="Línea POA del gasto">{(() => {
          const index = allocations.findIndex(item => item.id === form.request_allocation_id);
          const allocation = allocations[index];
          return allocation ? `Línea ${index + 1}: ${getPlanningLineDisplay(allocation.planning_line ?? ("budgetPlanningLine" in allocation ? allocation.budgetPlanningLine : null))}` : "Selecciona una línea POA en la tarjeta del archivo";
        })()}</p> : <RequestPoaSelect allocations={allocations} value={form.request_allocation_id}
          onValueChange={value => { setForm({ ...form, request_allocation_id: value }); setLastApiError(null); setError(null); }} disabled={busy || retirementOpen || retirementIncomplete || !available || reconcileOnly}
          label="Línea POA del gasto" placeholder="Selecciona una línea POA" />} />
      <DialogFooter><Button type="button" variant="outline" onClick={close} disabled={busy || retirementOpen}>Cancelar</Button>
        {conflictRow && <Button type="button" disabled={busy || !available} onClick={() => {
          setExistingRow(conflictRow); setConflictRow(null); conflictRowId.current = undefined; setReconcileOnly(false);
          setError("Tus datos siguen en el formulario. Revisa y guarda para actualizar el gasto existente.");
        }}>Editar gasto existente con estos datos</Button>}
        <Button type="button" onClick={() => void save()} disabled={busy || retirementOpen || retirementIncomplete || (!available && !reconcileOnly)}>{busy ? "Verificando gasto..." : expenseCommitted.current ? "Verificar de nuevo" : reconcileOnly ? "Actualizar informe" : "Guardar gasto"}</Button></DialogFooter>
      <RefundProofRetirementDialog open={retirementOpen} io={retirementIO} onClose={() => setRetirementOpen(false)} onProgress={progress => {
        setRetirementProgress(progress);
        if (progress.phase === "EXPENSE_UNSAVED") { setError(null); setLastApiError(null); setReconcileOnly(false); }
      }} />
    </DialogContent>
  </Dialog>;
}
