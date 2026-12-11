"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { api, ApiRequestError } from "@/lib/api-client";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { canWriteRefundEvidence, refundNewMovementReasons, refundEvidenceFromRead, refundEvidenceMovements, canonicalRefundDraft, eligibleRefundProof, isRefundAmountEntry, refundCents, refundDecimal, refundDraftError, refundDraftFromRead, refundEvidenceError, REFUND_LINE_CAP_MESSAGE, REFUND_TOTAL_CAP_MESSAGE, refundRequiresEvidenceContract, refundSourceAvailable, singleRefundSource } from "@/lib/global-refund-draft";
import { readPersistedRefundProof } from "@/lib/rendition-guided-preparation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { GlobalRefundCurrentRead, GlobalRefundMovementInput, GlobalRefundRead, GlobalRefundRetirementConfirmation, PatchGlobalRefundEvidenceInput, PatchGlobalRefundInput, RefundEvidenceDraft } from "@/types/global-refund";
import type { RequestDocument, RequestRenditionAllocationCoverage } from "@/types/requests";
import type { RefundDraftGuidance, RefundGuidanceReason } from "@/lib/rendition-guided-preparation";
import { GlobalRefundLegacyReconciliation } from "./global-refund-legacy-reconciliation";
import { GlobalRefundSourceTable } from "./global-refund-source-table";
import { hasKnownNoRefund, refundOverRegisteredCents, refundRowKeptAsRegistered } from "@/lib/global-refund";

export interface GlobalRefundEditorDraft {
  context: string;
  baseline: GlobalRefundCurrentRead;
  rows: GlobalRefundMovementInput[];
  dirty: boolean;
  confirmedRemovalIds?: string[];
  removalConfirmations?: Record<string, GlobalRefundRetirementConfirmation>;
  // Elección local explícita; abrir el diálogo no cambia importes ni este modo.
  declaredAmountEdited?: Record<string, boolean>;
  pendingCommand?: PatchGlobalRefundInput;
  // Identidad visual local al contexto; nunca forma parte del comando al servidor.
  operationLabels?: Record<string, number>;
  nextOperationLabel?: number;
  openOperationIds?: string[];
  evidence?: RefundEvidenceDraft;
  sourceEntries?: Record<string, string>;
}

function withCardIdentity(next: GlobalRefundEditorDraft, previous?: GlobalRefundEditorDraft | null): GlobalRefundEditorDraft {
  // Un borrador interno único, sin declarar dinero ni crear operaciones por archivo.
  if (!next.rows.length && !next.baseline.movements.length && !next.dirty) next = { ...next, rows: [{ id: crypto.randomUUID(), actual_amount: "", justification: "", document_ids: [], splits: [] }] };
  const sameContext = previous?.context === next.context ? previous : null;
  const operationLabels = { ...sameContext?.operationLabels, ...next.operationLabels };
  let nextOperationLabel = Math.max(1, sameContext?.nextOperationLabel ?? 1, next.nextOperationLabel ?? 1);
  for (const row of [...next.baseline.movements, ...next.rows]) {
    if (operationLabels[row.id] === undefined) operationLabels[row.id] = nextOperationLabel++;
  }
  return { ...next, operationLabels, nextOperationLabel, openOperationIds: next.openOperationIds ?? sameContext?.openOperationIds ?? [] };
}

export interface GlobalRefundEditorProps {
  context: string;
  requestId: string;
  data: GlobalRefundRead | null;
  canWrite: boolean;
  /** Why a read-only editor cannot write; the default covers a context that lacks the capability. */
  readOnlyMessage?: string;
  unavailable: boolean;
  documents: RequestDocument[];
  documentsKnown?: boolean;
  sourceUnitLabels?: Record<string, string>;
  legacyCoverage?: RequestRenditionAllocationCoverage[];
  draftStorage?: MutableRefObject<GlobalRefundEditorDraft | null>;
  onRefresh: () => Promise<GlobalRefundRead | null>;
  onReadAfterSave?: () => Promise<GlobalRefundRead | null>;
  onBusyChange?: (busy: boolean) => void;
  onManageDocuments?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  guidanceContext?: object;
  onGuidanceChange?: (guidance: RefundDraftGuidance | null) => void;
}

// Reintentar reenvía el mismo comando con la misma clave de idempotencia: si el primer
// envío ya se registró, el servidor devuelve ese recibo y no aplica nada dos veces.
const RETRY_SAME_SAVE_HINT = "Toca «Reintentar el mismo guardado»: si ya se había guardado, no se duplicará.";
const UNCERTAIN_SAVE_MESSAGE = `No pudimos confirmar el guardado. Tus cambios se conservan. ${RETRY_SAME_SAVE_HINT}`;

/** Registro explícito: el recibo PATCH nunca se trata como snapshot actual. */
export function GlobalRefundEditor(props: GlobalRefundEditorProps) {
  const legacyContext = useRef<string | null>(null);
  if (props.data?.legacy_blocked) legacyContext.current = props.context;
  if (props.data && !props.data.legacy_blocked) legacyContext.current = null;
  if (props.data?.legacy_blocked || legacyContext.current === props.context || !props.data?.refund_id && props.legacyCoverage?.some(line => line.line_return))
    return <GlobalRefundLegacyReconciliation key={props.context} {...props} />;
  return <CurrentGlobalRefundEditor key={props.context} {...props} />;
}

