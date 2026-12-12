"use client";
import { currentPaidPrincipal, globalRefundReportSource, hasKnownNoRefund } from "@/lib/global-refund";
import { isRenditionCollectionReady } from "@/lib/rendition-resource-availability";
import { eligibleRefundProof } from "@/lib/global-refund-draft";
import { isRefundNotOwed } from "@/lib/settlement-preparation-vm";
import { hasGuidedChecklistCoverage, readPersistedRefundProof, ROW_SOURCE_REVIEW_TITLE, type RenditionGuidedProjection, type RenditionGuidedSnapshot, type RefundDraftGuidance } from "@/lib/rendition-guided-preparation";

import { useEffect, useId, useRef, useState, type ReactNode, type MutableRefObject } from "react";
import { AlertTriangle, CheckCircle2, CircleHelp, FileSpreadsheet, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TABLE_STICKY_END_CELL, TABLE_STICKY_END_HEAD, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { canDeclareRenditionZeroExpense, useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport, useRequestRenditionReportActions } from "@/hooks/use-requests";
import { useAuthStore } from "@/stores/auth-store";
import { GeneratedReportWorkbookPreview } from "@/components/requests/generated-report-workbook-preview";
import type { ReportPresentationContext } from "@/types/workbook-preview";
import { getSafeDocumentUrl } from "@/lib/safe-url";
import { formatRequestCurrency, formatRequestDate, getApiErrorMessage, getErrorCodeExplanation, getPlanningLineDisplay, getRequestDocumentBusinessDisplayName, getRequestDocumentDisplayName, getRequestStatusLabel, normalizeMoneyAmount, toMoneyCents } from "@/lib/requests";
import { cn } from "@/lib/utils";
import { getRenditionReportReadiness } from "@/lib/rendition-report-readiness";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { SettlementBudgetClassification } from "./settlement-preparation/settlement-budget-classification";
import { RenditionRowFields } from "./rendition-row-fields";
import { isAcceptedFileManualRow, isFileManualEligible, strictExpenseAmount } from "@/lib/file-manual-expense";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { GlobalRefundSummary } from "./global-refund-summary";
import { coherentRowSource } from "@/lib/receipt-source-confirmation";
import { AuthorizedDocumentPreview } from "./authorized-document-preview";
import { getRequestDocumentPreviewBlob } from "@/lib/requests";
import type { ReceiptSourceTarget } from "@/types/requests";
import type { GlobalRefundEditorDraft } from "./global-refund-editor";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_PURPOSE,
  REQUEST_DOCUMENT_SCOPE_TYPE,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  LINE_RETURN_VALIDATION_STATUS,
  REQUEST_RENDITION_EXPORT_PENDING_STATE,
  RECEIPT_SOURCE_CLASSIFICATION,
  REQUEST_RENDITION_REPORT_STATUS,
  REQUEST_RENDITION_ROW_TYPE,
  REQUEST_STATUS,
  REQUEST_TYPE,
  REXAN_OUTCOME,
  type CreateManualRenditionRowInput,
  type PaymentRequest,
  type RequestReadRequest,
  type RequestFormAllocation,
  type RequestAllocation,
  type RequestDocument,
  type RequestReceiptReview,
  type RequestRenditionReport,
  type RequestRenditionRow,
  type RequestRenditionValidationBlocker,
  type UpdateRenditionRowInput,
} from "@/types/requests";

interface StructuredRenditionReportCardProps {
  onEditReceiptSource?: (target: ReceiptSourceTarget) => void;
  request: RequestReadRequest;
  guidanceAllocations?: RequestAllocation[];
  refreshSignal?: number;
  readOnly?: boolean;
  presentationContext?: ReportPresentationContext;
  hideBudgetClassification?: boolean;
  reportResource?: ReturnType<typeof useRequestRenditionReport>;
  globalRefundResource?: ReturnType<typeof useGlobalRefund>;
  documentsResource?: ReturnType<typeof useRequestDocuments>;
  receiptsResource?: ReturnType<typeof useRequestReceiptReviews>;
  onChanged?: () => Promise<void> | void;
  onReadinessChange?: (ready: boolean, blockers: string[], snapshot?: RenditionGuidedSnapshot) => void;
  onLockChange?: (locked: boolean) => void;
  onManageReturnDocuments?: (allocationId: string) => void;
  onManageGlobalReturnDocuments?: () => void;
  globalRefundDraftStorage?: MutableRefObject<GlobalRefundEditorDraft | null>;
  guidedReplacement?: RenditionGuidedProjection;
}

interface LineReturnFormState {
  justification: string;
  return_proof_document_id: string;
}

interface RowFormState {
  request_document_id: string;
  request_allocation_id: string;
  purchase_date: string;
  provider_name: string;
  receipt_number: string;
  detail: string;
  amount: string;
}

interface AllocationOption {
  id: string;
  label: string;
  allocation: RequestFormAllocation | null;
}

const RENDITION_CHECKLIST_RESPONSIBLE = {
  REQUESTER: "Solicitante",
  GIOF: "GIOF",
  SYSTEM: "Sistema",
} as const;

type RenditionChecklistResponsible = (typeof RENDITION_CHECKLIST_RESPONSIBLE)[keyof typeof RENDITION_CHECKLIST_RESPONSIBLE];

const RENDITION_CHECKLIST_STATUS = {
  OK: "ok",
  BLOCKER: "blocker",
  WARNING: "warning",
} as const;

type RenditionChecklistStatus = (typeof RENDITION_CHECKLIST_STATUS)[keyof typeof RENDITION_CHECKLIST_STATUS];

interface RenditionChecklistItem {
  id: string;
  title: string;
  description: string;
  responsible: RenditionChecklistResponsible;
  status: RenditionChecklistStatus;
  code?: string;
  allocationId?: string;
  rowId?: string;
  documentId?: string;
}

function PassiveValidationDetail({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return <div className="space-y-2">
    <Button type="button" variant="ghost" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(!open)}>Ver detalle de validación</Button>
    {open && <div id={contentId} className="grid gap-2">{children}</div>}
  </div>;
}

const BULK_RECEIPT_ADD_STATUS = {
  IDLE: "idle",
  PROCESSING: "processing",
  SUCCESS: "success",
  ERROR: "error",
} as const;

type BulkReceiptAddStatus = (typeof BULK_RECEIPT_ADD_STATUS)[keyof typeof BULK_RECEIPT_ADD_STATUS];

const MUTATION_RECONCILIATION_STATUS = {
  IDLE: "idle",
  RECONCILING: "reconciling",
  FAILED: "failed",
} as const;

type MutationReconciliationStatus = (typeof MUTATION_RECONCILIATION_STATUS)[keyof typeof MUTATION_RECONCILIATION_STATUS];

// Adding a row can take most of RENDITION_ACTION_TIMEOUT_MS on the server; after this wait the
// screen says so, so the person does not leave while the row is still being written.
const SLOW_ACTION_NOTICE_DELAY_MS = 10_000;

interface BulkReceiptAddResult {
  status: BulkReceiptAddStatus;
  message?: string;
}

const EMPTY_ROW_FORM: RowFormState = {
  request_document_id: "",
  request_allocation_id: "",
  purchase_date: "",
  provider_name: "",
  receipt_number: "",
  detail: "",
  amount: "",
};

function getAllocationLabel(allocation: RequestFormAllocation, index: number): string {
  const lineLabel = getPlanningLineDisplay(allocation.planning_line ?? allocation.budgetPlanningLine);
  const amountLabel = Number(allocation.amount) > 0 ? ` · ${formatRequestCurrency(Number(allocation.amount), allocation.currency)}` : "";
  return `Línea ${index + 1}: ${lineLabel}${amountLabel}`;
}

function getCoverageAllocationLabel(plannedAmount: number, currency: string | null, index: number, backendLabel?: string): string {
  if (backendLabel?.trim()) return backendLabel.trim();
  const amountLabel = plannedAmount > 0 ? ` · ${formatRequestCurrency(plannedAmount, currency)}` : "";
  return `Línea POA ${index + 1}${amountLabel}`;
}

function toDateInputValue(value?: string | null): string {
  const dateOnly = value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? "";
  return dateOnly;
}

function getAllocationOptions(request: RequestReadRequest, report: RequestRenditionReport | null): AllocationOption[] {
  const options = new Map<string, AllocationOption>();
  const fallbackCurrency = report?.currency || request.currency;

  (request.allocations ?? []).forEach((allocation, index) => {
    if (!allocation.id) return;
    options.set(allocation.id, {
      id: allocation.id,
      label: getAllocationLabel(allocation, index),
      allocation,
    });
  });

  (report?.allocation_coverage ?? []).forEach((coverage, index) => {
    if (options.has(coverage.request_allocation_id)) return;
    options.set(coverage.request_allocation_id, {
      id: coverage.request_allocation_id,
      label: getCoverageAllocationLabel(Number(coverage.planned_amount), fallbackCurrency, index, coverage.request_allocation_label),
      allocation: null,
    });
  });

  return Array.from(options.values());
}

function getDocumentById(documents: RequestDocument[], documentId: string): RequestDocument | null {
  return documents.find((document) => document.id === documentId) ?? null;
}

function getReceiptDocumentAllocationId(receiptReview: RequestReceiptReview, documents: RequestDocument[]): string {
  if (receiptReview.receipt.request_allocation_id) return receiptReview.receipt.request_allocation_id;
  const document = receiptReview.receipt.document_id ? getDocumentById(documents, receiptReview.receipt.document_id) : null;
  return document?.request_allocation_id ?? "";
}

function getValidReceiptAllocationId(receiptReview: RequestReceiptReview, documents: RequestDocument[], allocationOptions: AllocationOption[]): string {
  const scopedAllocationId = getReceiptDocumentAllocationId(receiptReview, documents);
  return allocationOptions.some((option) => option.id === scopedAllocationId) ? scopedAllocationId : "";
}

function hasActiveReceiptDocument(receiptReview: RequestReceiptReview, documents: RequestDocument[]): boolean {
  return Boolean(receiptReview.receipt.document_id && getDocumentById(documents, receiptReview.receipt.document_id));
}

function getRowSourceLabel(row: RequestRenditionRow): string {
  return row.row_type === REQUEST_RENDITION_ROW_TYPE.MANUAL_EXTRA ? "Ingreso manual" : "Lectura revisada";
}

function getReportStatusLabel(report: RequestRenditionReport | null): string {
  if (!report) return "Preparando";
  if (report.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED) return "Informe generado";
  if (isExportPendingRetryAvailable(report)) return "Generación atascada";
  if (isExportPendingInProgress(report)) return "Generando informe";
  if (report.status === REQUEST_RENDITION_REPORT_STATUS.EXPORT_FAILED) return "Requiere regenerar informe";
  if (report.status === REQUEST_RENDITION_REPORT_STATUS.READY) return "Listo para generar";
  if (report.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED) return "En revisión";
  if (report.status === REQUEST_RENDITION_REPORT_STATUS.OBSERVED) return "Observado";
  return "En preparación";
}

function isExportPendingWithoutDocument(report: RequestRenditionReport | null): boolean {
  return report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING && !report.settlement_report_document_id;
}

function isExportPendingRetryAvailable(report: RequestRenditionReport | null): boolean {
  return isExportPendingWithoutDocument(report)
    && (report?.can_retry_generation === true || report?.export_pending_state === REQUEST_RENDITION_EXPORT_PENDING_STATE.STALE_RETRY_AVAILABLE);
}

function isExportPendingInProgress(report: RequestRenditionReport | null): boolean {
  return isExportPendingWithoutDocument(report) && !isExportPendingRetryAvailable(report);
}

function toRowForm(row: RequestRenditionRow): RowFormState {
  return {
    request_document_id: row.request_document_id,
    request_allocation_id: row.request_allocation_id,
    purchase_date: toDateInputValue(row.purchase_date),
    provider_name: row.provider_name,
    receipt_number: row.receipt_number ?? "",
    detail: row.detail,
    amount: String(row.amount),
  };
}

function toManualPayload(form: RowFormState): CreateManualRenditionRowInput | null {
  const amount = strictExpenseAmount(form.amount);
  if (!form.request_document_id || !form.request_allocation_id || !form.purchase_date || !form.provider_name.trim() || !form.detail.trim() || amount === null) return null;
  return {
    request_document_id: form.request_document_id,
    request_allocation_id: form.request_allocation_id,
    purchase_date: form.purchase_date,
    provider_name: form.provider_name.trim(),
    receipt_number: form.receipt_number.trim() || null,
    detail: form.detail.trim(),
    amount,
  };
}

function toUpdatePayload(form: RowFormState): UpdateRenditionRowInput | null {
  const manual = toManualPayload(form);
  if (!manual) return null;
  return manual;
}

function getReceiptSummary(receiptReview: RequestReceiptReview): string {
  const receipt = receiptReview.receipt;
  const number = [receipt.series, receipt.number].filter(Boolean).join("-") || "sin número";
  const provider = receipt.issuer_name?.trim() || "proveedor pendiente";
  const amount = receipt.amount === null ? "monto pendiente" : formatRequestCurrency(receipt.amount, receipt.currency || REQUEST_CURRENCY.PEN);
  return `${provider} · ${number} · ${amount}`;
}

function isReportStatusReady(report: RequestRenditionReport | null): boolean {
  switch (report?.status) {
    case REQUEST_RENDITION_REPORT_STATUS.READY:
    case REQUEST_RENDITION_REPORT_STATUS.SUBMITTED:
    case REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING:
    case REQUEST_RENDITION_REPORT_STATUS.EXPORTED:
      return true;
    default:
      return false;
  }
}

function getLineReturnChecklistTitle(code: string): string {
  switch (code) {
    case "LINE_RETURN_MISSING_EXECUTION":
      return "Pendiente administrativo GIOF";
    case "LINE_RETURN_REQUIRED":
    case "LINE_RETURN_PROOF_REQUIRED":
    case "LINE_RETURN_JUSTIFICATION_REQUIRED":
    case "LINE_RETURN_AMOUNT_MISMATCH":
      return "Devolución requerida";
    default:
      return "Pendiente de devolución";
  }
}

function getChecklistResponsibleForBlocker(code: string): RenditionChecklistResponsible {
  if (code === "LINE_RETURN_MISSING_EXECUTION") return RENDITION_CHECKLIST_RESPONSIBLE.GIOF;
  if (code.startsWith("EXPORT") || code.includes("REPORT")) return RENDITION_CHECKLIST_RESPONSIBLE.SYSTEM;
  return RENDITION_CHECKLIST_RESPONSIBLE.REQUESTER;
}

function getChecklistTitleForBlocker(blocker: RequestRenditionValidationBlocker): string {
  switch (blocker.code) {
    case "ALLOCATION_WITHOUT_ROWS":
    case "MISSING_ALLOCATION_COVERAGE":
      return "Comprobantes por completar";
    case "UNCONFIRMED_RECEIPTS_PENDING":
    case "UNCONFIRMED_RECEIPT_EVIDENCE":
      return "Comprobantes pendientes de revisión";
    case "LINE_RETURN_MISSING_EXECUTION":
    case "LINE_RETURN_REQUIRED":
    case "LINE_RETURN_PROOF_REQUIRED":
    case "LINE_RETURN_JUSTIFICATION_REQUIRED":
    case "LINE_RETURN_AMOUNT_MISMATCH":
      return getLineReturnChecklistTitle(blocker.code);
    default:
      return "Pendiente para enviar a revisión";
  }
}

function getChecklistDescriptionForBlocker(blocker: RequestRenditionValidationBlocker): string {
  switch (blocker.code) {
    case "LINE_RETURN_MISSING_EXECUTION":
      return "Falta registrar o vincular la base efectivamente pagada del anticipo. No se corrige en la rendición: GIOF debe regularizar el pago/ejecución antes de generar el informe.";
    case "LINE_RETURN_REQUIRED":
      return "La base pagada del anticipo supera el monto rendido. Registra la devolución exacta del saldo de la línea POA y adjunta la constancia correspondiente.";
    case "LINE_RETURN_PROOF_REQUIRED":
      return "La devolución ya requiere constancia: adjunta o selecciona un documento de devolución activo para la misma línea POA.";
    case "LINE_RETURN_JUSTIFICATION_REQUIRED":
      return "Completa una justificación breve para documentar la devolución del saldo no utilizado.";
    case "LINE_RETURN_AMOUNT_MISMATCH":
      return "El monto devuelto debe coincidir exactamente con el saldo esperado calculado para la línea POA.";
    default:
      return blocker.message;
  }
}

function getChecklistIcon(status: RenditionChecklistStatus): ReactNode {
  if (status === RENDITION_CHECKLIST_STATUS.OK) return <CheckCircle2 className="size-4 text-emerald-600" />;
  if (status === RENDITION_CHECKLIST_STATUS.WARNING) return <AlertTriangle className="size-4 text-amber-600" />;
  return <XCircle className="size-4 text-destructive" />;
}

function getChecklistStatusLabel(status: RenditionChecklistStatus): string {
  if (status === RENDITION_CHECKLIST_STATUS.OK) return "Listo";
  if (status === RENDITION_CHECKLIST_STATUS.WARNING) return "Revisión";
  return "Bloquea envío";
}

function getChecklistStatusClassName(status: RenditionChecklistStatus): string {
  if (status === RENDITION_CHECKLIST_STATUS.OK) return "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/20";
  if (status === RENDITION_CHECKLIST_STATUS.WARNING) return "border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/20";
  return "border-destructive/30 bg-destructive/5";
}

function isReportLocked(report: RequestRenditionReport | null, isObservedRequest = false): boolean {
  if (isObservedRequest) return false;

  return report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING
    || report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED
    || report?.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED;
}

function isReportGeneratedForReview(report: RequestRenditionReport | null): boolean {
  if (!report?.settlement_report_document_id) return false;
  return report.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED || report.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED;
}

function toMoneyInput(value: number | string | null | undefined): string {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
}

