import {
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_PURPOSE,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_RENDITION_REPORT_STATUS,
  REQUEST_STATUS,
  type PaymentRequest,
  type RequestFormRequest,
  type RequestFormAllocation,
  type RequestAllocation,
  type RequestDocument,
  type RequestReceiptReview,
  type RequestRenditionReport,
} from "@/types/requests";
import { hasUniqueFileRow, isAcceptedFileManualRow, isFileManualEligible, isStrictExpenseDay, strictExpenseAmount } from "@/lib/file-manual-expense";
import { toMoneyCents } from "@/lib/requests";
import { currentPaidPrincipal, hasKnownNoRefund } from "@/lib/global-refund";
import type { GlobalRefundRead } from "@/types/global-refund";
import { NO_REFUND_OWED_MESSAGE, projectRenditionGuidance, type RenditionGuidedSnapshot, type RenditionGuidedProjection } from "@/lib/rendition-guided-preparation";

export const SETTLEMENT_PREPARATION_STEP = {
  REVIEW_ADVANCE: "review-advance",
  REGISTER_RECEIPTS: "register-receipts",
  GENERATE_AND_SUBMIT: "generate-and-submit",
} as const;

export type SettlementPreparationStep =
  (typeof SETTLEMENT_PREPARATION_STEP)[keyof typeof SETTLEMENT_PREPARATION_STEP];

export const SETTLEMENT_PREPARATION_STEP_STATE = {
  COMPLETED: "completed",
  CURRENT: "current",
  PENDING: "pending",
} as const;

export type SettlementPreparationStepState =
  (typeof SETTLEMENT_PREPARATION_STEP_STATE)[keyof typeof SETTLEMENT_PREPARATION_STEP_STATE];

export const SETTLEMENT_LINE_TASK_STATE = {
  NEEDS_RECEIPT: "needs-receipt",
  PROCESSING: "processing",
  NEEDS_CONFIRMATION: "needs-confirmation",
  NEEDS_REPORT_ROW: "needs-report-row",
  COMPLETE: "complete",
} as const;

export type SettlementLineTaskState =
  (typeof SETTLEMENT_LINE_TASK_STATE)[keyof typeof SETTLEMENT_LINE_TASK_STATE];

export const SETTLEMENT_PREPARATION_CTA = {
  WAIT_FOR_DATA: "wait-for-data",
  LOCKED: "locked",
  RESOLVE_PENDING: "resolve-pending",
  CONTINUE: "continue",
  GENERATE: "generate",
  SUBMIT: "submit",
} as const;

export type SettlementPreparationCtaKind =
  (typeof SETTLEMENT_PREPARATION_CTA)[keyof typeof SETTLEMENT_PREPARATION_CTA];

export interface SettlementPreparationStepItem {
  id: SettlementPreparationStep;
  label: string;
  state: SettlementPreparationStepState;
}

export interface SettlementLineTask {
  id: string;
  label: string;
  amount: number;
  state: SettlementLineTaskState;
  nextAction: string | null;
  blocker: string | null;
}

export interface SettlementPendingItem {
  id: string;
  label: string;
  message: string;
  targetStep: SettlementPreparationStep;
  allocationId: string | null;
  targetId?: string;
  /** Frase con verbo al inicio para «Siguiente acción»; sin ella se usa la etiqueta. */
  instruction?: string;
}

export interface SettlementPreparationReadiness {
  isReady: boolean;
  pendingCount: number;
}

export interface SettlementPreparationTotals {
  allocatedAmount: number;
  reportedAmount: number;
  differenceAmount: number;
  currency: string | null;
  /** Devolución que ya informa la lectura global: reemplaza al saldo para no contradecirla. */
  refund?: { amount: number; provisional: boolean };
}

export interface SettlementPreparationLocks {
  isEditable: boolean;
  isReportLocked: boolean;
  canUpload: boolean;
  canGenerate: boolean;
  canSubmit: boolean;
}

export interface SettlementPreparationCta {
  kind: SettlementPreparationCtaKind;
  label: string;
  targetStep: SettlementPreparationStep | null;
  disabled: boolean;
  reason: string | null;
}

export interface SettlementPreparationExtras {
  hasBlocker: boolean;
}

export const SETTLEMENT_PROGRESS_STATE = {
  COMPLETE: "complete",
  PENDING: "pending",
  CHECKING: "checking",
  REVIEW: "review",
} as const;

export interface SettlementProgressTask {
  id: string;
  label: string;
  state: (typeof SETTLEMENT_PROGRESS_STATE)[keyof typeof SETTLEMENT_PROGRESS_STATE];
  explanation: string;
  metrics?: SettlementProgressMetric[];
  action?: SettlementPendingItem;
}

export interface SettlementProgressMetric {
  id: string;
  label: string;
  emptyLabel: string;
  completed: number | null;
  total: number | null;
  requiresReview: boolean;
}

export interface SettlementPreparationProgress {
  resourceError?: boolean;
  guided?: RenditionGuidedProjection;
  noRefundRequired?: boolean;
  /** Solo con la rendición observada: comentarios abiertos de GIOF (puede ser una lista vacía). */
  observation?: { comments: string[] };
  send?: SettlementProgressTask;
  resourcesReady: boolean;
  totalsAvailable?: boolean;
  pendingInclusionAmount?: number | null;
  tasks: SettlementProgressTask[];
  completedLines?: number | null;
  assignedLines?: number | null;
  includedLines?: number | null;
  lines?: SettlementPoaProgressLine[];
}

export interface SettlementPoaProgressLine {
  id: string;
  assigned: boolean;
  included: boolean;
  label: string;
  explanation: string | null;
}

export interface SettlementPreparationVm {
  activeStep: SettlementPreparationStep;
  steps: SettlementPreparationStepItem[];
  lineTasks: SettlementLineTask[];
  pendingItems: SettlementPendingItem[];
  readiness: SettlementPreparationReadiness;
  totals: SettlementPreparationTotals;
  locks: SettlementPreparationLocks;
  extras: SettlementPreparationExtras;
  cta: SettlementPreparationCta;
  progress?: SettlementPreparationProgress;
}

export interface BuildSettlementPreparationVmInput {
  resourceError?: boolean;
  guidedSnapshot?: RenditionGuidedSnapshot;
  globalRefund?: SettlementFinancialResource;
  request: Pick<RequestFormRequest, "allocations" | "status" | "currency"> & { id?: string;
    observations?: ReadonlyArray<{ comment: string; is_resolved: boolean }> };
  activeStep: SettlementPreparationStep;
  documents: RequestDocument[];
  receipts: RequestReceiptReview[];
  report: RequestRenditionReport | null;
  resourcesReady: boolean;
  requestDataComplete: boolean;
  progressResourcesReady?: boolean;
  documentChecklistComplete: boolean;
  extrasHasBlocker?: boolean;
  guidanceAllocations?: RequestAllocation[];
}

