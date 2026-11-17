import { api, ApiRequestError } from "@/lib/api-client";
import { globalRefundReportSource, parseGlobalRefundRead, patchGlobalRefund, readGlobalRefund } from "@/lib/global-refund";
import { canWriteRefundEvidence, eligibleRefundProof } from "@/lib/global-refund-draft";
import type { GlobalRefundCurrentRead, PatchGlobalRefundEvidenceInput } from "@/types/global-refund";
import type { RequestDocument, RequestRenditionReport, SettlementContextResponse } from "@/types/requests";

/** Contexto efímero del componente: sin tokens ni estado global. */
export interface RetirementContext {
  requestId: string;
  actorId: string;
  ownerId: string;
  role: string;
  epoch: string;
  status: string;
  canWrite: boolean;
}
export interface RetirementSnapshot {
  refund: GlobalRefundCurrentRead;
  documents: RequestDocument[];
  report: RequestRenditionReport;
  settlement: SettlementContextResponse;
}
export interface RetirementIO {
  currentContext(): RetirementContext;
  read(requestId: string, signal: AbortSignal): Promise<RetirementSnapshot>;
  patch: typeof patchGlobalRefund;
  deleteDocument(requestId: string, documentId: string, signal: AbortSignal): Promise<void>;
  newKey(): string;
}
export const RETIREMENT_PHASE = {
  CONFIRMED: "CONFIRMED", RETIRING: "RETIRING", VERIFYING: "VERIFYING", DELETING: "DELETING",
  UNKNOWN_COMMIT: "UNKNOWN_COMMIT", BLOCKED: "BLOCKED", CANCELLED: "CANCELLED",
  EXPENSE_UNSAVED: "EXPENSE_UNSAVED", RECONCILED: "RECONCILED", SKIPPED: "SKIPPED",
} as const;
export type RetirementPhase = (typeof RETIREMENT_PHASE)[keyof typeof RETIREMENT_PHASE];
export class RetirementContextError extends Error {
  readonly code = "REFUND_RETIREMENT_RECONFIRM_REQUIRED";
}
export interface RetirementPreview {
  context: RetirementContext;
  snapshot: RetirementSnapshot;
  /** Todas las constancias elegibles, incluso las no vinculadas. */
  documents: RequestDocument[];
  movements: GlobalRefundCurrentRead["movements"];
  signature: string;
}
export interface RetirementConsent {
  confirmed: boolean;
  confirmed_not_bank_transfer: boolean;
  reason: string;
  documentIds: string[];
  movementIds: string[];
}
export interface RetirementProgress {
  phase: RetirementPhase;
  deletedDocumentIds: string[];
  pendingDocumentIds: string[];
  command: PatchGlobalRefundEvidenceInput | null;
  receiptKnown: boolean;
  current: RetirementSnapshot | null;
  error?: unknown;
}
export interface RetirementContinuation {
  context: RetirementContext;
  rootId: string | null;
  sourceSignature: string;
  cascadeConfirmed: true;
}
export interface RetirementSession {
  run(signal: AbortSignal): Promise<RetirementProgress>;
  /** Solo continuación explícita. replay reenvía EXACTAMENTE el comando capturado. */
  resume(action: "VERIFY" | "REPLAY_IDENTICAL" | "RETRY_VERIFIED_DELETE", signal: AbortSignal): Promise<RetirementProgress>;
  progress(): RetirementProgress;
  continuation(): RetirementContinuation | null;
}

/** What the requester sees; the technical reason stays in the error `cause` for developers. */
export const RETIREMENT_RECHECK_MESSAGE = "No pudimos verificar el retiro. Actualiza la página y vuelve a intentarlo.";
export const RETIREMENT_UNAVAILABLE_MESSAGE = "Este retiro todavía no está disponible. Avisa a Finanzas (GIOF).";
export const RETIREMENT_CONSENT_MESSAGE = "Escribe el motivo del retiro y confirma que no fue una transferencia bancaria.";
const fail = (reason: string, message: string = RETIREMENT_RECHECK_MESSAGE): never => {
  throw new RetirementContextError(message, { cause: reason });
};
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sameIds = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const sourceSignature = (s: RetirementSnapshot) => JSON.stringify([s.refund.currency, s.refund.sources.map(row =>
  [row.source_allocation_id, row.origin_execution_id, row.budget_planning_line_id, row.org_unit_id, row.fiscal_year,
    row.currency, row.original_amount, row.original_amount_pen]).sort(), s.settlement.original_advance.id]);
