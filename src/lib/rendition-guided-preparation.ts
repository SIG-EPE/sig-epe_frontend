import { formatRequestCurrency } from "@/lib/requests";
import { eligibleRefundProof } from "@/lib/global-refund-draft";
import type { GlobalRefundReadBase } from "@/types/global-refund";
import type { RequestDocument } from "@/types/requests";
import type { SettlementPendingItem, SettlementProgressTask } from "@/lib/settlement-preparation-vm";
import { SETTLEMENT_PREPARATION_STEP } from "@/lib/settlement-preparation-vm";

export const REFUND_GUIDANCE_REASON = {
  AMOUNT: "amount", JUSTIFICATION: "justification", PROOF: "proof", DISTRIBUTION: "distribution",
  SAVE: "save", REVIEW: "review", UNAVAILABLE: "unavailable",
} as const;
export type RefundGuidanceReason = (typeof REFUND_GUIDANCE_REASON)[keyof typeof REFUND_GUIDANCE_REASON];
export const GUIDED_CHECKLIST_STATUS = { OK: "ok", BLOCKER: "blocker", WARNING: "warning" } as const;

/** Solo presentación: no contiene el borrador, identidad fiscal ni referencias bancarias. */
export interface RefundDraftGuidance {
  context: object;
  requestId: string;
  reason: RefundGuidanceReason;
  operationId?: string;
  targetId: string;
  explanation: string;
}

export interface RenditionGuidedItem {
  id: string;
  code: string;
  title: string;
  description: string;
  responsible: string;
  status: (typeof GUIDED_CHECKLIST_STATUS)[keyof typeof GUIDED_CHECKLIST_STATUS];
  allocationId?: string;
  rowId?: string;
  documentId?: string;
}

/** Texto único cuando la rendición no deja dinero por devolver (EXACT o EXCESS). */
export const NO_REFUND_OWED_MESSAGE = "No tienes que devolver dinero.";
/** Mismo texto que el resumen de devolución cuando el monto aún es provisional. */
export const REFUND_PROVISIONAL_MESSAGE = "Monto provisional: se calcula solo con los comprobantes agregados al informe. Agrega los comprobantes de cada línea POA o márcala «Sin gasto en esta POA» antes de registrar la devolución.";
const GENERATE_READY_MESSAGE = "Ya puedes generar el informe.";

export interface RenditionGuidedFinance {
  loading: boolean;
  error: string | null;
  known: boolean;
  coherent: boolean;
  legacyBlocked: boolean;
  reconciliationRequired: boolean;
  noRefundRequired: boolean;
  /** EXACT o EXCESS sin depósitos guardados, aunque falte revisar gastos: no se habla de devolución. */
  refundNotOwed?: boolean;
  required: string | null;
  pending: string | null;
  currency: string | null;
  eligibleProofCount: number;
  canFinalize: boolean;
  canSend: boolean | null;
}

export interface RenditionGuidedSnapshot {
  requestId: string;
  /** Identidad opaca de época; nunca una sesión/JWT serializada. */
  context: object;
  /** Versión semántica local, sin incluir el contenido de documentos/filas. */
  frame: string;
  items: RenditionGuidedItem[];
  finance: RenditionGuidedFinance;
  /** Lectura documental actual; null significa desconocido, nunca archivo faltante. */
  proof?: RenditionGuidedProof;
  canEdit: boolean;
  canWriteRefund: boolean;
  canGenerate: boolean;
  generated: boolean;
  generatedAligned: boolean;
  draft?: RefundDraftGuidance | null;
}

export interface RenditionGuidedProof {
  loading: boolean;
  persistedEligibleCount: number | null;
}