// Motivos del servidor para un gasto que ya no coincide con su comprobante, en palabras del solicitante.
const ROW_COHERENCE_EXPLANATIONS: Readonly<Record<string, string>> = {
  SOURCE_REQUIRED: "Este gasto no tiene su comprobante. Vuelve a agregarlo desde el paso 2.",
  EVIDENCE_INELIGIBLE: "El comprobante de este gasto ya no se puede usar. Revísalo en el paso 2.",
  RECEIPT_INELIGIBLE: "El comprobante de este gasto ya no se puede usar. Revísalo en el paso 2.",
  SOURCE_LINK_CHANGED: "El comprobante cambió después de agregarlo al informe. Revísalo en el paso 2 y vuelve a confirmarlo.",
  SOURCE_FIELDS_CHANGED: "El comprobante cambió después de agregarlo al informe. Revísalo en el paso 2 y vuelve a confirmarlo.",
  FISCAL_IDENTITY_CHANGED: "El comprobante cambió después de agregarlo al informe. Revísalo en el paso 2 y vuelve a confirmarlo.",
  MANUAL_FIELDS_REQUIRED: "Faltan datos de este gasto. Complétalos en el paso 2.",
  ALLOCATION_COVERAGE_REQUIRED: "Falta asignar este gasto a una línea POA.",
};

function getRowCoherenceExplanation(code: string): string {
  return Object.hasOwn(ROW_COHERENCE_EXPLANATIONS, code) ? ROW_COHERENCE_EXPLANATIONS[code] : "Revisa este gasto en el paso 2.";
}

function getReturnValidationLabel(status?: string | null): string {
  switch (status) {
    case LINE_RETURN_VALIDATION_STATUS.VALID:
      return "Devolución conforme";
    case LINE_RETURN_VALIDATION_STATUS.NOT_REQUIRED:
      return "No requiere devolución";
    case LINE_RETURN_VALIDATION_STATUS.MISSING:
      return "Devolución requerida";
    case LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF:
      return "Falta constancia";
    case LINE_RETURN_VALIDATION_STATUS.MISSING_JUSTIFICATION:
      return "Falta justificación";
    case LINE_RETURN_VALIDATION_STATUS.MISMATCH:
      return "Monto no coincide";
    case LINE_RETURN_VALIDATION_STATUS.EXCESS:
      return "Exceso rendido para revisión GIOF";
    case LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION:
      return "Pendiente administrativo GIOF";
    default:
      return "Pendiente";
  }
}

function getLineBalanceStatusLabel(status: string | null | undefined, requiresReturnProof: boolean, expectedReturn: number): string {
  if (!requiresReturnProof && expectedReturn > 0) return "Saldo estimado";
  return getReturnValidationLabel(status);
}

function getLineReturnBlockerMessage(status: string | null | undefined, requiresReturnProof: boolean): string | null {
  if (!requiresReturnProof && status !== LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION) return null;
  switch (status) {
    case LINE_RETURN_VALIDATION_STATUS.MISSING:
      return "Devolución requerida: registra el saldo exacto no utilizado y adjunta la constancia de devolución de esta línea POA.";
    case LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF:
      return "Selecciona o adjunta una constancia de devolución para esta línea.";
    case LINE_RETURN_VALIDATION_STATUS.MISSING_JUSTIFICATION:
      return "Ingresa una justificación breve para esta devolución.";
    case LINE_RETURN_VALIDATION_STATUS.MISMATCH:
      return "El monto devuelto debe coincidir exactamente con el saldo esperado.";
    case LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION:
      return "Pendiente administrativo GIOF: no se encontró la base efectivamente pagada de esta línea POA. Este dato proviene del pago/ejecución del anticipo original, no se ingresa en la rendición; GIOF debe regularizarlo antes de generar el informe.";
    default:
      return null;
  }
}

function getLineReturnMeaningMessage(expectedReturn: number, excessAmount: number, currency: string | null, requiresReturnProof: boolean): string | null {
  if (expectedReturn > 0) {
    if (!requiresReturnProof) {
      return `Saldo estimado: la base pagada supera lo rendido por ${formatRequestCurrency(expectedReturn, currency)}. En esta preparación inicial no se solicita constancia de devolución; GIOF decidirá si observa la rendición y pide sustento de devolución.`;
    }
    return `Devolución requerida: la base pagada es mayor al monto rendido. Debes devolver ${formatRequestCurrency(expectedReturn, currency)} y adjuntar una constancia para esta línea POA.`;
  }
  if (excessAmount > 0) {
    return `Exceso rendido para revisión GIOF: los gastos superan la base pagada por ${formatRequestCurrency(excessAmount, currency)}. No se solicita devolución ni constancia, pero GIOF debe revisar si corresponde observar o aceptar el exceso.`;
  }
  return null;
}

function hasLineBalanceAmount(coverage: RequestRenditionReport["allocation_coverage"][number]): boolean {
  return Number(coverage.expected_return_amount ?? 0) > 0
    || Number(coverage.returned_amount ?? 0) > 0
    || Number(coverage.excess_amount ?? 0) > 0;
}

function hasRenditionActivity(report: RequestRenditionReport | null, confirmedReceiptCount: number): boolean {
  if (!report) return confirmedReceiptCount > 0;
  if (report.rows.length > 0 || confirmedReceiptCount > 0) return true;
  return report.allocation_coverage.some((coverage) => (
    coverage.has_rows
    || Number(coverage.row_count ?? 0) > 0
    || Number(coverage.row_total_amount ?? 0) > 0
    || Number(coverage.rendered_amount ?? 0) > 0
  ));
}

function hasGeneratedOrObservedReportStatus(report: RequestRenditionReport | null, isObservedRequest: boolean): boolean {
  if (isObservedRequest) return true;
  switch (report?.status) {
    case REQUEST_RENDITION_REPORT_STATUS.READY:
    case REQUEST_RENDITION_REPORT_STATUS.SUBMITTED:
    case REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING:
    case REQUEST_RENDITION_REPORT_STATUS.EXPORTED:
    case REQUEST_RENDITION_REPORT_STATUS.OBSERVED:
      return true;
    default:
      return false;
  }
}

function shouldRequireLineReturnProof(
  coverage: RequestRenditionReport["allocation_coverage"][number],
  isObservedRequest: boolean,
): boolean {
  return isObservedRequest || Boolean(coverage.line_return);
}

function isActiveReturnProofDocument(document: RequestDocument): boolean {
  return document.document_category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF
    && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA
    && !document.deleted_at
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED;
}

// Sólo datos materiales: una nueva lectura equivalente no invalida la comprobación.
function getReportValidationFrame(report: RequestRenditionReport | null): string {
  return JSON.stringify(report ? [report.id, report.status, report.currency,
    report.rows.map(({ created_at, updated_at, ...row }) => row), report.totals,
    report.allocation_coverage, report.zero_expense_allocation_ids,
    report.zero_expense_declaration_valid, report.settlement_report_document_id] : null);
}