const STEP_LABELS: Record<SettlementPreparationStep, string> = {
  [SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE]: "Revisa el anticipo",
  [SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS]: "Registra comprobantes",
  [SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT]: "Genera y envía",
};

function getAllocations(request: Pick<RequestFormRequest, "allocations">, guidanceAllocations: RequestAllocation[]): RequestFormAllocation[] {
  return (request.allocations?.length ?? 0) > 0 ? request.allocations ?? [] : guidanceAllocations;
}

function getAllocationLabel(allocation: RequestFormAllocation, index: number): string {
  const line = allocation.planning_line ?? allocation.budgetPlanningLine;
  const code = line?.line_code?.trim();
  const description = line?.resource_description?.trim();
  const detail = [code, description].filter(Boolean).join(" — ");
  return detail ? `Línea ${index + 1}: ${detail}` : `Línea POA ${index + 1}`;
}

const PROGRESS_RECEIPT_CATEGORIES: string[] = [REQUEST_DOCUMENT_CATEGORY.RECEIPT, REQUEST_DOCUMENT_CATEGORY.INVOICE, REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT, REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT, REQUEST_DOCUMENT_CATEGORY.OTHER];

/** Archivo de comprobante que todavía se sube o se procesa: ni definitivo ni fallido. */
function isUploadingReceiptDocument(document: RequestDocument): boolean {
  return PROGRESS_RECEIPT_CATEGORIES.includes(document.document_category)
    && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA
    && !document.deleted_at
    // SYNCED is a finished upload elsewhere in the app, not one in progress.
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.SYNCED
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED;
}

function isActiveReceiptDocument(document: RequestDocument, progressOnly = true): boolean {
  if (!progressOnly) return document.document_category === REQUEST_DOCUMENT_CATEGORY.RECEIPT
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED;
  return PROGRESS_RECEIPT_CATEGORIES.includes(document.document_category)
    && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA
    && !document.deleted_at
    && document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT;
}

/**
 * EXACT o EXCESS: la lectura vigente no pide devolver dinero y no hay depósitos guardados que retirar.
 * No exige filas coherentes: esos pendientes se explican aparte, sin hablar de devolución.
 */
export function isRefundNotOwed(data: GlobalRefundRead | null | undefined): boolean {
  return Boolean(data && !data.legacy_blocked && data.required === "0.00" && data.registered === "0.00"
    && data.movements.length === 0);
}

export interface SettlementFinancialResource {
  data: GlobalRefundRead | null;
  loading: boolean;
  error: string | null;
}

// Cuenta archivos persistidos, no selecciones locales ni líneas POA.
function buildDocumentMetrics(documents: RequestDocument[], receipts: RequestReceiptReview[], report: RequestRenditionReport | null,
  allocations: RequestFormAllocation[], ready: boolean): SettlementProgressMetric[] {
  const fiscal: SettlementProgressMetric = { id: "fiscal", label: "Comprobantes fiscales confirmados", emptyLabel: "Sin comprobantes fiscales", completed: 0, total: 0, requiresReview: false };
  const manual: SettlementProgressMetric = { id: "manual", label: "Gastos manuales registrados", emptyLabel: "Sin gastos manuales", completed: 0, total: 0, requiresReview: false };
  const seen = new Set<string>();
  for (const document of documents) {
    if (seen.has(document.id) || document.deleted_at || document.document_purpose === REQUEST_DOCUMENT_PURPOSE.EXTRA
      || document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT) continue;
    seen.add(document.id);
    const category = document.document_category_normalized && document.document_category_normalized !== "OTHER"
      ? document.document_category_normalized : document.document_category;
    const isFiscal = (["INVOICE", "SALES_RECEIPT", "RECEIPT"] as string[]).includes(category);
    const isManual = category === "PROFESSIONAL_FEE_RECEIPT" || category === "CASH_RECEIPT";
    if (!isFiscal && !isManual) continue;
    const metric = isFiscal ? fiscal : manual;
    metric.total!++;
    const reviews = receipts.filter(review => review.receipt.document_id === document.id && review.receipt.request_id === document.payment_request_id);
    if (reviews.length > 1) { metric.requiresReview = true; continue; }
    const review = reviews[0];
    if (isFiscal) {
      if (!review) continue;
      const status = review.receipt.duplicate_status;
      const reviewed = status === "NOT_DUPLICATE_REVIEWED" && review.duplicate_resolution?.action === "NOT_DUPLICATE"
        && review.duplicate_resolution.fresh === true;
      const clear = (status === "CLEAR" || status === "UNIQUE") && !review.duplicate_resolution
        && review.duplicate_classification_reason !== "FISCAL_MATCH" && review.duplicate_candidates.length === 0;
      const classificationValid = (review.receipt.receipt_type === "INVOICE" || review.receipt.receipt_type === "SALES_RECEIPT")
        && (category === "RECEIPT" || category === review.receipt.receipt_type);
      if (!classificationValid || (!clear && !reviewed)) metric.requiresReview = true;
      if (classificationValid && (clear || reviewed) && review.receipt.confirmed_at && review.receipt.confirmed_by_id) metric.completed!++;
    } else {
      const valid = report?.rows.some(row => row.report_id === report.id && row.request_id === report.request_id
        && row.request_id === document.payment_request_id
        && allocations.some(allocation => (allocation.id ?? allocation.budget_planning_line_id) === row.request_allocation_id
          && allocation.currency === report.currency)
        && isAcceptedFileManualRow(row, document, report.currency, review, report.rows));
      if (valid) metric.completed!++;
      else if (!isFileManualEligible(document, review) || report?.rows.some(row => row.request_document_id === document.id)) metric.requiresReview = true;
    }
  }
  return [fiscal, manual].map(metric => ready ? metric : { ...metric, completed: null, total: null, requiresReview: false });
}