/** Solo presentación: no habilita reutilizar el documento en otra operación. */
export function readPersistedRefundProof(requestId: string, documents: RequestDocument[], known: boolean,
  loading: boolean, baseline: GlobalRefundReadBase | null): RenditionGuidedProof {
  if (!known) return { loading, persistedEligibleCount: null };
  const candidates = documents.filter(document => document.payment_request_id === requestId
    && document.document_category === "RETURN_PROOF" && document.document_purpose == null
    && !document.deleted_at && document.upload_status === "PERMANENT");
  const eligible = candidates.filter(document => document.scope_type === "REQUEST" && !document.request_allocation_id
    || baseline && baseline.movements.some(movement => eligibleRefundProof(document, requestId, movement.id, baseline)));
  const unresolved = !baseline && candidates.some(document => document.scope_type === "ALLOCATION");
  return { loading, persistedEligibleCount: eligible.length ? new Set(eligible.map(document => document.id)).size : unresolved ? null : 0 };
}

export interface RenditionGuidedProjection {
  context: object;
  frame: string;
  detail: RenditionGuidedItem[];
  proof: SettlementProgressTask | null;
  refund: SettlementProgressTask;
  report: SettlementProgressTask;
  send: SettlementProgressTask;
  pending: SettlementProgressTask[];
}

const DRAFT_LABEL: Record<RefundGuidanceReason, string> = {
  amount: "Completar importe de devolución", justification: "Completar justificación de devolución",
  proof: "Vincular constancia", distribution: "Revisar distribución", save: "Guardar devolución",
  review: "Revisar cambios de devolución", unavailable: "Consultar estado de devolución",
};

function action(id: string, label: string, message: string, targetId: string, targetStep: SettlementPendingItem["targetStep"] = SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT,
  allocationId: string | null = null): SettlementPendingItem {
  return { id, label, message, targetId, targetStep, allocationId };
}

/** No deduplicar solo por código: varias POA pueden tener el mismo pendiente. */
export function guidedItemKey(item: RenditionGuidedItem): string {
  return JSON.stringify([item.code, item.allocationId, item.rowId, item.documentId, item.status, item.description]);
}

export function guidedDetail(items: RenditionGuidedItem[]): RenditionGuidedItem[] {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = guidedItemKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.code.localeCompare(b.code) || guidedItemKey(a).localeCompare(guidedItemKey(b)));
}

/** Solo permite retirar el panel tras comprobar paridad de TODAS las entradas. */
export function hasGuidedChecklistCoverage(snapshot: RenditionGuidedSnapshot, replacement: Pick<RenditionGuidedProjection, "context" | "frame" | "detail">): boolean {
  const keys = new Set(replacement.detail.map(guidedItemKey));
  return snapshot.context === replacement.context && snapshot.frame === replacement.frame
    && snapshot.items.every(item => keys.has(guidedItemKey(item)));
}

/** Título del pendiente de un gasto que ya no coincide con su comprobante; también decide adónde lleva. */
export const ROW_SOURCE_REVIEW_TITLE = "Revisar comprobante del gasto";

function itemTask(item: RenditionGuidedItem, editable: boolean): SettlementProgressTask {
  const STEP = SETTLEMENT_PREPARATION_STEP;
  const source = item.title === ROW_SOURCE_REVIEW_TITLE;
  const documentCodes = ["ALLOCATION_WITHOUT_ROWS", "MISSING_ALLOCATION_COVERAGE", "UNCONFIRMED_RECEIPTS_PENDING", "UNCONFIRMED_RECEIPT_EVIDENCE"];
  const documents = documentCodes.includes(item.code);
    const label = documents ? "Revisar comprobantes" : item.code === "LINE_RETURN_MISSING_EXECUTION"
    ? "Revisar fuente del anticipo con GIOF" : "Revisar pendiente del informe";
  return { id: `checklist-${item.id}`, label, state: "review", explanation: item.description,
    ...(editable ? { action: action(item.id, label, item.description,
      source && item.documentId ? `request-document-${item.documentId}` : source && item.rowId ? `rendition-row-${item.rowId}`
        : documents && item.allocationId ? `settlement-documents-${item.allocationId}` : "rendition-guided-checklist",
      documents || source && item.documentId ? STEP.REGISTER_RECEIPTS : STEP.GENERATE_AND_SUBMIT, item.allocationId ?? null) } : {}) };
}