const financialSignature = (s: RetirementSnapshot) => JSON.stringify([s.refund.refund_id, s.refund.revision,
  s.refund.report_revision, s.refund.plan_fingerprint, s.refund.source_fingerprint, s.refund.captured_plan_fingerprint,
  s.refund.movements, s.refund.sources, globalRefundReportSource(s.report)]);
const materialReportSignature = (s: RetirementSnapshot) => JSON.stringify([s.report.id, s.report.request_id,
  s.report.currency, s.report.total_amount, s.report.rows, s.report.allocation_coverage, s.report.zero_expense_allocation_ids, s.report.zero_expense_declaration_valid]);
/** Los hashes incluyen RETURN_PROOF: su baja cambia CAS, no el gasto ni el origen pagado. */
const retirementMaterialSignature = (s: RetirementSnapshot) => JSON.stringify([sourceSignature(s), materialReportSignature(s),
  s.refund.required, s.refund.current_outcome, s.refund.accepted_rows_coherent, s.refund.coherence,
  s.refund.sources.map(row => [row.source_allocation_id, row.required_return_amount, row.required_return_amount_pen]).sort(),
  s.settlement.settlement, s.settlement.original_advance, s.settlement.payment]);
const activeInputDocuments = (s: RetirementSnapshot, removed: readonly string[] = []) => s.documents
  .filter(d => !d.deleted_at && d.document_category !== "SETTLEMENT_REPORT" && !removed.includes(d.id))
  .sort((a, b) => a.id.localeCompare(b.id));
function assertContext(io: RetirementIO, expected: RetirementContext, signal: AbortSignal): void {
  signal.throwIfAborted();
  const c = io.currentContext();
  if (!c.actorId || !c.requestId || !c.epoch || !c.canWrite || !["DRAFT", "OBSERVED"].includes(c.status)
    // Solo el dueño retira, con cualquier rol, como exige el backend.
    || c.ownerId !== c.actorId
    || JSON.stringify(c) !== JSON.stringify(expected)) fail("authorization or request context changed");
}
function eligible(s: RetirementSnapshot, requestId: string): RequestDocument[] {
  return s.documents.filter(d => eligibleRefundProof(d, requestId, "", s.refund)
    || s.refund.movements.some(m => eligibleRefundProof(d, requestId, m.id, s.refund)));
}
function validateSnapshot(s: RetirementSnapshot, requestId: string): void {
  const r = parseGlobalRefundRead(s?.refund);
  if (r.legacy_blocked || !r.source_fingerprint || !Array.isArray(s.documents) || !s.report
    || s.report.request_id !== requestId || !Array.isArray(s.report.rows) || !Array.isArray(s.report.allocation_coverage)
    || s.settlement?.settlement.id !== requestId || s.settlement.settlement.request_type !== "ADVANCE_SETTLEMENT"
    || s.settlement.settlement.currency !== r.currency || !s.settlement.original_advance?.id) fail("incomplete retirement context read");
  if (new Set(s.documents.map(d => d.id)).size !== s.documents.length
    || s.documents.some(d => !d.id || d.payment_request_id !== requestId || typeof d.document_category !== "string"
      || typeof d.upload_status !== "string" || typeof d.safe_filename !== "string")) fail("document membership not verifiable");
  if (s.documents.some(d => !d.deleted_at && d.document_category === "RETURN_PROOF" && d.document_purpose == null
    && d.upload_status === "PERMANENT" && !["REQUEST", "ALLOCATION"].includes(d.scope_type ?? ""))) fail("unknown return proof scope", RETIREMENT_UNAVAILABLE_MESSAGE);
  const docs = eligible(s, requestId);
  const used = new Set<string>();
  for (const m of r.movements) {
    if (!m.document_ids.length || m.document_ids.length > 5 || !m.splits.length
      || m.splits.some(split => !/^\d+\.\d{2}$/.test(split.amount) || BigInt(split.amount.replace(".", "")) <= BigInt(0)
        || !r.sources.some(source => source.source_allocation_id === split.source_allocation_id && source.origin_execution_id === split.origin_execution_id)))
      fail("movement without verifiable positive sources", RETIREMENT_UNAVAILABLE_MESSAGE);
    for (const id of m.document_ids) {
      if (used.has(id) || !docs.some(d => d.id === id)) fail("foreign, ineligible or shared proof across movements", RETIREMENT_UNAVAILABLE_MESSAGE);
      used.add(id);
    }
  }
}
async function fresh(io: RetirementIO, c: RetirementContext, signal: AbortSignal,
  observe?: (s: RetirementSnapshot) => void): Promise<RetirementSnapshot> {
  assertContext(io, c, signal);
  const s = await io.read(c.requestId, signal);
  assertContext(io, c, signal);
  if (s?.settlement?.settlement.status !== c.status) fail("request status changed on the server");
  observe?.(s);
  validateSnapshot(s, c.requestId);
  return s;
}