// Solo lectura: reutiliza la confirmación fiscal del contador; no crea filas ni habilita acciones.
function pendingInclusionAmount(documents: RequestDocument[], receipts: RequestReceiptReview[], report: RequestRenditionReport | null,
  allocations: RequestFormAllocation[], currency: string | null, ready: boolean): number | null {
  if (!ready || !report || (currency !== "PEN" && currency !== "USD") || report.currency !== currency) return null;
  const activeDocuments = documents.filter(document => isActiveReceiptDocument(document));
  const includedDocuments = activeDocuments.filter(document => report.rows.some(row => row.report_id === report.id
    && row.request_id === report.request_id && (row.request_document_id === document.id
      || receipts.some(review => review.receipt.document_id === document.id && review.receipt.id === row.request_receipt_id))));
  const seen = new Set<string>();
  let cents = 0;
  for (const document of activeDocuments) {
    const fiscal = buildDocumentMetrics([document], receipts, report, allocations, true)[0];
    if (fiscal.completed !== 1 || fiscal.requiresReview) continue;
    const review = receipts.find(item => item.receipt.document_id === document.id)!;
    const receipt = review.receipt;
    const allocationId = receipt.request_allocation_id ?? document.request_allocation_id;
    const allocation = allocations.find(item => item.id === allocationId);
    if (!allocation || receipt.request_id !== report.request_id) continue;
    const physicalId = document.sha256_hash || document.id;
    if (includedDocuments.some(item => item.id === document.id || (document.sha256_hash && item.sha256_hash === document.sha256_hash))
      || seen.has(physicalId)) continue;
    if (document.sha256_hash && activeDocuments.some(other => other.id !== document.id && other.sha256_hash === document.sha256_hash
      && receipts.some(item => item.receipt.document_id === other.id && item.receipt.confirmed_at
        && (item.receipt.currency !== receipt.currency || toMoneyCents(item.receipt.amount) !== toMoneyCents(receipt.amount))))) return null;
    // Una identidad fiscal repetida entre archivos distintos no acredita dos gastos.
    const identity = [receipt.receipt_type, receipt.issuer_document_number, receipt.series, receipt.number];
    if (identity.every(Boolean) && receipts.some(other => other.receipt.id !== receipt.id
      && other.receipt.document_id !== document.id
      && activeDocuments.some(item => item.id === other.receipt.document_id && (!document.sha256_hash || item.sha256_hash !== document.sha256_hash))
      && [other.receipt.receipt_type, other.receipt.issuer_document_number, other.receipt.series, other.receipt.number]
        .every((value, index) => value === identity[index]))) continue;
    if (receipt.currency !== currency || allocation.currency !== currency || receipt.amount == null) return null;
    const amount = strictExpenseAmount(String(receipt.amount));
    const amountCents = amount === null ? null : toMoneyCents(amount);
    if (amountCents === null || !Number.isSafeInteger(amountCents)) return null;
    if (!isStrictExpenseDay(receipt.issue_date ?? "") || !receipt.issuer_document_number?.trim()
      || !receipt.issuer_name?.trim() || !receipt.series?.trim() || !receipt.number?.trim()) continue;
    seen.add(physicalId);
    cents += amountCents;
    if (!Number.isSafeInteger(cents)) return null;
  }
  return cents / 100;
}

/**
 * Un único destino para «falta registrar en el informe»: donde vive el control que lo resuelve.
 * El gasto manual se registra en el paso 2; las filas guardadas y su inclusión viven en el paso 3.
 */
function reportRowTarget(allocationId: string, documents: RequestDocument[], receipts: RequestReceiptReview[],
  report: RequestRenditionReport | null): Pick<SettlementPendingItem, "targetStep" | "targetId"> {
  const rows = report?.rows.filter(row => row.request_allocation_id === allocationId) ?? [];
  const manualPending = documents.some(document => document.request_allocation_id === allocationId
    && isFileManualEligible(document, receipts.find(review => review.receipt.document_id === document.id))
    && !rows.some(row => row.request_document_id === document.id));
  if (manualPending) return { targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, targetId: `settlement-documents-${allocationId}` };
  if (rows.length > 0) return { targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, targetId: `rendition-row-${rows[0].id}` };
  const notIncluded = receipts.find(review => review.receipt.confirmed_at
    && !report?.rows.some(row => row.request_receipt_id === review.receipt.id)
    && (review.receipt.request_allocation_id === allocationId
      || documents.some(document => document.id === review.receipt.document_id && document.request_allocation_id === allocationId)));
  return { targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT,
    targetId: notIncluded ? `rendition-include-${notIncluded.receipt.id}` : "structured-rendition-report-card" };
}