function CurrentGlobalRefundEditor({ context, requestId, data, canWrite, readOnlyMessage, unavailable, documents, documentsKnown = false, sourceUnitLabels, draftStorage, onRefresh, onReadAfterSave, onManageDocuments, onDirtyChange, onBusyChange, guidanceContext, onGuidanceChange }: GlobalRefundEditorProps) {
  const [draft, setDraft] = useState<GlobalRefundEditorDraft | null>(() => draftStorage?.current?.context === context ? withCardIdentity(draftStorage.current) : null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(() => draft?.pendingCommand ? `Hay un guardado pendiente de confirmar. ${RETRY_SAME_SAVE_HINT}` : null);
  const [hold, setHold] = useState<"uncertain" | "conflict" | "saved" | null>(() => draft?.pendingCommand ? "uncertain" : null);
  const [reviewed, setReviewed] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removalReason, setRemovalReason] = useState("");
  const [removalAcknowledged, setRemovalAcknowledged] = useState(false);
  const [entryErrors, setEntryErrors] = useState<Record<string, string | undefined>>({});
  const [touchedAmounts, setTouchedAmounts] = useState<Record<string, boolean>>({});
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [transfersOpen, setTransfersOpen] = useState(false);
  // Solo presentación local: desplegar la corrección no declara ni modifica dinero.
  const [amountCorrections, setAmountCorrections] = useState<Record<string, boolean>>({});
  const command = useRef<PatchGlobalRefundInput | null>(draft?.pendingCommand ?? null);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const namespace = getQueryCacheAuthNamespace();
  const latest = useRef({ context, canWrite });
  latest.current = { context, canWrite };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => {
    if (data && !data.legacy_blocked && !inFlight.current) {
      setDraft(previous => previous?.dirty ? previous : withCardIdentity({ context, baseline: data, rows: refundDraftFromRead(data), evidence: refundEvidenceFromRead(data), dirty: false }, previous));
    }
  }, [data, context]);
  useEffect(() => {
    if (draftStorage) draftStorage.current = draft;
    onDirtyChange?.(Boolean(draft?.dirty || hold));
  }, [draft, draftStorage, hold, onDirtyChange]);

  const active = () => mounted.current && latest.current.context === context && latest.current.canWrite && namespace === getQueryCacheAuthNamespace();
  const baseline = draft?.baseline;
  const changed = Boolean(data && baseline && (data.report_revision !== baseline.report_revision || data.revision !== baseline.revision
    || data.plan_fingerprint !== baseline.plan_fingerprint || data.source_fingerprint !== baseline.source_fingerprint));
  const needsReconciliation = Boolean(data && (data.reconciliation_required
    || data.captured_plan_fingerprint !== null && data.captured_plan_fingerprint !== data.plan_fingerprint));
  // A saved refund whose plan changed stays editable: saving it is the user's explicit adoption
  // of the current plan. An empty root or a legacy conversion keeps its own reconciliation path.
  const reconcilable = Boolean(needsReconciliation && data && !data.legacy_blocked && data.refund_id && data.movements.length > 0 && data.source_fingerprint !== null);
  const blocked = !canWrite || unavailable || !data || data.legacy_blocked || needsReconciliation && !reconcilable || data.source_fingerprint === null;
  // Over the new required amount the saved bank amount stays as registered; the excess is left to GIOF, never lowered here.
  const overRegistered = refundOverRegisteredCents(data) !== null;
  const locked = blocked || busy || hold !== null || changed;
  // Solo tras una respuesta perdida: un 409 o un 4xx dejan hold "conflict" y no ofrecen reintento.
  const retryOffered = hold === "uncertain" && command.current !== null;
  const proof = readPersistedRefundProof(requestId, documents, documentsKnown && !unavailable, unavailable, baseline ?? null);
  const proofReady = proof.persistedEligibleCount !== null && proof.persistedEligibleCount > 0;
  const moneyLocked = locked || !proofReady;
  // Sin contrato v2 confirmado no se serializan ni se descartan notas/alcances.
  const evidenceRequired = Boolean(draft && baseline && refundRequiresEvidenceContract(draft.rows, baseline, draft.evidence));
  const capabilityError = draft?.dirty && evidenceRequired && !canWriteRefundEvidence(data)
    ? "Todavía no se puede guardar este detalle de la devolución. Tus cambios se conservan. Si lo necesitas ahora, avisa a Finanzas (GIOF)." : null;
  const entryError = draft?.rows.flatMap(row => Object.entries(entryErrors).filter(([key, value]) => value && (key === row.id || key.startsWith(`${row.id}:`)))).length;
  const removed = baseline?.movements.filter(row => !draft?.rows.some(current => current.id === row.id)) ?? [];
  // Una lista vacía restaurada o un refresco nunca autorizan por sí solos una retirada.
  const unconfirmedRemoval = removed.some(row => {
    const confirmation = draft?.removalConfirmations?.[row.id];
    return !draft?.confirmedRemovalIds?.includes(row.id) || confirmation?.movement_id !== row.id
      || confirmation.confirmed_not_bank_transfer !== true || !confirmation.reason.trim() || confirmation.reason.trim().length > 1000;
  });
  // Saved operations left as registered stay valid when a later receipt lowers the amount to return or a
  // line's cap: the server keeps them pending, complete or over, for GIOF. Only new or changed money must fit.
  const keptAsRegistered = (row: GlobalRefundMovementInput) => Boolean(baseline && refundRowKeptAsRegistered(row, baseline));
  const draftError = draft && baseline ? refundDraftError(draft.rows, baseline, documents, requestId) : null;
  const savedOverCurrentCaps = (draftError === REFUND_TOTAL_CAP_MESSAGE || draftError === REFUND_LINE_CAP_MESSAGE) && Boolean(draft?.rows.every(keptAsRegistered));
  const validation = unconfirmedRemoval ? "No se confirmó la retirada de las operaciones guardadas. Descarta los cambios para recuperar el registro vigente."
    : entryError ? "Corrige el importe señalado antes de guardar." : draft && baseline ? (savedOverCurrentCaps ? null : draftError) ?? refundEvidenceError(draft.rows, baseline, draft.evidence) : null;

  function amountError(row: GlobalRefundMovementInput): string | null {
    if (entryErrors[row.id]) return entryErrors[row.id]!;
    if (!touchedAmounts[row.id] && !saveAttempted) return null;
    if (row.actual_amount === "") return "Ingresa el monto";
    const amount = refundCents(row.actual_amount);
    if (amount === null) return "Completa el monto con hasta dos decimales.";
    if (amount <= BigInt(0)) return "El monto debe ser mayor a cero.";
    if (keptAsRegistered(row)) return null;
    const source = coupledSource(row);
    const available = source && draft ? refundSourceAvailable(source, row, draft.rows) : null;
    return available !== null && amount > available ? `El monto supera el disponible: ${baseline?.currency === "USD" ? "USD" : "S/"} ${refundDecimal(available)}.` : null;
  }
  // El bloqueo usa toda la validación; el monto se explica solo junto al campo.
  const hasAmountIssue = Boolean(draft?.rows.some(row => {
    const amount = refundCents(row.actual_amount);
    return amount === null || amount <= BigInt(0) || amountError(row) !== null;
  }));

  // Reutiliza el primer error del validador existente; no publica contenido del borrador.
  let guidance: RefundDraftGuidance | null = null;
  if (guidanceContext && draft?.dirty) {
    let reason: RefundGuidanceReason = "save";
    let control = "global-refund-save";
    let explanation = "Los datos están completos. Guarda la devolución.";
    const operation = draft.rows.find(row => {
      const amount = refundCents(row.actual_amount);
      return amount === null || amount <= BigInt(0) || Boolean(entryErrors[row.id]);
    }) ?? draft.rows.find(row => refundDraftError([row], draft.baseline, documents, requestId)) ?? draft.rows[0];
    if (locked && retryOffered) {
      reason = "review"; control = "global-refund-retry";
      explanation = `No pudimos confirmar el guardado. ${RETRY_SAME_SAVE_HINT}`;
    } else if (locked) {
      reason = "review"; control = "global-refund-review";
      explanation = "Consulta el estado y revisa los cambios antes de continuar. No se repetirá un guardado automáticamente.";
    } else if (!proofReady) {
      reason = "proof"; control = "global-refund-proofs";
      explanation = proof.persistedEligibleCount === null ? "Verifica las constancias en el Paso 2 antes de continuar." : "Adjunta una constancia permanente elegible en el Paso 2 antes de continuar.";
    } else if (capabilityError && !validation) {
      reason = "review"; control = "global-refund-save"; explanation = capabilityError;
    } else if (validation) {
      explanation = validation;
      if (hasAmountIssue) { reason = "amount"; control = draft.rows.length > 1 ? "global-refund-transfers" : "global-refund-first-amount"; }
      else if (validation.includes("justificación")) { reason = "justification"; control = "global-refund-first-justification"; }
      else if (validation.includes("constancia")) { reason = "proof"; control = "global-refund-proofs"; }
      else { reason = "distribution"; control = "global-refund-distribution"; }
    }
    guidance = { context: guidanceContext, requestId, reason, operationId: operation?.id, targetId: control, explanation };
  }
  const guidanceKey = JSON.stringify(guidance ? [guidance.requestId, guidance.reason, guidance.operationId, guidance.targetId, guidance.explanation] : null);
  const guidanceCallback = useRef(onGuidanceChange);
  guidanceCallback.current = onGuidanceChange;
  useEffect(() => { guidanceCallback.current?.(guidance); }, [guidanceKey, guidanceContext]);

  function edit(rows: GlobalRefundMovementInput[], confirmation?: GlobalRefundRetirementConfirmation, declaredId?: string) {
    if (locked || !draft) return;
    const dirty = draft.rows.length > 0 && rows.length === 0
      || rows.some(row => refundCents(row.actual_amount) === null || row.splits.some(split => refundCents(split.amount) === null))
      || JSON.stringify(canonicalRefundDraft(rows)) !== JSON.stringify(canonicalRefundDraft(refundDraftFromRead(draft.baseline)))
      || JSON.stringify(draft.evidence ?? { notes: {}, coverage: {} }) !== JSON.stringify(refundEvidenceFromRead(draft.baseline));
    setDraft(withCardIdentity({ ...draft, rows, dirty,
      declaredAmountEdited: { ...draft.declaredAmountEdited, ...Object.fromEntries((rows.length > 1 ? rows.map(row => row.id) : declaredId ? [declaredId] : []).map(id => [id, true])) },
      openOperationIds: [...(draft.openOperationIds ?? []), ...rows.filter(row => !draft.rows.some(previous => previous.id === row.id)).map(row => row.id)],
      confirmedRemovalIds: [...(draft.confirmedRemovalIds ?? []), ...(confirmation ? [confirmation.movement_id] : [])],
      removalConfirmations: { ...draft.removalConfirmations, ...(confirmation ? { [confirmation.movement_id]: confirmation } : {}) } }));
    command.current = null;
    setMessage(null);
    setSaveAttempted(false);
  }
  function update(id: string, patch: Partial<GlobalRefundMovementInput>) {
    if (draft) edit(draft.rows.map(row => row.id === id ? { ...row, ...patch } : row));
  }
  function changeEvidence(rows: GlobalRefundMovementInput[], evidence: RefundEvidenceDraft) {
    if (locked || !draft || !baseline) return;
    setDraft(withCardIdentity({ ...draft, rows: refundNewMovementReasons(rows, baseline, evidence), evidence, dirty: true }));
    command.current = null; setMessage(null); setSaveAttempted(false);
  }
  function changeSplit(row: GlobalRefundMovementInput, source: GlobalRefundCurrentRead["sources"][number], value: string) {
    if (!draft || !acceptAmount(`${row.id}:${source.source_allocation_id}`, value)) return;
    const splits = row.splits.filter(split => split.source_allocation_id !== source.source_allocation_id);
    if (value !== "" && refundCents(value) !== BigInt(0)) splits.push({ source_allocation_id: source.source_allocation_id, origin_execution_id: source.origin_execution_id, amount: value });
    const deriveAmount = draft.rows.length === 1 && !draft.declaredAmountEdited?.[row.id] && !draft.baseline.movements.some(saved => saved.id === row.id);
    const actual_amount = deriveAmount ? splits.every(split => refundCents(split.amount) !== null) ? refundDecimal(splits.reduce((sum, split) => sum + refundCents(split.amount)!, BigInt(0))) : "" : row.actual_amount;
    setDraft(withCardIdentity({ ...draft, rows: draft.rows.map(item => item.id === row.id ? { ...item, splits, actual_amount } : item), sourceEntries: { ...draft.sourceEntries, [`${row.id}:${source.source_allocation_id}`]: value }, dirty: true }));
    command.current = null; setMessage(null); setSaveAttempted(false);
  }
  function acceptAmount(key: string, value: string): boolean {
    if (moneyLocked) return false;
    const accepted = isRefundAmountEntry(value);
    setTouchedAmounts(previous => ({ ...previous, [key]: true }));
    setEntryErrors(previous => ({ ...previous, [key]: accepted ? undefined : "Entrada rechazada: usa números con hasta dos decimales (coma o punto)." }));
    return accepted;
  }
  function coupledSource(row: GlobalRefundMovementInput) {
    return draft?.context === context && !changed && !blocked && baseline ? singleRefundSource(row, baseline) : null;
  }
  function reset() {
    if (busy || !data || data.legacy_blocked || hold && !reviewed) return;
    setDraft(withCardIdentity({ context, baseline: data, rows: refundDraftFromRead(data), evidence: refundEvidenceFromRead(data), dirty: false }, draft));
    setAmountCorrections({});
    command.current = null; setHold(null); setReviewed(false); setMessage(null); setEntryErrors({}); setTouchedAmounts({}); setSaveAttempted(false);
  }
  async function review() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try {
      const fresh = await onRefresh();
      if (!active() || !fresh) return;
      setReviewed(true);
      const serverMoved = Boolean(baseline && (fresh.revision !== baseline.revision || fresh.report_revision !== baseline.report_revision
        || fresh.plan_fingerprint !== baseline.plan_fingerprint || fresh.source_fingerprint !== baseline.source_fingerprint));
      if (hold === "saved" && !fresh.legacy_blocked) {
        setDraft(withCardIdentity({ context, baseline: fresh, rows: refundDraftFromRead(fresh), evidence: refundEvidenceFromRead(fresh), dirty: false }, draft));
        command.current = null; setHold(null); setMessage("Devolución guardada");
      } else if (hold === "uncertain" && command.current) {
        // Una revisión nueva puede ser el propio guardado: el reintento lo confirma sin duplicarlo,
        // y un cambio ajeno real vuelve como 409 y recién ahí se muestra como conflicto.
        setMessage(serverMoved
          ? `La rendición cambió y puede ser tu propio guardado. ${RETRY_SAME_SAVE_HINT}`
          : `Todavía no vemos tu último guardado. Tus cambios se conservan. ${RETRY_SAME_SAVE_HINT}`);
      } else if (serverMoved) {
        setHold("conflict"); setMessage("El servidor tiene cambios. Conservamos tus cambios locales sin sobrescribir operaciones. Compara el estado y descarta los cambios locales para cargar la versión vigente.");
      }
    } finally { if (mounted.current) { inFlight.current = false; setBusy(false); } }
  }
  async function save() {
    setSaveAttempted(true);
    if (inFlight.current || blocked || !draft || !draft.dirty && !reconcilable || validation || capabilityError || draft.rows.length > 0 && !proofReady || changed || hold && !(hold === "uncertain" && reviewed)) return;
    inFlight.current = true; setBusy(true); setMessage(null);
    const body: PatchGlobalRefundInput | PatchGlobalRefundEvidenceInput = command.current ?? {
      expected_report_revision: draft.baseline.report_revision,
      expected_refund_revision: draft.baseline.revision,
      idempotency_key: crypto.randomUUID(),
      ...(evidenceRequired ? { evidence_contract_version: 2 as const } : {}),
      movements: evidenceRequired ? refundEvidenceMovements(draft.rows, draft.evidence) : canonicalRefundDraft(draft.rows),
      remove_movement_ids: removed.map(row => row.id).sort(),
      ...(reconcilable ? { reconcile_plan_fingerprint: draft.baseline.plan_fingerprint } : {}),
      ...(removed.length ? {
        evidence_contract_version: 2 as const,
        reconcile_plan_fingerprint: draft.baseline.plan_fingerprint,
        retirement_confirmations: removed.map(row => draft.removalConfirmations![row.id]).sort((a, b) => a.movement_id.localeCompare(b.movement_id)),
        ...(!draft.rows.length ? { command_intent: "RETIREMENT_ONLY" as const } : {}),
      } : {}),
    };
    command.current = body;
    const submitted = { ...draft, pendingCommand: body };
    setDraft(submitted);
    if (draftStorage) draftStorage.current = submitted;
    await send(body);
  }
  /** Reenvía exactamente el comando pendiente (mismo cuerpo y misma clave), sin rearmarlo. */
  async function retry() {
    const body = command.current;
    if (inFlight.current || hold !== "uncertain" || !body) return;
    inFlight.current = true; setBusy(true); setMessage(null);
    await send(body);
  }
  async function send(body: PatchGlobalRefundInput | PatchGlobalRefundEvidenceInput) {
    try {
      await api.patch<unknown>(`/requests/${requestId}/rendition-report/refunds`, body);
      if (!active()) return;
      setHold("saved"); setReviewed(false);
      setMessage("Guardado recibido; confirmación de lectura pendiente. No vuelvas a enviar el guardado.");
      const fresh = await (onReadAfterSave ?? onRefresh)().catch(() => null);
      if (!active() || !fresh || fresh.legacy_blocked) return;
      setDraft(withCardIdentity({ context, baseline: fresh, rows: refundDraftFromRead(fresh), evidence: refundEvidenceFromRead(fresh), dirty: false }, draft));
      command.current = null; setHold(null); setMessage("Devolución guardada");
    } catch (error: unknown) {
      if (!active()) return;
      setReviewed(false);
      const overrun = error instanceof ApiRequestError && error.status === 409
        ? error.body.code === "GLOBAL_REFUND_SOURCE_CAP_EXCEEDED" ? REFUND_LINE_CAP_MESSAGE : error.body.code === "GLOBAL_REFUND_OVER_REGISTERED" ? REFUND_TOTAL_CAP_MESSAGE : null : null;
      if (overrun) {
        // Nothing changed on the server: the amounts are wrong. Keep the edits, drop the rejected command and let the user fix and save again.
        command.current = null;
        setDraft(previous => previous ? { ...previous, pendingCommand: undefined } : previous);
        setMessage(overrun);
      } else if (error instanceof ApiRequestError && error.status === 409) {
        setHold("conflict"); setMessage(error.body.code === "GLOBAL_REFUND_EVIDENCE_UNAVAILABLE" || error.body.code === "GLOBAL_REFUND_CONTRACT_UPGRADE_REQUIRED"
          ? "No se pudo guardar este detalle de la devolución. Tus cambios se conservan. Avisa a Finanzas (GIOF) para continuar."
          : "La rendición cambió mientras guardabas. Tus cambios se conservan. Revisa los cambios antes de continuar.");
      } else if (error instanceof ApiRequestError && [400, 401, 403, 404, 503].includes(error.status)) {
        setHold("conflict"); setMessage(error.status === 403 ? "No tienes permiso para guardar este registro. Consulta el estado vigente." : "No se pudo registrar la devolución. Consulta el estado y revisa los datos antes de continuar.");
      } else {
        setHold("uncertain"); setMessage(UNCERTAIN_SAVE_MESSAGE);
      }
    } finally { if (mounted.current) { inFlight.current = false; setBusy(false); } }
  }

  if (!draft || !baseline || data?.legacy_blocked) return null;
  if (hasKnownNoRefund(data)) return null;
  if (!canWrite) return unavailable ? null : <p>{readOnlyMessage ?? "Solo lectura: tu contexto actual no permite registrar devoluciones."}</p>;
  const total = draft.rows.every(row => refundCents(row.actual_amount) !== null && refundCents(row.actual_amount)! > BigInt(0)) && !entryError
    ? draft.rows.reduce((sum, row) => sum + refundCents(row.actual_amount)!, BigInt(0)) : null;
  const currency = baseline.currency === "USD" ? "USD" : "S/";
  // Numeración visible consecutiva; la identidad interna y la auditoría no cambian.
  // Reserva la identidad guardada incluso al retirar; los borradores nuevos reutilizan huecos libres.
  const displayOrdinals = new Map(baseline.movements.map((row, index) => [row.id, draft.operationLabels?.[row.id] ?? index + 1]));
  const usedOrdinals = new Set(displayOrdinals.values());
  let nextDisplayOrdinal = 1;
  for (const row of draft.rows) {
    if (displayOrdinals.has(row.id)) continue;
    while (usedOrdinals.has(nextDisplayOrdinal)) nextDisplayOrdinal++;
    displayOrdinals.set(row.id, nextDisplayOrdinal);
    usedOrdinals.add(nextDisplayOrdinal++);
  }
  const displayOrdinal = (id: string) => displayOrdinals.get(id) ?? 0;
  const bankMismatch = draft.rows.some(row => {
    const amount = refundCents(row.actual_amount);
    const knownSplits = row.splits.every(split => refundCents(split.amount) !== null);
    const declared = baseline.movements.some(saved => saved.id === row.id) || draft.rows.length > 1 || draft.declaredAmountEdited?.[row.id];
    return declared && amount !== null && knownSplits && amount !== row.splits.reduce((sum, split) => sum + refundCents(split.amount)!, BigInt(0));
  });
  const assigned = draft.rows.every(row => row.splits.every(split => refundCents(split.amount) !== null))
    ? draft.rows.reduce((sum, row) => sum + row.splits.reduce((subtotal, split) => subtotal + refundCents(split.amount)!, BigInt(0)), BigInt(0)) : null;
  const showBankDetails = !blocked && baseline.sources.length > 0;
  return <section aria-label="Registro de operaciones bancarias" className="space-y-3 rounded-md border p-4 text-sm">
    <h4 className="font-semibold">Distribuir devolución</h4>
    <p>Registra transferencias ya realizadas, no órdenes de pago. Validación de datos y vínculos; no verificación bancaria.</p>
    {!canWrite ? <p>{readOnlyMessage ?? "Solo lectura: tu contexto actual no permite registrar devoluciones."}</p> : null}
    {data?.source_fingerprint === null ? <p role="alert">La fuente original está pendiente de lectura. No se puede guardar ni asumir importes disponibles.</p> : null}
    {reconcilable ? overRegistered ? null : <p role="alert">Los gastos cambiaron después de guardar la devolución. Revisa los importes y vuelve a guardar para actualizarla.</p>
      : needsReconciliation ? <p role="alert">La fuente requiere conciliación explícita. El guardado está bloqueado; no se adopta ni actualiza el plan automáticamente.</p> : null}
    {changed && !retryOffered ? <p role="alert">Cambió la versión del servidor. Tus cambios locales se conservan; revísalos y descártalos para cargar el estado vigente.</p> : null}
    {message ? <p role="status">{message}</p> : null}
    {!proofReady ? <p role="status">{proof.persistedEligibleCount === null ? "Las constancias están por verificar; no se asume que no existen." : "Adjunta una constancia permanente elegible en el Paso 2 antes de registrar o modificar importes."}</p> : null}
    {capabilityError ? <p role="alert">{capabilityError}</p> : null}
    {draft.dirty ? <p role="status" className="font-medium">Cambios sin guardar</p> : null}
    {removed.length > 0 && !unconfirmedRemoval ? <p role="status">{removed.length === 1 ? "Se quitará al guardar 1 operación." : `Se quitarán al guardar ${removed.length} operaciones.`} Descarta los cambios para restaurarlas. No se borran constancias ni se revierten transferencias bancarias.</p> : null}
    {removed.length > 0 && !draft.rows.length && !unconfirmedRemoval ? <p role="alert">Se quitarán todas las operaciones guardadas del registro al guardar la devolución. El importe registrado quedará en cero.</p> : null}
    {total === null ? <p>Total de la devolución: pendiente de completar los montos. La diferencia no se calcula todavía.</p> : <p>Total de la devolución: {currency} {refundDecimal(total)}. Diferencia frente al total por devolver: {currency} {refundDecimal(refundCents(baseline.required)! - total)}.</p>}
    {bankMismatch && total !== null && assigned !== null ? <p role="status">Importe declarado: {currency} {refundDecimal(total)} · asignado: {currency} {refundDecimal(assigned)} · {assigned <= total ? "falta distribuir" : "excede"}: {currency} {refundDecimal(assigned <= total ? total - assigned : assigned - total)}.</p> : null}
    <GlobalRefundSourceTable rows={draft.rows} baseline={baseline} disabled={locked} moneyDisabled={moneyLocked} documentsKnown={documentsKnown && !unavailable} requestId={requestId} sourceUnitLabels={sourceUnitLabels}
      evidence={draft.evidence} entries={draft.sourceEntries} documents={documents} errors={entryErrors} onSplit={changeSplit} onChange={changeEvidence} onManageDocuments={onManageDocuments} displayOrdinal={displayOrdinal} />
    {draft.rows.filter(row => !baseline.movements.some(saved => saved.id === row.id) && row.justification).map(row => <p key={row.id} className="text-muted-foreground">{baseline.sources.length === 1 ? "Motivo de la transferencia (misma justificación por fuente): " : "Motivo de la transferencia · "}{row.justification}</p>)}
    <div className="flex flex-wrap items-center gap-3">
    {showBankDetails ? <Button id="global-refund-transfers" type="button" variant="link" disabled={busy} onClick={() => setTransfersOpen(true)}>Gestionar transferencias</Button> : null}
    {onManageDocuments ? <Button type="button" variant="outline" disabled={busy || hold !== null} onClick={onManageDocuments}>Ir al Paso 2 para adjuntar constancias</Button> : null}
    </div>
    <Dialog open={transfersOpen} onOpenChange={setTransfersOpen}><DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl"><DialogHeader className="min-w-0 shrink-0 break-words pr-12"><DialogTitle>{draft.rows.length > 1 ? "Transferencias bancarias" : "Detalles bancarios"}</DialogTitle><DialogDescription>Revisa el importe y la distribución de cada transferencia. Añade otra solo si hubo otro depósito real.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-3">
      {draft.rows.map((row) => { const index = displayOrdinal(row.id) - 1;
        const saved = baseline.movements.find(item => item.id === row.id);
        const amount = refundCents(row.actual_amount);
        const corrected = Boolean(saved && amount !== refundCents(saved.actual_amount));
        return <fieldset key={row.id} disabled={locked} className="space-y-3 rounded-md border p-3"><legend>Transferencia {index + 1}</legend>
        <div>
          <p className="font-medium tabular-nums">{saved ? "Importe transferido" : "Importe de la transferencia"}: {amount === null ? "Pendiente de indicar" : `${currency}${refundDecimal(amount)}`}{corrected ? " (sin guardar)" : ""}</p>
          <Button type="button" variant="link" disabled={moneyLocked} aria-expanded={Boolean(amountCorrections[row.id])} aria-controls={`refund-bank-correction-${row.id}`} onClick={() => setAmountCorrections(previous => ({ ...previous, [row.id]: !previous[row.id] }))}>{amountCorrections[row.id] ? "Ocultar corrección de importe" : amount === null ? "Indicar importe transferido" : "Corregir importe"}</Button>
        </div>
        {amountCorrections[row.id] ? <div id={`refund-bank-correction-${row.id}`} className="space-y-1">
          <label>Importe de la transferencia<Input aria-label={`Importe transferencia ${index + 1}`} inputMode="decimal" disabled={moneyLocked} value={row.actual_amount} aria-invalid={Boolean(amountError(row))} aria-describedby={`refund-bank-help-${row.id}${amountError(row) ? ` refund-bank-error-${row.id}` : ""}`} onBlur={() => setTouchedAmounts(previous => ({ ...previous, [row.id]: true }))} onChange={event => { if (acceptAmount(row.id, event.target.value)) edit(draft.rows.map(item => item.id === row.id ? { ...item, actual_amount: event.target.value } : item), undefined, row.id); }} /></label>
          <p id={`refund-bank-help-${row.id}`} className="text-xs text-muted-foreground">Corrige solo si registraste mal el importe de la transferencia. No cambia su distribución.</p>
        </div> : null}
        {amountError(row) ? <p id={`refund-bank-error-${row.id}`} role="alert" className="text-xs text-destructive">{amountError(row)}</p> : null}
        <label className="block">Referencia bancaria (opcional)<Input aria-label={`Referencia operación ${index + 1}`} maxLength={200} value={row.operation_reference ?? ""} onChange={event => update(row.id, { operation_reference: event.target.value })} /></label>
        {baseline.movements.some(saved => saved.id === row.id) ? <label className="block">Motivo original de la transferencia<Textarea aria-label={`Justificación operación ${index + 1}`} maxLength={1000} value={row.justification} onChange={event => update(row.id, { justification: event.target.value })} /></label> : <p>Motivo derivado de las justificaciones por línea: {row.justification || "Pendiente"}</p>}
        {draft.rows.length > 1 ? <div role="group" aria-label={`Distribución transferencia ${index + 1}`} className="space-y-2">{baseline.sources.map((source, sourceIndex) => <div key={source.source_allocation_id}>
          <label className="block"><span>Parte de esta transferencia aplicada a {source.resource_description?.trim() || sourceUnitLabels?.[source.org_unit_id]?.trim() || "esta fuente"}</span><Input aria-label={`Distribución ${source.line_code || sourceIndex + 1} transferencia ${index + 1}`} inputMode="decimal" disabled={moneyLocked} value={draft.sourceEntries?.[`${row.id}:${source.source_allocation_id}`] ?? row.splits.find(split => split.source_allocation_id === source.source_allocation_id)?.amount ?? ""} onChange={event => changeSplit(row, source, event.target.value)} /></label>
          {source.line_code ? <p className="text-xs text-muted-foreground">Código POA: {source.line_code}</p> : null}
        </div>)}<p className="text-xs text-muted-foreground">Cambiar la distribución no cambia el importe de la transferencia.</p></div> : null}
        {(() => {
          const declared = refundCents(row.actual_amount);
          if (declared === null || row.splits.some(split => refundCents(split.amount) === null)) return <p>Distribución pendiente de completar.</p>;
          const distributed = row.splits.reduce((sum, split) => sum + refundCents(split.amount)!, BigInt(0));
          const difference = declared - distributed;
          return <p role="status">Aplicado: {currency}{refundDecimal(distributed)} · {difference >= BigInt(0) ? "Pendiente de distribuir" : "Excede"}: {currency}{refundDecimal(difference >= BigInt(0) ? difference : -difference)}.</p>;
        })()}
        <p>{row.document_ids.length} constancia(s). Configura los archivos en «Seleccionar constancias» de la tabla principal.</p>
        {draft.rows.length > 1 || baseline.movements.some(saved => saved.id === row.id) ? <><Button type="button" variant="outline" disabled={locked || baseline.movements.some(saved => saved.id === row.id) && !canWriteRefundEvidence(data)} onClick={() => {
          if (baseline.movements.some(saved => saved.id === row.id)) { setRemovalReason(""); setRemovalAcknowledged(false); setRemoving(row.id); }
          else edit(draft.rows.filter(other => other.id !== row.id));
        }}>Quitar transferencia {index + 1}</Button><p className="text-xs text-muted-foreground">Retira la transferencia y sus asignaciones del borrador; conserva los archivos del Paso 2. Una transferencia guardada solo se retira del registro al guardar la devolución.</p></> : null}
      </fieldset>; })}
      {removed.map(row => <p key={row.id}>Transferencia {displayOrdinal(row.id)}: {currency} {row.actual_amount} — Se quitará al guardar. Descarta los cambios para restaurarla.</p>)}
      <Button type="button" variant="outline" disabled={moneyLocked || draft.rows.length >= 50 || !documents.some(doc => eligibleRefundProof(doc, requestId, "", baseline) && !draft.rows.some(row => row.document_ids.includes(doc.id))) || draft.rows.reduce((sum, row) => sum + (refundCents(row.actual_amount) ?? BigInt(0)), BigInt(0)) >= refundCents(baseline.required)!} onClick={() => edit([...draft.rows, { id: crypto.randomUUID(), actual_amount: "", justification: "", document_ids: [], splits: [] }])}>Añadir transferencia bancaria distinta</Button>
      <p>Para añadir otra transferencia necesitas saldo por distribuir y una constancia permanente libre. Si falta, adjunta otra en el Paso 2; varios archivos del mismo depósito no requieren otra transferencia.</p>
      </DialogBody>
      <DialogFooter className="shrink-0"><Button type="button" onClick={() => setTransfersOpen(false)}>Volver a la tabla</Button></DialogFooter>
    </DialogContent></Dialog>
    {validation && draft.dirty && !entryError && !hasAmountIssue ? <p role="alert">{validation}</p> : null}
    {bankMismatch ? <div role="alert"><p>La distribución no coincide con el importe bancario declarado. Revisa «Gestionar transferencias». Distribuir no modifica el importe de la transferencia.</p></div> : draft.dirty && draft.rows.some(row => refundCents(row.actual_amount) === null) ? <p className="text-muted-foreground">Completa importe por línea.</p> : null}
    {canWrite ? <div className="flex flex-wrap gap-2 border-t pt-3">
      <Button id="global-refund-save" type="button" disabled={blocked || busy || !draft.dirty && !reconcilable || Boolean(validation) || Boolean(capabilityError) || draft.rows.length > 0 && !proofReady || changed || hold !== null} onClick={() => void save()}>{busy ? "Consultando / guardando…" : "Guardar devolución"}</Button>
      {retryOffered ? <Button id="global-refund-retry" type="button" disabled={busy} onClick={() => void retry()}>Reintentar el mismo guardado</Button> : null}
      {draft.dirty ? <Button type="button" variant="outline" disabled={busy || !data || Boolean(hold && !reviewed)} onClick={reset}>Descartar cambios</Button> : null}
      {hold || changed || needsReconciliation || data?.source_fingerprint === null ? <Button id="global-refund-review" type="button" variant="outline" disabled={busy} onClick={() => void review()}>Revisar cambios de devolución</Button> : null}
    </div> : null}
    <Dialog open={removing !== null} onOpenChange={open => { if (!open) setRemoving(null); }}><DialogContent><DialogHeader className="min-w-0 break-words pr-12"><DialogTitle>Retirar transferencia</DialogTitle><DialogDescription>No borra el archivo ni revierte una transferencia bancaria. Retira sus asignaciones del borrador; el cambio del registro se aplicará únicamente al guardar la devolución.{draft.rows.length === 1 ? " Se quitarán todas las operaciones del registro; el importe registrado quedará en cero." : ""} Si hubo una transferencia real, requiere conciliación bancaria; no confirmes esta retirada.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-3"><p>Transferencia {removing ? displayOrdinal(removing) : ""} · {currency} {draft.rows.find(row => row.id === removing)?.actual_amount}</p>
        <label>Motivo de retirada<Textarea aria-label="Motivo de retirada" maxLength={1000} value={removalReason} disabled={locked} onChange={event => setRemovalReason(event.target.value)} /></label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={removalAcknowledged} disabled={locked} onChange={event => setRemovalAcknowledged(event.target.checked)} />Confirmo que no corresponde a una transferencia bancaria real</label>
      </DialogBody><DialogFooter><Button type="button" variant="outline" onClick={() => setRemoving(null)}>Conservar operación</Button><Button type="button" disabled={locked || !canWriteRefundEvidence(data) || !removalReason.trim() || removalReason.trim().length > 1000 || !removalAcknowledged} onClick={() => {
        if (removing && baseline.movements.some(row => row.id === removing) && removalAcknowledged && removalReason.trim() && removalReason.trim().length <= 1000 && canWriteRefundEvidence(data)) edit(draft.rows.filter(row => row.id !== removing), { movement_id: removing, reason: removalReason.trim(), confirmed_not_bank_transfer: true });
        setRemoving(null);
      }}>Confirmar quitar operación</Button></DialogFooter></DialogContent></Dialog>
  </section>;
}