/** El contrato v2 por sí solo no confirma que el servidor exponga el resultado actual. */
async function freshForRetirement(io: RetirementIO, c: RetirementContext, signal: AbortSignal,
  observe?: (s: RetirementSnapshot) => void): Promise<RetirementSnapshot> {
  const s = await fresh(io, c, signal, observe);
  if (!["RETURN", "EXACT", "EXCESS"].includes(s.refund.current_outcome ?? ""))
    fail("current settlement outcome not exposed");
  return s;
}

/** Adaptador de los recursos existentes; nunca usa caché de hooks como autoridad. */
export const retirementApi = {
  async read(requestId: string, signal: AbortSignal): Promise<RetirementSnapshot> {
    const options = { signal, cache: "no-store" as const };
    const [refund, documents, report, settlement] = await Promise.all([
      readGlobalRefund(requestId, signal), api.get<RequestDocument[]>(`/requests/${requestId}/documents`, options),
      api.get<RequestRenditionReport>(`/requests/${requestId}/rendition-report`, options),
      api.get<SettlementContextResponse>(`/requests/${requestId}/settlement-context`, options),
    ]);
    if (refund.legacy_blocked) fail("legacy refund must be adopted before retirement", RETIREMENT_UNAVAILABLE_MESSAGE);
    return { refund: refund as GlobalRefundCurrentRead, documents, report, settlement };
  },
  patch: patchGlobalRefund,
  deleteDocument: (requestId: string, id: string, signal: AbortSignal) => api.delete<void>(`/requests/${requestId}/documents/${id}`, { signal }),
  newKey: () => crypto.randomUUID(),
};

export async function previewRefundRetirement(io: RetirementIO, signal: AbortSignal): Promise<RetirementPreview> {
  const context = copy(io.currentContext());
  const snapshot = copy(await freshForRetirement(io, context, signal));
  const documents = eligible(snapshot, context.requestId);
  return { context, snapshot, documents, movements: snapshot.refund.movements,
    signature: JSON.stringify([financialSignature(snapshot), documents]) };
}