function buildLineTask(
  allocation: RequestFormAllocation,
  index: number,
  documents: RequestDocument[],
  receipts: RequestReceiptReview[],
  report: RequestRenditionReport | null,
  progressOnly = true,
): SettlementLineTask {
  const allocationId = allocation.id ?? allocation.budget_planning_line_id;
  const acceptedManualRows = (report?.rows ?? []).filter(row => row.request_allocation_id === allocationId
    && report?.currency === allocation.currency
    && (!progressOnly || (row.report_id === report.id && row.request_id === report.request_id))
    && documents.some(document => isAcceptedFileManualRow(row, document, report.currency, receipts.find(review => review.receipt.document_id === document.id), report.rows)));
  const acceptedDocumentIds = new Set(acceptedManualRows.map(row => row.request_document_id));
  const manualPending = documents.some(document => document.request_allocation_id === allocationId
    && isFileManualEligible(document, receipts.find(review => review.receipt.document_id === document.id)) && !acceptedDocumentIds.has(document.id));
  const allocationDocuments = documents.filter((document) => (progressOnly
    ? receipts.find(review => review.receipt.document_id === document.id)?.receipt.request_allocation_id ?? document.request_allocation_id
    : document.request_allocation_id) === allocationId && isActiveReceiptDocument(document, progressOnly));
  const documentIds = new Set(allocationDocuments.map((document) => document.id));
  const allocationReceipts = receipts.filter(({ receipt }) => !acceptedDocumentIds.has(receipt.document_id ?? "") && (
    receipt.request_allocation_id === allocationId
    || Boolean(receipt.document_id && documentIds.has(receipt.document_id))
  ));
  const hasReportRow = Boolean(report?.rows.some((row) => row.request_allocation_id === allocationId));
  const coverage = report?.allocation_coverage.find((item) => item.request_allocation_id === allocationId);
  const hasAuthoritativeCoverage = hasReportRow || coverage?.has_rows === true;

  // El contador y el detalle comparten las filas guardadas, nunca la selección local.
  const rows = report?.rows.filter(row => row.request_allocation_id === allocationId) ?? [];
  const validFiscalRows = rows.filter(row => {
    const document = documents.find(item => item.id === row.request_document_id);
    const review = receipts.find(item => item.receipt.id === row.request_receipt_id);
    const source = row.source_snapshot;
    return document && isActiveReceiptDocument(document) && review?.receipt.confirmed_at
      && review.receipt.document_id === document.id
      && (review.receipt.request_allocation_id ?? document.request_allocation_id) === allocationId
      && review.receipt.currency === allocation.currency && row.currency === allocation.currency
      && report?.currency === allocation.currency && row.request_id === report.request_id
      && document.payment_request_id === row.request_id && row.report_id === report.id
      && row.row_type === "OCR_RECEIPT" && hasUniqueFileRow(row, report.rows)
      && review.receipt.duplicate_status !== "DUPLICATE_CONFIRMED"
      && !(review.duplicate_classification_reason === "FISCAL_MATCH" && review.receipt.duplicate_status !== "CLEAR")
      && (review.duplicate_candidates.length === 0 || review.receipt.duplicate_status === "CLEAR")
      && (!source || (source.source === "OCR_RECEIPT" && source.receipt_id === review.receipt.id
        && source.document_id === document.id && source.request_allocation_id === allocationId && source.currency === row.currency))
      && isStrictExpenseDay(row.purchase_date) && Boolean(row.provider_name.trim() && row.detail.trim())
      && strictExpenseAmount(String(row.amount)) !== null;
  });
  const pendingReceipt = allocationReceipts.some(({ receipt }) => documentIds.has(receipt.document_id ?? "")
    && (!receipt.confirmed_at || receipt.duplicate_status === "DUPLICATE_CONFIRMED"));
  const validZero = report?.zero_expense_declaration_valid === true
    && report.currency === allocation.currency && report.zero_expense_allocation_ids?.includes(allocationId)
    && rows.length === 0 && !pendingReceipt;
  // Inclusión guardada no equivale a terminar todos los archivos asignados.
  // Los pendientes adicionales conservan su revisión y la política financiera global.
  const complete = validZero || (rows.length > 0 && rows.every(row => acceptedManualRows.includes(row) || validFiscalRows.includes(row)));
  if (progressOnly && complete) return { id: allocationId, label: getAllocationLabel(allocation, index), amount: Number(allocation.amount),
    state: SETTLEMENT_LINE_TASK_STATE.COMPLETE, nextAction: null, blocker: null };

  const invalidManualRow = (report?.rows ?? []).some(row => row.request_allocation_id === allocationId
    && documents.some(document => document.id === row.request_document_id && isFileManualEligible(document, receipts.find(review => review.receipt.document_id === document.id)))
    && !acceptedManualRows.includes(row));
  if (invalidManualRow) return { id: allocationId, label: getAllocationLabel(allocation, index), amount: Number(allocation.amount),
    state: SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW, nextAction: "Revisa el gasto del archivo", blocker: "El archivo tiene filas duplicadas o datos del gasto pendientes de validar." };

  if (!progressOnly && acceptedManualRows.length > 0 && !manualPending && allocationReceipts.every(({ receipt }) => Boolean(receipt.confirmed_at))) {
    return { id: allocationId, label: getAllocationLabel(allocation, index), amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.COMPLETE, nextAction: null, blocker: null };
  }
  if (manualPending) return { id: allocationId, label: getAllocationLabel(allocation, index), amount: Number(allocation.amount),
    state: SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW, nextAction: "Registra el gasto del archivo", blocker: "Falta registrar el gasto manual del archivo en esta línea POA." };

  // Un archivo que todavía se sube no es un archivo faltante: no se pide subirlo de nuevo.
  if (progressOnly && allocationDocuments.length === 0
    && documents.some(document => document.request_allocation_id === allocationId && isUploadingReceiptDocument(document))) {
    return { id: allocationId, label: getAllocationLabel(allocation, index), amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.PROCESSING, nextAction: "Espera a que termine la carga del archivo",
      blocker: "Archivo en proceso de carga. No hace falta volver a subirlo." };
  }

  if (allocationDocuments.length === 0) {
    return {
      id: allocationId,
      label: getAllocationLabel(allocation, index),
      amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.NEEDS_RECEIPT,
      nextAction: "Adjunta un comprobante",
      blocker: "Falta al menos un comprobante asociado a esta línea POA.",
    };
  }

  if (allocationReceipts.length === 0) {
    return {
      id: allocationId,
      label: getAllocationLabel(allocation, index),
      amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.PROCESSING,
      nextAction: "Espera la lectura del comprobante",
      blocker: "El comprobante todavía no está disponible para revisión.",
    };
  }

  if (allocationReceipts.some(({ receipt }) => !receipt.confirmed_at)) {
    return {
      id: allocationId,
      label: getAllocationLabel(allocation, index),
      amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.NEEDS_CONFIRMATION,
      nextAction: "Confirma los datos del comprobante",
      blocker: "Hay comprobantes cuyos datos todavía no han sido confirmados.",
    };
  }

  if (!hasAuthoritativeCoverage || (progressOnly && !complete)) {
    return {
      id: allocationId,
      label: getAllocationLabel(allocation, index),
      amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW,
      nextAction: progressOnly && rows.length > 0 ? "Revisa el gasto del informe" : "Agrega el comprobante al informe",
      blocker: progressOnly && rows.length > 0 ? "Revisa el sustento, los datos y las coincidencias fiscales del gasto." : "El comprobante confirmado todavía no forma parte del informe.",
    };
  }

  return {
    id: allocationId,
    label: getAllocationLabel(allocation, index),
    amount: Number(allocation.amount),
    state: SETTLEMENT_LINE_TASK_STATE.COMPLETE,
    nextAction: null,
    blocker: null,
  };
}

function isGeneratedReportAligned(report: RequestRenditionReport | null, allocations: RequestFormAllocation[]): boolean {
  if (!report?.settlement_report_document_id) return false;
  if (report.status !== REQUEST_RENDITION_REPORT_STATUS.EXPORTED && report.status !== REQUEST_RENDITION_REPORT_STATUS.SUBMITTED) return false;
  if (report.rows.length === 0 || report.totals.missing_allocations.length > 0) return false;
  return allocations.every((allocation) => (
    report.rows.some((row) => row.request_allocation_id === (allocation.id ?? allocation.budget_planning_line_id))
    || report.allocation_coverage.some((coverage) => coverage.request_allocation_id === (allocation.id ?? allocation.budget_planning_line_id) && coverage.has_rows)
  ));
}

function isReportLocked(report: RequestRenditionReport | null, isObserved: boolean): boolean {
  if (isObserved) return false;
  return report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING
    || report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED
    || report?.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED;
}

