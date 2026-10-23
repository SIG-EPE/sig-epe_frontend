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
}

export interface SettlementPreparationProgress {
  resourcesReady: boolean;
  totalsAvailable?: boolean;
  tasks: SettlementProgressTask[];
  completedLines?: number | null;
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
  request: Pick<RequestFormRequest, "allocations" | "status" | "currency">;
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

function isActiveReceiptDocument(document: RequestDocument, progressOnly = true): boolean {
  if (!progressOnly) return document.document_category === REQUEST_DOCUMENT_CATEGORY.RECEIPT
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED;
  return ([REQUEST_DOCUMENT_CATEGORY.RECEIPT, REQUEST_DOCUMENT_CATEGORY.INVOICE, REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
    REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT, REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT, REQUEST_DOCUMENT_CATEGORY.OTHER] as string[]).includes(document.document_category)
    && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA
    && !document.deleted_at
    && document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT;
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
  const complete = validZero || (rows.length > 0 && rows.every(row => acceptedManualRows.includes(row) || validFiscalRows.includes(row))
    && !manualPending && !pendingReceipt
    && allocationDocuments.every(document => acceptedDocumentIds.has(document.id) || validFiscalRows.some(row => row.request_document_id === document.id)));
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
  resourcesReady,
  progressResourcesReady = resourcesReady,
  requestDataComplete,
  documentChecklistComplete,
  extrasHasBlocker = false,
  guidanceAllocations = [],
}: BuildSettlementPreparationVmInput): SettlementPreparationVm {
  const allocations = getAllocations(request, guidanceAllocations);
  const lineTasks = allocations.map((allocation, index) => buildLineTask(allocation, index, documents, receipts, report));
  // La evidencia estricta del contador no redefine la política global de preparación.
  const globalLineTasks = allocations.map((allocation, index) => buildLineTask(allocation, index, documents, receipts, report, false));
  const linePendingItems: SettlementPendingItem[] = lineTasks
    .filter((task) => task.blocker)
    .map((task) => ({
      id: `line-${task.id}`,
      label: task.label,
      message: task.blocker ?? "Completa esta línea POA.",
      targetStep: task.state === SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW && !documents.some(document => document.request_allocation_id === task.id && isFileManualEligible(document, receipts.find(review => review.receipt.document_id === document.id)))
        ? SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT
        : SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
      allocationId: task.id,
      targetId: `settlement-documents-${task.id}`,
    }));
  const pendingItems: SettlementPendingItem[] = [
    ...(!requestDataComplete ? [{ id: "request-data", label: "Revisa el anticipo", message: "Falta información obligatoria de la solicitud.", targetStep: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE, allocationId: null }] : []),
    ...linePendingItems,
    ...(requestDataComplete && linePendingItems.length === 0 && !documentChecklistComplete
      ? [{ id: "document-checklist", label: "Documentos requeridos", message: "Faltan documentos requeridos para continuar.", targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: null }]
      : []),
  ];
  const isEditable = request.status === REQUEST_STATUS.DRAFT || request.status === REQUEST_STATUS.OBSERVED;
  const reportLocked = isReportLocked(report, request.status === REQUEST_STATUS.OBSERVED);
  const linesComplete = globalLineTasks.length > 0 && globalLineTasks.every((task) => task.state === SETTLEMENT_LINE_TASK_STATE.COMPLETE);
  const globalPendingItems = [
    ...pendingItems.filter(item => !item.allocationId && item.id !== "document-checklist"),
    ...globalLineTasks.filter(task => task.blocker).map(task => ({
      id: `line-${task.id}`, label: task.label, message: task.blocker!, allocationId: task.id,
      targetStep: task.state === SETTLEMENT_LINE_TASK_STATE.NEEDS_REPORT_ROW
        ? SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT : SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
    })),
    ...(requestDataComplete && globalLineTasks.every(task => !task.blocker) && !documentChecklistComplete
      ? [{ id: "document-checklist", label: "Documentos requeridos", message: "Faltan documentos requeridos para continuar.", targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: null }] : []),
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
  const totals: SettlementPreparationTotals = {
    allocatedAmount,
    reportedAmount,
    differenceAmount: allocatedAmount - reportedAmount,
    currency: request.currency,
  };
  // Proyección de lectura: no modifica los bloqueos ni las reglas de envío.
  const receiptsConfirmed = lineTasks.length > 0 && lineTasks.every(task => task.state === SETTLEMENT_LINE_TASK_STATE.COMPLETE);
  const generationRecorded = Boolean(report?.settlement_report_document_id)
    && (report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED || report?.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED);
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
      label: report?.rows.some(row => row.source_snapshot?.provenance === "FILE_MANUAL_V1") ? "Comprobantes y gastos registrados" : "Comprobantes confirmados",
      state: receiptsConfirmed ? "complete" : "pending",
      explanation: receiptsConfirmed
        ? "Las líneas tienen comprobantes confirmados o gastos manuales aceptados con sustento; esto no comprueba la vigencia del informe."
        : "Adjunta y confirma los comprobantes de las líneas pendientes.",
    },
    {
      id: "refund",
      label: "Revisar estado de devolución",
      state: "review",
      explanation: "Este resumen no dispone de una validación global de devolución. Un adjunto o una devolución guardada no bastan para darla por validada; revisa el paso Genera y envía.",
    },
    {
      id: "report",
      label: "Generar o actualizar informe",
      state: generationRecorded ? "review" : "pending",
      explanation: generationRecorded
        ? "Hay una generación registrada, pero este resumen no puede confirmar que incluya los últimos cambios. Revisa la vigencia del informe en Genera y envía."
        : "Falta generar el informe o volver a generarlo después de los cambios.",
    },
  ];
  const progress: SettlementPreparationProgress = {
    resourcesReady: resourcesReady && progressResourcesReady,
    completedLines: resourcesReady && progressResourcesReady ? lineTasks.filter(task => task.state === SETTLEMENT_LINE_TASK_STATE.COMPLETE).length : null,
    totalsAvailable: report !== null,
    tasks: resourcesReady && progressResourcesReady ? progressTasks : progressTasks.map((task) => ({
      ...task,
      state: "checking",
      explanation: "Revisando la información disponible. Todavía no se puede confirmar este estado.",
    })),
  };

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