/** Captura consentimiento y bytes una sola vez. No guarda el gasto ni modifica fuentes. */
export function confirmRefundRetirement(io: RetirementIO, input: RetirementPreview, consent: RetirementConsent): RetirementSession {
  const preview = copy(input);
  const ids = preview.documents.map(d => d.id);
  const movements = preview.movements.map(m => m.id);
  if (!consent.confirmed || !sameIds(ids, consent.documentIds) || !sameIds(movements, consent.movementIds)) fail("consent does not match the full previewed list");
  if (movements.length && (consent.confirmed_not_bank_transfer !== true || !consent.reason.trim() || consent.reason.trim().length > 1000))
    fail("reason of 1-1000 chars and explicit not-bank-transfer declaration required", RETIREMENT_CONSENT_MESSAGE);
  if (movements.length && (!preview.snapshot.refund.refund_id || !canWriteRefundEvidence(preview.snapshot.refund))) fail("evidence contract v2 is not writable", RETIREMENT_UNAVAILABLE_MESSAGE);
  const r = preview.snapshot.refund;
  const command: PatchGlobalRefundEvidenceInput | null = movements.length ? {
    evidence_contract_version: 2, command_intent: "RETIREMENT_ONLY", movements: [], remove_movement_ids: movements,
    retirement_confirmations: movements.map(movement_id => ({ movement_id, reason: consent.reason.trim(), confirmed_not_bank_transfer: consent.confirmed_not_bank_transfer })),
    reconcile_plan_fingerprint: r.plan_fingerprint, expected_report_revision: r.report_revision,
    expected_refund_revision: r.revision, idempotency_key: io.newKey(),
  } : null;
  const bytes = command ? JSON.stringify(command) : null;
  let state: RetirementProgress = { phase: RETIREMENT_PHASE.CONFIRMED, deletedDocumentIds: [], pendingDocumentIds: ids,
    command, receiptKnown: !command, current: null };
  let guard: RetirementSnapshot | null = null;
  let started = false;
  let busy = false;
  let unknownDelete: string | null = null;
  const observeDeleted = (s: RetirementSnapshot) => {
    if (!state.receiptKnown || !Array.isArray(s.documents)
      || s.documents.some(d => !d.id || d.payment_request_id !== preview.context.requestId)
      || new Set(s.documents.map(d => d.id)).size !== s.documents.length) return;
    // Una baja ya observada sigue siendo cierta aunque otro control impida continuar.
    for (const id of [...state.pendingDocumentIds]) if (!s.documents.some(d => d.id === id && !d.deleted_at)) {
      state.deletedDocumentIds.push(id);
      state.pendingDocumentIds = state.pendingDocumentIds.filter(value => value !== id);
      if (unknownDelete === id) unknownDelete = null;
    }
  };
  const progress = () => ({ ...state, current: copy(state.current), command: copy(command), deletedDocumentIds: [...state.deletedDocumentIds], pendingDocumentIds: [...state.pendingDocumentIds] });
  const released = (s: RetirementSnapshot) => {
    if (s.refund.refund_id !== r.refund_id || sourceSignature(s) !== sourceSignature(preview.snapshot)
      || s.refund.movements.length || s.refund.registered !== "0.00"
      || s.refund.pending !== s.refund.required
      || s.refund.sources.some(row => row.registered_return_amount !== "0.00" || row.remaining_return_amount !== row.required_return_amount)
      || retirementMaterialSignature(s) !== retirementMaterialSignature(preview.snapshot)) fail("plan or sources changed, or movements reappeared");
    if (s.refund.revision !== (command ? (BigInt(r.revision) + BigInt(1)).toString() : r.revision)) fail("retirement revision mismatch");
    if (command && s.refund.captured_plan_fingerprint !== command.reconcile_plan_fingerprint)
      fail("captured plan fingerprint does not confirm the retirement");
    const baseline = guard ?? preview.snapshot;
    const removed = baseline.documents.filter(d => !d.deleted_at && ids.includes(d.id)
      && !s.documents.some(current => current.id === d.id && !current.deleted_at)).map(d => d.id);
    if (JSON.stringify(activeInputDocuments(s)) !== JSON.stringify(activeInputDocuments(baseline, removed)))
      fail("a proof or other settlement evidence changed");
    // Solo una baja confirmada permite cambiar hashes; nunca adoptar deriva sin efecto conocido.
    if (!removed.length && (s.refund.plan_fingerprint !== baseline.refund.plan_fingerprint
      || s.refund.source_fingerprint !== baseline.refund.source_fingerprint
      || s.refund.report_revision !== baseline.refund.report_revision)) fail("source revision changed without a confirmed removal");
    if (guard && s.refund.captured_plan_fingerprint !== guard.refund.captured_plan_fingerprint)
      fail("captured plan fingerprint changed");
    const remaining = eligible(s, preview.context.requestId).map(d => d.id);
    if (remaining.some(id => !ids.includes(id))) fail("new eligible proofs require another confirmation");
  };
  async function advance(signal: AbortSignal, replay = false, retryDelete = false, verifyOnly = false): Promise<RetirementProgress> {
    if (busy) fail("retirement already running", "El retiro ya está en curso. Espera a que termine.");
    busy = true;
    try {
      const first = !started;
      let s = await freshForRetirement(io, preview.context, signal, observeDeleted);
      if (!started) {
        if (JSON.stringify([financialSignature(s), eligible(s, preview.context.requestId)]) !== preview.signature) fail("preview changed since confirmation");
        started = true;
      }
      if (!state.receiptKnown && command) {
        if (verifyOnly || retryDelete || !first && !replay) {
          state.current = s;
          return progress(); // Verificar nunca convierte un commit desconocido en permiso de DELETE.
        }
        if (!canWriteRefundEvidence(s.refund)) fail("evidence contract v2 write capability changed", RETIREMENT_UNAVAILABLE_MESSAGE);
        state.phase = RETIREMENT_PHASE.RETIRING;
        try {
          assertContext(io, preview.context, signal);
          await io.patch(preview.context.requestId, JSON.parse(bytes!) as PatchGlobalRefundEvidenceInput, signal);
          state.receiptKnown = true;
        } catch (error) {
          state.phase = error instanceof ApiRequestError && error.status < 500 ? RETIREMENT_PHASE.BLOCKED : RETIREMENT_PHASE.UNKNOWN_COMMIT;
          state.error = error;
          return progress();
        }
        s = await freshForRetirement(io, preview.context, signal, observeDeleted);
      }
      state.phase = RETIREMENT_PHASE.VERIFYING;
      released(s);
      guard = s;
      state.current = s;
      state.error = undefined;
      for (const id of [...state.pendingDocumentIds]) {
        // El postflight anterior es el preflight del siguiente paso; no repetir los cuatro GET.
        released(s);
        const doc = s.documents.find(d => d.id === id && !d.deleted_at);
        const original = preview.documents.find(d => d.id === id);
        if (doc && (!original || JSON.stringify(doc) !== JSON.stringify(original))) fail("proof scope or content changed");
        if (doc) {
          if (verifyOnly) { state.phase = RETIREMENT_PHASE.VERIFYING; return progress(); }
          if (unknownDelete === id && !retryDelete) { state.phase = RETIREMENT_PHASE.UNKNOWN_COMMIT; state.current = s; return progress(); }
          state.phase = RETIREMENT_PHASE.DELETING;
          assertContext(io, preview.context, signal);
          unknownDelete = id;
          try { await io.deleteDocument(preview.context.requestId, id, signal); }
          catch (error) {
            state.error = error;
            if (error instanceof ApiRequestError && error.status < 500) { unknownDelete = null; state.phase = RETIREMENT_PHASE.BLOCKED; return progress(); }
            unknownDelete = id;
          }
          s = await freshForRetirement(io, preview.context, signal, observeDeleted);
          released(s);
          if (s.documents.some(d => d.id === id && !d.deleted_at)) {
            unknownDelete = id;
            state.phase = RETIREMENT_PHASE.UNKNOWN_COMMIT;
            return progress();
          }
        }
        unknownDelete = null;
        if (!state.deletedDocumentIds.includes(id)) state.deletedDocumentIds = [...state.deletedDocumentIds, id];
        state.pendingDocumentIds = state.pendingDocumentIds.filter(value => value !== id);
        state.current = s;
        guard = s; // DELETE invalida el sello del informe: solo aceptar su lectura posterior.
      }
      state.phase = RETIREMENT_PHASE.EXPENSE_UNSAVED;
      state.error = undefined;
    } catch (error) {
      state.error = error;
      state.current = null;
      state.phase = signal.aborted ? RETIREMENT_PHASE.CANCELLED : RETIREMENT_PHASE.BLOCKED;
    } finally { busy = false; }
    return progress();
  }
  return {
    run: signal => started ? Promise.resolve(progress()) : advance(signal),
    resume: (action, signal) => advance(signal, action === "REPLAY_IDENTICAL", action === "RETRY_VERIFIED_DELETE", action === "VERIFY"),
    progress,
    continuation: () => state.phase === RETIREMENT_PHASE.EXPENSE_UNSAVED ? {
      context: copy(preview.context), rootId: r.refund_id, sourceSignature: sourceSignature(preview.snapshot), cascadeConfirmed: true,
    } : null,
  };
}