function getStepState(activeStep: SettlementPreparationStep, step: SettlementPreparationStep, completed: boolean): SettlementPreparationStepState {
  if (activeStep === step) return SETTLEMENT_PREPARATION_STEP_STATE.CURRENT;
  return completed ? SETTLEMENT_PREPARATION_STEP_STATE.COMPLETED : SETTLEMENT_PREPARATION_STEP_STATE.PENDING;
}

function buildCta(
  activeStep: SettlementPreparationStep,
  resourcesReady: boolean,
  locks: SettlementPreparationLocks,
  pendingItems: SettlementPendingItem[],
): SettlementPreparationCta {
  if (!resourcesReady) {
    return { kind: SETTLEMENT_PREPARATION_CTA.WAIT_FOR_DATA, label: "Validando información...", targetStep: null, disabled: true, reason: "Los datos de la rendición todavía están cargando." };
  }
  if (!locks.isEditable) {
    return { kind: SETTLEMENT_PREPARATION_CTA.LOCKED, label: "Rendición no editable", targetStep: null, disabled: true, reason: "El estado actual no permite modificar ni enviar la rendición." };
  }
  if (pendingItems.length > 0) {
    const firstPending = pendingItems[0];
    return { kind: SETTLEMENT_PREPARATION_CTA.RESOLVE_PENDING, label: "Resolver siguiente pendiente", targetStep: firstPending.targetStep, disabled: false, reason: firstPending.message };
  }
  if (locks.canSubmit) {
    return { kind: SETTLEMENT_PREPARATION_CTA.SUBMIT, label: "Enviar a revisión", targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, disabled: false, reason: null };
  }
  if (locks.canGenerate) {
    return { kind: SETTLEMENT_PREPARATION_CTA.GENERATE, label: "Generar informe", targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, disabled: false, reason: null };
  }
  const targetStep = activeStep === SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE
    ? SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS
    : SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT;
  return { kind: SETTLEMENT_PREPARATION_CTA.CONTINUE, label: "Continuar", targetStep, disabled: false, reason: null };
}