/** Proyección del checklist/capacidades existentes, nunca autoridad financiera. */
export function projectRenditionGuidance(snapshot: RenditionGuidedSnapshot, draft: RefundDraftGuidance | null | undefined = snapshot.draft): RenditionGuidedProjection {
  const STEP = SETTLEMENT_PREPARATION_STEP;
  const f = snapshot.finance;
  const financeKnown = !f.loading && !f.error && f.known;
  const persistedProofCount = snapshot.proof?.persistedEligibleCount ?? null;
  // Un archivo guardado sigue acreditado; su ausencia no exige devolución si
  // todavía no se conoce el resultado financiero (puede ser EXACT).
  const proofCount = !financeKnown && persistedProofCount === 0 ? null : persistedProofCount;
  const notOwed = !f.loading && !f.error && f.known && !f.legacyBlocked && f.refundNotOwed === true;
  const noRefund = notOwed || !f.loading && !f.error && f.known && f.coherent && !f.legacyBlocked
    && !f.reconciliationRequired && f.noRefundRequired;
  // Misma condición que la tarea «Revisar fuente y datos del informe»: mientras no hay coherencia, el servidor rechaza la constancia.
  const linesFirst = financeKnown && !f.legacyBlocked && !notOwed && (f.reconciliationRequired || !f.coherent);
  const proof: SettlementProgressTask | null = noRefund ? null : {
    id: "refund-proof", label: proofCount === null ? "Verificar constancia de devolución" : "Adjuntar constancia de devolución",
    state: proofCount === null ? f.loading || snapshot.proof?.loading ? "checking" : "review" : proofCount > 0 ? "complete" : "pending",
    explanation: !financeKnown && proofCount === null ? "Consulta el estado actual de devolución antes de determinar si requiere constancia."
      : proofCount === null ? "Consulta la lectura actual de Documentos para verificar la constancia."
      : proofCount > 0 ? "La constancia está guardada. Esto no registra la devolución ni autentica una transferencia bancaria."
      : linesFirst ? "Primero resuelve los pendientes de las líneas POA y del informe. Después podrás adjuntar la constancia."
      : "Adjunta una constancia de esta rendición en Documentos antes de registrar la devolución.",
    ...(proofCount === 0 && !linesFirst && snapshot.canEdit && snapshot.canWriteRefund ? { action: action("refund-proof", "Adjuntar constancia de devolución",
      "Adjunta la constancia desde Documentos.", "global-return-proof-upload", STEP.REGISTER_RECEIPTS) }
      : financeKnown && proofCount === null && !snapshot.proof?.loading && snapshot.canEdit ? { action: action("refund-proof-read", "Verificar constancia de devolución",
        "Consulta la lectura actual de Documentos.", "documents", STEP.REGISTER_RECEIPTS) } : {}),
  };
  const activeDraft = draft?.context === snapshot.context && draft.requestId === snapshot.requestId ? draft : null;
  const detail = guidedDetail(snapshot.items);
  const pending = detail.filter(item => item.status === "blocker" && item.code !== "generated-report" && item.code !== "GLOBAL_REPORT_NOT_READY")
    .map(item => itemTask(item, snapshot.canEdit));
  let label = "Consultar estado de devolución";
  let explanation = f.error ?? "No se pudieron determinar los pendientes de devolución. Consulta el estado actual.";
  let targetId = "global-refund-refresh";
  let targetStep: SettlementPendingItem["targetStep"] = STEP.GENERATE_AND_SUBMIT;
  let state: SettlementProgressTask["state"] = f.loading ? "checking" : "review";
  let writable = true;
  if (!f.loading && !f.error && f.known) {
    if (f.legacyBlocked) {
      label = "Revisar devolución anterior con el responsable autorizado";
      explanation = "Los registros anteriores requieren revisión y conciliación explícita; adjuntar una constancia no los convierte en operaciones globales.";
      targetId = "global-refund-legacy";
      writable = snapshot.canWriteRefund;
    } else if (notOwed) {
      // Los gastos por revisar ya tienen su propio pendiente: aquí no se habla de registrar la devolución.
      label = "No requiere devolución";
      explanation = NO_REFUND_OWED_MESSAGE;
      state = "complete";
    } else if (f.reconciliationRequired || !f.coherent) {
      label = "Revisar fuente y datos del informe";
      explanation = "Revisa los datos y vínculos de la fuente antes de registrar la devolución. No se concilian automáticamente.";
      targetId = "rendition-guided-checklist";
    } else if (activeDraft) {
      label = DRAFT_LABEL[activeDraft.reason]; explanation = activeDraft.explanation; targetId = activeDraft.targetId;
      writable = snapshot.canWriteRefund;
    } else if (f.noRefundRequired) {
      label = "No requiere devolución";
      explanation = NO_REFUND_OWED_MESSAGE;
      state = "complete";
    } else if (f.canFinalize) {
      label = "Devolución registrada";
      explanation = "La devolución registrada cubre el monto por devolver.";
      state = "complete";
    } else if (f.required !== null && f.pending !== null && Number(f.required) > 0) {
      const amount = formatRequestCurrency(Number(f.pending), f.currency);
      label = `Distribuir devolución: ${f.pending === f.required ? "" : "faltan "}${amount}`;
      explanation = proofCount === null ? "Verifica la constancia en la lectura actual de Documentos."
        : proofCount === 0 ? "Primero adjunta la constancia en Documentos. La operación se registra por separado."
        : "Distribuye el importe en la tabla por fuente POA, añade la justificación y selecciona las constancias. Los cambios sin guardar no acreditan cobertura.";
      targetId = "global-refund-first-amount";
      writable = snapshot.canWriteRefund && proofCount !== null && proofCount > 0;
    }
  }
  if (!snapshot.canEdit && state !== "complete" && !f.error) {
    writable = false;
    explanation += " El contexto actual es de solo lectura; revisa el informe con el responsable autorizado.";
  }
  const refund: SettlementProgressTask = { id: "refund", label, state, explanation,
    ...(state === "review" && writable ? { action: action("refund", label, explanation, targetId, targetStep) } : {}) };
  const aligned = snapshot.generatedAligned && !activeDraft;
  const canGenerate = snapshot.canGenerate && !activeDraft;
  const reportLabel = aligned ? "Informe generado" : snapshot.generated ? "Generar informe actualizado" : "Generar informe";
  const report: SettlementProgressTask = { id: "report", label: reportLabel,
    state: aligned ? "complete" : "pending",
    explanation: aligned ? "El informe generado coincide con la lectura actual. El envío se comprueba por separado."
      : canGenerate ? GENERATE_READY_MESSAGE
      : refund.state !== "complete" && pending.length === 0 ? "Antes de generar, registra la devolución."
      : "Antes de generar, resuelve los pendientes del informe.",
    ...(!aligned && canGenerate ? {
      action: action("generate", reportLabel, GENERATE_READY_MESSAGE, "rendition-generate"),
    } : {}) };
  const sendConfirmed = aligned && f.canSend === true;
  const send: SettlementProgressTask = { id: "send", label: sendConfirmed ? "Listo para enviar a revisión" : "Se comprobará al enviar",
    state: sendConfirmed ? "complete" : "review", explanation: sendConfirmed
      ? "Ya puedes enviar el informe a revisión."
      : "Al enviar revisaremos que todo esté en orden." };
  return { context: snapshot.context, frame: snapshot.frame, detail, proof, refund, report, send, pending };
}