/** Recuperación tras recarga: la UI debe pedir confirmación contextual, nunca llamarlo en cualquier GET. */
export async function confirmEmptyRootResume(io: RetirementIO, confirmed: boolean, signal: AbortSignal): Promise<RetirementContinuation> {
  if (!confirmed) fail("missing contextual resume confirmation");
  const context = copy(io.currentContext());
  const s = await fresh(io, context, signal);
  assertEmpty(s, context.requestId);
  if (!s.refund.refund_id || !s.refund.reconciliation_required) fail("no empty refund root pending reconciliation");
  return { context, rootId: s.refund.refund_id, sourceSignature: sourceSignature(s), cascadeConfirmed: true };
}
function assertEmpty(s: RetirementSnapshot, requestId: string): void {
  if (s.refund.movements.length || eligible(s, requestId).length || s.refund.registered !== "0.00"
    || !s.refund.accepted_rows_coherent || !s.refund.coherence.accepted_rows_coherent || s.refund.coherence.state !== "COHERENT"
    || s.refund.required !== "0.00" || s.refund.pending !== "0.00"
    || !["EXACT", "EXCESS"].includes(s.refund.current_outcome ?? "")) fail("server does not confirm EXACT/EXCESS without movements or proofs");
}
/** Solo después de Guardar: también recupera una raíz vacía tras recargar el diálogo. */
export async function prepareExpenseSaveReconciliation(io: RetirementIO, signal: AbortSignal,
  previous?: RetirementSnapshot | null, capturedCommand?: PatchGlobalRefundEvidenceInput,
  expectedIntent?: RetirementContinuation | null): Promise<RetirementContinuation | null> {
  return (await prepareEmptyRootReconciliation(io, signal, previous, capturedCommand, expectedIntent)).intent;
}
async function prepareEmptyRootReconciliation(io: RetirementIO, signal: AbortSignal,
  previous?: RetirementSnapshot | null, capturedCommand?: PatchGlobalRefundEvidenceInput,
  expectedIntent?: RetirementContinuation | null) {
  const context = copy(io.currentContext());
  if (expectedIntent) assertContext(io, expectedIntent.context, signal);
  const s = await fresh(io, context, signal);
  if (expectedIntent && (s.refund.refund_id !== expectedIntent.rootId || sourceSignature(s) !== expectedIntent.sourceSignature))
    fail("root or sources of the pending reconciliation changed");
  if (previous && (s.refund.refund_id !== previous.refund.refund_id || sourceSignature(s) !== sourceSignature(previous)))
    fail("root or sources changed after the retirement");
  if (!capturedCommand && (!s.refund.refund_id || s.refund.current_outcome === "RETURN")) return { intent: null, snapshot: s };
  // Un resultado ausente nunca se sustituye por el resultado histórico de rexan.
  assertEmpty(s, context.requestId);
  if (!s.refund.reconciliation_required) {
    if (capturedCommand && (s.refund.captured_plan_fingerprint !== capturedCommand.reconcile_plan_fingerprint
      || s.refund.plan_fingerprint !== capturedCommand.reconcile_plan_fingerprint
      || s.refund.report_revision !== capturedCommand.expected_report_revision
      || s.refund.revision !== (BigInt(capturedCommand.expected_refund_revision) + BigInt(1)).toString()))
      fail("read does not confirm the captured reconciliation");
    return { intent: null, snapshot: s };
  }
  const intent: RetirementContinuation = { context, rootId: s.refund.refund_id, sourceSignature: sourceSignature(s), cascadeConfirmed: true };
  return { intent, snapshot: s };
}
/** Preparación y ejecución inmediatas tras Guardar, sin otra decisión del usuario entre ambas. */
export async function reconcileExpenseSave(io: RetirementIO, signal: AbortSignal,
  previous?: RetirementSnapshot | null, capturedCommand?: PatchGlobalRefundEvidenceInput,
  expectedIntent?: RetirementContinuation | null) {
  const prepared = await prepareEmptyRootReconciliation(io, signal, previous, capturedCommand, expectedIntent);
  const intent = expectedIntent ?? prepared.intent;
  if (!prepared.intent || !intent) return { intent, result: null };
  // La lectura pertenece solo a esta llamada. La recuperación de un comando conserva su preflight fresco.
  const result = capturedCommand
    ? await reconcileEmptyRootAfterExpenseSave(io, intent, true, signal, capturedCommand)
    : await executeEmptyRootReconciliation(io, intent, true, signal, undefined, prepared.snapshot);
  return { intent, result };
}
/** Ante UNKNOWN_COMMIT, solo continuar explícitamente pasando el command devuelto, nunca generar otra clave. */
export async function reconcileEmptyRootAfterExpenseSave(io: RetirementIO, intent: RetirementContinuation,
  expenseSaveSucceeded: boolean, signal: AbortSignal, replayCommand?: PatchGlobalRefundEvidenceInput): Promise<RetirementProgress> {
  return executeEmptyRootReconciliation(io, intent, expenseSaveSucceeded, signal, replayCommand);
}
async function executeEmptyRootReconciliation(io: RetirementIO, intent: RetirementContinuation,
  expenseSaveSucceeded: boolean, signal: AbortSignal, replayCommand?: PatchGlobalRefundEvidenceInput,
  preparedSnapshot?: RetirementSnapshot): Promise<RetirementProgress> {
  let command: PatchGlobalRefundEvidenceInput | null = null;
  let current: RetirementSnapshot | null = null;
  let receiptKnown = false;
  let writing = false;
  try {
    if (!expenseSaveSucceeded || intent.cascadeConfirmed !== true) fail("explicit expense save required before reconciliation");
    assertContext(io, intent.context, signal);
    current = preparedSnapshot ?? await fresh(io, intent.context, signal);
    if (current.refund.refund_id !== intent.rootId || sourceSignature(current) !== intent.sourceSignature) fail("root or sources changed");
    assertEmpty(current, intent.context.requestId);
    if (!intent.rootId || !current.refund.reconciliation_required && !replayCommand) return { phase: RETIREMENT_PHASE.SKIPPED, current, command,
      receiptKnown, deletedDocumentIds: [], pendingDocumentIds: [] };
    if (!canWriteRefundEvidence(current.refund)) fail("evidence contract v2 is not writable", RETIREMENT_UNAVAILABLE_MESSAGE);
    const r = current.refund;
    const material = retirementMaterialSignature(current);
    command = replayCommand ? copy(replayCommand) : { evidence_contract_version: 2, movements: [], remove_movement_ids: [], reconcile_plan_fingerprint: r.plan_fingerprint,
      expected_report_revision: r.report_revision, expected_refund_revision: r.revision, idempotency_key: io.newKey() };
    if (command.command_intent !== undefined || command.retirement_confirmations !== undefined || command.legacy_conversion !== undefined
      || command.movements.length || command.remove_movement_ids.length || command.evidence_contract_version !== 2
      || command.reconcile_plan_fingerprint !== r.plan_fingerprint
      || ![command.expected_refund_revision, (BigInt(command.expected_refund_revision) + BigInt(1)).toString()].includes(r.revision)) fail("captured command does not match this reconciliation");
    assertContext(io, intent.context, signal);
    writing = true;
    await io.patch(intent.context.requestId, command, signal);
    receiptKnown = true;
    current = await fresh(io, intent.context, signal);
    assertEmpty(current, intent.context.requestId);
    if (!canWriteRefundEvidence(current.refund) || retirementMaterialSignature(current) !== material
      || current.refund.refund_id !== intent.rootId || sourceSignature(current) !== intent.sourceSignature
      || current.refund.revision !== (BigInt(command.expected_refund_revision) + BigInt(1)).toString()
      || current.refund.plan_fingerprint !== r.plan_fingerprint || current.refund.source_fingerprint !== r.source_fingerprint
      || current.refund.reconciliation_required || current.refund.captured_plan_fingerprint !== r.plan_fingerprint) fail("reconciliation not verified");
    return { phase: RETIREMENT_PHASE.RECONCILED, current, command, receiptKnown, deletedDocumentIds: [], pendingDocumentIds: [] };
  } catch (error) {
    const unknown = writing && !receiptKnown && !(error instanceof ApiRequestError && error.status < 500);
    return { phase: unknown ? RETIREMENT_PHASE.UNKNOWN_COMMIT : RETIREMENT_PHASE.BLOCKED,
      current, command, receiptKnown, error, deletedDocumentIds: [], pendingDocumentIds: [] };
  }
}