export function buildSettlementPreparationVm({
  request,
  activeStep,
  documents,
  receipts,
  report,
  resourcesReady: sourceResourcesReady,
  progressResourcesReady = sourceResourcesReady,
  requestDataComplete,
  documentChecklistComplete,
  extrasHasBlocker = false,
  guidanceAllocations = [],
  globalRefund,
  guidedSnapshot,
  resourceError = false,
}: BuildSettlementPreparationVmInput): SettlementPreparationVm {
  const resourcesReady = sourceResourcesReady && (!globalRefund || Boolean(globalRefund.data) && !globalRefund.loading && !globalRefund.error);
  const allocations = getAllocations(request, guidanceAllocations);
  const requestId = request.id ?? report?.request_id;
  const progressDocuments = documents.filter(document => !requestId || document.payment_request_id === requestId);
  const progressReceipts = receipts.filter(review => !requestId || review.receipt.request_id === requestId);
  const progressReport = !requestId || report?.request_id === requestId ? report : null;
  const lineTasks = allocations.map((allocation, index) => resourcesReady
    ? buildLineTask(allocation, index, progressDocuments, progressReceipts, progressReport)
    : { id: allocation.id ?? `allocation-${index}`, label: getAllocationLabel(allocation, index), amount: Number(allocation.amount),
      state: SETTLEMENT_LINE_TASK_STATE.PROCESSING, nextAction: null, blocker: null });
  // Dos etapas de lectura independientes; nunca crean ni actualizan filas del informe.
  const progressLines = lineTasks.map((task): SettlementPoaProgressLine => {
    const included = task.state === SETTLEMENT_LINE_TASK_STATE.COMPLETE;
    const zero = included && progressReport?.zero_expense_declaration_valid === true
      && progressReport.zero_expense_allocation_ids?.includes(task.id) === true
      && !progressReport.rows.some(row => row.request_allocation_id === task.id);
    const assignedDocuments = progressDocuments.filter(document => {
      if (!isActiveReceiptDocument(document)) return false;
      const review = progressReceipts.find(item => item.receipt.document_id === document.id);
      // La selección local del formulario manual no es una asignación guardada.
      const manualRow = progressReport?.rows.find(row => row.request_document_id === document.id
        && row.request_allocation_id === task.id && row.request_id === requestId && row.report_id === progressReport.id
        && row.row_type === "MANUAL_EXTRA" && row.source_snapshot?.provenance === "FILE_MANUAL_V1"
        && row.source_snapshot.document_id === document.id && row.source_snapshot.request_allocation_id === task.id);
      if (manualRow) return true;
      if (isFileManualEligible(document, review)) return false;
      return (review?.receipt.request_allocation_id ?? document.request_allocation_id) === task.id;
    });
    const assigned = zero || assignedDocuments.length > 0;
    const hasRows = progressReport?.rows.some(row => row.request_allocation_id === task.id) === true;
    const uploading = !assigned && !hasRows && task.state === SETTLEMENT_LINE_TASK_STATE.PROCESSING
      && progressDocuments.some(document => document.request_allocation_id === task.id && isUploadingReceiptDocument(document));
    const duplicate = assignedDocuments.some(document => {
      const review = progressReceipts.find(item => item.receipt.document_id === document.id);
      return review && (review.receipt.duplicate_status === "DUPLICATE_CONFIRMED"
        || (review.duplicate_classification_reason === "FISCAL_MATCH" && review.receipt.duplicate_status !== "CLEAR")
        || (review.duplicate_candidates.length > 0 && review.receipt.duplicate_status !== "CLEAR"));
    });
    return { id: task.id, assigned, included,
      label: zero ? "Sin gasto declarado" : included ? "Incluido en el informe"
        : hasRows || duplicate ? "Requiere revisión · no incluido en el informe"
        : uploading ? "Archivo en proceso de carga"
        : !assigned ? "Sin sustento asignado"
        : task.state === SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW ? "Confirmado · falta incluir en el informe"
        : "Asignado · falta revisar/confirmar",
      explanation: zero ? "Declaración sin gasto válida; cubre ambas etapas sin un archivo."
        : included && assignedDocuments.some(document => !progressReport?.rows.some(row => row.request_document_id === document.id && row.request_allocation_id === task.id))
          ? "El gasto guardado está incluido. Hay otros archivos asignados a esta línea que aún requieren revisión o inclusión."
        : duplicate ? "El sustento está asignado, pero hay coincidencias fiscales pendientes de resolver."
        : !included && hasRows ? "Existe una fila, pero su sustento o sus datos requieren revisión para contar como incluida."
        : task.blocker,
    };
  });
  // La evidencia estricta del contador no redefine la política global de preparación.
  const globalLineTasks = allocations.map((allocation, index) => buildLineTask(allocation, index, documents, receipts, report, false));
  const linePendingItems: SettlementPendingItem[] = lineTasks
    .filter((task) => task.blocker)
    .map((task) => ({
      id: `line-${task.id}`,
      label: task.label,
      message: task.blocker ?? "Completa esta línea POA.",
      ...(task.state === SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW ? reportRowTarget(task.id, documents, receipts, report)
        : { targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, targetId: `settlement-documents-${task.id}` }),
      allocationId: task.id,
      ...(task.nextAction ? { instruction: `${task.nextAction} en ${task.label}` } : {}),
    }));
  const pendingItems: SettlementPendingItem[] = !resourcesReady ? [] : [
    ...(!requestDataComplete ? [{ id: "request-data", label: "Revisa el anticipo", message: "Falta información obligatoria de la solicitud.", targetStep: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE, allocationId: null, instruction: "Completa la información obligatoria del anticipo" }] : []),
    ...linePendingItems,
    ...(requestDataComplete && linePendingItems.length === 0 && !documentChecklistComplete
      ? [{ id: "document-checklist", label: "Documentos requeridos", message: "Faltan documentos requeridos para continuar.", targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: null, instruction: "Adjunta los documentos requeridos" }]
      : []),
  ];
  const isEditable = request.status === REQUEST_STATUS.DRAFT || request.status === REQUEST_STATUS.OBSERVED;
  const reportLocked = isReportLocked(report, request.status === REQUEST_STATUS.OBSERVED);
  const linesComplete = globalLineTasks.length > 0 && globalLineTasks.every((task) => task.state === SETTLEMENT_LINE_TASK_STATE.COMPLETE);
  const globalPendingItems = [
    ...pendingItems.filter(item => !item.allocationId && item.id !== "document-checklist"),
    ...globalLineTasks.filter(task => task.blocker).map(task => ({
      id: `line-${task.id}`, label: task.label, message: task.blocker!, allocationId: task.id,
      ...(task.state === SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW ? reportRowTarget(task.id, documents, receipts, report)
        : { targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, targetId: `settlement-documents-${task.id}` }),
    })),
    ...(requestDataComplete && globalLineTasks.every(task => !task.blocker) && !documentChecklistComplete
      ? [{ id: "document-checklist", label: "Documentos requeridos", message: "Faltan documentos requeridos para continuar.", targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: null, instruction: "Adjunta los documentos requeridos" }] : []),
  ];
  const generatedReportAligned = isGeneratedReportAligned(report, allocations);
  const preparationComplete = requestDataComplete && documentChecklistComplete && linesComplete;
  const locks: SettlementPreparationLocks = {
    isEditable,
    isReportLocked: reportLocked,
    canUpload: isEditable && !reportLocked,
    canGenerate: resourcesReady && isEditable && !reportLocked && preparationComplete && !generatedReportAligned,
    canSubmit: resourcesReady && isEditable && preparationComplete && generatedReportAligned,
  };
  const stepCompletion = {
    [SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE]: requestDataComplete,
    [SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS]: documentChecklistComplete && linesComplete,
    [SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT]: generatedReportAligned,
  };
  const steps = Object.values(SETTLEMENT_PREPARATION_STEP).map((step): SettlementPreparationStepItem => ({
    id: step,
    label: STEP_LABELS[step],
    state: getStepState(activeStep, step, stepCompletion[step]),
  }));
  const readiness = {
    isReady: resourcesReady && preparationComplete && generatedReportAligned,
    pendingCount: globalPendingItems.length,
  };
  const allocatedAmount = allocations.reduce((total, allocation) => total + Number(allocation.amount || 0), 0);
  const reportedAmount = Number(report?.totals.total_amount ?? report?.total_amount ?? 0);
  // Si la lectura global ya informa cuánto devolver, ese monto manda: el saldo local no puede contradecirlo.
  const refundRead = globalRefund && !globalRefund.loading && !globalRefund.error && globalRefund.data
    && !globalRefund.data.legacy_blocked && globalRefund.data.currency === request.currency ? globalRefund.data : null;
  const refundToReturn = refundRead ? Number(refundRead.required) : Number.NaN;
  const totals: SettlementPreparationTotals = {
    allocatedAmount,
    reportedAmount,
    differenceAmount: allocatedAmount - reportedAmount,
    currency: request.currency,
    ...(refundRead && Number.isFinite(refundToReturn) && refundToReturn > 0 ? { refund: { amount: refundToReturn,
      // Mismo criterio que el resumen de devolución: sin devolución guardada y con el informe incoherente.
      provisional: !refundRead.refund_id && refundRead.movements.length === 0
        && (!refundRead.accepted_rows_coherent || refundRead.coherence.state !== "COHERENT") } } : {}),
  };
  // Proyección de lectura: no modifica los bloqueos ni las reglas de envío.
  const registrationMetrics = buildDocumentMetrics(progressDocuments, progressReceipts, progressReport, allocations,
    resourcesReady && progressResourcesReady && (!report || report.request_id === requestId));
  const registrationKnown = registrationMetrics.every(metric => metric.completed !== null && metric.total !== null);
  const hasRegistrationFiles = registrationMetrics.some(metric => (metric.total ?? 0) > 0);
  const allLinesZero = progressReport?.zero_expense_declaration_valid === true && progressLines.length > 0
    && progressLines.every(line => line.included && progressReport.zero_expense_allocation_ids?.includes(line.id)
      && !progressReport.rows.some(row => row.request_allocation_id === line.id));
  // Solo presentación: registrar archivos es independiente de incluirlos en el informe.
  const registrationComplete = registrationKnown && (hasRegistrationFiles || allLinesZero)
    && registrationMetrics.every(metric => !metric.requiresReview && metric.completed === metric.total);
  const registrationPending = registrationMetrics.filter(metric => metric.total !== null && metric.completed !== null
    && metric.completed < metric.total).map(metric => `${metric.label}: ${metric.completed}/${metric.total}`).join(". ");
  const generationRecorded = Boolean(progressReport?.settlement_report_document_id)
    && (progressReport?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED || progressReport?.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED);
  const finance = !globalRefund?.loading && !globalRefund?.error && progressReport
    && globalRefund?.data?.currency === request.currency ? globalRefund.data : null;
  const noRefundRequired = currentPaidPrincipal(finance, request.currency) !== null && hasKnownNoRefund(finance);
  const currentFinance = finance && !finance.legacy_blocked ? finance : null;
  const financeCoherent = Boolean(currentFinance?.source_fingerprint && currentFinance.accepted_rows_coherent
    && currentFinance.coherence.accepted_rows_coherent && currentFinance.coherence.state === "COHERENT"
    && !currentFinance.reconciliation_required && currentFinance.blockers.length === 0);
  const preparationVerified = preparationComplete && registrationComplete && progressLines.every(line => line.included);
  const sendConfirmed = generationRecorded && financeCoherent && currentFinance?.can_send === true;
  const sent = [REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.IN_VALIDATION, REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID, REQUEST_STATUS.CLOSED].some(status => status === request.status);
  const sentLabel = request.status === REQUEST_STATUS.APPROVED ? "Aprobado"
    : request.status === REQUEST_STATUS.PAID ? "Pagado"
    : request.status === REQUEST_STATUS.CLOSED ? "Cerrado"
    : request.status === REQUEST_STATUS.IN_VALIDATION ? "En revisión" : "Enviado a revisión";
  const send: SettlementProgressTask = {
    id: "send", label: sent ? sentLabel : !isEditable ? "No disponible en este estado" : sendConfirmed && preparationVerified ? "Listo para enviar a revisión" : "Por verificar",
    state: sent ? "complete" : !isEditable ? "pending" : globalRefund?.loading ? "checking" : sendConfirmed && preparationVerified ? "complete" : "review",
    explanation: sent ? "La solicitud ya fue enviada. El estado actual determina las acciones disponibles."
      : !isEditable ? "El estado actual no permite enviar esta rendición."
      : globalRefund?.error ?? (!generationRecorded ? "Genera el informe validado antes de enviar a revisión."
        : sendConfirmed && preparationVerified ? "La lectura actual del servidor confirma el informe para envío. Enviar a revisión es una acción separada."
        : "El envío requiere validación actual del informe, su fuente pagada y la vigencia del Excel. Una generación registrada no basta. Revisa Genera y envía."),
  };
  const progressTasks: SettlementProgressTask[] = [
    {
      id: "data",
      label: "Datos y documentos requeridos",
      state: requestDataComplete && documentChecklistComplete ? "complete" : "pending",
      explanation: requestDataComplete && documentChecklistComplete
        ? "La información y los documentos requeridos de preparación están completos."
        : "Revisa la información obligatoria y los documentos requeridos en los pasos de preparación.",
    },
    {
      id: "receipts",
      label: "Comprobantes y gastos registrados",
      metrics: registrationMetrics,
      state: !registrationKnown ? "checking" : registrationComplete ? "complete" : "pending",
      explanation: !registrationKnown ? "Revisando la información disponible. Todavía no se puede confirmar este estado."
        : registrationComplete
          ? `${progressLines.some(line => !line.included) ? "Registro completo; falta incluir comprobantes en el informe." : "Registro completo."} Confirmar datos no incluye el comprobante fiscal en el informe. Guardar un gasto manual válido sí lo incluye.`
          : `${registrationPending || "Falta registrar el sustento o una declaración sin gasto válida de las líneas POA."} Confirmar datos no incluye el comprobante fiscal en el informe. Guardar un gasto manual válido sí lo incluye.`,
    },
    isRefundNotOwed(currentFinance) ? {
      id: "refund", label: "Devolución", state: "complete", explanation: NO_REFUND_OWED_MESSAGE,
    } : {
      id: "refund",
      label: "Revisar estado de devolución",
      state: globalRefund?.loading ? "checking" : financeCoherent && currentFinance?.can_finalize === true ? "complete" : "review",
      explanation: globalRefund?.error ?? (financeCoherent && currentFinance?.can_finalize === true
        ? "El servidor confirma la cobertura y coherencia de la devolución registrada. Esto no autentica la transferencia bancaria."
        : "La devolución requiere validación actual de las filas aceptadas y de la fuente pagada. Revisa Genera y envía; adjuntar una constancia no basta."),
    },
    {
      id: "report",
      label: generationRecorded ? "Informe generado" : "Generar o actualizar informe",
      state: generationRecorded ? "complete" : "pending",
      explanation: generationRecorded
        ? sendConfirmed ? "El informe está generado y el servidor confirma su vigencia para envío."
          : "Hay una generación registrada para este informe. Su vigencia para envío requiere validación actual; la existencia del archivo no la acredita."
        : "Falta generar el informe o volver a generarlo después de los cambios.",
    },
  ];
  const progress: SettlementPreparationProgress = {
    resourceError,
    ...(request.status === REQUEST_STATUS.OBSERVED ? { observation: { comments: (request.observations ?? [])
      .filter(observation => !observation.is_resolved).map(observation => observation.comment.trim()).filter(Boolean) } } : {}),
    noRefundRequired: resourcesReady && progressResourcesReady && noRefundRequired,
    send: resourcesReady && progressResourcesReady ? send : { ...send, label: "Revisando…", state: "checking", explanation: "Esperando la lectura actual de la rendición." },
    resourcesReady: resourcesReady && progressResourcesReady,
    pendingInclusionAmount: pendingInclusionAmount(progressDocuments, progressReceipts, progressReport, allocations, request.currency,
      resourcesReady && progressResourcesReady && Boolean(requestId) && (!report || report.request_id === requestId)),
    assignedLines: resourcesReady && progressResourcesReady ? progressLines.filter(line => line.assigned).length : null,
    includedLines: resourcesReady && progressResourcesReady ? progressLines.filter(line => line.included).length : null,
    lines: progressLines,
    completedLines: resourcesReady && progressResourcesReady ? lineTasks.filter(task => task.state === SETTLEMENT_LINE_TASK_STATE.COMPLETE).length : null,
    totalsAvailable: progressReport !== null && (request.currency === "PEN" || request.currency === "USD")
      && progressReport.currency === request.currency && Number.isFinite(reportedAmount)
      && allocations.every(allocation => allocation.currency === request.currency && strictExpenseAmount(String(allocation.amount)) !== null),
    tasks: resourcesReady && progressResourcesReady ? progressTasks.filter(task => task.id !== "refund" || !noRefundRequired) : progressTasks.map((task) => ({
      ...task,
      action: undefined,
      label: task.id === "report" ? "Informe por verificar" : task.label,
      state: "checking",
      explanation: "Revisando la información disponible. Todavía no se puede confirmar este estado.",
    })),
  };
  if (guidedSnapshot && guidedSnapshot.requestId === requestId && progress.resourcesReady) {
    const guided = projectRenditionGuidance(guidedSnapshot);
    progress.guided = guided;
    progress.tasks = progress.tasks.map(task => task.id === "refund" ? guided.refund : task.id === "report" ? guided.report : task);
    if (guided.proof) progress.tasks.splice(progress.tasks.findIndex(task => task.id === "refund"), 0, guided.proof);
    progress.send = sent ? send : guided.send;
    // Los motivos no mapeados conservan una entrada humana al detalle completo.
    const reviewTask = guided.pending.find(task => task.label === "Revisar pendiente del informe");
    if (reviewTask) progress.tasks.push(reviewTask);
    const missingLine = lineTasks.find(line => line.state !== SETTLEMENT_LINE_TASK_STATE.COMPLETE);
    const missingManual = progressDocuments.find(document => isFileManualEligible(document,
      progressReceipts.find(review => review.receipt.document_id === document.id))
      && !progressReport?.rows.some(row => row.request_document_id === document.id));
    const missingFiscal = progressReceipts.find(review => review.receipt.confirmed_at
      && !progressReport?.rows.some(row => row.request_receipt_id === review.receipt.id)
      && progressDocuments.some(document => document.id === review.receipt.document_id && !isFileManualEligible(document, review)));
    const inclusionAction: SettlementPendingItem | undefined = missingManual ? {
      id: "manual-registration", label: "Registrar gasto del archivo", message: "Registra el gasto desde su archivo de origen.",
      targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: missingManual.request_allocation_id ?? null,
      targetId: `manual-expense-${missingManual.id}`,
    } : missingFiscal ? {
      id: "include-receipts", label: "Incluir comprobantes en el informe", message: "Agrega el comprobante confirmado desde su control existente.",
      targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, allocationId: missingFiscal.receipt.request_allocation_id ?? null,
      targetId: `rendition-include-${missingFiscal.receipt.id}`,
    } : missingLine ? linePendingItems.find(item => item.allocationId === missingLine.id) : undefined;
    if (missingManual || missingFiscal || progressLines.some(line => line.assigned && !line.included)) {
      progress.tasks.splice(2, 0, { id: "inclusion", label: missingManual ? "Registrar gasto del archivo" : "Incluir comprobantes en el informe",
        state: "pending", explanation: "Registrar y confirmar los archivos no sustituye su inclusión guardada en el informe.",
        ...(guidedSnapshot.canEdit && inclusionAction ? { action: inclusionAction } : {}) });
    }
  }

  if (progress.resourcesReady) {
    // Cada línea POA sin fila ni «Sin gasto» tiene su propia tarea: es la causa real por la que la devolución aún no se puede registrar.
    const canAct = guidedSnapshot && guidedSnapshot.requestId === requestId ? guidedSnapshot.canEdit : isEditable;
    const uploadingLine = (id: string) => progressDocuments.some(document => document.request_allocation_id === id && isUploadingReceiptDocument(document));
    const supportTasks = lineTasks.filter(task => (task.state === SETTLEMENT_LINE_TASK_STATE.NEEDS_RECEIPT
      || task.state === SETTLEMENT_LINE_TASK_STATE.PROCESSING && uploadingLine(task.id))
      && !progressReport?.rows.some(row => row.request_allocation_id === task.id)).map((task): SettlementProgressTask => {
      if (uploadingLine(task.id)) return { id: `line-support-${task.id}`, label: `Esperar la carga del archivo de ${task.label}`, state: "checking",
        explanation: "Archivo en proceso de carga. No hace falta volver a subirlo." };
      return { id: `line-support-${task.id}`, label: `Sustentar ${task.label}`, state: "pending",
        explanation: `Esta línea POA no tiene comprobantes ni la marca «Sin gasto». ${LINE_SUPPORT_GUIDANCE}`,
        // The target stays in step 2 (attach a receipt); the copy says that «Sin gasto» lives in step 3.
        ...(canAct ? { action: { id: `line-support-${task.id}`, label: `Sustentar ${task.label}`, message: LINE_SUPPORT_GUIDANCE,
          targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: task.id, targetId: `settlement-documents-${task.id}`,
          instruction: `Adjunta un comprobante en el paso 2 o marca «Sin gasto» en el paso 3 para ${task.label}` } } : {}) };
    });
    if (supportTasks.length > 0) progress.tasks.splice(2, 0, ...supportTasks);
  }

  return {
    activeStep,
    steps,
    lineTasks,
    pendingItems,
    readiness,
    totals,
    locks,
    extras: { hasBlocker: extrasHasBlocker },
    cta: buildCta(activeStep, resourcesReady, locks, globalPendingItems),
    progress,
  };
}