export function StructuredRenditionReportCard({ request, guidanceAllocations = [], refreshSignal = 0, readOnly: readOnlyProp = false, presentationContext, hideBudgetClassification = false, reportResource, globalRefundResource, documentsResource, receiptsResource, onChanged, onReadinessChange, onLockChange, onManageReturnDocuments, onManageGlobalReturnDocuments, globalRefundDraftStorage, guidedReplacement, onEditReceiptSource }: StructuredRenditionReportCardProps) {
  const internalReportState = useRequestRenditionReport(request.id, !reportResource);
  const internalDocumentsState = useRequestDocuments(request.id, {
    enabled: !documentsResource,
  });
  const internalReceiptState = useRequestReceiptReviews(request.id, {
    enabled: !receiptsResource,
  });
  const reportState = reportResource ?? internalReportState;
  const documentsState = documentsResource ?? internalDocumentsState;
  const receiptState = receiptsResource ?? internalReceiptState;
  const actions = useRequestRenditionReportActions();
  const [manualForm, setManualForm] = useState<RowFormState>(EMPTY_ROW_FORM);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<RowFormState>(EMPTY_ROW_FORM);
  const [isManualDialogOpen, setIsManualDialogOpen] = useState(false);
  const [blockers, setBlockers] = useState<RequestRenditionValidationBlocker[]>([]);
  const [ready, setReady] = useState(false);
  const [globalRefundDirty, setGlobalRefundDirty] = useState(false);
  const [refundGuidance, setRefundGuidance] = useState<RefundDraftGuidance | null>(null);
  const [generationReadPending, setGenerationReadPending] = useState(false);
  const generateInFlight = useRef<object | null>(null);
  const actor = useAuthStore((state) => state.user);
  const authLoading = useAuthStore((state) => state.isLoading);
  const session = useAuthStore(() => getQueryCacheAuthNamespace());
  // Admin and auditor only read requests they do not own, and the reader audience is always read-only,
  // whatever the caller passes: no row, manual expense, generation or refund management.
  const readOnly = readOnlyProp || presentationContext === "reader"
    || (actor?.role?.code === "ADMIN_SISTEMA" || actor?.role?.code === "AUDITOR_DIRECCION") && actor.id !== request.requester_id;
  const previewContext = JSON.stringify([request.id, session, actor?.id, actor?.role?.code, request.giof_work?.assignmentVersion]);
  const [sourcePreview, setSourcePreview] = useState<{ documentId: string; context: string } | null>(null);
  if (sourcePreview && sourcePreview.context !== previewContext) setSourcePreview(null);
  const sourceReadsReady = !documentsState.error && !documentsState.isLoading && !documentsState.isRefreshing
    && !receiptState.error && !receiptState.isLoading && !receiptState.isRefreshing;
  const rowSource = (row: RequestRenditionRow) => sourceReadsReady
    ? coherentRowSource(row, receiptState.receipts, request.id, reportState.report?.id) : null;
  const [zeroSelection, setZeroSelection] = useState<string[] | null>(null);
  const [zeroSavingId, setZeroSavingId] = useState<string | null>(null);
  const [validationFailed, setValidationFailed] = useState(false);
  const [isValidationHelpOpen, setIsValidationHelpOpen] = useState(false);
  const [lastCheck, setLastCheck] = useState<{ context: object; frame: string; message: string } | null>(null);
  const validationInFlight = useRef(false);
  const [rowToDelete, setRowToDelete] = useState<RequestRenditionRow | null>(null);
  // Source rows are "excluded" (their file stays in step 2); repair rows keep the "Quitar" wording.
  const [excludingSourceRow, setExcludingSourceRow] = useState(false);
  const [isGenerateConfirmOpen, setIsGenerateConfirmOpen] = useState(false);
  const [selectedReceiptIds, setSelectedReceiptIds] = useState<Set<string>>(() => new Set());
  const [bulkReceiptResults, setBulkReceiptResults] = useState<Record<string, BulkReceiptAddResult>>({});
  const [bulkReceiptProgress, setBulkReceiptProgress] = useState<{ completed: number; total: number; failed: number } | null>(null);
  const [isBulkAddingReceipts, setIsBulkAddingReceipts] = useState(false);
  const [isSlowActionRunning, setIsSlowActionRunning] = useState(false);
  const [mutationReconciliationStatus, setMutationReconciliationStatus] = useState<MutationReconciliationStatus>(MUTATION_RECONCILIATION_STATUS.IDLE);
  const [lineReturnForms, setLineReturnForms] = useState<Record<string, LineReturnFormState>>({});
  const [openLineReturnForms, setOpenLineReturnForms] = useState<Set<string>>(() => new Set());
  const [returnToDelete, setReturnToDelete] = useState<string | null>(null);
  const returnDeleteInFlightRef = useRef(false);
  const lastReadinessNotificationRef = useRef<string | null>(null);
  const lastLockNotificationRef = useRef<boolean | null>(null);
  const blockerSummaryRef = useRef<HTMLDivElement>(null);
  const firstReceiptBlockerRef = useRef<HTMLDivElement>(null);
  const shouldFocusBlockerRef = useRef(false);

  const report = reportState.report?.request_id === request.id ? reportState.report : null;
  const globalRefundScope = request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
    && (request.status === REQUEST_STATUS.DRAFT || request.status === REQUEST_STATUS.OBSERVED);
  const internalGlobalRefund = useGlobalRefund(request.id, !globalRefundResource && globalRefundScope && Boolean(report), globalRefundReportSource(report), refreshSignal);
  const globalRefund = globalRefundResource ?? internalGlobalRefund;
  const reportKnown = Boolean(report) && !reportState.isLoading && !reportState.isRefreshing && !reportState.error;
  const documentsKnown = isRenditionCollectionReady(documentsState);
  const receiptsKnown = isRenditionCollectionReady(receiptState);
  const financeKnown = reportKnown && !globalRefund.loading && !globalRefund.error && Boolean(globalRefund.data);
  const preparationReadsKnown = reportKnown && documentsKnown && receiptsKnown;
  const requiredReadsKnown = preparationReadsKnown && (!globalRefundScope || financeKnown);
  const readError = reportState.error || documentsState.error || receiptState.error || (globalRefundScope && globalRefund.error);
  const readsPending = !requiredReadsKnown && !readError;
  const currentGlobalRefund = useRef({ resource: globalRefund, source: globalRefundReportSource(report), report });
  currentGlobalRefund.current = { resource: globalRefund, source: globalRefundReportSource(report), report };
  const returnContextKey = JSON.stringify([session, actor?.id, actor?.role?.code, request.id, report?.id, request.giof_work?.assignmentVersion, readOnly]);
  const [returnDraftContext, setReturnDraftContext] = useState(returnContextKey);
  const returnContextRef = useRef({ key: returnContextKey });
  const returnDraftVersionsRef = useRef(new Map<string, number>());
  const returnMountedRef = useRef(true);
  const returnAllocationIdsRef = useRef(new Set<string>());
  returnAllocationIdsRef.current = new Set(report?.allocation_coverage.map((coverage) => coverage.request_allocation_id));
  // Cada contexto tiene su propia época, incluso si se vuelve de B a A.
  if (returnContextRef.current.key !== returnContextKey) {
    returnContextRef.current = { key: returnContextKey };
    returnDraftVersionsRef.current.clear();
    generateInFlight.current = null;
  }
  const guidedEpoch = useRef({ source: returnContextRef.current, value: {} });
  if (guidedEpoch.current.source !== returnContextRef.current) {
    guidedEpoch.current = { source: returnContextRef.current, value: {} };
  }
  if (returnDraftContext !== returnContextKey) {
    setReturnDraftContext(returnContextKey);
    setLineReturnForms({});
    setOpenLineReturnForms(new Set());
    setReturnToDelete(null);
  }
  useEffect(() => {
    returnMountedRef.current = true;
    return () => {
      returnMountedRef.current = false;
    };
  }, []);
  const canEditZero = isZeroEditable();
  const canonicalZeroIds = report?.zero_expense_declaration_valid === false ? [] : report?.zero_expense_allocation_ids ?? [];
  const selectedZeroIds = zeroSelection ?? canonicalZeroIds;
  const hasUnvalidatedZeroChanges = zeroSelection !== null;
  const zeroContextKey = `${session}:${request.id}:${request.status}:${actor?.id}:${actor?.role?.code}:${request.giof_work?.assignmentVersion}:${canEditZero}:${readOnly}`;
  const validationContextRef = useRef(zeroContextKey);
  validationContextRef.current = zeroContextKey;
  const reportValidationFrame = getReportValidationFrame(report);
  const reportValidationFrameRef = useRef(reportValidationFrame);
  reportValidationFrameRef.current = reportValidationFrame;
  const checkFrame = JSON.stringify([reportValidationFrame, documentsState.documents,
    receiptState.receipts, globalRefund.data, zeroSelection, globalRefundDirty]);
  // Generar puede retirar la edición de declaraciones sin cambiar de actor ni
  // de informe. Ese cambio de permiso no confirma la lectura posterior.
  useEffect(() => {
    setGenerationReadPending(false);
    setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.IDLE);
    setIsGenerateConfirmOpen(false);
  }, [returnContextKey]);
  useEffect(() => {
    setZeroSelection(null);
    setReady(false);
    setValidationFailed(false);
    setBlockers([]);
  }, [reportValidationFrame, zeroContextKey]);

  function isZeroEditable(): boolean {
    return !readOnly && request.status !== REQUEST_STATUS.PAID
      && Boolean(actor) && report?.zero_expense_allocation_ids !== undefined
      && (report?.status === REQUEST_RENDITION_REPORT_STATUS.DRAFT || report?.status === REQUEST_RENDITION_REPORT_STATUS.OBSERVED)
      && canDeclareRenditionZeroExpense(request);
  }
  const allocationOptions = getAllocationOptions(request, report);
  const hasGuidanceAllocations = guidanceAllocations.length > 0;
  const documents = documentsState.documents;
  const rows = report?.rows ?? [];
  const evidenceDocuments = documents.filter((document) => document.document_category !== REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT && document.document_category !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF);
  const returnProofDocuments = documents.filter((document) => isActiveReturnProofDocument(document)
    && document.payment_request_id === request.id && document.scope_type === REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION);
  const generatedDocument = report?.settlement_report_document_id ? getDocumentById(documents, report.settlement_report_document_id) : null;
  const missingAllocations = report?.totals.missing_allocations ?? [];
  const allocationLabelsById = new Map(allocationOptions.map((option) => [option.id, option.label]));
  const fiscalReceipts = receiptState.receipts.filter(review => {
    const document = documents.find(item => item.id === review.receipt.document_id);
    return !document || !isFileManualEligible(document, review);
  });
  const receiptsWithoutRows = fiscalReceipts.filter((receiptReview) => !rows.some((row) => row.request_receipt_id === receiptReview.receipt.id));
  const confirmedReceipts = receiptsWithoutRows.filter((receiptReview) => receiptReview.receipt.confirmed_at);
  const unconfirmedReceipts = receiptsWithoutRows.filter((receiptReview) => !receiptReview.receipt.confirmed_at);
  const unconfirmedActiveReceipts = fiscalReceipts.filter((receiptReview) => !receiptReview.receipt.confirmed_at && hasActiveReceiptDocument(receiptReview, documents));
  const isObservedRequest = request.status === REQUEST_STATUS.OBSERVED;
  const isObservedGeneratedReport = isObservedRequest && (
    report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED
    || report?.status === REQUEST_RENDITION_REPORT_STATUS.SUBMITTED
  );
  const isReportEditable = !readOnly && (
    report?.status === REQUEST_RENDITION_REPORT_STATUS.DRAFT
    || report?.status === REQUEST_RENDITION_REPORT_STATUS.OBSERVED
    || isObservedGeneratedReport
  );
  function isSourceManagedRow(row: RequestRenditionRow): boolean {
    if (request.request_type !== REQUEST_TYPE.ADVANCE_SETTLEMENT || documentsState.error
      || documentsState.isLoading || documentsState.isRefreshing || receiptState.error
      || receiptState.isLoading || receiptState.isRefreshing) return false;
    const document = getDocumentById(documents, row.request_document_id);
    if (!document || document.payment_request_id !== request.id
      || ![REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT, REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT].some(category => category === (document.document_category_normalized || document.document_category))) return false;
    return allocationOptions.some(option => option.id === row.request_allocation_id)
      && isAcceptedFileManualRow(row, document, request.currency,
        receiptState.receipts.find(review => review.receipt.document_id === document.id), rows);
  }
  // A reviewed step 2 receipt whose row the report read finds coherent is edited in step 2, never here.
  function isReviewedCoherentRow(row: RequestRenditionRow): boolean {
    if (row.row_type !== REQUEST_RENDITION_ROW_TYPE.OCR_RECEIPT || !row.request_receipt_id || !globalRefundCurrent
      || globalRefund.loading || globalRefund.error || globalRefundCurrent.coherence.rows.some(issue => issue.row_id === row.id)) return false;
    const matches = receiptState.receipts.filter(review => review.receipt.id === row.request_receipt_id);
    if (matches.length !== 1 || receiptState.error || receiptState.isLoading) return false;
    const review = matches[0];
    const classification = review.source_confirmation?.classification;
    return Boolean(review.receipt.confirmed_at) && review.receipt.document_id === row.request_document_id
      && classification !== RECEIPT_SOURCE_CLASSIFICATION.REPAIR_REQUIRED && classification !== RECEIPT_SOURCE_CLASSIFICATION.UNAVAILABLE;
  }
  const hasRowActions = isReportEditable && rows.some(row => Boolean(rowSource(row)) || !isSourceManagedRow(row));
  const canRegenerateReport = !readOnly && (
    report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORT_FAILED
    || isExportPendingRetryAvailable(report)
    || isObservedGeneratedReport
  );
  const reportGeneratedForReview = isReportGeneratedForReview(report);
  const generatedReportReadPending = reportGeneratedForReview && (generationReadPending || !requiredReadsKnown);
  const canEditLineReturns = isReportEditable && request.request_type !== REQUEST_TYPE.ADVANCE_SETTLEMENT;
  // G2 permite la corrección del propietario GIOF sin asignación ni lease operativo.
  const canWriteGlobalRefund = globalRefundScope && isReportEditable
    && (request.status === REQUEST_STATUS.DRAFT || request.status === REQUEST_STATUS.OBSERVED) && Boolean(actor)
    && actor?.id === request.requester_id
    && ["ADMIN_SISTEMA", "SOLICITANTE_EPE", "GIOF_GESTOR", "GIOF_MANAGER", "AUDITOR_DIRECCION"].includes(actor?.role?.code ?? "")
    && (request.relatedRequest?.status === REQUEST_STATUS.PAID || Boolean(globalRefund.data));
  const lineBalanceCoverages = (report?.allocation_coverage ?? []).filter((coverage) => globalRefundScope
    ? Boolean(coverage.line_return)
    : hasLineBalanceAmount(coverage) || openLineReturnForms.has(coverage.request_allocation_id));
  const hasLineBalanceCandidates = lineBalanceCoverages.length > 0;
  const shouldShowLineBalances = hasLineBalanceCandidates
    && (globalRefundScope || hasRenditionActivity(report, confirmedReceipts.length) || hasGeneratedOrObservedReportStatus(report, isObservedRequest)
      || (report?.zero_expense_declaration_valid === true && canonicalZeroIds.length > 0));
  const reportLocked = isReportLocked(report, isObservedRequest);
  const currentValidationUsable = reportKnown && !hasUnvalidatedZeroChanges && !validationFailed && report?.zero_expense_declaration_valid !== false;
  const reportReadiness = getRenditionReportReadiness(request, report, documents);
  const needsGlobalRefundRead = globalRefundScope && (reportReadiness.preview?.outcome === REXAN_OUTCOME.DEVOLUCION
    || lineBalanceCoverages.some(coverage => coverage.line_return)
    || globalRefund.hasGlobalHistory || Boolean(globalRefund.data?.refund_id) || globalRefund.data?.legacy_blocked === true);
  const globalRefundCurrent = globalRefund.data && !globalRefund.data.legacy_blocked ? globalRefund.data : null;
  const currentCoverageUsable = requiredReadsKnown && (globalRefundScope
    ? reportReadiness.covered && currentPaidPrincipal(globalRefundCurrent, report?.currency) !== null
      && typeof report?.totals.total_amount === "number" && Number.isFinite(report.totals.total_amount)
      && !generationReadPending && !globalRefundDirty && !globalRefund.loading && !globalRefund.error && globalRefundCurrent?.can_finalize === true
      && (!lineBalanceCoverages.some(coverage => coverage.line_return) || Boolean(globalRefundCurrent.refund_id))
      && globalRefundCurrent.accepted_rows_coherent && globalRefundCurrent.coherence.state === "COHERENT"
    : reportReadiness.eligible
    && (reportReadiness.preview?.outcome !== REXAN_OUTCOME.DEVOLUCION
       || documentsKnown));
  const validationReady = currentValidationUsable && currentCoverageUsable && (ready || isReportStatusReady(report));
  const generatedReportMatchesCurrentRows = currentValidationUsable && currentCoverageUsable && reportGeneratedForReview
    && (!globalRefundScope || globalRefundCurrent?.can_send === true);
  const derivedReady = generatedReportMatchesCurrentRows && (!globalRefundScope || Boolean(actor) && !authLoading);
  const canGenerateFromLoadedReport = currentValidationUsable && currentCoverageUsable && (validationReady || reportReadiness.eligible || report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORT_FAILED);
  const effectiveBlockers: RequestRenditionValidationBlocker[] = (blockers.length > 0 ? blockers : missingAllocations.map((allocationId): RequestRenditionValidationBlocker => ({
    code: "MISSING_ALLOCATION_COVERAGE",
    message: `Falta al menos un comprobante para ${allocationLabelsById.get(allocationId) ?? "una línea POA pendiente"}.`,
    request_allocation_id: allocationId,
    request_allocation_label: allocationLabelsById.get(allocationId),
  }))).map((blocker) => {
    if (!blocker.request_allocation_id) return blocker;
    const allocationLabel = blocker.request_allocation_label ?? allocationLabelsById.get(blocker.request_allocation_id);
    if (!allocationLabel) return blocker;
    if (blocker.code === "ALLOCATION_WITHOUT_ROWS") {
      return { ...blocker, request_allocation_label: allocationLabel, message: `Falta al menos un comprobante para ${allocationLabel}.` };
    }
    return { ...blocker, request_allocation_label: allocationLabel };
  });
  const unconfirmedReceiptsMessage = unconfirmedActiveReceipts.length === 1
    ? "Hay 1 comprobante pendiente de revisión. Confirma sus datos o elimínalo si no corresponde antes de generar el informe."
    : `Hay ${unconfirmedActiveReceipts.length} comprobantes pendientes de revisión. Confirma sus datos o elimínalos si no corresponden antes de generar el informe.`;
  const hasUnconfirmedReceiptBlocker = effectiveBlockers.some((blocker) => blocker.code === "UNCONFIRMED_RECEIPT_EVIDENCE");
  const validationSummaryBlockers = [
    ...effectiveBlockers,
    ...(unconfirmedActiveReceipts.length > 0 && !hasUnconfirmedReceiptBlocker ? [{ code: "UNCONFIRMED_RECEIPTS_PENDING", message: unconfirmedReceiptsMessage, pending_count: unconfirmedActiveReceipts.length }] : []),
    ...(request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT && !currentCoverageUsable ? [{
      code: "GLOBAL_REPORT_NOT_READY",
      message: needsGlobalRefundRead
        ? "Consulta la devolución global y revisa sus pendientes. Los registros anteriores por línea se conservan en solo lectura y no sustituyen operaciones bancarias globales."
        : reportReadiness.preview?.outcome === REXAN_OUTCOME.DEVOLUCION
        ? "La devolución global requiere constancias activas vinculadas a esta rendición por el saldo total exacto antes de generar o enviar el informe."
        : "Valida el informe y la lectura del anticipo pagado para determinar el resultado global antes de generar o enviar.",
    }] : []),
  ];
  const administrativeCoverageBlockers = (report?.allocation_coverage ?? [])
    .filter((coverage) => coverage.return_validation_status === LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION)
    .map((coverage, index): RequestRenditionValidationBlocker => ({
      code: "LINE_RETURN_MISSING_EXECUTION",
      message: "No se encontró el registro administrativo del monto efectivamente pagado para esta línea POA. GIOF debe regularizar el pago/ejecución del anticipo antes de generar el informe.",
      request_allocation_id: coverage.request_allocation_id,
      request_allocation_label: allocationLabelsById.get(coverage.request_allocation_id) ?? coverage.request_allocation_label ?? `Línea POA ${index + 1}`,
    }));
  const administrativeBlockerKeys = new Set(validationSummaryBlockers.map((blocker) => `${blocker.code}:${blocker.request_allocation_id ?? blocker.row_id ?? blocker.message}`));
  const checklistBlockers = [
    ...validationSummaryBlockers,
    ...administrativeCoverageBlockers.filter((blocker) => !administrativeBlockerKeys.has(`${blocker.code}:${blocker.request_allocation_id ?? blocker.row_id ?? blocker.message}`)),
  ];
  const hasHardBlockers = effectiveBlockers.length > 0 || administrativeCoverageBlockers.length > 0;
  const hasPendingValidationItems = checklistBlockers.length > 0;
  const canGeneratePendingReport = !readOnly && !reportGeneratedForReview && !reportLocked && canGenerateFromLoadedReport && !hasHardBlockers;
  const canUseGenerationAction = currentValidationUsable && currentCoverageUsable && !hasPendingValidationItems && (canRegenerateReport || canGeneratePendingReport)
    && (!globalRefundScope || Boolean(actor) && !authLoading)
    && (!globalRefundScope || globalRefundCurrent?.can_generate_report === true);
  const canUseValidationAction = isReportEditable;
  const generationButtonLabel = isExportPendingRetryAvailable(report) ? "Reintentar generación" : canRegenerateReport ? generatedReportMatchesCurrentRows ? "Regenerar informe" : "Regenerar informe actualizado" : "Generar informe";
  const exportPendingInProgress = isExportPendingInProgress(report);
  const exportPendingRetryAvailable = isExportPendingRetryAvailable(report);
  const paidBaseLabel = request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? "Base pagada del anticipo" : "Base pagada";
  const readinessMessages = generatedReportMatchesCurrentRows
    ? []
    : reportGeneratedForReview
      ? [generatedReportReadPending ? "Verificando la vigencia del informe generado."
        : "Informe generado desactualizado: el Excel no coincide con la validación actual. Revisa los pendientes y regenera el informe actualizado antes de enviar."]
      : ["Informe pendiente de generación: genera el Excel validado antes de enviar a revisión."];
  const readinessMessagesKey = readinessMessages.join("\n");
  const excessCoverageWarnings = (report?.allocation_coverage ?? []).filter((coverage) => Number(coverage.excess_amount ?? 0) > 0 && coverage.return_validation_status !== LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION);
  // Only a global refund pools the advance: with per-line refunds (legacy) no line covers another's excess.
  const isLegacyRefund = globalRefund.data?.legacy_blocked === true
    || Boolean(!globalRefundCurrent?.refund_id && lineBalanceCoverages.some(line => line.line_return));
  const refundStillOwed = !isLegacyRefund && (globalRefundCurrent?.current_outcome === "RETURN"
    || (report?.allocation_coverage ?? []).some((coverage) => Number(coverage.expected_return_amount ?? 0) > 0));
  const checklistItems: RenditionChecklistItem[] = [
    ...(checklistBlockers.length > 0
      ? checklistBlockers.map((blocker, index): RenditionChecklistItem => ({
        id: `${blocker.code}-${blocker.request_allocation_id ?? blocker.row_id ?? index}`,
        code: blocker.code,
        allocationId: blocker.request_allocation_id,
        rowId: blocker.row_id,
        documentId: rows.find(row => row.id === blocker.row_id)?.request_document_id,
        title: getChecklistTitleForBlocker(blocker),
        description: getChecklistDescriptionForBlocker(blocker),
        responsible: getChecklistResponsibleForBlocker(blocker.code),
        status: RENDITION_CHECKLIST_STATUS.BLOCKER,
      }))
      : [{
        id: "validation-ok",
        title: "Validación sin bloqueos",
        description: "Las líneas POA, comprobantes confirmados y devoluciones requeridas no presentan bloqueos para generar el informe.",
        responsible: RENDITION_CHECKLIST_RESPONSIBLE.REQUESTER,
        status: RENDITION_CHECKLIST_STATUS.OK,
      }]),
    ...(excessCoverageWarnings.length > 0 ? [{
      id: "excess-review",
      title: "Exceso rendido para revisión GIOF",
      description: refundStillOwed
        ? `${excessCoverageWarnings.map((coverage) => `${coverage.line_code ?? coverage.request_allocation_label}:${formatRequestCurrency(Number(coverage.excess_amount), report?.currency ?? null)} sobre la base pagada.`).join(" ")} El exceso se cubrió con el saldo de otras líneas del anticipo. GIOF revisará si corresponde aceptar u observar el exceso.`
        : excessCoverageWarnings.length === 1
        ? "Hay una línea donde el monto rendido supera la base pagada. No requiere constancia de devolución; GIOF revisará si corresponde aceptar u observar el exceso."
        : `Hay ${excessCoverageWarnings.length} líneas donde el monto rendido supera la base pagada. No requieren constancia de devolución; GIOF revisará si corresponde aceptar u observar el exceso.`,
      responsible: RENDITION_CHECKLIST_RESPONSIBLE.GIOF,
      status: RENDITION_CHECKLIST_STATUS.WARNING,
    } satisfies RenditionChecklistItem] : []),
    reportGeneratedForReview
      ? {
        id: "generated-report",
        title: generatedReportMatchesCurrentRows ? "Informe generado alineado" : generatedReportReadPending ? "Verificando informe generado" : "Informe generado desactualizado",
        description: generatedReportMatchesCurrentRows
          ? "El Excel generado coincide con la validación actual y está listo para adjuntarse al envío a revisión."
          : generatedReportReadPending ? "Esperando la lectura actual del informe y sus sellos antes de habilitar el envío."
            : "El Excel generado ya no coincide con los datos o validaciones actuales. Regenera el informe actualizado antes de enviarlo a revisión.",
        responsible: RENDITION_CHECKLIST_RESPONSIBLE.SYSTEM,
        status: generatedReportMatchesCurrentRows ? RENDITION_CHECKLIST_STATUS.OK : RENDITION_CHECKLIST_STATUS.BLOCKER,
      }
      : {
        id: "generated-report",
        title: "Informe pendiente de generación",
        description: canUseGenerationAction
          ? "La rendición ya puede generar el Excel final desde la validación actual."
          : "Aún falta generar el Excel final; primero resuelve los bloqueos del checklist y luego genera el informe.",
        responsible: RENDITION_CHECKLIST_RESPONSIBLE.SYSTEM,
        status: RENDITION_CHECKLIST_STATUS.BLOCKER,
      },
  ];
  const checklistBlockerCount = checklistItems.filter((item) => item.status === RENDITION_CHECKLIST_STATUS.BLOCKER).length;
  const checklistWarningCount = checklistItems.filter((item) => item.status === RENDITION_CHECKLIST_STATUS.WARNING).length;
  const checklistReadyToSend = checklistBlockerCount === 0 && generatedReportMatchesCurrentRows;
  // Presentación pasiva: la validación financiera no es una nueva acción de envío.
  const passiveReadiness = readOnly || (request.status !== REQUEST_STATUS.DRAFT && request.status !== REQUEST_STATUS.OBSERVED);
  const reportStateLabel = request.status === REQUEST_STATUS.SUBMITTED || request.status === REQUEST_STATUS.IN_VALIDATION
    ? "Solicitud en revisión"
    : request.status === REQUEST_STATUS.APPROVED ? "Rendición aprobada"
    : request.status === REQUEST_STATUS.PAID || request.status === REQUEST_STATUS.CLOSED ? "Finalizada"
    : getRequestStatusLabel(request.status, request);
  const readinessTitle = passiveReadiness ? "Estado del informe" : "Estado para enviar a revisión";
  const renderChecklistItem = (item: RenditionChecklistItem) => (
    <div key={item.id} className={cn("flex gap-3 rounded-md border p-3 text-sm", getChecklistStatusClassName(item.status))}>
      <div className="mt-0.5">{getChecklistIcon(item.status)}</div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{item.title}</p>
          <Badge variant="outline">{item.responsible}</Badge>
          <Badge variant={item.status === RENDITION_CHECKLIST_STATUS.BLOCKER ? "destructive" : "secondary"}>{passiveReadiness && item.status === RENDITION_CHECKLIST_STATUS.BLOCKER ? "Requiere revisión" : getChecklistStatusLabel(item.status)}</Badge>
        </div>
        <p className="text-muted-foreground">{passiveReadiness && item.id === "generated-report"
          ? generatedReportMatchesCurrentRows ? "El informe generado coincide con la validación actual."
            : generatedReportReadPending ? "Verificando la vigencia del informe generado."
            : "El informe requiere revisión de su generación o vigencia."
          : request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT && item.id.startsWith("LINE_RETURN_") && !item.id.startsWith("LINE_RETURN_MISSING_EXECUTION") ? returnGuidance : item.description}</p>
      </div>
    </div>
  );
  const finalChecklistCopy = checklistReadyToSend
    ? "Listo para enviar a revisión: el informe generado está alineado con la validación actual."
    : canUseGenerationAction
      ? "Siguiente paso: genera el informe final desde la validación actual."
      : reportGeneratedForReview && !generatedReportMatchesCurrentRows && canRegenerateReport
        ? "Siguiente paso: regenera el informe actualizado antes de reenviar."
        : "Siguiente paso: resuelve los pendientes indicados antes de generar o enviar.";
  const hasEvidenceDocuments = evidenceDocuments.length > 0;
  const manualDisabledReason = allocationOptions.length === 0
    ? hasGuidanceAllocations
      ? "Estamos actualizando las líneas POA de esta rendición. Vuelve a intentar en unos segundos."
      : "No hay líneas POA disponibles para asociar comprobantes."
    : null;
  const addableConfirmedReceipts = confirmedReceipts.filter((receiptReview) => canAddConfirmedReceipt(receiptReview));
  const addableReceiptIds = addableConfirmedReceipts.map((receiptReview) => receiptReview.receipt.id);
  const selectedAddableReceiptIds = addableReceiptIds.filter((receiptId) => selectedReceiptIds.has(receiptId));
  const areAllAddableReceiptsSelected = addableReceiptIds.length > 0 && selectedAddableReceiptIds.length === addableReceiptIds.length;
  const hasUnknownMutationResult = mutationReconciliationStatus === MUTATION_RECONCILIATION_STATUS.FAILED;
  const areMutationActionsBlocked = actions.isLoading || isBulkAddingReceipts || mutationReconciliationStatus !== MUTATION_RECONCILIATION_STATUS.IDLE;
  const sourceOwnedPreparation = request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
    && (Boolean(onManageReturnDocuments) || Boolean(onManageGlobalReturnDocuments) || Boolean(guidedReplacement));
  const isValidationDisabled = !isReportEditable || !preparationReadsKnown || areMutationActionsBlocked || (hasUnvalidatedZeroChanges && !canEditZero);
  const validationButtonLabel = actions.isLoading ? isBulkAddingReceipts ? "Agregando comprobantes…" : "Procesando informe…"
    : mutationReconciliationStatus === MUTATION_RECONCILIATION_STATUS.RECONCILING || reportState.isRefreshing ? "Sincronizando informe…"
      : hasUnknownMutationResult ? "Sincronización pendiente"
        : isBulkAddingReceipts ? "Agregando comprobantes…"
          : "Comprobar pendientes del informe";
  const validationHelp = "Comprueba la asignación POA, los gastos y sus sustentos, las declaraciones sin gasto y, cuando corresponde, la devolución antes de generar. No envía, no registra transferencias ni incluye comprobantes automáticamente.";

  // Display only: the existing server validation/approval remains authoritative.
  const origin = request.relatedRequest;
  const originAmount = origin && origin.id === request.related_request_id
    && origin.request_type === REQUEST_TYPE.ADVANCE && origin.status === REQUEST_STATUS.PAID
    && origin.currency === report?.currency
    ? normalizeMoneyAmount(origin.requested_amount) : null;
  // El importe solicitado del padre no acredita el principal efectivamente pagado.
  const canonicalPrincipal = financeKnown ? currentPaidPrincipal(globalRefund.data, report?.currency) : null;
  const advanceAmount = globalRefundScope ? canonicalPrincipal === null ? null : Number(canonicalPrincipal)
    : originAmount !== null && originAmount > 0 ? originAmount : null;
  const loadedSpentAmount = typeof report?.totals.total_amount === "number" ? normalizeMoneyAmount(report.totals.total_amount) : null;
  const spentAmount = !reportState.error && !reportState.isRefreshing && loadedSpentAmount !== null && loadedSpentAmount >= 0
    ? loadedSpentAmount : null;
  const authoritativeOutcome = globalRefundCurrent?.current_outcome;
  const globalPreview = currentValidationUsable && !areMutationActionsBlocked
    ? globalRefundScope ? canonicalPrincipal !== null && authoritativeOutcome && spentAmount !== null && reportReadiness.covered ? {
      outcome: authoritativeOutcome === "RETURN" ? REXAN_OUTCOME.DEVOLUCION : authoritativeOutcome === "EXACT" ? REXAN_OUTCOME.EXACT : REXAN_OUTCOME.EXCESS,
      // El importe de exceso no se deduce localmente; sólo se muestran importes del contrato compatible.
      balanceAmount: authoritativeOutcome === "RETURN" ? Number(globalRefundCurrent.required) : 0,
    } : null : reportReadiness.preview : null;
  const payment = "payment" in request ? request.payment : undefined;
  const excessPaid = globalPreview?.outcome === REXAN_OUTCOME.EXCESS && request.status === REQUEST_STATUS.PAID
    && payment?.payment_request_id === request.id && Boolean(payment.paid_at)
    && toMoneyCents(payment.amount_paid) === toMoneyCents(globalPreview.balanceAmount)
    && payment.proof_pending === false && Boolean(payment.proof_document_id);
  const globalReturnRegistered = globalPreview?.outcome === REXAN_OUTCOME.DEVOLUCION
    && !documentsState.error && !documentsState.isLoading && !documentsState.isRefreshing
    && reportReadiness.returnRegistered;
  const returnGuidance = globalRefundScope
    ? "La devolución se registra una sola vez en «Devolución general del anticipo», con sus operaciones bancarias. Repartirla entre líneas POA no la suma dos veces."
    : !globalPreview
    ? "Valida informe para determinar devolución total. Los saldos por línea no determinan automáticamente una devolución ni una constancia requerida."
    : globalPreview.outcome === REXAN_OUTCOME.DEVOLUCION
      ? globalReturnRegistered
        ? "La devolución total tiene constancia validada. Conserva los registros y sustentos vinculados a sus líneas POA."
        : "Adjunta o selecciona la constancia de la devolución total ahora desde Registrar devolución, con los controles de la línea POA correspondiente. La validación del servidor confirma el monto y el sustento; no necesitas esperar una observación."
      : "El resultado global no requiere devolución. La asignación original y los saldos de distribución por POA son referencia; conserva las devoluciones históricas y sus constancias para revisión independiente.";

  // La versión publicada es opaca: el frame de validación puede contener datos del sustento.
  const guidedSemanticKey = JSON.stringify([checkFrame, checklistItems, globalRefund.loading, globalRefund.error,
    reportKnown, documentsKnown, receiptsKnown, financeKnown, requiredReadsKnown,
    canWriteGlobalRefund, canUseGenerationAction, isReportEditable, derivedReady, areMutationActionsBlocked,
    generationReadPending, globalRefundDirty, reportState.isLoading, reportState.isRefreshing, reportState.error?.message,
    documentsState.isLoading, documentsState.isRefreshing, documentsState.error?.message,
    receiptState.isLoading, receiptState.isRefreshing, receiptState.error?.message, refundGuidance?.reason,
    refundGuidance?.targetId, refundGuidance?.explanation, refundGuidance?.context === guidedEpoch.current.value]);
  const guidedFrame = useRef({ key: "", context: returnContextRef.current, version: 0 });
  if (guidedFrame.current.key !== guidedSemanticKey || guidedFrame.current.context !== returnContextRef.current) {
    guidedFrame.current = { key: guidedSemanticKey, context: returnContextRef.current, version: guidedFrame.current.version + 1 };
  }
  const guidedSnapshot: RenditionGuidedSnapshot = {
    requestId: request.id, context: guidedEpoch.current.value, frame: String(guidedFrame.current.version),
    proof: readPersistedRefundProof(request.id, documents,
       documentsKnown,
       !documentsKnown && !documentsState.error,
      report?.request_id === request.id && !globalRefund.loading && !globalRefund.error ? globalRefundCurrent : null),
    items: [
      ...checklistItems.map(item => ({ ...item, code: item.code ?? item.id })),
      ...(globalRefundCurrent?.blockers ?? []).map(code => ({ id: `refund-${code}`, code, title: "Pendiente de devolución",
        description: getErrorCodeExplanation(code), responsible: RENDITION_CHECKLIST_RESPONSIBLE.SYSTEM, status: RENDITION_CHECKLIST_STATUS.BLOCKER })),
      ...(globalRefundCurrent?.coherence.rows ?? []).map(issue => ({ id: `source-${issue.code}-${issue.row_id ?? issue.request_allocation_id}`,
        code: issue.code, title: ROW_SOURCE_REVIEW_TITLE, description: getRowCoherenceExplanation(issue.code),
        responsible: RENDITION_CHECKLIST_RESPONSIBLE.SYSTEM, status: RENDITION_CHECKLIST_STATUS.BLOCKER,
        allocationId: issue.request_allocation_id, rowId: issue.row_id ?? undefined,
        documentId: rows.find(row => row.id === issue.row_id)?.request_document_id })),
    ],
    finance: {
      loading: !financeKnown && !globalRefund.error, error: globalRefund.error, known: financeKnown,
      coherent: Boolean(canonicalPrincipal !== null && globalRefundCurrent?.source_fingerprint && globalRefundCurrent.accepted_rows_coherent
        && globalRefundCurrent.coherence.accepted_rows_coherent && globalRefundCurrent.coherence.state === "COHERENT"),
      legacyBlocked: isLegacyRefund,
      reconciliationRequired: globalRefund.data?.reconciliation_required === true,
      noRefundRequired: hasKnownNoRefund(globalRefundCurrent), refundNotOwed: isRefundNotOwed(globalRefundCurrent),
      required: globalRefundCurrent?.required ?? null,
      pending: globalRefundCurrent?.pending ?? null, currency: globalRefund.data?.currency ?? null,
      eligibleProofCount: globalRefundCurrent ? new Set(documents.filter(document =>
        eligibleRefundProof(document, request.id, "", globalRefundCurrent)
        || globalRefundCurrent.movements.some(movement => eligibleRefundProof(document, request.id, movement.id, globalRefundCurrent)))
        .map(document => document.id)).size : 0,
      canFinalize: requiredReadsKnown && !globalRefundDirty && !generationReadPending && globalRefundCurrent?.can_finalize === true,
      canSend: requiredReadsKnown ? globalRefundCurrent?.can_send ?? null : null,
    },
    canEdit: isReportEditable && report?.request_id === request.id,
    canWriteRefund: canWriteGlobalRefund && requiredReadsKnown && !authLoading,
    canGenerate: canUseGenerationAction && !areMutationActionsBlocked && report?.request_id === request.id,
    generated: reportGeneratedForReview && report?.request_id === request.id,
    generatedAligned: derivedReady && report?.request_id === request.id,
    draft: refundGuidance?.context === guidedEpoch.current.value ? refundGuidance : null,
  };
  useEffect(() => {
    const readinessNotificationKey = `${derivedReady ? "ready" : "pending"}:${readinessMessagesKey}:${guidedSnapshot.frame}`;
    if (lastReadinessNotificationRef.current === readinessNotificationKey) return;
    lastReadinessNotificationRef.current = readinessNotificationKey;
    onReadinessChange?.(derivedReady, readinessMessages, request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? guidedSnapshot : undefined);
  }, [derivedReady, onReadinessChange, readinessMessagesKey, guidedSnapshot.frame]);

  useEffect(() => {
    if (lastLockNotificationRef.current === reportLocked) return;
    lastLockNotificationRef.current = reportLocked;
    onLockChange?.(reportLocked);
  }, [onLockChange, reportLocked]);

  useEffect(() => {
    if (refreshSignal === 0) return;
    void refreshAll().catch((error: unknown) => toast.error(getApiErrorMessage(error)));
  }, [refreshSignal]);

  useEffect(() => {
    if (!shouldFocusBlockerRef.current || validationSummaryBlockers.length === 0) return;
    shouldFocusBlockerRef.current = false;
    focusFirstBlocker();
  }, [validationSummaryBlockers.length]);

  useEffect(() => {
    const addableIds = new Set(addableReceiptIds);
    setSelectedReceiptIds((current) => {
      const next = new Set(Array.from(current).filter((receiptId) => addableIds.has(receiptId)));
      return next.size === current.size ? current : next;
    });
    setBulkReceiptResults((current) => {
      const nextEntries = Object.entries(current).filter(([receiptId]) => addableIds.has(receiptId));
      return nextEntries.length === Object.keys(current).length ? current : Object.fromEntries(nextEntries);
    });
  }, [addableReceiptIds.join("|")]);

  const guidedChecklistCovered = !readOnly && Boolean(guidedReplacement && hasGuidedChecklistCoverage(guidedSnapshot, guidedReplacement));

  function focusFirstBlocker(): void {
    if (guidedChecklistCovered) {
      document.getElementById("rendition-guided-checklist")?.click();
      return;
    }
    const target = firstReceiptBlockerRef.current ?? blockerSummaryRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.focus({ preventScroll: true });
  }

  function getLineReturnForm(coverage: RequestRenditionReport["allocation_coverage"][number], forms = lineReturnForms): LineReturnFormState {
    const existingForm = forms[coverage.request_allocation_id];
    if (existingForm) return existingForm;
    return {
      justification: coverage.line_return?.justification ?? "",
      return_proof_document_id: coverage.line_return?.return_proof_document_id ?? "",
    };
  }

  function updateLineReturnForm(allocationId: string, patch: Partial<LineReturnFormState>): void {
    returnDraftVersionsRef.current.set(allocationId, (returnDraftVersionsRef.current.get(allocationId) ?? 0) + 1);
    setLineReturnForms((current) => {
      const coverage = report?.allocation_coverage.find((item) => item.request_allocation_id === allocationId);
      const base = current[allocationId] ?? (coverage ? getLineReturnForm(coverage, current) : { justification: "", return_proof_document_id: "" });
      return { ...current, [allocationId]: { ...base, ...patch } };
    });
  }

  function openLineReturnForm(coverage: RequestRenditionReport["allocation_coverage"][number]): void {
    if (!canEditLineReturns) return;
    setLineReturnForms((current) => ({ ...current, [coverage.request_allocation_id]: getLineReturnForm(coverage, current) }));
    setOpenLineReturnForms((current) => new Set(current).add(coverage.request_allocation_id));
  }

  function selectLineReturnProof(allocationId: string, documentId: string): void {
    updateLineReturnForm(allocationId, { return_proof_document_id: documentId });
  }

  function closeLineReturnForm(allocationId: string): void {
    setOpenLineReturnForms((current) => {
      const next = new Set(current);
      next.delete(allocationId);
      return next;
    });
  }

  async function handleSaveLineReturn(coverage: RequestRenditionReport["allocation_coverage"][number]): Promise<void> {
    if (!canEditLineReturns || areMutationActionsBlocked) return;
    const context = returnContextRef.current;
    const draftVersion = returnDraftVersionsRef.current.get(coverage.request_allocation_id) ?? 0;
    const form = getLineReturnForm(coverage);
    const returnedAmount = normalizeMoneyAmount(coverage.expected_return_amount);
    if (returnedAmount === null || returnedAmount <= 0 || reportState.error || reportState.isRefreshing) {
      toast.error("El monto requerido está pendiente de validación.");
      return;
    }
    if (!returnProofDocuments.some((document) => document.id === form.return_proof_document_id && document.request_allocation_id === coverage.request_allocation_id)) {
      toast.error("Selecciona una constancia activa de esta línea POA desde Documentos del paso 2.");
      return;
    }
    if (!form.justification.trim()) {
      toast.error("Ingresa una justificación para la devolución de esta línea POA.");
      return;
    }
    try {
      const nextReport = await actions.upsertLineReturn(request.id, coverage.request_allocation_id, {
        returned_amount: returnedAmount,
        justification: form.justification.trim(),
        return_proof_document_id: form.return_proof_document_id,
      });
      if (!returnMountedRef.current || context !== returnContextRef.current || session !== getQueryCacheAuthNamespace()) return;
      reportState.replaceReport?.(nextReport);
      if (draftVersion === (returnDraftVersionsRef.current.get(coverage.request_allocation_id) ?? 0)) {
        setLineReturnForms((current) => {
          const next = { ...current };
          delete next[coverage.request_allocation_id];
          return next;
        });
        closeLineReturnForm(coverage.request_allocation_id);
      }
      toast.success("Devolución de línea POA guardada");
      await refreshReportOnly();
    } catch (error) {
      if (!returnMountedRef.current || context !== returnContextRef.current || session !== getQueryCacheAuthNamespace()) return;
      toast.error(getApiErrorMessage(error));
    }
  }

  async function handleDeleteLineReturn(allocationId: string): Promise<void> {
    if (!canEditLineReturns || areMutationActionsBlocked || returnDeleteInFlightRef.current) return;
    const context = returnContextRef.current;
    returnDeleteInFlightRef.current = true;
    try {
      try {
        await actions.deleteLineReturn(request.id, allocationId);
      } catch (error) {
        if (!returnMountedRef.current || context !== returnContextRef.current || session !== getQueryCacheAuthNamespace()) return;
        toast.error(getApiErrorMessage(error));
        return;
      }
      if (!returnMountedRef.current || context !== returnContextRef.current || session !== getQueryCacheAuthNamespace()) return;
      setReturnToDelete(null);
      if (report) {
        const clearReturn = (coverage: RequestRenditionReport["allocation_coverage"][number]) => coverage.request_allocation_id === allocationId
          ? { ...coverage, line_return: null, returned_amount: 0, return_validation_status: LINE_RETURN_VALIDATION_STATUS.MISSING_PROOF } : coverage;
        reportState.replaceReport?.({ ...report, allocation_coverage: report.allocation_coverage.map(clearReturn), totals: { ...report.totals, by_allocation: report.totals.by_allocation.map(clearReturn) } });
      }
      setLineReturnForms((current) => {
        const next = { ...current };
        delete next[allocationId];
        return next;
      });
      closeLineReturnForm(allocationId);
      toast.success("Registro de devolución quitado. Quitar el registro no elimina el archivo.");
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.RECONCILING);
      try {
        await refreshReportForReconciliation();
        if (!returnMountedRef.current || context !== returnContextRef.current || session !== getQueryCacheAuthNamespace()) return;
        setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.IDLE);
      } catch {
        if (!returnMountedRef.current || context !== returnContextRef.current || session !== getQueryCacheAuthNamespace()) return;
        setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
        toast.error("El registro de devolución se quitó. Quitar el registro no elimina el archivo; no pudimos actualizar el informe. Reintenta la lectura.");
      }
    } finally {
      returnDeleteInFlightRef.current = false;
    }
  }

  async function refreshAll(): Promise<void> {
    await Promise.all([reportState.refetch({ background: true }), documentsState.refetch({ background: true }), receiptState.refetch({ background: true }), onChanged?.()]);
    setBlockers([]);
    setReady(false);
  }

  async function refreshReportOnly(): Promise<void> {
    await reportState.refetch({ background: true });
    setBlockers([]);
    setReady(false);
  }

  function isOperationContextCurrent(context: object): boolean {
    return returnMountedRef.current && returnContextRef.current === context && session === getQueryCacheAuthNamespace();
  }

  async function refreshReportForReconciliation(context: object = returnContextRef.current): Promise<void> {
    if (!isOperationContextCurrent(context)) return;
    await reportState.refetchOrThrow({ background: true });
    if (!isOperationContextCurrent(context)) return;
    setBlockers([]);
    setReady(false);
  }

  // Adding or removing a receipt row changes how that receipt is classified, so the
  // receipts are read again; otherwise the row keeps the exceptional-review actions until a reload.
  async function refreshReportAndReceiptsForReconciliation(context: object = returnContextRef.current): Promise<void> {
    await Promise.all([
      refreshReportForReconciliation(context),
      receiptState.refetch({ background: true }),
    ]);
  }

  function isUncertainMutationError(error: unknown): boolean {
    return error instanceof Error && error.name === "RenditionActionTimeoutError";
  }

  async function reconcileUncertainMutation(successMessage: string, context: object): Promise<void> {
    if (!isOperationContextCurrent(context)) return;
    setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.RECONCILING);
    try {
      await refreshReportForReconciliation(context);
      if (!isOperationContextCurrent(context)) return;
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.IDLE);
      toast.error(successMessage);
    } catch {
      if (!isOperationContextCurrent(context)) return;
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
      toast.error("El resultado de la operación sigue siendo desconocido porque no se pudo sincronizar el informe. Reintenta la sincronización antes de realizar otra acción.");
    }
  }

  async function reconcileKnownMutation(reconcile: () => Promise<void>, successMessage: string, failureMessage = "La operación terminó, pero no se pudo sincronizar el estado actual. Reintenta la sincronización antes de realizar otra acción."): Promise<void> {
    const context = returnContextRef.current;
    const isCurrent = () => returnMountedRef.current && returnContextRef.current === context && session === getQueryCacheAuthNamespace();
    setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.RECONCILING);
    try {
      await reconcile();
      if (!isCurrent()) return;
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.IDLE);
      toast.success(successMessage);
    } catch {
      if (!isCurrent()) return;
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
      toast.error(failureMessage);
    }
  }

  async function handleRetryMutationSynchronization(): Promise<void> {
    if (!hasUnknownMutationResult) return;
    const context = returnContextRef.current;
    const isCurrent = () => returnMountedRef.current && returnContextRef.current === context && session === getQueryCacheAuthNamespace();
    setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.RECONCILING);
    try {
      await refreshReportForReconciliation(context);
      if (!isCurrent()) return;
      if (generationReadPending) {
        const fresh = needsGlobalRefundRead ? await readGlobalRefundAfterWrite(context) : true;
        if (!isCurrent()) return;
        if (!fresh || !currentGlobalRefund.current.report?.settlement_report_document_id) throw new Error("Lectura de generación pendiente");
        setGenerationReadPending(false);
      }
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.IDLE);
      toast.success("Informe sincronizado correctamente");
    } catch {
      if (!isCurrent()) return;
      setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
      toast.error("No se pudo sincronizar el informe. Las acciones permanecen bloqueadas para evitar duplicados.");
    }
  }

  async function handleRefreshExportStatus(): Promise<void> {
    try {
      await refreshAll();
      toast.success("Estado de generación actualizado");
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  // Un comando de filas cambia el informe varias veces: la fila local y después el informe del servidor.
  // La devolución se relee una sola vez, cuando el comando termina con el informe final.
  function deferRefundReads<T>(command: () => Promise<T>): Promise<T> {
    const defer = globalRefund.deferReadsDuring;
    return defer ? defer(command) : command();
  }
  const handleAddReceiptRow = (receiptReview: RequestReceiptReview) => deferRefundReads(() => addReceiptRowToReport(receiptReview));
  const handleAddSelectedReceiptRows = () => deferRefundReads(addSelectedReceiptRowsToReport);
  const handleCreateManualRow = () => deferRefundReads(createManualReportRow);
  const handleUpdateRow = () => deferRefundReads(updateReportRow);
  const handleDeleteRow = () => deferRefundReads(deleteReportRow);

  // Shows the slow-action notice while `run` is pending for longer than the delay.
  async function withSlowNotice<T>(run: () => Promise<T>): Promise<T> {
    const slowNoticeTimer = setTimeout(() => setIsSlowActionRunning(true), SLOW_ACTION_NOTICE_DELAY_MS);
    try {
      return await run();
    } finally {
      clearTimeout(slowNoticeTimer);
      setIsSlowActionRunning(false);
    }
  }

  // The notice covers only the request: once it settles, the success or uncertain path takes over.
  // The bulk add keeps its own timer for the whole batch.
  async function addReceiptRowWithSlowNotice(receiptId: string, allocationId: string): Promise<RequestRenditionRow> {
    return withSlowNotice(() => actions.addReceiptRow(request.id, receiptId, allocationId));
  }

  async function addReceiptRowToReport(receiptReview: RequestReceiptReview): Promise<void> {
    if (!isReportEditable || areMutationActionsBlocked) return;
    if (!receiptReview.receipt.confirmed_at) {
      toast.error("Confirma los datos del comprobante antes de agregarlo al informe.");
      return;
    }
    const allocationId = getValidReceiptAllocationId(receiptReview, documents, allocationOptions);
    if (!allocationId) {
      toast.error("Este comprobante no tiene una línea POA válida. Revísalo para asignarla o vuelve a adjuntarlo en la línea correcta.");
      return;
    }
    try {
      const row = await addReceiptRowWithSlowNotice(receiptReview.receipt.id, allocationId);
      reportState.upsertReportRow?.(row);
      await reconcileKnownMutation(refreshReportAndReceiptsForReconciliation, "Comprobante agregado al informe");
    } catch (error) {
      if (isUncertainMutationError(error)) {
        await reconcileUncertainMutation("La espera terminó y el resultado es incierto. Sincronizamos el informe; revisa si el comprobante aparece antes de reintentar.", returnContextRef.current);
      } else {
        await refreshReportOnly().catch(() => undefined);
        toast.error(getApiErrorMessage(error));
      }
    }
  }

  function canAddConfirmedReceipt(receiptReview: RequestReceiptReview): boolean {
    const selectedAllocationId = getValidReceiptAllocationId(receiptReview, documents, allocationOptions);
    return Boolean(receiptReview.receipt.confirmed_at && selectedAllocationId && hasActiveReceiptDocument(receiptReview, documents));
  }

  function toggleReceiptSelection(receiptId: string, checked: boolean): void {
    setSelectedReceiptIds((current) => {
      const next = new Set(current);
      if (checked) next.add(receiptId);
      else next.delete(receiptId);
      return next;
    });
  }

  function toggleSelectAllAddableReceipts(checked: boolean): void {
    setSelectedReceiptIds((current) => {
      const next = new Set(current);
      addableReceiptIds.forEach((receiptId) => {
        if (checked) next.add(receiptId);
        else next.delete(receiptId);
      });
      return next;
    });
  }

  async function addSelectedReceiptRowsToReport(): Promise<void> {
    if (!isReportEditable || areMutationActionsBlocked || selectedAddableReceiptIds.length === 0) return;
    const selectedReceipts = addableConfirmedReceipts.filter((receiptReview) => selectedReceiptIds.has(receiptReview.receipt.id));
    setIsBulkAddingReceipts(true);
    setBulkReceiptProgress({ completed: 0, total: selectedReceipts.length, failed: 0 });
    setBulkReceiptResults((current) => {
      const next = { ...current };
      selectedReceipts.forEach((receiptReview) => {
        next[receiptReview.receipt.id] = { status: BULK_RECEIPT_ADD_STATUS.IDLE };
      });
      return next;
    });

    let completed = 0;
    let failed = 0;
    let uncertainResult = false;
    const failedReceiptIds = new Set<string>();
    // One notice timer for the whole batch: several quick adds in a row can still take a minute.
    const slowNoticeTimer = setTimeout(() => setIsSlowActionRunning(true), SLOW_ACTION_NOTICE_DELAY_MS);

    try {
      for (const receiptReview of selectedReceipts) {
        const receiptId = receiptReview.receipt.id;
        const allocationId = getValidReceiptAllocationId(receiptReview, documents, allocationOptions);
        if (!allocationId || !hasActiveReceiptDocument(receiptReview, documents)) {
          failed += 1;
          failedReceiptIds.add(receiptId);
          setBulkReceiptResults((current) => ({ ...current, [receiptId]: { status: BULK_RECEIPT_ADD_STATUS.ERROR, message: "No se puede agregar: falta línea POA válida o sustento activo." } }));
          setBulkReceiptProgress({ completed, total: selectedReceipts.length, failed });
          continue;
        }

        setBulkReceiptResults((current) => ({ ...current, [receiptId]: { status: BULK_RECEIPT_ADD_STATUS.PROCESSING } }));
        try {
          const row = await actions.addReceiptRow(request.id, receiptId, allocationId);
          reportState.upsertReportRow?.(row);
          completed += 1;
          setBulkReceiptResults((current) => ({ ...current, [receiptId]: { status: BULK_RECEIPT_ADD_STATUS.SUCCESS, message: "Agregado al informe." } }));
        } catch (error) {
          failed += 1;
          failedReceiptIds.add(receiptId);
          if (isUncertainMutationError(error)) {
            uncertainResult = true;
            setBulkReceiptResults((current) => ({ ...current, [receiptId]: { status: BULK_RECEIPT_ADD_STATUS.ERROR, message: "Resultado desconocido; sincroniza el informe antes de continuar." } }));
            setBulkReceiptProgress({ completed, total: selectedReceipts.length, failed });
            await reconcileUncertainMutation("La espera terminó y el resultado de un comprobante es incierto. Sincronizamos el informe; revísalo antes de continuar.", returnContextRef.current);
            break;
          }
          setBulkReceiptResults((current) => ({ ...current, [receiptId]: { status: BULK_RECEIPT_ADD_STATUS.ERROR, message: getApiErrorMessage(error) } }));
        }
        setBulkReceiptProgress({ completed, total: selectedReceipts.length, failed });
      }
      clearTimeout(slowNoticeTimer);
      setIsSlowActionRunning(false);

      setSelectedReceiptIds(failedReceiptIds);
      if (!uncertainResult) {
        await reconcileKnownMutation(
          refreshReportAndReceiptsForReconciliation,
          failed > 0
            ? `${completed} de ${selectedReceipts.length} comprobantes se conciliaron con el informe`
            : `${completed} comprobante${completed === 1 ? " agregado" : "s agregados"} al informe`,
        );
        if (failed > 0) {
          toast.error(`${failed} de ${selectedReceipts.length} comprobantes no se pudieron agregar. Revisa los resultados y reintenta.`);
        }
      }
    } finally {
      clearTimeout(slowNoticeTimer);
      setIsSlowActionRunning(false);
      setIsBulkAddingReceipts(false);
    }
  }

  async function createManualReportRow(): Promise<void> {
    if (!isReportEditable || sourceOwnedPreparation || areMutationActionsBlocked) return;
    const payload = toManualPayload(manualForm);
    if (!payload) {
      toast.error("Completa documento, línea POA, fecha, proveedor, detalle y monto.");
      return;
    }
    try {
      const row = await actions.createManualRow(request.id, payload);
      reportState.upsertReportRow?.(row);
      toast.success("Fila agregada al informe");
      setManualForm(EMPTY_ROW_FORM);
      setIsManualDialogOpen(false);
      await refreshReportOnly();
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  async function updateReportRow(): Promise<void> {
    if (!editingRowId || !isReportEditable || areMutationActionsBlocked) return;
    const payload = toUpdatePayload(editForm);
    if (!payload) {
      toast.error("Completa los datos obligatorios de la fila.");
      return;
    }
    try {
      const row = await actions.updateRow(request.id, editingRowId, payload);
      reportState.upsertReportRow?.(row);
      toast.success("Fila actualizada");
      setEditingRowId(null);
      await refreshReportOnly();
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  async function deleteReportRow(): Promise<void> {
    if (!rowToDelete || !isReportEditable || areMutationActionsBlocked) return;
    try {
      await actions.deleteRow(request.id, rowToDelete.id);
      reportState.removeReportRow?.(rowToDelete.id);
      toast.success("Fila retirada del informe");
      setRowToDelete(null);
      // The row is already gone on the server: a failed reload must not read as a failed removal.
      await Promise.all([refreshReportOnly(), receiptState.refetch({ background: true })])
        .catch(() => toast.warning("Fila retirada, pero no se pudo actualizar la vista. Recarga la página para ver el estado vigente."));
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  async function handleValidate(): Promise<void> {
    if (isValidationDisabled || validationInFlight.current) return;
    await runReportValidation(null);
  }

  // «Sin gasto» se guarda al marcar: el backend reemplaza el conjunto completo de líneas declaradas.
  async function handleZeroToggle(allocationId: string, checked: boolean): Promise<void> {
    if (validationInFlight.current || !isZeroEditable() || areMutationActionsBlocked) return;
    const next = checked
      ? [...selectedZeroIds.filter((id) => id !== allocationId), allocationId]
      : selectedZeroIds.filter((id) => id !== allocationId);
    setZeroSelection(next);
    setZeroSavingId(allocationId);
    await runReportValidation(next);
  }

  /**
   * Una sola validación a la vez. Con `zeroIds` es el guardado de «Sin gasto»: sin avisos de
   * comprobación y, si falla, vuelve a la selección guardada. Sin `zeroIds` es «Comprobar pendientes».
   */
  async function runReportValidation(zeroIds: string[] | null): Promise<void> {
    validationInFlight.current = true;
    const isZeroSave = zeroIds !== null;
    const contextKey = zeroContextKey;
    const context = returnContextRef.current;
    const isCurrent = () => returnMountedRef.current && returnContextRef.current === context && validationContextRef.current === contextKey;
    const frame = checkFrame;
    const checkedReportFrame = reportValidationFrame;
    setLastCheck(null);
    setReady(false);
    if (!isZeroSave) setValidationFailed(true);
    try {
      const validation = isZeroSave
        ? await actions.validateReport(request.id, { zero_expense_allocation_ids: zeroIds }, request)
        : await actions.validateReport(request.id);
      if (!isCurrent()) return;
      setBlockers(validation.blockers);
      if (!isZeroSave) {
        const pendingCount = new Set(validation.blockers.map(blocker => JSON.stringify([blocker.code, blocker.row_id, blocker.request_allocation_id, blocker.message]))).size;
        setLastCheck({ context, frame, message: pendingCount > 0
          ? `Comprobación completada: ${pendingCount} ${pendingCount === 1 ? "pendiente" : "pendientes"}.`
          : "Comprobación completada: sin pendientes en esta comprobación." });
        if (!validation.ready) {
          shouldFocusBlockerRef.current = true;
          toast.warning("Hay pendientes del informe por resolver antes de continuar.");
        } else if (unconfirmedReceipts.length > 0) {
          shouldFocusBlockerRef.current = true;
          toast.warning(unconfirmedReceiptsMessage);
        } else {
          toast.success("Validación del informe sin pendientes. No se ha enviado la rendición ni autenticado una transferencia bancaria.");
        }
      }
      try {
        await reportState.refetchOrThrow({ background: true });
      } catch (refreshError) {
        if (!isZeroSave) throw refreshError;
        // The declaration is saved: keep it ticked instead of reverting to the stale report.
        if (!isCurrent()) return;
        toast.warning("Se guardó «Sin gasto», pero no se pudo actualizar el informe. Recarga la página para ver el estado vigente.");
        return;
      }
      if (!isCurrent()) return;
      if (!isZeroSave && reportValidationFrameRef.current !== checkedReportFrame) return;
      setZeroSelection(null);
      setBlockers(validation.blockers);
      setReady(validation.ready);
      // Guardar «Sin gasto» no es una comprobación: no marca el informe como pendiente de validar.
      setValidationFailed(isZeroSave ? false : !validation.ready);
    } catch (error) {
      if (!isCurrent()) return;
      if (isZeroSave) setZeroSelection(null);
      else setLastCheck({ context, frame, message: `No se pudo completar la comprobación: ${getApiErrorMessage(error)}` });
      toast.error(getApiErrorMessage(error));
    } finally {
      validationInFlight.current = false;
      if (isZeroSave) setZeroSavingId(null);
    }
  }

  async function readGlobalRefundAfterWrite(context: object) {
    if (!isOperationContextCurrent(context)) return null;
    const previous = currentGlobalRefund.current;
    const fresh = await previous.resource.refetchAfterWrite();
    if (!isOperationContextCurrent(context)) return null;
    if (fresh) return fresh;
    // Publicar el informe puede retirar la lectura anterior. Nos unimos a la
    // lectura de la fuente nueva, sin repetir el comando ni relajar sus guards.
    const current = currentGlobalRefund.current;
    if (current.source === previous.source) return null;
    const reconciled = await current.resource.refetch();
    return isOperationContextCurrent(context) ? reconciled : null;
  }

  async function handleGenerate(): Promise<void> {
    if (!canUseGenerationAction || areMutationActionsBlocked || generateInFlight.current) return;
    // La época original no depende del frame que cambia al publicar nuestro Excel.
    const context = returnContextRef.current;
    const operation = {};
    generateInFlight.current = operation;
    const isCurrent = () => isOperationContextCurrent(context) && generateInFlight.current === operation;
    if (needsGlobalRefundRead) setGenerationReadPending(true);
    try {
      const generated = await actions.generateReport(request.id);
      if (!isCurrent()) return;
      if (generated.report) reportState.replaceReport?.(generated.report);
      if (generated.document) documentsState.upsertDocument?.(generated.document);
      setReady(true);
      setBlockers([]);
      // The new report replaces whatever the last check said about the old one.
      setLastCheck(null);
      await reconcileKnownMutation(
        async () => {
          // La publicación del informe cambia la fuente de G2 y cancela su GET
          // anterior. Primero termina esa publicación; después lee sus sellos.
          await Promise.all([reportState.refetchOrThrow({ background: true }), documentsState.refetch({ background: true }), onChanged?.()]);
          if (!isCurrent()) return;
          const fresh = needsGlobalRefundRead ? await readGlobalRefundAfterWrite(context) : true;
          if (!isCurrent()) return;
          if (!fresh) {
            throw new Error("Informe generado; lectura de devolución pendiente. Actualiza antes de continuar.");
          }
          setGenerationReadPending(false);
        },
        "Informe generado correctamente",
      );
    } catch (error) {
      if (!isCurrent()) return;
      if (isUncertainMutationError(error)) {
        setGenerationReadPending(true);
        setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.RECONCILING);
        try {
          await refreshReportForReconciliation(context);
          if (!isCurrent()) return;
          await documentsState.refetch({ background: true });
          if (!isCurrent()) return;
          const fresh = needsGlobalRefundRead ? await readGlobalRefundAfterWrite(context) : true;
          if (!isCurrent()) return;
          if (fresh && currentGlobalRefund.current.report?.settlement_report_document_id) {
            setGenerationReadPending(false);
            setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.IDLE);
          } else setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
          toast.error("La espera terminó y el resultado es incierto. Sincronizamos el informe; confirma su estado antes de volver a generar.");
        } catch {
          if (!isCurrent()) return;
          setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
          toast.error("El resultado de la operación sigue siendo desconocido porque no se pudo sincronizar el informe. Reintenta la sincronización antes de realizar otra acción.");
        }
      } else {
        try {
          await refreshReportForReconciliation(context);
          if (!isCurrent()) return;
          const fresh = needsGlobalRefundRead ? await readGlobalRefundAfterWrite(context) : true;
          if (!isCurrent()) return;
          if (!fresh) throw new Error("Lectura de devolución pendiente");
          setGenerationReadPending(false);
        } catch {
          if (!isCurrent()) return;
          setMutationReconciliationStatus(MUTATION_RECONCILIATION_STATUS.FAILED);
        }
        if (!isCurrent()) return;
        toast.error(getApiErrorMessage(error));
      }
    } finally {
      if (generateInFlight.current === operation) generateInFlight.current = null;
    }
  }

  function openGenerateConfirmation(): void {
    if (!canUseGenerationAction || areMutationActionsBlocked) return;
    setIsGenerateConfirmOpen(true);
  }

  async function confirmGenerate(): Promise<void> {
    const context = returnContextRef.current;
    // The dialog stays open until the report and its read-back settle, so the notice covers both.
    await withSlowNotice(handleGenerate);
    if (!isOperationContextCurrent(context)) return;
    setIsGenerateConfirmOpen(false);
  }

  function renderAllocationSelect(value: string, onValueChange: (value: string) => void, id?: string, disabled = false): ReactNode {
    return (
      <Select value={value} onValueChange={onValueChange} disabled={disabled || !isReportEditable || actions.isLoading || allocationOptions.length === 0}>
        <SelectTrigger id={id} className="w-full min-w-0 [&>span]:truncate"><SelectValue placeholder="Selecciona línea POA" /></SelectTrigger>
        <SelectContent className="max-w-[min(92vw,32rem)]">
          {allocationOptions.map((allocationOption) => (
            <SelectItem key={allocationOption.id} value={allocationOption.id} title={allocationOption.label}>{allocationOption.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  function renderDocumentSelect(value: string, onValueChange: (value: string) => void, id?: string): ReactNode {
    return (
      <Select value={value} onValueChange={onValueChange} disabled={!isReportEditable || actions.isLoading}>
        <SelectTrigger id={id}><SelectValue placeholder="Selecciona sustento" /></SelectTrigger>
        <SelectContent>
          {evidenceDocuments.map((document) => (
            <SelectItem key={document.id} value={document.id}>{getRequestDocumentBusinessDisplayName(document)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  function renderRowForm(form: RowFormState, setForm: (next: RowFormState) => void, isEdit = false): ReactNode {
    const lockedFile = isEdit && rows.find(row => row.id === editingRowId)?.source_snapshot?.provenance === "FILE_MANUAL_V1";
    return <RenditionRowFields form={form} onChange={setForm} disabled={!isReportEditable || actions.isLoading}
      prefix={isEdit ? "edit-row" : "manual-row"}
      allocationField={renderAllocationSelect(form.request_allocation_id, value => setForm({ ...form, request_allocation_id: value }))}
      documentField={lockedFile ? <p>{documents.find(item => item.id === form.request_document_id) ? getRequestDocumentBusinessDisplayName(documents.find(item => item.id === form.request_document_id)!) : "Sustento no disponible"}</p> : renderDocumentSelect(form.request_document_id, value => setForm({ ...form, request_document_id: value }))} />;
  }

  return (
    <Card id="structured-rendition-report-card" data-testid="structured-rendition-report-card" tabIndex={-1} className="@container">
      <CardHeader>
        <CardTitle>Informe de rendición</CardTitle>
        <CardDescription>Revisa comprobantes, completa filas y genera el informe final desde la información validada.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!reportKnown && !reportState.error ? <span role="status" className="sr-only">Revisando datos del informe</span> : null}
        {reportState.isRefreshing ? <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="status">Actualizando informe en segundo plano…</p> : null}
        {reportState.error && !hasUnknownMutationResult ? (
          <Alert variant="destructive"><AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>No se pudo cargar el informe. Intenta nuevamente.{report ? " Se muestra el último estado confirmado." : ""}</span>
            <Button type="button" variant="outline" disabled={reportState.isLoading || reportState.isRefreshing} onClick={() => void reportState.refetch().catch(() => undefined)}>
              Reintentar carga del informe
            </Button>
          </AlertDescription></Alert>
        ) : null}

        {documentsState.error || receiptState.error ? <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
          <p>No se pudo completar la lectura de los sustentos. No se confirma que falten archivos.</p>
          {documentsState.error ? <Button type="button" variant="outline" disabled={documentsState.isLoading || documentsState.isRefreshing} onClick={() => void documentsState.refetch()}>Reintentar lectura de documentos</Button> : null}
          {receiptState.error ? <Button type="button" variant="outline" disabled={receiptState.isLoading || receiptState.isRefreshing} onClick={() => void receiptState.refetch()}>Reintentar lectura de comprobantes</Button> : null}
        </div> : null}
        <section aria-label="Resumen del informe" aria-busy={!reportKnown && !reportState.error} className="grid grid-cols-1 gap-3 @min-[28rem]:grid-cols-2 @min-[48rem]:grid-cols-4">
          {!reportKnown && !reportState.error ? ["Gasto sustentado", "Filas registradas", "Líneas POA pendientes", "Estado"].map(label => <div key={label} className="rounded-md border p-3"><p className="text-xs text-muted-foreground">{label}</p><Skeleton className="mt-2 h-7 w-28" /></div>) : <>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Gasto sustentado</p><p className="text-lg font-semibold">{!report ? reportState.isLoading ? "Cargando…" : "No disponible" : spentAmount === null ? "Pendiente de evaluación" : formatRequestCurrency(spentAmount, report.currency || request.currency)}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Filas registradas</p><p className="text-lg font-semibold">{report ? rows.length : reportState.isLoading ? "Cargando…" : "No disponible"}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Líneas POA pendientes</p><p className="text-lg font-semibold">{report ? missingAllocations.length : reportState.isLoading ? "Cargando…" : "No disponible"}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Estado</p><p className="text-lg font-semibold">{!report ? reportState.isLoading ? "Cargando…" : "No disponible" : hasUnvalidatedZeroChanges || validationFailed ? "Pendiente de validación" : getReportStatusLabel(report)}</p></div>
          </>}
        </section>

        {request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? (
          <section aria-label="Comparación del anticipo" aria-busy={globalRefundScope && !financeKnown && !readError} className="space-y-2 rounded-md border p-4 text-sm" data-testid="rendition-global-summary">
            {advanceAmount === null && globalRefundScope && !financeKnown && !readError ? <div aria-label="Anticipo: pendiente de lectura"><Skeleton className="h-5 w-56" /></div> : <p>{advanceAmount === null ? globalRefundScope && financeKnown ? "Anticipo entregado: Pendiente de evaluación" : "Anticipo: pendiente de lectura" : `Anticipo entregado: ${formatRequestCurrency(advanceAmount, report?.currency ?? null)}`}</p>}
            <p>Gasto sustentado: {spentAmount === null ? "Pendiente de evaluación" : formatRequestCurrency(spentAmount, report?.currency ?? null)}</p>
            {hasUnvalidatedZeroChanges ? <p>Cambios pendientes de validación</p> : null}
            {!globalPreview ? !readError && globalRefundScope && (!financeKnown || hasUnvalidatedZeroChanges || areMutationActionsBlocked) ? <div aria-label="Resultado global por verificar"><Skeleton className="h-5 w-64" /></div> : <p>Resultado global: Pendiente de evaluación</p> : (
              <>
                <p className="font-semibold">Resultado global: {globalPreview.outcome === REXAN_OUTCOME.EXCESS ? "Exceso" : globalPreview.outcome === REXAN_OUTCOME.EXACT ? "Coincide con el anticipo" : "Devolución"}</p>
                {!globalRefundScope && !needsGlobalRefundRead ? <p>{globalPreview.outcome === REXAN_OUTCOME.EXCESS
                  ? `${excessPaid ? "Exceso pagado" : "Exceso por pagar"}: ${formatRequestCurrency(globalPreview.balanceAmount, report?.currency ?? null)}`
                  : globalPreview.outcome === REXAN_OUTCOME.EXACT
                    ? `Saldo: ${formatRequestCurrency(0, report?.currency ?? null)} · No requiere pago adicional ni devolución.`
                    : `${globalReturnRegistered ? "Devolución registrada" : "Devolución requerida"}: ${formatRequestCurrency(globalPreview.balanceAmount, report?.currency ?? null)}`}</p> : null}
                <p className="text-xs text-muted-foreground">Comparación del anticipo original con el informe vigente. La validación y aprobación del servidor determinan el cierre.</p>
                {globalPreview.outcome !== REXAN_OUTCOME.DEVOLUCION && lineBalanceCoverages.some((coverage) => Number(coverage.expected_return_amount) > 0) ? (
                  <p className="text-xs text-amber-700">Los saldos de distribución original por POA no constituyen una devolución global. Los registros históricos por línea conservan su discrepancia y requieren revisión independiente.</p>
                ) : null}
              </>
            )}
            <p className="text-xs text-muted-foreground">{returnGuidance}</p>
          </section>
        ) : null}
        {reportState.error && report ? <p className="text-xs text-muted-foreground">Última lectura del informe</p> : null}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Preparación del informe · Total por línea POA</h3>
          <p className="text-xs text-muted-foreground">Resumen de lo rendido en cada línea POA. Todavía no es el informe: lo generas al final de este paso.</p>
          {report?.zero_expense_declaration_warning ? <Alert variant="destructive"><AlertDescription>{report.zero_expense_declaration_warning}</AlertDescription></Alert> : null}
          <div className="grid gap-3 @min-[44rem]:grid-cols-2">
            {allocationOptions.map((allocationOption) => {
              const coverage = report?.allocation_coverage.find((item) => item.request_allocation_id === allocationOption.id);
              const allocation = allocationOption.allocation;
              const isZeroValid = currentValidationUsable && canonicalZeroIds.includes(allocationOption.id);
              const isZeroSaving = zeroSavingId === allocationOption.id;
              const zeroDisabledReason = rows.some((row) => row.request_allocation_id === allocationOption.id && Number(row.amount) > 0) || Number(coverage?.row_total_amount ?? 0) > 0
                ? "Esta POA ya tiene gasto registrado."
                : receiptsWithoutRows.some((review) => getReceiptDocumentAllocationId(review, documents) === allocationOption.id && hasActiveReceiptDocument(review, documents))
                  || evidenceDocuments.some((document) => document.request_allocation_id === allocationOption.id
                    && document.document_category !== REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF
                    && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA
                    && !rows.some((row) => row.request_document_id === document.id))
                  ? "Elimina o marca como extra el comprobante de esta POA para marcarla sin gasto."
                  : null;
              return (
                <div key={allocationOption.id} className="rounded-md border p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="font-medium">{allocationOption.label}</p><p className="text-xs text-muted-foreground">Planificado: {formatRequestCurrency(Number(allocation?.amount ?? coverage?.planned_amount ?? 0), allocation?.currency || report?.currency || request.currency)}</p></div>
                    {!preparationReadsKnown ? readError ? <Badge variant="outline">Por verificar</Badge> : <Skeleton className="h-5 w-24" /> : <Badge className="shrink-0 whitespace-nowrap" variant={coverage?.has_rows || isZeroValid ? "secondary" : "destructive"}>{coverage?.has_rows ? "Con comprobante" : isZeroValid ? "Sin gasto validado" : "Pendiente"}</Badge>}
                  </div>
                  {!preparationReadsKnown ? readError ? <p className="text-muted-foreground">Lectura no disponible</p> : <Skeleton className="mt-2 h-5 w-48" /> : <p className="mt-2 text-muted-foreground">Rendido: {formatRequestCurrency(coverage?.row_total_amount ?? 0, allocation?.currency || report?.currency || request.currency)} · {coverage?.row_count ?? 0} fila(s)</p>}
                  {preparationReadsKnown && coverage && Number(coverage.excess_amount ?? 0) > 0
                    && coverage.return_validation_status !== LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION ? (
                    <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                      Rendido por encima de lo asignado en esta línea: {formatRequestCurrency(Number(coverage.excess_amount), allocation?.currency || report?.currency || request.currency)}. GIOF revisará si corresponde.
                    </p>
                  ) : null}
                  {canEditZero && allocation?.payment_request_id === request.id ? (
                    <div className="mt-2 space-y-1">
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-2" htmlFor={`zero-${allocationOption.id}`}>
                          <Checkbox id={`zero-${allocationOption.id}`} checked={selectedZeroIds.includes(allocationOption.id)} disabled={zeroSavingId !== null || areMutationActionsBlocked || Boolean(zeroDisabledReason) || reportState.isRefreshing || documentsState.isLoading || receiptState.isLoading} aria-describedby={zeroDisabledReason ? `zero-reason-${allocationOption.id}` : isZeroSaving ? `zero-saving-${allocationOption.id}` : undefined} onCheckedChange={(checked) => {
                            if (zeroDisabledReason) return;
                            void handleZeroToggle(allocationOption.id, checked === true);
                          }} />
                          Sin gasto en esta POA
                        </label>
                        {isZeroSaving ? <span id={`zero-saving-${allocationOption.id}`} role="status" className="text-xs text-muted-foreground">Guardando…</span> : null}
                      </div>
                      {zeroDisabledReason ? <p id={`zero-reason-${allocationOption.id}`} className="text-xs text-muted-foreground">{zeroDisabledReason}</p> : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {allocationOptions.length === 0 && !hasGuidanceAllocations ? <p className="rounded-md border p-4 text-sm text-muted-foreground md:col-span-2">Aún no se cargaron líneas POA para esta rendición.</p> : null}
            {allocationOptions.length === 0 && hasGuidanceAllocations ? (
              <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground md:col-span-2">
                <p className="font-medium text-foreground">Líneas del anticipo original como referencia</p>
                <p className="mt-1">Estamos actualizando las líneas de esta rendición. Cuando termine, podrás seleccionar cada línea POA para los comprobantes.</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {guidanceAllocations.map((allocation, index) => (
                    <li key={allocation.id ?? `${allocation.budget_planning_line_id}-${index}`}>{getAllocationLabel(allocation, index)}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>

        {globalRefundScope ? (
          <GlobalRefundSummary data={financeKnown ? globalRefund.data : null} error={globalRefund.error} loading={!financeKnown && !globalRefund.error && !reportState.error} onRefresh={globalRefund.refetch} canRefresh={Boolean(report)}
            editorPending={(!preparationReadsKnown || !actor || authLoading) && !readError} editorError={Boolean(readError)}
            editor={{ context: returnContextKey, requestId: request.id, data: globalRefund.data,
              canWrite: canWriteGlobalRefund && !authLoading,
              readOnlyMessage: !readOnly && reportLocked
                ? "Solo lectura: el informe generado bloquea la devolución. Podrás editarla si el informe es observado o reabierto." : undefined,
              unavailable: !requiredReadsKnown || authLoading || !actor,
              documentsKnown,
               sourceUnitLabels: Object.fromEntries([...guidanceAllocations, ...(request.allocations ?? [])].flatMap(allocation => {
                 const unit = ("org_unit" in allocation ? allocation.org_unit : null) ?? allocation.planning_line?.org_unit ?? ("budgetPlanningLine" in allocation ? allocation.budgetPlanningLine?.org_unit : null);
                 return unit ? [[unit.id, [unit.code, unit.name].filter(Boolean).join(" · ")]] : [];
               })),
               documents, legacyCoverage: report?.allocation_coverage, onRefresh: globalRefund.refetch, onReadAfterSave: async () => {
                 const context = returnContextRef.current;
                 const [fresh] = await Promise.all([readGlobalRefundAfterWrite(context), reportState.refetchOrThrow({ background: true })]);
                 if (!isOperationContextCurrent(context)) return null;
                return fresh;
              }, onManageDocuments: onManageGlobalReturnDocuments,
              draftStorage: globalRefundDraftStorage, onDirtyChange: setGlobalRefundDirty,
              guidanceContext: guidedEpoch.current.value, onGuidanceChange: setRefundGuidance }} />
        ) : null}

        {hasLineBalanceCandidates && !shouldShowLineBalances ? (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            Agrega y revisa comprobantes para calcular saldos por línea POA.
          </div>
        ) : null}

        {shouldShowLineBalances ? (
          <section className="space-y-3 rounded-md border p-4">
            <div>
              <h3 className="text-sm font-semibold">{request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? "Registros anteriores por línea POA (solo lectura)" : "Saldos por línea POA"}</h3>
              <p className="text-xs text-muted-foreground">{request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? returnGuidance : "Los saldos por línea se revisan según la validación del servidor."}</p>
            </div>
            <div className="grid gap-3">
              {lineBalanceCoverages.map((coverage, index) => {
                const allocationLabel = allocationLabelsById.get(coverage.request_allocation_id) ?? coverage.request_allocation_label ?? `Línea POA ${index + 1}`;
                const currency = report?.currency || request.currency;
                const expectedReturn = Number(coverage.expected_return_amount ?? 0);
                const returnedAmount = Number(coverage.returned_amount ?? coverage.line_return?.returned_amount ?? 0);
                const excessAmount = Number(coverage.excess_amount ?? 0);
                const validationStatus = coverage.return_validation_status ?? (expectedReturn > 0 ? LINE_RETURN_VALIDATION_STATUS.MISSING : LINE_RETURN_VALIDATION_STATUS.NOT_REQUIRED);
                const requiresReturnProof = shouldRequireLineReturnProof(coverage, isObservedRequest)
                  || (globalPreview?.outcome === REXAN_OUTCOME.DEVOLUCION && expectedReturn > 0);
                const isMissingExecution = validationStatus === LINE_RETURN_VALIDATION_STATUS.MISSING_EXECUTION;
                const blockerMessage = request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT && !isMissingExecution
                  ? globalPreview?.outcome === REXAN_OUTCOME.DEVOLUCION && validationStatus !== LINE_RETURN_VALIDATION_STATUS.VALID && validationStatus !== LINE_RETURN_VALIDATION_STATUS.NOT_REQUIRED ? returnGuidance : null
                  : getLineReturnBlockerMessage(validationStatus, requiresReturnProof);
                const meaningMessage = request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? null : getLineReturnMeaningMessage(expectedReturn, excessAmount, currency, requiresReturnProof);
                const form = getLineReturnForm(coverage);
                const lineReturnProofs = returnProofDocuments.filter((document) => document.request_allocation_id === coverage.request_allocation_id);
                const selectedProof = lineReturnProofs.find((document) => document.id === form.return_proof_document_id);
                const requiredAmount = normalizeMoneyAmount(coverage.expected_return_amount);
                const requiredAmountKnown = requiredAmount !== null && requiredAmount > 0 && !reportState.error && !reportState.isRefreshing;
                const isLineReturnFormOpen = canEditLineReturns && openLineReturnForms.has(coverage.request_allocation_id);
                const savedProof = coverage.line_return?.return_proof_document_id ? getDocumentById(documents, coverage.line_return.return_proof_document_id) : null;
                const savedProofName = savedProof ? getRequestDocumentBusinessDisplayName(savedProof) : coverage.line_return?.return_proof_filename || null;
                const returnProofSelectId = `return-proof-select-${coverage.request_allocation_id}`;
                return (
                  <div key={coverage.request_allocation_id} className="space-y-4 rounded-md border bg-muted/20 p-3 text-sm" data-testid={`line-return-${coverage.request_allocation_id}`}>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="font-medium">{allocationLabel}</p>
                        <p className="text-xs text-muted-foreground">Asignación original/saldo de distribución. No acredita una devolución bancaria.</p>
                      </div>
                      <Badge variant={!requiresReturnProof || validationStatus === LINE_RETURN_VALIDATION_STATUS.VALID || validationStatus === LINE_RETURN_VALIDATION_STATUS.NOT_REQUIRED ? "secondary" : isMissingExecution ? "outline" : "destructive"}>{request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT && !coverage.line_return && !isMissingExecution && globalPreview?.outcome !== REXAN_OUTCOME.DEVOLUCION ? "Saldo de distribución" : getLineBalanceStatusLabel(validationStatus, requiresReturnProof, expectedReturn)}</Badge>
                    </div>
                    <dl className="grid gap-2 sm:grid-cols-5">
                      <div className="rounded-md bg-background p-2"><dt className="text-xs text-muted-foreground">{paidBaseLabel}</dt><dd className="font-semibold">{formatRequestCurrency(Number(coverage.paid_base_amount ?? coverage.planned_amount ?? 0), currency)}</dd></div>
                      <div className="rounded-md bg-background p-2"><dt className="text-xs text-muted-foreground">Rendido</dt><dd className="font-semibold">{formatRequestCurrency(Number(coverage.rendered_amount ?? coverage.row_total_amount ?? 0), currency)}</dd></div>
                      <div className="rounded-md bg-background p-2"><dt className="text-xs text-muted-foreground">Saldo esperado</dt><dd className="font-semibold">{formatRequestCurrency(expectedReturn, currency)}</dd></div>
                      <div className="rounded-md bg-background p-2"><dt className="text-xs text-muted-foreground">Monto devuelto</dt><dd className="font-semibold">{formatRequestCurrency(returnedAmount, currency)}</dd></div>
                      <div className="rounded-md bg-background p-2"><dt className="text-xs text-muted-foreground">Exceso</dt><dd className="font-semibold">{formatRequestCurrency(excessAmount, currency)}</dd></div>
                    </dl>
                    {meaningMessage ? <Alert><AlertDescription>{meaningMessage}</AlertDescription></Alert> : null}
                    {blockerMessage ? <Alert variant={isMissingExecution ? undefined : "destructive"} className={isMissingExecution ? "border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100" : undefined}><AlertDescription className={isMissingExecution ? "text-amber-950 dark:text-amber-100" : undefined}>{blockerMessage}</AlertDescription></Alert> : null}
                    {coverage.line_return ? (
                      <div className="space-y-3 rounded-md border border-emerald-200 bg-emerald-50/60 p-3 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <p className="font-medium">Devolución registrada</p>
                            <p className="text-xs">Monto: {formatRequestCurrency(Number(coverage.line_return.returned_amount), currency)}</p>
                          </div>
                          <Badge variant="secondary">Constancia vinculada</Badge>
                        </div>
                        <p className="text-xs">Constancia: {savedProofName ?? "pendiente de identificar"}</p>
                        <p className="text-xs">Justificación: {coverage.line_return.justification}</p>
                        {isObservedRequest || (reportGeneratedForReview && !generatedReportMatchesCurrentRows) ? (
                          <Alert className="border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
                            <AlertDescription className="text-amber-950 dark:text-amber-100">Después de guardar esta devolución, regenera el informe actualizado antes de reenviar la rendición.</AlertDescription>
                          </Alert>
                        ) : null}
                      </div>
                    ) : null}
                    {request.request_type !== REQUEST_TYPE.ADVANCE_SETTLEMENT && ((expectedReturn > 0 && requiresReturnProof) || isLineReturnFormOpen) ? (
                      <div className="space-y-3">
                        {!isLineReturnFormOpen && !coverage.line_return ? (
                          <div className="flex flex-col gap-3 rounded-md border border-dashed bg-background p-3 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm text-muted-foreground">Registra la devolución de esta línea POA con su monto, justificación y constancia propia. No uses documentos generales para este sustento.</p>
                            {isReportEditable ? <Button type="button" onClick={() => openLineReturnForm(coverage)}>Registrar devolución</Button> : null}
                          </div>
                        ) : null}
                        {coverage.line_return && isReportEditable && !isLineReturnFormOpen ? (
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <Button type="button" variant="outline" onClick={() => openLineReturnForm(coverage)}>Editar devolución</Button>
                            <Button type="button" variant="outline" onClick={() => setReturnToDelete(coverage.request_allocation_id)} disabled={actions.isLoading}>Quitar registro de devolución</Button>
                          </div>
                        ) : null}
                        {isLineReturnFormOpen ? (
                          <div className="grid gap-3 rounded-md border bg-background p-3 md:grid-cols-2">
                            <div className="space-y-2">
                              <label className="text-sm font-medium" htmlFor={`return-amount-${coverage.request_allocation_id}`}>Monto requerido a devolver</label>
                              <Input id={`return-amount-${coverage.request_allocation_id}`} readOnly value={requiredAmountKnown ? toMoneyInput(requiredAmount) : "Pendiente de validación"} />
                              <p className="text-xs text-muted-foreground">Según el saldo esperado vigente de esta línea. La validación final corresponde al servidor.</p>
                            </div>
                            <div className="space-y-2">
                              <label className="text-sm font-medium" htmlFor={returnProofSelectId}>Constancia de devolución *</label>
                                <Select value={selectedProof?.id ?? ""} onValueChange={(value) => selectLineReturnProof(coverage.request_allocation_id, value)} disabled={!isReportEditable || actions.isLoading || lineReturnProofs.length === 0}>
                                  <SelectTrigger id={returnProofSelectId}><SelectValue placeholder="Selecciona constancia de esta línea" /></SelectTrigger>
                                  <SelectContent>
                                    {lineReturnProofs.map((document) => (
                                      <SelectItem key={document.id} value={document.id}>{getRequestDocumentBusinessDisplayName(document)}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              {lineReturnProofs.length === 0 ? (
                                <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">Aún no hay constancia activa para esta línea POA. Adjunta el archivo en Documentos del paso 2 y luego selecciónalo aquí.</p>
                              ) : null}
                              {selectedProof ? <p className="text-xs text-muted-foreground">Seleccionada: {getRequestDocumentBusinessDisplayName(selectedProof)}</p> : <p className="text-xs text-muted-foreground">Solo se muestran constancias activas de esta misma línea POA.</p>}
                              {form.return_proof_document_id && !selectedProof ? <p className="text-xs text-destructive">La constancia seleccionada ya no está disponible. Selecciona otra constancia activa.</p> : null}
                              {onManageReturnDocuments ? <Button type="button" variant="outline" onClick={() => onManageReturnDocuments(coverage.request_allocation_id)}>Ir a documentos</Button> : <p className="text-xs text-muted-foreground">Gestiona los archivos en Documentos del paso 2 al editar esta solicitud.</p>}
                            </div>
                            <div className="space-y-2 md:col-span-2">
                              <label className="text-sm font-medium" htmlFor={`return-justification-${coverage.request_allocation_id}`}>Justificación *</label>
                              <Textarea id={`return-justification-${coverage.request_allocation_id}`} rows={2} value={form.justification} disabled={!isReportEditable || actions.isLoading} onChange={(event) => updateLineReturnForm(coverage.request_allocation_id, { justification: event.target.value })} placeholder="Ej.: devolución por saldo no utilizado de la línea POA." />
                            </div>
                            {isReportEditable ? (
                              <div className="flex flex-col gap-2 md:col-span-2 sm:flex-row">
                                <Button type="button" onClick={() => void handleSaveLineReturn(coverage)} disabled={actions.isLoading || !requiredAmountKnown || (Boolean(form.return_proof_document_id) && !selectedProof)}>Guardar devolución de línea</Button>
                                <Button type="button" variant="outline" onClick={() => closeLineReturnForm(coverage.request_allocation_id)} disabled={actions.isLoading}>Cancelar</Button>
                                {coverage.line_return ? <Button type="button" variant="outline" onClick={() => setReturnToDelete(coverage.request_allocation_id)} disabled={actions.isLoading}>Quitar registro de devolución</Button> : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : excessAmount > 0 ? (
                      <p className="text-xs text-muted-foreground">{request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? "El exceso por línea es una referencia de distribución; el resultado global determina la devolución total." : "No adjuntes constancia de devolución para esta línea: no hay saldo a devolver. El exceso queda documentado para la revisión presupuestal de GIOF."}</p>
                    ) : expectedReturn > 0 ? (
                      <p className="text-xs text-muted-foreground">{request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? "Valida informe para determinar devolución total; este saldo de distribución no es una devolución registrada." : "Completa comprobantes y valida el informe para determinar el sustento requerido."}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {!hideBudgetClassification ? (
          <SettlementBudgetClassification report={report} allocationLabels={Object.fromEntries(allocationLabelsById)} />
        ) : null}

        {!requiredReadsKnown ? <section aria-label={readinessTitle} aria-busy={readsPending} className="space-y-3 rounded-md border p-4">
          <h3 className="text-sm font-semibold">{readinessTitle}</h3>
          {passiveReadiness && <p className="text-sm">{reportStateLabel}</p>}
          {readError ? <p className="text-sm text-muted-foreground">Lectura incompleta. Reintenta el recurso no disponible antes de determinar pendientes.</p> : <><span className="sr-only">Revisando datos</span><Skeleton className="h-8 w-full" /><Skeleton className="h-16 w-full" /></>}
        </section> : !guidedChecklistCovered ? <section ref={blockerSummaryRef} tabIndex={-1} className="space-y-3 rounded-md border p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" data-testid="rendition-readiness-checklist">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold">{readinessTitle}</h3>
              {!passiveReadiness && <p className="text-xs text-muted-foreground">Checklist único de bloqueos, advertencias de revisión y estado del Excel generado.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {(!passiveReadiness || checklistBlockerCount > 0) && <Badge variant={checklistBlockerCount > 0 ? "destructive" : "secondary"}>{checklistBlockerCount} bloqueo(s)</Badge>}
              {checklistWarningCount > 0 ? <Badge variant="outline">{checklistWarningCount} revisión GIOF</Badge> : null}
            </div>
          </div>
          <div className="grid gap-2">
            {passiveReadiness && <p className="rounded-md bg-muted px-3 py-2 text-sm font-medium">{reportStateLabel}{generatedReportMatchesCurrentRows ? " · Informe generado" : ""}{checklistBlockerCount > 0 || checklistWarningCount > 0 ? " · Requiere revisión" : ""}</p>}
            {checklistItems.filter(item => !passiveReadiness || item.status !== RENDITION_CHECKLIST_STATUS.OK).map(renderChecklistItem)}
          </div>
          {passiveReadiness ? checklistItems.some(item => item.status === RENDITION_CHECKLIST_STATUS.OK) && <PassiveValidationDetail key={`${returnContextKey}:${request.status}`}>
            {checklistItems.filter(item => item.status === RENDITION_CHECKLIST_STATUS.OK).map(renderChecklistItem)}
          </PassiveValidationDetail> : <p className={cn("rounded-md px-3 py-2 text-sm font-medium", checklistReadyToSend ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-200" : "bg-muted text-foreground")}>{finalChecklistCopy}</p>}
        </section> : null}

        {isObservedRequest ? (
          <Alert>
            <AlertDescription>La rendición fue observada; puedes actualizar sustentos y regenerar el informe antes de reenviar.</AlertDescription>
          </Alert>
        ) : null}

        {exportPendingInProgress ? (
          <Alert>
            <AlertDescription>
              La generación del informe está en proceso. Actualiza el estado en unos minutos para verificar si el Excel ya quedó disponible.
            </AlertDescription>
          </Alert>
        ) : null}

        {exportPendingRetryAvailable ? (
          <Alert className="border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
            <AlertDescription className="text-amber-950 dark:text-amber-100">
              La generación anterior quedó atascada y no hay documento generado. Puedes reintentar la generación o actualizar el estado antes de hacerlo.
            </AlertDescription>
          </Alert>
        ) : null}

        {reportLocked && !exportPendingRetryAvailable && !exportPendingInProgress ? (
          <Alert>
            <AlertDescription>
              {reportGeneratedForReview || generatedDocument
                ? "El informe generado bloquea los comprobantes, documentos y filas. Podrás volver a editarlos si el informe es observado/reabierto o si la generación falla."
                : "La generación del informe está en proceso. Cuando el Excel quede generado se bloquearán los comprobantes, documentos y filas hasta que sea observado/reabierto o falle la generación."}
            </AlertDescription>
          </Alert>
        ) : null}

        {hasUnknownMutationResult ? (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <span>No se pudo confirmar el estado actual del informe. Las acciones permanecen bloqueadas para evitar repetir una mutación con resultado desconocido.</span>
              <Button type="button" variant="outline" onClick={() => void handleRetryMutationSynchronization()}>
                Reintentar sincronización
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {unconfirmedReceipts.length > 0 && isReportEditable ? (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Comprobantes por revisar</h3>
            <p className="text-sm text-muted-foreground">Confirma los datos detectados para usar estos comprobantes en el informe. Si no corresponden a la rendición, elimínalos desde Documentos adjuntos.</p>
            {unconfirmedReceipts.map((receiptReview, index) => (
              <div
                key={receiptReview.receipt.id}
                ref={index === 0 ? firstReceiptBlockerRef : undefined}
                tabIndex={index === 0 ? -1 : undefined}
                className="grid gap-3 rounded-md border p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 md:grid-cols-[1fr_auto] md:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{getReceiptSummary(receiptReview)}</p>
                    <Badge variant="outline">Pendiente de confirmación</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">Confirma los datos para habilitar Agregar al informe y seleccionar la línea POA.</p>
                </div>
                <Button type="button" disabled>Agregar al informe</Button>
              </div>
            ))}
          </section>
        ) : null}

        {confirmedReceipts.length > 0 && isReportEditable ? (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Comprobantes revisados por agregar</h3>
            <Alert>
                <AlertDescription>
                Confirmar datos no agrega la fila; usa Agregar al informe. Cada comprobante confirmado se agrega únicamente a su línea POA asignada. Si no tiene línea POA válida, revísalo o vuelve a adjuntarlo en la línea correcta.
              </AlertDescription>
            </Alert>
            {allocationOptions.length === 0 ? (
              <Alert variant="destructive"><AlertDescription>No se encontraron líneas POA disponibles para asociar los comprobantes.</AlertDescription></Alert>
            ) : null}
            <div className="flex flex-col gap-3 rounded-md border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  className="size-4 rounded border-input"
                  checked={areAllAddableReceiptsSelected}
                  disabled={isBulkAddingReceipts || actions.isLoading || addableReceiptIds.length === 0}
                  onChange={(event) => toggleSelectAllAddableReceipts(event.target.checked)}
                />
                Seleccionar todos
                <span className="text-xs font-normal text-muted-foreground">({selectedAddableReceiptIds.length} de {addableReceiptIds.length} disponibles)</span>
              </label>
              <div className="flex flex-col gap-2 sm:items-end">
                <Button type="button" onClick={() => void handleAddSelectedReceiptRows()} disabled={areMutationActionsBlocked || selectedAddableReceiptIds.length === 0}>
                  {isBulkAddingReceipts ? "Agregando seleccionados..." : "Agregar seleccionados al informe"}
                </Button>
                {bulkReceiptProgress ? (
                  <p className="text-xs text-muted-foreground" role="status">
                    {bulkReceiptProgress.completed} de {bulkReceiptProgress.total} comprobantes agregados{bulkReceiptProgress.failed > 0 ? ` · ${bulkReceiptProgress.failed} con error` : ""}
                  </p>
                ) : null}
              </div>
            </div>
            {confirmedReceipts.map((receiptReview) => {
              const selectedAllocationId = getValidReceiptAllocationId(receiptReview, documents, allocationOptions);
              const hasActiveDocument = hasActiveReceiptDocument(receiptReview, documents);
              const canAddReceipt = Boolean(selectedAllocationId && hasActiveDocument);
              const receiptResult = bulkReceiptResults[receiptReview.receipt.id];
              return (
                <div key={receiptReview.receipt.id} className="grid min-w-0 gap-3 rounded-md border p-3 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,18rem)_auto] md:items-center">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 rounded border-input md:mt-0"
                    aria-label={`Seleccionar ${getReceiptSummary(receiptReview)}`}
                    checked={selectedReceiptIds.has(receiptReview.receipt.id)}
                    disabled={isBulkAddingReceipts || actions.isLoading || !canAddReceipt}
                    onChange={(event) => toggleReceiptSelection(receiptReview.receipt.id, event.target.checked)}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium" title={getReceiptSummary(receiptReview)}>{getReceiptSummary(receiptReview)}</p>
                      {receiptResult?.status === BULK_RECEIPT_ADD_STATUS.PROCESSING ? <Badge variant="outline">Agregando</Badge> : null}
                      {receiptResult?.status === BULK_RECEIPT_ADD_STATUS.SUCCESS ? <Badge variant="secondary">Agregado</Badge> : null}
                      {receiptResult?.status === BULK_RECEIPT_ADD_STATUS.ERROR ? <Badge variant="destructive">Error</Badge> : null}
                    </div>
                    {canAddReceipt ? (
                      <p className="text-xs text-muted-foreground">Este comprobante pertenece a esta línea POA.</p>
                    ) : hasActiveDocument ? (
                      <p className="text-xs text-muted-foreground">Este comprobante no tiene una línea POA válida. Revísalo para asignarla o vuelve a adjuntarlo en la línea correcta.</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">El documento de sustento ya no está activo. Vuelve a adjuntarlo para agregarlo al informe.</p>
                    )}
                    {receiptResult?.message ? <p className="text-xs text-muted-foreground">{receiptResult.message}</p> : null}
                  </div>
                  <div className="min-w-0">
                    {selectedAllocationId ? renderAllocationSelect(selectedAllocationId, () => undefined, undefined, true) : <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">Línea POA no asignada</p>}
                  </div>
                  <Button id={`rendition-include-${receiptReview.receipt.id}`} type="button" onClick={() => void handleAddReceiptRow(receiptReview)} disabled={areMutationActionsBlocked || allocationOptions.length === 0 || !canAddReceipt}>Agregar al informe</Button>
                </div>
              );
            })}
          </section>
        ) : null}

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Filas del informe</h3>
          {rows.length === 0 ? (
            <p className="rounded-md border p-4 text-sm text-muted-foreground">Aún no hay comprobantes agregados al informe.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Fecha</TableHead><TableHead>Proveedor</TableHead><TableHead>Comprobante</TableHead><TableHead>Detalle</TableHead><TableHead>Línea POA</TableHead><TableHead>Sustento</TableHead><TableHead>Monto</TableHead><TableHead>Origen</TableHead>{hasRowActions ? <TableHead className={TABLE_STICKY_END_HEAD}>Acciones</TableHead> : null}</TableRow></TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const allocationOption = allocationOptions.find((option) => option.id === row.request_allocation_id) ?? null;
                  const document = getDocumentById(documents, row.request_document_id);
                  return (
                    <TableRow key={row.id} id={`rendition-row-${row.id}`} tabIndex={-1}>
                      <TableCell>{formatRequestDate(row.purchase_date)}</TableCell>
                      <TableCell>{row.provider_name}</TableCell>
                      <TableCell>{row.receipt_number ?? "—"}</TableCell>
                      <TableCell>{row.detail}</TableCell>
                      <TableCell>{allocationOption ? allocationOption.label : "Línea POA no disponible"}</TableCell>
                      <TableCell>{document ? getRequestDocumentBusinessDisplayName(document) : "Sustento no disponible"}</TableCell>
                      <TableCell>{formatRequestCurrency(row.amount, row.currency)}</TableCell>
                      <TableCell><Badge variant="outline">{getRowSourceLabel(row)}</Badge></TableCell>
                      {hasRowActions ? (
                        <TableCell className={TABLE_STICKY_END_CELL}>
                          {rowSource(row) ? <div className="flex flex-col gap-2">
                            <Button type="button" variant="outline" size="sm" disabled={areMutationActionsBlocked || !onEditReceiptSource} onClick={() => {
                              const source = rowSource(row);
                              if (source?.document_id) onEditReceiptSource?.({ requestId: request.id, documentId: source.document_id, receiptId: source.receipt_id, intent: "EDIT_FISCAL" });
                            }}>Editar en paso 2</Button>
                            {document && !document.deleted_at && document.payment_request_id === request.id && document.upload_status === "PERMANENT" && /^(application\/pdf|image\/(png|jpeg))$/.test(document.mime_type ?? "") ? <Button type="button" variant="outline" size="sm" onClick={() => setSourcePreview({ documentId: document.id, context: previewContext })}>Ver sustento</Button> : null}
                            <Button type="button" variant="outline" size="sm" disabled={areMutationActionsBlocked} onClick={() => { setExcludingSourceRow(true); setRowToDelete(row); }}>Excluir del informe</Button>
                          </div> : !isSourceManagedRow(row) && isReviewedCoherentRow(row) ? <div className="flex flex-col gap-2">
                            <Button type="button" variant="outline" size="sm" disabled={areMutationActionsBlocked} onClick={() => { setExcludingSourceRow(false); setRowToDelete(row); }}>Quitar del informe</Button>
                          </div> : !isSourceManagedRow(row) ? <div className="flex flex-col gap-2">
                            {row.row_type === REQUEST_RENDITION_ROW_TYPE.OCR_RECEIPT ? <p className="text-xs text-muted-foreground">Revisión excepcional de esta fila. Lo que cambies aquí no modifica el comprobante del paso 2.</p> : null}
                            <Button type="button" variant="outline" size="sm" disabled={areMutationActionsBlocked} onClick={() => { setEditingRowId(row.id); setEditForm(toRowForm(row)); }}>Editar</Button>
                            <Button type="button" variant="outline" size="sm" disabled={areMutationActionsBlocked} onClick={() => { setExcludingSourceRow(false); setRowToDelete(row); }}>Quitar</Button>
                          </div> : null}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </section>

        {sourceOwnedPreparation ? <p className="text-sm text-muted-foreground">{rows.every(row => isSourceManagedRow(row) || Boolean(rowSource(row))) ? "Los gastos se registran y editan desde sus archivos en el paso 2." : "Los gastos con fuente coherente se editan en el paso 2. Las filas sin evidencia suficiente conservan su revisión excepcional aquí."}</p> : isReportEditable ? (
          <section className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold">Gastos manuales</h3>
              <p className="text-xs text-muted-foreground">Subir un archivo o asignar POA no registra el gasto. Al guardar el gasto manual, se incluye en el informe.</p>
              {!hasEvidenceDocuments && allocationOptions.length > 0 ? <p className="mt-1 text-xs text-muted-foreground">Primero adjunta el documento de sustento; luego podrás seleccionarlo dentro del modal.</p> : null}
              {manualDisabledReason ? <p className="mt-1 text-xs text-muted-foreground">{manualDisabledReason}</p> : null}
            </div>
            <Button type="button" onClick={() => setIsManualDialogOpen(true)} disabled={areMutationActionsBlocked || allocationOptions.length === 0}>Registrar un gasto manual</Button>
          </section>
        ) : null}

        <section className="space-y-3 rounded-md border p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" data-testid="rendition-generation-actions" tabIndex={-1}>
          <div className="flex flex-col gap-3 @min-[48rem]:flex-row @min-[48rem]:items-center @min-[48rem]:justify-between">
            <div>
              <h3 className="text-sm font-semibold">Validación y generación</h3>
              {hasPendingValidationItems && requiredReadsKnown ? <p className="mt-1 text-xs text-muted-foreground">Revisa los pendientes del checklist antes de continuar. La página se mantiene en esta sección para que puedas corregirlos sin recargar.</p> : null}
            </div>
            {canUseValidationAction || canUseGenerationAction || hasPendingValidationItems || isExportPendingWithoutDocument(report) ? (
              <div className="flex min-w-0 flex-col gap-2 @min-[28rem]:flex-row @min-[28rem]:flex-wrap @min-[28rem]:items-center">
                {canUseValidationAction ? <Button type="button" variant="outline" aria-label="Comprobar pendientes del informe" aria-description={validationButtonLabel} className="h-auto max-w-full whitespace-normal" onClick={() => void handleValidate()} disabled={isValidationDisabled}>{validationButtonLabel}</Button> : null}
                <Button type="button" variant="ghost" size="sm" aria-label="¿Qué comprueba el informe?" className="self-start @min-[28rem]:self-auto" onClick={() => setIsValidationHelpOpen(true)}><CircleHelp aria-hidden="true" className="size-4" /></Button>
                {isExportPendingWithoutDocument(report) ? <Button type="button" variant="outline" onClick={() => void handleRefreshExportStatus()} disabled={actions.isLoading || reportState.isRefreshing}>Actualizar estado</Button> : null}
                {hasPendingValidationItems && requiredReadsKnown && !guidedChecklistCovered ? <Button type="button" variant="outline" onClick={focusFirstBlocker}>Ir al primer pendiente</Button> : null}
                {!exportPendingInProgress ? <Button id="rendition-generate" type="button" onClick={openGenerateConfirmation} disabled={areMutationActionsBlocked || !canUseGenerationAction}>{generationButtonLabel}</Button> : null}
              </div>
            ) : null}
          </div>
          {isSlowActionRunning && !isGenerateConfirmOpen ? <p role="status" aria-live="polite" className="text-sm text-muted-foreground">Esto puede tardar hasta un minuto. No cierres esta página.</p> : null}
          {lastCheck?.context === returnContextRef.current ? <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{lastCheck.frame === checkFrame ? lastCheck.message : "Los datos cambiaron; vuelve a comprobar."}</p> : null}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {generatedReportMatchesCurrentRows ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-muted-foreground" />}
            {(!reportKnown || !documentsKnown) && !documentsState.error && !reportState.error ? <Skeleton aria-label="Último informe generado por verificar" className="h-5 w-64" /> : <span>{generatedDocument ? `${generatedReportMatchesCurrentRows ? "Documento generado" : "Último informe generado"}: ${getRequestDocumentDisplayName(generatedDocument)}` : report?.settlement_report_document_id ? "Metadatos del informe no disponibles" : "Documento generado pendiente"}</span>}
            {exportPendingInProgress ? <span className="text-muted-foreground">Generación en progreso; usa Actualizar estado para revisar avances.</span> : null}
            {exportPendingRetryAvailable ? <span className="text-amber-600">Generación atascada; reintenta para recuperar el informe.</span> : null}
            {report?.drive_sync_error ? <span className="text-destructive">{report.drive_sync_error}</span> : null}
            {generatedReportReadPending ? <span className="text-muted-foreground">Verificando la vigencia del informe generado.</span>
              : reportGeneratedForReview && !generatedReportMatchesCurrentRows && requiredReadsKnown ? <span className="text-amber-600">Informe generado desactualizado: regenera el informe actualizado antes de enviar.</span> : null}
            {report?.exported_at ? <span className="text-muted-foreground">Generado: {formatRequestDate(report.exported_at)}</span> : null}
            {reportKnown && documentsKnown && generatedDocument && generatedDocument.payment_request_id === request.id
              && generatedDocument.document_category === REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT
              && !generatedDocument.deleted_at && generatedDocument.storage_provider === "DRIVE"
              && generatedDocument.upload_status === "PERMANENT" && !authLoading && typeof actor?.id === "string" && actor.id.length > 0 ? (
              <>
                {presentationContext === "requester" && actor.id === request.requester_id || presentationContext === "reader" ?
                <GeneratedReportWorkbookPreview key={JSON.stringify([session, actor.id, actor.role?.code, request.requester_id, request.id])} requestId={request.id} documentId={generatedDocument.id} business
                  expectedSourceRevision={generatedDocument.sha256_hash}
                  artifactVersion={JSON.stringify([report?.exported_at, reportValidationFrame, generatedDocument.metadata_json, refreshSignal, actions.isLoading, generationReadPending])}
                  filename={getRequestDocumentDisplayName(generatedDocument)} generatedDate={report?.exported_at ? formatRequestDate(report.exported_at) : undefined} /> : null}
                {presentationContext === "giof" ? getSafeDocumentUrl(generatedDocument.drive_web_url)
                  ? <Button asChild type="button" variant="outline" size="sm"><a href={getSafeDocumentUrl(generatedDocument.drive_web_url)!} target="_blank" rel="noopener noreferrer">Ver informe</a></Button>
                  : <span className="text-muted-foreground">El enlace del informe no está disponible.</span> : null}
              </>
            ) : null}
            <FileSpreadsheet className="size-4 text-muted-foreground" />
          </div>
        </section>

        <Dialog open={isValidationHelpOpen} onOpenChange={setIsValidationHelpOpen}>
          <DialogContent><DialogHeader><DialogTitle>¿Qué comprueba el informe?</DialogTitle><DialogDescription>{validationHelp}</DialogDescription></DialogHeader>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setIsValidationHelpOpen(false)}>Cerrar ayuda</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={Boolean(editingRowId)} onOpenChange={(open) => { if (!open) setEditingRowId(null); }}>
          <DialogContent className="max-w-3xl">
            <DialogHeader><DialogTitle>Editar fila del informe</DialogTitle><DialogDescription>Actualiza los datos revisados del comprobante.</DialogDescription></DialogHeader>
            {renderRowForm(editForm, setEditForm, true)}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditingRowId(null)}>Cancelar</Button><Button type="button" onClick={() => void handleUpdateRow()} disabled={areMutationActionsBlocked || !isReportEditable}>Guardar cambios</Button></DialogFooter>
          </DialogContent>
        </Dialog>

        {!sourceOwnedPreparation ? <Dialog open={isManualDialogOpen} onOpenChange={(open) => { setIsManualDialogOpen(open); if (!open) setManualForm(EMPTY_ROW_FORM); }}>
          <DialogContent className="max-w-3xl">
            <DialogHeader><DialogTitle>Registrar un gasto manual</DialogTitle><DialogDescription>Completa los datos del gasto, selecciona una línea POA y el documento de sustento ya adjunto.</DialogDescription></DialogHeader>
            {!hasEvidenceDocuments ? <Alert><AlertDescription>Adjunta primero el documento de sustento del comprobante para poder seleccionarlo aquí.</AlertDescription></Alert> : null}
            {renderRowForm(manualForm, setManualForm)}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setIsManualDialogOpen(false)}>Cancelar</Button><Button type="button" onClick={() => void handleCreateManualRow()} disabled={areMutationActionsBlocked || !isReportEditable || evidenceDocuments.length === 0 || allocationOptions.length === 0}>Guardar comprobante</Button></DialogFooter>
          </DialogContent>
        </Dialog> : null}

        <Dialog open={Boolean(returnToDelete)} onOpenChange={(open) => { if (!open && !returnDeleteInFlightRef.current) setReturnToDelete(null); }}>
          <DialogContent>
            <DialogHeader><DialogTitle>Quitar registro de devolución</DialogTitle><DialogDescription>Se quitará el registro de devolución y su vínculo; el archivo seguirá en Documentos del paso 2.</DialogDescription></DialogHeader>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setReturnToDelete(null)} disabled={actions.isLoading}>Cancelar</Button><Button type="button" variant="destructive" onClick={() => returnToDelete && void handleDeleteLineReturn(returnToDelete)} disabled={actions.isLoading || !isReportEditable}>Confirmar quitar registro</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={Boolean(sourcePreview && sourcePreview.context === previewContext)} onOpenChange={open => { if (!open) setSourcePreview(null); }}>
          <DialogContent className="max-w-4xl">
            <DialogHeader><DialogTitle>Ver sustento</DialogTitle><DialogDescription>Documento original, sin edición.</DialogDescription></DialogHeader>
            {sourcePreview?.context === previewContext && <AuthorizedDocumentPreview resourceKey={JSON.stringify([previewContext, sourcePreview.documentId])} load={signal => getRequestDocumentPreviewBlob(request.id, sourcePreview.documentId, signal)} />}
          </DialogContent>
        </Dialog>
        <Dialog open={Boolean(rowToDelete)} onOpenChange={(open) => { if (!open) setRowToDelete(null); }}>
          <DialogContent>
            <DialogHeader><DialogTitle>{excludingSourceRow ? "Excluir fila del informe" : "Quitar fila del informe"}</DialogTitle><DialogDescription>La fila se retirará del informe, pero el documento de sustento permanecerá adjunto.</DialogDescription></DialogHeader>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setRowToDelete(null)}>Cancelar</Button><Button type="button" variant="destructive" onClick={() => void handleDeleteRow()} disabled={areMutationActionsBlocked || !isReportEditable}>{excludingSourceRow ? "Excluir del informe" : "Quitar fila"}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={isGenerateConfirmOpen} onOpenChange={setIsGenerateConfirmOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{exportPendingRetryAvailable ? "Reintentar generación del informe" : canRegenerateReport ? "Regenerar informe actualizado" : "Generar informe de rendición"}</DialogTitle>
              <DialogDescription>
                Al {exportPendingRetryAvailable ? "reintentar la generación" : canRegenerateReport ? "regenerar el informe actualizado" : "generar el informe"} se bloquearán los comprobantes, documentos y filas de esta rendición. Solo podrán editarse nuevamente si el informe es observado/reabierto o si la generación falla.
              </DialogDescription>
            </DialogHeader>
            {isSlowActionRunning ? <p role="status" aria-live="polite" className="text-sm text-muted-foreground">Esto puede tardar hasta un minuto. No cierres esta página.</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsGenerateConfirmOpen(false)} disabled={actions.isLoading}>Cancelar</Button>
              <Button type="button" onClick={() => void confirmGenerate()} disabled={areMutationActionsBlocked || !canUseGenerationAction}>{areMutationActionsBlocked ? "Verificando estado..." : `Sí, ${generationButtonLabel.toLowerCase()}`}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