const LINE_SUPPORT_GUIDANCE = "Adjunta un comprobante en el paso 2, o márcala «Sin gasto» en el paso 3 (si ya adjuntaste uno y no lo usarás, elimínalo antes).";

export interface SettlementNextAction {
  /** Instrucción con verbo al inicio; incluye la línea POA cuando el pendiente es de una línea. */
  instruction: string;
  action?: SettlementPendingItem;
}

/**
 * «Siguiente acción» de «Tu avance»: la primera tarea sin completar y, si no tiene destino propio,
 * su primer pendiente con destino. Con todo completo, apunta al envío a revisión.
 */
export function resolveSettlementNextAction(vm: SettlementPreparationVm): SettlementNextAction | null {
  const progress = vm.progress;
  if (!progress?.resourcesReady || !vm.locks.isEditable) return null;
  const named = (text: string, allocationId: string | null): string => {
    const line = allocationId ? vm.lineTasks.find(task => task.id === allocationId)?.label : undefined;
    return line && !text.includes(line) ? `${text} en ${line}` : text;
  };
  const task = progress.tasks.find(item => item.state !== "complete");
  if (!task) {
    return { instruction: "Enviar a revisión", action: { id: "send-to-review", label: "Enviar a revisión",
      message: "Envía la rendición a revisión desde Genera y envía.", targetStep: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, allocationId: null } };
  }
  if (task.action && task.state !== "checking") return { instruction: named(task.action.instruction ?? task.label, task.action.allocationId), action: task.action };
  const item = vm.pendingItems[0];
  if (item) return { instruction: named(item.instruction ?? item.label, item.allocationId), action: item };
  return { instruction: `Revisa «${task.label}»` };
}
