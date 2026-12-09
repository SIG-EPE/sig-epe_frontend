"use client";

import { useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { PaymentValuation } from "@/components/payments/payment-valuation";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useApproveRequest, useObserveRequest, useRejectRequest, useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport, useRetryRexanActivation, useSettlementContext, useStartAdvanceSettlement } from "@/hooks/use-requests";
import { useRequestDetail } from "@/hooks/use-request-detail";
import { useAutoAcquireGiofWorkLease } from "@/hooks/use-giof-work";
import { useDriveProjectionPolling } from "@/hooks/use-drive-projection-polling";
import { getQueryCacheAuthNamespace } from '@/lib/query-cache';
import { GiofWorkStatus } from "@/components/giof-work/giof-work-controls";
import { canEditAssignedGiofWork, canManageGiofAssignments, canOperateAssignedGiofWork, canRetryGiofWork, getReportPresentationContext, isGiofOperationalRole } from "@/lib/role-capabilities";
import { ROUTES } from "@/lib/constants";
import {
  canCorrectObservedRequest,
  canEditDraftRequest,
  canReviewRequest,
  deriveRexanApprovalPreview,
  deriveRexanPreviewOutcome,
  formatRequestCurrency,
  formatRequestDate,
  getAdvanceSettlementCta,
  getApiErrorMessage,
  getPaymentRequestCreatorDisplayName,
  getPaymentProofDisplayItems,
  getPaymentRexanStatusLabel,
  getRegisteredPartyDisplay,
  getRegisteredPartyDocumentLabel,
  getPaymentRequestRenditionStatusLabel,
  canSeeRenditionOperationalDetails,
  getRequestDocumentDisplayName,
  getRequestDisplayCode,
  getRenditionNextStepGuidance,
  getPlanningLineDisplay,
  getPlanningLineSummary,
  getReturnProofDocuments,
  getRexanOutcomeBadgeTone,
  getRexanOutcomeDescription,
  getRexanOutcomeLabel,
  getRequestMonthLabel,
  getRequestObserverName,
  isMonthlyFxReferenceRequiredError,
  getMonthlyFxReferenceRequiredMessage,
  normalizeMoneyAmount,
  REQUEST_TYPE_LABELS,
  type PaymentProofDisplayItem,
  validateRexanReturnProofSelection,
} from "@/lib/requests";
import { getSafeDocumentUrl } from "@/lib/safe-url";
import { useAuthStore } from "@/stores/auth-store";
import { FX_POLICY_VERSION, RENDITION_NEXT_STEP_ACTION, REQUEST_CURRENCY, REQUEST_DOCUMENT_CATEGORY, REQUEST_DOCUMENT_SCOPE_TYPE, REQUEST_DOCUMENT_UPLOAD_STATUS, REQUEST_RENDITION_REPORT_STATUS, REQUEST_TYPE, REXAN_OUTCOME, type ApproveRequestDto, type RequestDetail, type RequestDocument, type RequestRenditionAllocationCoverage, type RequestRenditionReport, type RexanOutcome } from "@/types/requests";
import { RequestStatusStepper } from "./request-status-stepper";
import { RequestDocumentsCard } from "./request-documents-card";
import { RequestExtraDocumentsModal } from "./request-extra-documents-modal";
import { StructuredRenditionReportCard } from "./structured-rendition-report-card";
import { StatusBadge } from "./status-badge";
import { DriveProjectionState } from "./drive-projection-state";
import { RequestStatusHistory } from "./request-status-history";
import { REQUEST_STATUS_SURFACE } from "@/lib/request-status-vocabulary";
import { ApiRequestError } from "@/lib/api-client";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { getGlobalRefundApprovalReadiness, globalRefundReportSource, REFUND_APPROVAL_GAP, type RefundApprovalGap } from "@/lib/global-refund";

function getStructuredReportTotal(report: RequestRenditionReport | null): number | null {
  return normalizeMoneyAmount(report?.totals.total_amount ?? report?.total_amount);
}

function isStructuredGeneratedReportReady(report: RequestRenditionReport | null): boolean {
  return Boolean(
    report?.status === REQUEST_RENDITION_REPORT_STATUS.EXPORTED
    && report.settlement_report_document_id
    && getStructuredReportTotal(report) !== null,
  );
}

// Rendición con informe generado que deja dinero por devolver (mismo cálculo del diálogo de aprobación).
function isGeneratedDevolucionReport(
  request: Pick<RequestDetail, "request_type" | "requested_amount"> | null | undefined,
  report: RequestRenditionReport | null,
): boolean {
  if (request?.request_type !== REQUEST_TYPE.ADVANCE_SETTLEMENT || !isStructuredGeneratedReportReady(report)) return false;
  return deriveRexanPreviewOutcome(request.requested_amount, getStructuredReportTotal(report)) === REXAN_OUTCOME.DEVOLUCION;
}

// Texto para el solicitante: los nombres de los pasos y secciones son los de la pantalla de rendición.
function getReturnObservationComment(amount: string | null): string {
  return `Por favor registra la devolución${amount ? ` de ${amount}` : ""}. Primero adjunta la constancia en el paso 2 «Registra comprobantes», sección «Constancias de devolución general». Después, en el paso 3 «Genera y envía», regístrala en «Distribuir devolución», vuelve a generar el informe y envía la rendición.`;
}

function getRefundApprovalGapMessage(gap: RefundApprovalGap, pending: string, currency: string): string {
  if (gap === REFUND_APPROVAL_GAP.NOT_REGISTERED) return "El solicitante todavía no registró la devolución.";
  if (gap === REFUND_APPROVAL_GAP.PENDING) return `Falta registrar ${formatRequestCurrency(Number(pending), currency)}.`;
  if (gap === REFUND_APPROVAL_GAP.REPORT_OUTDATED) return "El informe enviado no coincide con la devolución registrada.";
  return "La devolución registrada necesita revisión.";
}

function getComputedOutcomeLabel(outcome: RexanOutcome | null): string {
  if (outcome === REXAN_OUTCOME.EXACT) return "Exacta";
  if (outcome === REXAN_OUTCOME.DEVOLUCION) return "Devolución pendiente";
  if (outcome === REXAN_OUTCOME.EXCESS) return "Saldo adicional por pagar";
  return "Pendiente";
}

function getComputedOutcomeDifferenceLabel(outcome: RexanOutcome | null): string {
  if (outcome === REXAN_OUTCOME.DEVOLUCION) return "Diferencia a devolver";
  if (outcome === REXAN_OUTCOME.EXCESS) return "Diferencia por pagar";
  return "Diferencia";
}

interface StructuredReturnChecklistRow {
  allocationId: string;
  label: string;
  expectedAmount: number;
  registeredAmount: number | null;
  proof: RequestDocument | null;
  proofName: string | null;
  isComplete: boolean;
}

function toMoneyCents(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return null;
  return Math.round(numericValue * 100);
}

function getStructuredReturnExpectedAmount(coverage: RequestRenditionAllocationCoverage): number {
  const explicitExpected = normalizeMoneyAmount(coverage.expected_return_amount);
  if (explicitExpected !== null) return Math.max(explicitExpected, 0);
  const paidBaseAmount = normalizeMoneyAmount(coverage.paid_base_amount);
  const renderedAmount = normalizeMoneyAmount(coverage.rendered_amount ?? coverage.row_total_amount);
  if (paidBaseAmount === null || renderedAmount === null) return 0;
  return Math.max(paidBaseAmount - renderedAmount, 0);
}

function getStructuredReturnLineLabel(coverage: RequestRenditionAllocationCoverage): string {
  const code = coverage.line_code?.trim();
  const name = coverage.request_allocation_label?.trim() || coverage.line_name?.trim() || coverage.resource_description?.trim();
  if (code && name) return `${code} - ${name}`;
  return code || name || `Línea POA ${coverage.request_allocation_id}`;
}

function isValidStructuredReturnProof(document: RequestDocument | undefined, allocationId: string): document is RequestDocument {
  return Boolean(
    document
    && document.document_category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF
    && document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED
    && document.scope_type === REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION
    && document.request_allocation_id === allocationId,
  );
}

function getStructuredReturnChecklistRows(report: RequestRenditionReport | null, documents: RequestDocument[]): StructuredReturnChecklistRow[] {
  if (!report) return [];
  return report.allocation_coverage
    .map((coverage) => {
      const expectedAmount = getStructuredReturnExpectedAmount(coverage);
      const lineReturn = coverage.line_return ?? null;
      if (toMoneyCents(expectedAmount) === 0 && !lineReturn) return null;
      const proof = lineReturn?.return_proof_document_id
        ? documents.find((document) => document.id === lineReturn.return_proof_document_id)
        : undefined;
      const expectedCents = toMoneyCents(expectedAmount) ?? 0;
      const returnedCents = toMoneyCents(lineReturn?.returned_amount);
      const validProof = isValidStructuredReturnProof(proof, coverage.request_allocation_id) ? proof : null;
      const isComplete = expectedCents === 0 || Boolean(
        lineReturn
        && returnedCents === expectedCents
        && lineReturn.justification.trim()
        && validProof,
      );
      return {
        allocationId: coverage.request_allocation_id,
        label: getStructuredReturnLineLabel(coverage),
        expectedAmount,
        registeredAmount: lineReturn ? normalizeMoneyAmount(lineReturn.returned_amount) : null,
        proof: validProof,
        proofName: validProof ? getRequestDocumentDisplayName(validProof) : lineReturn?.return_proof_filename || null,
        isComplete,
      };
    })
    .filter((row): row is StructuredReturnChecklistRow => row !== null);
}

function PaymentProofRows({ items, currency }: { items: PaymentProofDisplayItem[]; currency: string | null }) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">No hay constancias de pago registradas.</p>;
  }

  return (
    <div className="space-y-3">
      {items.map((item) => (
        <div key={item.id} className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-medium">{item.label}</p>
            <p className="text-sm text-muted-foreground">{item.filename}</p>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              {item.paidAt && <span>Pagado: {formatRequestDate(item.paidAt)}</span>}
              {item.amountPaid !== null && <span>Monto: {formatRequestCurrency(item.amountPaid, currency)}</span>}
              {item.operationReference && <span>Operación: {item.operationReference}</span>}
            </div>
          </div>
          {item.url ? (
            <Button variant="outline" size="sm" asChild>
              <a href={item.url} target="_blank" rel="noopener noreferrer">Ver constancia</a>
            </Button>
          ) : (
            <span className="text-sm text-muted-foreground">Enlace no disponible</span>
          )}
        </div>
      ))}
    </div>
  );
}

function PaymentProofCard({ items, currency }: { items: PaymentProofDisplayItem[]; currency: string | null }) {
  return (
    <Card data-testid="request-payment-proof-card">
      <CardHeader><CardTitle>Pago y constancia</CardTitle></CardHeader>
      <CardContent>
        <PaymentProofRows items={items} currency={currency} />
      </CardContent>
    </Card>
  );
}

const MANUAL_SOURCE = {
  bcrp: "BCRP/SBS (consulta verificada)",
  bank: "Banco/entidad financiera (documento consultado)",
  institution: "Documento institucional",
  other: "Otra fuente",
} as const;

function limaToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function validateManualReference(
  rate: string,
  date: string,
  source: string,
  sourceDetail: string,
  reason: string,
): string | null {
  if (![rate, date, source, reason].every((value) => value.trim())) {
    return "Ingresa tasa, fecha de la tasa, fuente y justificación de la referencia manual.";
  }
  if (!Object.hasOwn(MANUAL_SOURCE, source))
    return "Selecciona una fuente consultada.";
  if (source === "other" && !sourceDetail.trim()) {
    return "Describe brevemente la otra fuente consultada.";
  }
  const normalizedRate = rate.trim().replace(",", ".");
  if (
    !/^\d{1,12}(?:\.\d{1,12})?$/.test(normalizedRate) ||
    !/[1-9]/.test(normalizedRate)
  ) {
    return "Ingresa una tasa positiva en soles por 1 dólar (hasta 12 decimales, con coma o punto).";
  }
  const day = date.trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null;
  if (
    !parsed ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== day ||
    day > limaToday()
  ) {
    return "Ingresa una fecha de la tasa válida, no posterior a hoy en Lima.";
  }
  return null;
}

export function RequestDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { request, isInitialLoading, isRefreshing, error, refetch } = useRequestDetail(params.id);
  const hasPendingDriveProjection =
    request?.payment?.drive_projection_status === "PENDING"
    || request?.payment?.drive_projection_status === "PROCESSING";

  useDriveProjectionPolling({
    resourceKey: `${getQueryCacheAuthNamespace()}:${params.id}`,
    hasPendingProjection: hasPendingDriveProjection,
    refetch: () => refetch({ background: true }),
  });
  const requestDocuments = useRequestDocuments(params.id);
  const settlementContextState = useSettlementContext(params.id, request?.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT);
  const structuredReportState = useRequestRenditionReport(params.id, request?.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT);
  const requestReceipts = useRequestReceiptReviews(params.id);
  const user = useAuthStore((state) => state.user);
  const roleCode = user?.role?.code;
  const isGiofOperational = isGiofOperationalRole(roleCode);
  const canManageAssignments = canManageGiofAssignments(roleCode);
  // Estas marcas solo seleccionan la presentación; la API conserva toda autorización.
  const isPersonalContext = searchParams.get("context") === "personal";
  const shouldProcess = !isPersonalContext && searchParams.get("mode") === "process";
  const showExtraManagement = !isPersonalContext && isGiofOperational
    && (searchParams.get("context") === "operational" || shouldProcess);
  const leaseSession = useAutoAcquireGiofWorkLease({
    requestId: request?.id,
    work: request?.giof_work,
    aliases: [request?.payment?.id ?? ""],
    enabled: Boolean(
      request
      && shouldProcess
      && canOperateAssignedGiofWork(request.giof_work, user?.id),
    ),
    onAcquired: () => refetch({ background: true, force: true }),
    onError: (leaseError) => toast.error(leaseError.message),
  });
  const [observeOpen, setObserveOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [observeComment, setObserveComment] = useState("");
  const [fieldReference, setFieldReference] = useState("");
  const [approveComment, setApproveComment] = useState("");
  const [referenceRate, setReferenceRate] = useState("");
  const [referenceDate, setReferenceDate] = useState("");
  const [referenceSource, setReferenceSource] = useState("");
  const [referenceSourceDetail, setReferenceSourceDetail] = useState("");
  const [referenceReason, setReferenceReason] = useState("");
  const [approveError, setApproveError] = useState("");
  const approvalInFlight = useRef(false);
  const reviewInFlight = useRef(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  // Outcome of the last committed review action, shown instead of the read-only hint.
  const [reviewOutcome, setReviewOutcome] = useState<{ requestId: string; message: string } | null>(null);
  const [validatedSpentAmount, setValidatedSpentAmount] = useState("");
  const [returnProofDocumentId, setReturnProofDocumentId] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const { observeRequest, isLoading: observing } = useObserveRequest("receipt");
  const { approveRequest, isLoading: approving } = useApproveRequest("receipt");
  const { rejectRequest, isLoading: rejecting } = useRejectRequest("receipt");
  const { startAdvanceSettlement, isLoading: startingSettlement } = useStartAdvanceSettlement("receipt");
  const { retryRexanActivation, isLoading: retryingRexan } = useRetryRexanActivation();
  // Aprobar una devolución depende de la lectura de devolución del servidor, igual que la aprobación en el servidor.
  const approvalRefund = useGlobalRefund(
    params.id,
    approveOpen && isGeneratedDevolucionReport(request, structuredReportState.report),
    globalRefundReportSource(structuredReportState.report),
  );

  const RETURN_PROOF_OBSERVATION_FIELD = "Constancia de devolución";

  if (!request && isInitialLoading) {
    return <p className="rounded-md border p-6 text-sm text-muted-foreground">Cargando solicitud...</p>;
  }

  if (error || !request) {
    // A 400 on this read means a malformed link (for example /requests/renditions), not a missing request.
    const terminalStatus = error instanceof ApiRequestError && (error.status === 403 || error.status === 404 || error.status === 400)
      ? (error.status === 400 ? 404 : error.status)
      : null;

    if (terminalStatus) {
      const message = terminalStatus === 403
        ? "No tienes acceso a esta solicitud."
        : "La solicitud no existe o ya no está disponible.";
      const guidance = terminalStatus === 403
        ? "Verifica que estés usando la cuenta y el rol correspondientes."
        : "Puede haber sido eliminada o el enlace ya no ser válido.";

      return (
        <div className="space-y-4 rounded-md border p-6" role="alert">
          <div className="space-y-1">
            <p className="font-medium">{message}</p>
            <p className="text-sm text-muted-foreground">{guidance}</p>
          </div>
          <Button variant="outline" onClick={() => router.push(ROUTES.REQUESTS)}>
            Volver a solicitudes
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-4 rounded-md border border-destructive/40 p-6">
        <p className="text-sm text-destructive">{error?.message ?? "No se encontró la solicitud."}</p>
        <Button variant="outline" onClick={() => void refetch()}>Reintentar</Button>
      </div>
    );
  }

  const openObservations = (request.observations ?? []).filter((observation) => !observation.is_resolved);
  const allObservations = request.observations ?? [];
  const canReview = !isPersonalContext && canReviewRequest(roleCode, request.status)
    && (!isGiofOperational || canEditAssignedGiofWork(request.giof_work, user?.id));
  const isRequestOwner = Boolean(user?.id && request.requester_id === user.id);
  const canCorrect = isRequestOwner && canCorrectObservedRequest(roleCode, request.status);
  const canEditDraft = isRequestOwner && canEditDraftRequest(roleCode, request.status);
  // Only point GIOF to «Procesar» while the request still has review or payment work.
  const awaitsGiofWork = request.status === "SUBMITTED" || request.status === "IN_VALIDATION"
    || (request.status === "APPROVED"
      && (request.request_type !== REQUEST_TYPE.ADVANCE_SETTLEMENT || request.rexan_outcome === REXAN_OUTCOME.EXCESS));
  const advanceSettlementCta = getAdvanceSettlementCta(roleCode, request, user?.id);
  const renditionNextStepGuidance = getRenditionNextStepGuidance(roleCode, request, user?.id);
  const canRetryRexan = !isPersonalContext && canRetryGiofWork(roleCode) && canEditAssignedGiofWork(request.giof_work, user?.id);
  const driveFolderUrl = getSafeDocumentUrl(request.drive_folder_url);
  const ownPaymentProofItems = getPaymentProofDisplayItems(request.payment);
  const createdByDisplayName = getPaymentRequestCreatorDisplayName(request);
  const registeredPartyDisplay = getRegisteredPartyDisplay(request);
  const registeredPartyDocument = getRegisteredPartyDocumentLabel(request);
  const renditionStatusLabel = getPaymentRequestRenditionStatusLabel(request);
  const showsRenditionOperations = canSeeRenditionOperationalDetails(roleCode);
  const editHref = `${ROUTES.REQUESTS}/${request.id}/edit`;
  const isAdvanceSettlement = request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT;
  const canUseManualReference =
    request.currency === REQUEST_CURRENCY.USD && request.fx_policy_version !== FX_POLICY_VERSION.MONTHLY_V1 && !isAdvanceSettlement;
  const maxReferenceDate = limaToday();
  const structuredReport = structuredReportState.report;
  const structuredReportTotal = getStructuredReportTotal(structuredReport);
  const hasStructuredGeneratedReport = isAdvanceSettlement && isStructuredGeneratedReportReady(structuredReport);
  const returnProofDocuments = getReturnProofDocuments(requestDocuments.documents);
  const parsedValidatedSpentAmount = validatedSpentAmount.trim() === "" ? null : Number(validatedSpentAmount);
  const effectiveSpentAmount = hasStructuredGeneratedReport ? structuredReportTotal : parsedValidatedSpentAmount;
  const rexanPreviewOutcome = isAdvanceSettlement && effectiveSpentAmount !== null && Number.isFinite(effectiveSpentAmount)
    ? deriveRexanPreviewOutcome(request.requested_amount, effectiveSpentAmount)
    : null;
  const rexanApprovalPreview = isAdvanceSettlement && effectiveSpentAmount !== null && Number.isFinite(effectiveSpentAmount)
    ? deriveRexanApprovalPreview(request.requested_amount, effectiveSpentAmount, request.currency)
    : null;
  const isStructuredGeneratedDevolucion = hasStructuredGeneratedReport && rexanPreviewOutcome === REXAN_OUTCOME.DEVOLUCION;
  const approvalRefundData = approvalRefund.data;
  // Sin registro de devolución general, el servidor exige que las devoluciones anteriores por línea sumen el saldo exacto.
  const usesLegacyLineReturns = approvalRefundData?.legacy_blocked === true;
  const structuredReturnRows = isStructuredGeneratedDevolucion && usesLegacyLineReturns ? getStructuredReturnChecklistRows(structuredReport, requestDocuments.documents) : [];
  const incompleteStructuredReturnRows = structuredReturnRows.filter((row) => !row.isComplete);
  const legacyReturnedCents = structuredReturnRows.reduce((sum, row) => sum + (toMoneyCents(row.registeredAmount) ?? 0), 0);
  const isLegacyReturnComplete = structuredReturnRows.length > 0 && incompleteStructuredReturnRows.length === 0
    && rexanApprovalPreview !== null && legacyReturnedCents === toMoneyCents(rexanApprovalPreview.balanceAmount);
  const globalRefundApproval = approvalRefundData && !approvalRefundData.legacy_blocked ? getGlobalRefundApprovalReadiness(approvalRefundData) : null;
  const isStructuredReturnReady = usesLegacyLineReturns ? isLegacyReturnComplete : globalRefundApproval?.ready === true;
  const storedRexanOutcome = request.rexan_outcome ?? null;
  const originalAdvanceContext = settlementContextState.context?.original_advance ?? null;
  const originalAdvanceProofDocument = settlementContextState.context?.payment?.proof_document ?? null;
  const originalAdvanceProofUrl = getSafeDocumentUrl(originalAdvanceProofDocument?.drive_web_url);
  const shouldShowRexanSummary = isAdvanceSettlement && (
    storedRexanOutcome !== null
    || request.rexan_spent_amount != null
    || request.rexan_balance_amount != null
    || request.rexan_return_proof_document_id != null
  );
  const isRexanReturnProofMissing = rexanPreviewOutcome === REXAN_OUTCOME.DEVOLUCION && !isStructuredGeneratedDevolucion && returnProofDocuments.length === 0;
  const isStructuredReturnIncomplete = isStructuredGeneratedDevolucion && !isStructuredReturnReady;
  const returnProofObservationComment = getReturnObservationComment(
    rexanApprovalPreview ? formatRequestCurrency(rexanApprovalPreview.balanceAmount, request.currency) : null,
  );
  const reviewCopy = {
    observeAction: isAdvanceSettlement ? "Observar rendición" : "Observar",
    approveAction: isAdvanceSettlement ? "Aprobar rendición" : "Aprobar",
    rejectAction: isAdvanceSettlement ? "Rechazar rendición" : "Rechazar",
    observeTitle: isAdvanceSettlement ? "Observar rendición" : "Observar solicitud",
    approveTitle: isAdvanceSettlement ? "Aprobar rendición" : "Aprobar solicitud",
    rejectTitle: isAdvanceSettlement ? "Rechazar rendición" : "Rechazar solicitud",
    observeDescription: isAdvanceSettlement
      ? "Indica qué debe corregir el solicitante antes de reenviar la rendición."
      : "Indica qué debe corregir el solicitante antes de reenviar la solicitud.",
    approveDescription: isAdvanceSettlement
      ? "Confirma que la rendición fue revisada y puede cerrar la revisión del anticipo."
      : "Confirma que la solicitud fue revisada y puede continuar el proceso.",
    rejectDescription: isAdvanceSettlement
      ? "El rechazo devuelve el anticipo original a la etapa de rendición. Ingresa un motivo claro."
      : "El rechazo cierra la revisión de esta solicitud. Ingresa un motivo claro.",
    observeSubmit: isAdvanceSettlement ? "Registrar observación de rendición" : "Registrar observación",
    approveSubmit: isAdvanceSettlement ? "Aprobar rendición" : "Aprobar solicitud",
    rejectSubmit: isAdvanceSettlement ? "Rechazar rendición" : "Rechazar solicitud",
  };

  function openApproveDialog(): void {
    if (!request) return;
    setApproveComment("");
    setReferenceRate("");
    setReferenceDate("");
    setReferenceSource("");
    setReferenceSourceDetail("");
    setReferenceReason("");
    setApproveError("");
    setValidatedSpentAmount(request.rexan_spent_amount === null || request.rexan_spent_amount === undefined ? "" : String(request.rexan_spent_amount));
    setReturnProofDocumentId(request.rexan_return_proof_document_id ?? returnProofDocuments[0]?.id ?? "");
    setApproveOpen(true);
  }

  function beginReview(): void {
    reviewInFlight.current = true;
    setReviewBusy(true);
  }

  function endReview(): void {
    reviewInFlight.current = false;
    setReviewBusy(false);
  }

  // The action is already committed on the server, so a failed refresh must not turn it into an error.
  async function refreshAfterReview(): Promise<void> {
    try {
      await refetch({ background: true, force: true });
    } catch {
      // The detail keeps its own refresh-error handling.
    }
  }

  async function handleObserve(): Promise<void> {
    if (!request || reviewInFlight.current) return;
    const comment = observeComment.trim();
    if (!comment) {
      toast.error("Ingresa un comentario para observar la solicitud.");
      return;
    }
    beginReview();
    const completeLease = leaseSession.captureCommittedActionCompletion();
    try {
      await observeRequest(request.id, {
        comment,
        field_reference: fieldReference.trim() || undefined,
      });
      completeLease();
      setReviewOutcome({ requestId: request.id, message: "Solicitud observada. Volvió al solicitante para que la corrija." });
      await refreshAfterReview();
      toast.success("Solicitud observada correctamente");
      setObserveOpen(false);
      setObserveComment("");
      setFieldReference("");
    } catch (reviewError) {
      toast.error(getApiErrorMessage(reviewError));
    } finally {
      endReview();
    }
  }

  function handleRequestReturnProof(): void {
    setFieldReference(RETURN_PROOF_OBSERVATION_FIELD);
    setObserveComment(returnProofObservationComment);
    setApproveOpen(false);
    setObserveOpen(true);
  }

  async function handleApprove(): Promise<void> {
    if (!request || !canReview || approvalInFlight.current || reviewInFlight.current) return;
    setApproveError("");
    const payload: ApproveRequestDto = { comment: approveComment.trim() || undefined };
    if (canUseManualReference) {
      const validationError = validateManualReference(
        referenceRate,
        referenceDate,
        referenceSource,
        referenceSourceDetail,
        referenceReason,
      );
      if (validationError) {
        setApproveError(validationError);
        return;
      }
      payload.reference_fx_rate = referenceRate.trim().replace(",", ".");
      payload.reference_effective_date = referenceDate.trim();
      payload.reference_manual_source =
        referenceSource === "other"
          ? `Otra fuente: ${referenceSourceDetail.trim()}`
          : MANUAL_SOURCE[referenceSource as keyof typeof MANUAL_SOURCE];
      payload.reference_reason = referenceReason.trim();
    }
    if (isAdvanceSettlement) {
      if (hasStructuredGeneratedReport && (effectiveSpentAmount === null || !Number.isFinite(effectiveSpentAmount))) {
        toast.error("El informe generado todavía no tiene un total disponible.");
        return;
      }
      if (!hasStructuredGeneratedReport && (parsedValidatedSpentAmount === null || !Number.isFinite(parsedValidatedSpentAmount) || parsedValidatedSpentAmount < 0)) {
        toast.error("Ingresa el gasto validado de la rendición.");
        return;
      }
      if (!isStructuredGeneratedDevolucion) {
        const returnProofError = validateRexanReturnProofSelection(rexanPreviewOutcome, returnProofDocumentId, requestDocuments.documents);
        if (returnProofError) {
          toast.error(returnProofError);
          return;
        }
      }
      if (!hasStructuredGeneratedReport) {
        payload.validated_spent_amount = parsedValidatedSpentAmount ?? undefined;
      }
      if (rexanPreviewOutcome === REXAN_OUTCOME.DEVOLUCION && !isStructuredGeneratedDevolucion) {
        payload.return_proof_document_id = returnProofDocumentId;
      }
    }
    approvalInFlight.current = true;
    beginReview();
    const completeLease = leaseSession.captureCommittedActionCompletion();
    try {
      await approveRequest(request.id, payload);
      completeLease();
      setReviewOutcome({
        requestId: request.id,
        message: !isAdvanceSettlement
          ? "Solicitud aprobada. Pasó a la Cola de Pagos."
          : rexanPreviewOutcome === REXAN_OUTCOME.EXCESS
            ? "Rendición aprobada. Pasó a la Cola de Pagos."
            : "Rendición aprobada.",
      });
      await refreshAfterReview();
      toast.success(isAdvanceSettlement && rexanPreviewOutcome !== REXAN_OUTCOME.EXCESS ? "Rendición aprobada correctamente" : "Solicitud enviada a gestión de pago");
      setApproveOpen(false);
      setApproveComment("");
      setValidatedSpentAmount("");
      setReturnProofDocumentId("");
      await requestDocuments.refetch({ background: true });
    } catch (reviewError) {
      if (request.fx_policy_version === FX_POLICY_VERSION.MONTHLY_V1 &&
        isMonthlyFxReferenceRequiredError(reviewError)) {
        setApproveError(getMonthlyFxReferenceRequiredMessage(reviewError.body.message, "APPROVAL"));
      } else if (
        reviewError instanceof ApiRequestError &&
        reviewError.status === 400 &&
        reviewError.body.code === "INVALID_MANUAL_REFERENCE"
      ) {
        setApproveError(
          "La tasa, fecha efectiva, fuente o justificación no son válidas. Revisa la referencia manual antes de reintentar.",
        );
      } else {
        const message = getApiErrorMessage(reviewError);
        setApproveError(message);
        toast.error(message);
      }
    } finally {
      approvalInFlight.current = false;
      endReview();
    }
  }

  async function handleReject(): Promise<void> {
    if (!request || reviewInFlight.current) return;
    const reason = rejectReason.trim();
    if (!reason) {
      toast.error("Ingresa el motivo del rechazo.");
      return;
    }
    beginReview();
    const completeLease = leaseSession.captureCommittedActionCompletion();
    try {
      await rejectRequest(request.id, { reason });
      completeLease();
      setReviewOutcome({ requestId: request.id, message: "Solicitud rechazada." });
      await refreshAfterReview();
      toast.success("Solicitud rechazada correctamente");
      setRejectOpen(false);
      setRejectReason("");
    } catch (reviewError) {
      toast.error(getApiErrorMessage(reviewError));
    } finally {
      endReview();
    }
  }

  async function handleStartSettlement(): Promise<void> {
    if (!request) return;
    try {
      const settlement = await startAdvanceSettlement(request.id);
      toast.success("Rendición iniciada correctamente");
      router.push(`${ROUTES.REQUESTS}/${settlement.id}/edit?step=documents` as Parameters<typeof router.push>[0]);
    } catch (settlementError) {
      toast.error(getApiErrorMessage(settlementError));
      await refetch({ background: true });
    }
  }

  // Both cards present the same generated report, so they must agree on its audience.
  const reportPresentationContext = getReportPresentationContext(roleCode, {
    isOwner: request.requester_id === user?.id, context: searchParams.get("context"), mode: searchParams.get("mode"),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{request.request_code ?? request.sequential_number ?? "Solicitud"}</h1>
          <p className="text-muted-foreground">Detalle y estado de la solicitud.</p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={request.status} context={request} surface={REQUEST_STATUS_SURFACE.DETAIL} />
          {!isPersonalContext && <GiofWorkStatus requestId={request.id} work={request.giof_work} currentUserId={user?.id} isManager={canManageAssignments} />}
          {driveFolderUrl && (
            <Button variant="outline" asChild>
              <a href={driveFolderUrl} target="_blank" rel="noopener noreferrer" data-testid="request-detail-drive-folder-link">
                Abrir carpeta Drive
              </a>
            </Button>
          )}
          <Button variant="outline" onClick={() => router.push(ROUTES.REQUESTS)}>Volver</Button>
        </div>
      </div>

      {isRefreshing && (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="status">
          Actualizando solicitud en segundo plano…
        </p>
      )}

      {leaseSession.error && <p className="rounded-md border border-destructive/40 p-3 text-sm text-destructive" role="alert">{leaseSession.error.message} Actualiza esta vista.</p>}
      {reviewOutcome?.requestId === request.id && request.giof_work?.canEdit !== true && <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground" role="status">{reviewOutcome.message}</p>}
      {isGiofOperational && request.giof_work?.canEdit !== true && reviewOutcome?.requestId !== request.id && !leaseSession.isLoading && <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">{awaitsGiofWork ? "Vista de solo lectura. Para procesar un trabajo asignado a ti, ingresa desde la acción “Procesar” de tu bandeja." : "Vista de solo lectura."}</p>}

      {canEditDraft && (
        <Card>
          <CardHeader><CardTitle>Borrador editable</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">Esta solicitud todavía no fue enviada. Ingresa a editar el borrador para adjuntar documentos, revisar la información y enviarla.</p>
            <Button onClick={() => router.push(editHref as Parameters<typeof router.push>[0])}>Continuar edición</Button>
          </CardContent>
        </Card>
      )}

      {openObservations.length > 0 && (
        <Alert className="border-amber-300 bg-amber-50 text-amber-950 dark:bg-amber-950/20">
          <AlertDescription className="space-y-3 text-amber-950 dark:text-amber-100">
            <div>
              <p className="font-medium">Solicitud observada</p>
              <p>Revisa los comentarios del revisor y corrige la información solicitada.</p>
            </div>
            <ul className="list-disc space-y-1 pl-5">
              {openObservations.map((observation) => (
                <li key={observation.id}>{observation.comment}</li>
              ))}
            </ul>
            {canCorrect && (
              <Button onClick={() => router.push(editHref as Parameters<typeof router.push>[0])}>
                Corregir solicitud
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {canReview && (
        <Card>
          <CardHeader><CardTitle>Acciones de revisión</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row">
            <Button variant="outline" onClick={() => setObserveOpen(true)} disabled={reviewBusy}>{reviewCopy.observeAction}</Button>
            <Button onClick={openApproveDialog} disabled={reviewBusy}>{reviewCopy.approveAction}</Button>
            <Button variant="destructive" onClick={() => setRejectOpen(true)} disabled={reviewBusy}>{reviewCopy.rejectAction}</Button>
          </CardContent>
        </Card>
      )}

      {renditionNextStepGuidance && (
        <Card>
          <CardHeader><CardTitle>{renditionNextStepGuidance.title}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted-foreground">Estado de rendición</p>
                <p className="font-medium">{renditionStatusLabel ?? "—"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Fecha límite de rendición</p>
                <p className="font-medium">{formatRequestDate(request.scheduled_rendition_at)}</p>
              </div>
              <p className="text-muted-foreground sm:col-span-2">{renditionNextStepGuidance.description}</p>
            </div>
            {renditionNextStepGuidance.action === RENDITION_NEXT_STEP_ACTION.NAVIGATE && renditionNextStepGuidance.href ? (
              <Button
                variant={advanceSettlementCta?.canStartNew === false ? "outline" : "default"}
                onClick={() => router.push(renditionNextStepGuidance.href as Parameters<typeof router.push>[0])}
              >
                {renditionNextStepGuidance.actionLabel}
              </Button>
            ) : (
              <Button onClick={() => void handleStartSettlement()} disabled={startingSettlement}>
                {startingSettlement ? "Iniciando..." : renditionNextStepGuidance.actionLabel}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {request.rexan_activation?.status === "FAILED" && !showsRenditionOperations && (
        <Alert variant="destructive">
          <AlertDescription>No pudimos preparar tu rendición. Avisa a Finanzas (GIOF) para que la vuelva a intentar.</AlertDescription>
        </Alert>
      )}

      {request.rexan_activation && showsRenditionOperations && (
        <Card data-testid="rexan-activation-state-card">
          <CardHeader><CardTitle>Activación de rendición</CardTitle></CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-4">
            <div><p className="text-xs text-muted-foreground">Estado</p><Badge variant={request.rexan_activation.status === "FAILED" ? "destructive" : "secondary"}>{getPaymentRexanStatusLabel(request.rexan_activation.status, false)}</Badge></div>
            <div><p className="text-xs text-muted-foreground">Intentos</p><p className="font-medium">{request.rexan_activation.attempt_count ?? 0}</p></div>
            <div><p className="text-xs text-muted-foreground">Próximo intento</p><p className="font-medium">{formatRequestDate(request.rexan_activation.next_attempt_at)}</p></div>
            <div>
              <p className="text-xs text-muted-foreground">Rendición</p>
              {request.rexan_activation.settlement_request_id ? (
                <Button size="sm" variant="outline" asChild><a href={`${ROUTES.REQUESTS}/${request.rexan_activation.settlement_request_id}`}>Ver</a></Button>
              ) : <p className="font-medium text-muted-foreground">Aún no disponible</p>}
              {request.rexan_activation.status === "FAILED" && canRetryRexan && (
                <Button
                  className="mt-2"
                  size="sm"
                  variant="outline"
                  disabled={retryingRexan}
                  data-testid="retry-rexan-button"
                  onClick={async () => {
                    try {
      await retryRexanActivation(request.id);
                      await refetch({ background: true, force: true });
                      toast.success("Activación de rendición reprogramada.");
                    } catch (retryError) {
                      toast.error(getApiErrorMessage(retryError));
                    }
                  }}
                >{retryingRexan ? "Reintentando..." : "Reintentar rendición"}</Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {request.payment?.drive_projection_status && showsRenditionOperations && (
        <Card data-testid="drive-payment-projection-state-card">
          <CardHeader><CardTitle>Archivo contable en Drive</CardTitle></CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">Estado</p>
              <DriveProjectionState payment={request.payment} />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Intentos</p>
              <p className="font-medium">
                {request.payment.drive_projection_attempt_count ?? 0}/
                {request.payment.drive_projection_max_attempts ?? 5}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Próximo intento</p>
              <p className="font-medium">
                {formatRequestDate(request.payment.drive_projection_next_attempt_at)}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Resultado</p>
              <p className="font-medium">
                {request.payment.drive_projection_completed_at
                  ? `Completado ${formatRequestDate(request.payment.drive_projection_completed_at)}`
                  : request.payment.drive_projection_error_message ??
                    request.payment.drive_projection_error_code ??
                    "Pendiente"}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <RequestStatusStepper request={request} />

      {(request.relatedRequest || (request.advanceSettlements?.length ?? 0) > 0) && (
        <Card>
          <CardHeader><CardTitle>Solicitudes relacionadas</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {request.relatedRequest && (
              <div className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium">Anticipo original</p>
                  <p className="text-sm text-muted-foreground">{getRequestDisplayCode(request.relatedRequest)} · {formatRequestCurrency(Number(request.relatedRequest.requested_amount), request.relatedRequest.currency)}</p>
                </div>
                <Button variant="outline" onClick={() => router.push(`${ROUTES.REQUESTS}/${request.relatedRequest?.id}` as Parameters<typeof router.push>[0])}>Ver anticipo</Button>
              </div>
            )}
            {request.advanceSettlements?.map((settlement) => (
              <div key={settlement.id} className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium">Rendición vinculada</p>
                  <p className="text-sm text-muted-foreground">{getRequestDisplayCode(settlement)} · {formatRequestCurrency(Number(settlement.requested_amount), settlement.currency)}</p>
                </div>
                <Button variant="outline" onClick={() => router.push(`${ROUTES.REQUESTS}/${settlement.id}` as Parameters<typeof router.push>[0])}>Ver rendición</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {ownPaymentProofItems.length > 0 && (
        <PaymentProofCard items={ownPaymentProofItems} currency={request.currency} />
      )}

      {isAdvanceSettlement && originalAdvanceContext && (
        <Card data-testid="original-advance-payment-context">
          <CardHeader><CardTitle>Anticipo original</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2 text-sm">
              <div>
                <p className="font-medium">{originalAdvanceContext.request_code ?? originalAdvanceContext.sequential_number ?? "Solicitud original"}</p>
                <p className="text-muted-foreground">
                  {formatRequestCurrency(normalizeMoneyAmount(originalAdvanceContext.amount_disbursed ?? originalAdvanceContext.requested_amount) ?? 0, originalAdvanceContext.currency)} · {originalAdvanceContext.concept ?? "Anticipo original"}
                </p>
              </div>
              {originalAdvanceProofDocument && (
                <p className="text-muted-foreground">Constancia de pago original: {originalAdvanceProofDocument.original_filename || originalAdvanceProofDocument.safe_filename || "Constancia de pago"}</p>
              )}
              {!originalAdvanceProofDocument && <p className="text-muted-foreground">Constancia original no disponible.</p>}
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
              <Button variant="outline" onClick={() => router.push(`${ROUTES.REQUESTS}/${originalAdvanceContext.id}` as Parameters<typeof router.push>[0])}>Ver solicitud original</Button>
              {originalAdvanceProofUrl ? (
                <Button variant="outline" asChild>
                  <a href={originalAdvanceProofUrl} target="_blank" rel="noopener noreferrer">Ver constancia original</a>
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">Constancia original no disponible</span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {shouldShowRexanSummary && (
        <Card>
          <CardHeader><CardTitle>Resultado de rendición</CardTitle></CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Badge variant={getRexanOutcomeBadgeTone(storedRexanOutcome)}>{getRexanOutcomeLabel(storedRexanOutcome)}</Badge>
              <p className="mt-2 text-sm text-muted-foreground">{getRexanOutcomeDescription(storedRexanOutcome)}</p>
            </div>
            <div><p className="text-xs text-muted-foreground">Gasto validado</p><p className="font-medium">{formatRequestCurrency(normalizeMoneyAmount(request.rexan_spent_amount) ?? 0, request.currency)}</p></div>
            <div><p className="text-xs text-muted-foreground">Saldo</p><p className="font-medium">{formatRequestCurrency(normalizeMoneyAmount(request.rexan_balance_amount) ?? 0, request.currency)}</p></div>
            {request.rexan_return_proof_document_id && <div className="md:col-span-2"><p className="text-xs text-muted-foreground">Constancia de devolución</p><p className="font-medium">{returnProofDocuments.find((document) => document.id === request.rexan_return_proof_document_id) ? getRequestDocumentDisplayName(returnProofDocuments.find((document) => document.id === request.rexan_return_proof_document_id)!) : request.rexan_return_proof_document_id}</p></div>}
          </CardContent>
        </Card>
      )}

      {isAdvanceSettlement && <StructuredRenditionReportCard request={request} readOnly presentationContext={reportPresentationContext} reportResource={structuredReportState} documentsResource={requestDocuments} receiptsResource={requestReceipts} />}

      <RequestDocumentsCard request={request} readOnly documentsResource={requestDocuments} receiptsResource={requestReceipts} reportResource={isAdvanceSettlement ? structuredReportState : undefined}
        presentationContext={reportPresentationContext} />
      {showExtraManagement && request.status !== "DRAFT" && <RequestExtraDocumentsModal
        key={`${request.id}:${user?.id}:${roleCode}:${searchParams.get("manageExtra")}`}
        initialOpen={searchParams.get("manageExtra") === "1"}
        request={request}
        documents={requestDocuments.documents}
        unavailable={requestDocuments.isLoading || Boolean(requestDocuments.error)}
        refreshing={isRefreshing || requestDocuments.isRefreshing}
        onRefresh={async () => {
          await Promise.all([
            refetch({ background: true }),
            requestDocuments.refetch({ background: true }),
          ]);
        }}
      />}

      <Card>
        <CardHeader><CardTitle>Datos principales</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div><p className="text-xs text-muted-foreground">Tipo</p><p className="font-medium">{REQUEST_TYPE_LABELS[request.request_type]}</p></div>
          <div><p className="text-xs text-muted-foreground">Monto</p><p className="font-medium">{formatRequestCurrency(Number(request.requested_amount), request.currency)}</p></div>
          <div className="md:col-span-2">
            <PaymentValuation
              valuation={request.payment?.valuation ?? request.valuation}
              request={request}
              monthlyReference={request.payment?.monthly_fx_reference}
            />
          </div>
          <div><p className="text-xs text-muted-foreground">Mes</p><p className="font-medium">{getRequestMonthLabel(request.budget_month)}</p></div>
          <div><p className="text-xs text-muted-foreground">Fecha de creación</p><p className="font-medium">{formatRequestDate(request.created_at)}</p></div>
          <div><p className="text-xs text-muted-foreground">Registrado por</p><p className="font-medium">{createdByDisplayName}</p></div>
          <div className="md:col-span-2"><p className="text-xs text-muted-foreground">Línea POA</p><p className="font-medium">{getPlanningLineDisplay(getPlanningLineSummary(request))}</p></div>
          <div className="md:col-span-2"><p className="text-xs text-muted-foreground">Concepto</p><p className="font-medium">{request.concept}</p></div>
        </CardContent>
      </Card>

      {(request.allocations?.length ?? 0) > 0 && (
        <Card>
          <CardHeader><CardTitle>Distribución POA</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {request.allocations?.map((allocation, index) => {
              const line = allocation.planning_line;
              const financiers = line?.financiers ?? line?.funding_sources ?? [];
              return (
                <div key={allocation.id ?? `${allocation.budget_planning_line_id}-${index}`} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="font-medium">Bloque {index + 1}: {getPlanningLineDisplay(line)}</p>
                      <p className="text-xs text-muted-foreground">Unidad: {allocation.org_unit?.name ?? line?.org_unit?.name ?? "—"} · Año fiscal: {allocation.fiscal_year}</p>
                    </div>
                    <p className="font-semibold">{formatRequestCurrency(Number(allocation.amount), request.currency)}</p>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Financiador(es): {financiers.length > 0 ? financiers.map((financier) => financier.name ?? financier.code ?? "—").join(", ") : "Sin financiadores informados"}
                  </p>
                  {allocation.payment_execution && <p className="mt-1 text-xs text-muted-foreground">Ejecutado: {formatRequestCurrency(Number(allocation.payment_execution.amount_executed), request.currency)}</p>}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>A nombre de</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div><p className="text-xs text-muted-foreground">A nombre de</p><p className="font-medium">{registeredPartyDisplay}</p></div>
          <div><p className="text-xs text-muted-foreground">Documento</p><p className="font-medium">{registeredPartyDocument}</p></div>
          <div><p className="text-xs text-muted-foreground">Banco</p><p className="font-medium">{request.bank_name ?? "—"}</p></div>
          <div><p className="text-xs text-muted-foreground">Cuenta</p><p className="font-medium">{request.bank_account ?? "—"}</p></div>
          <div><p className="text-xs text-muted-foreground">CCI</p><p className="font-medium">{request.bank_cci ?? "—"}</p></div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Observaciones</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {allObservations.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin observaciones registradas.</p>
          ) : (
            allObservations.map((observation) => (
              <div key={observation.id} className="rounded-md border p-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm font-medium">
                    {observation.is_resolved ? "Observación resuelta" : "Observación pendiente"}
                  </p>
                  <span className="text-xs text-muted-foreground">{formatRequestDate(observation.created_at)}</span>
                </div>
                <p className="mt-2 text-sm">{observation.comment}</p>
                <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span>Campo: {observation.field_reference ?? "General"}</span>
                  <span>Revisor: {getRequestObserverName(observation.observer)}</span>
                  {observation.resolved_at && <span>Resuelta: {formatRequestDate(observation.resolved_at)}</span>}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Historial de la solicitud</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <RequestStatusHistory items={request.statusHistory ?? []} />
        </CardContent>
      </Card>

      <Dialog open={!isPersonalContext && observeOpen} onOpenChange={setObserveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{reviewCopy.observeTitle}</DialogTitle>
            <DialogDescription>{reviewCopy.observeDescription}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="field-reference">Campo relacionado</label>
              <Input id="field-reference" value={fieldReference} onChange={(event) => setFieldReference(event.target.value)} placeholder="Ej. cuenta bancaria, proveedor, concepto" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="observe-comment">Comentario *</label>
              <Textarea id="observe-comment" value={observeComment} onChange={(event) => setObserveComment(event.target.value)} rows={4} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setObserveOpen(false)} disabled={observing}>Cancelar</Button>
            <Button type="button" onClick={() => void handleObserve()} disabled={observing || reviewBusy}>{observing ? "Registrando..." : reviewBusy ? "Actualizando..." : reviewCopy.observeSubmit}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!isPersonalContext && approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{reviewCopy.approveTitle}</DialogTitle>
            <DialogDescription>{reviewCopy.approveDescription}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {canUseManualReference && (
              <div className="space-y-3 rounded-md border p-3">
                <p className="text-sm text-muted-foreground">
                  Referencia provisional para aprobación; TC final en Cola de Pagos. Ingresa la tasa, fecha, fuente consultada y justificación para registrar una referencia manual auditada. La aprobación sigue sujeta a validación de presupuesto y techo en PEN.
                </p>
                <div className="space-y-2">
                  <label htmlFor="reference-rate" className="text-sm font-medium">
                    Tasa de referencia (soles por 1 dólar) *
                  </label>
                  <Input
                    id="reference-rate"
                    required
                    inputMode="decimal"
                    value={referenceRate}
                    onChange={(event) => setReferenceRate(event.target.value)}
                    placeholder="Si 1 dólar equivale a S/ 3,75, escribe 3,75"
                    aria-describedby="reference-rate-help"
                  />
                  <p id="reference-rate-help" className="text-sm text-muted-foreground">
                    Si 1 dólar equivale a S/ 3,75, escribe 3,75. Es solo un ejemplo; consulta la tasa real.
                  </p>
                </div>
                <div className="space-y-2">
                  <label htmlFor="reference-date" className="text-sm font-medium">
                    Fecha de la tasa *
                  </label>
                  <Input
                    id="reference-date"
                    required
                    type="date"
                    max={maxReferenceDate}
                    value={referenceDate}
                    onChange={(event) => setReferenceDate(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor="reference-source" className="text-sm font-medium">
                    Fuente manual *
                  </label>
                  <select
                    id="reference-source"
                    required
                    className="border-input bg-background h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    value={referenceSource}
                    onChange={(event) => {
                      setReferenceSource(event.target.value);
                      setReferenceSourceDetail("");
                    }}
                    aria-describedby="reference-source-help"
                  >
                    <option value="">Selecciona la fuente consultada</option>
                    {Object.entries(MANUAL_SOURCE).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <p id="reference-source-help" className="text-sm text-muted-foreground">
                    Elige lo que consultaste realmente; la fuente es tu declaración de la consulta, no una verificación del sistema.
                  </p>
                  {referenceSource === "other" && (
                    <div className="space-y-2">
                      <label htmlFor="reference-source-detail" className="text-sm font-medium">
                        Detalle de la fuente *
                      </label>
                      <Input
                        id="reference-source-detail"
                        required
                        value={referenceSourceDetail}
                        onChange={(event) => setReferenceSourceDetail(event.target.value)}
                        placeholder="Nombre del documento o entidad consultada"
                      />
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <label htmlFor="reference-reason" className="text-sm font-medium">
                    Justificación *
                  </label>
                  <Textarea
                    id="reference-reason"
                    required
                    value={referenceReason}
                    onChange={(event) => setReferenceReason(event.target.value)}
                    rows={2}
                    placeholder="Motivo de uso de referencia manual"
                  />
                </div>
              </div>
            )}
            {isAdvanceSettlement && (
              <div className="space-y-4 rounded-md border p-4">
                {hasStructuredGeneratedReport ? (
                  <div className="space-y-3 rounded-md bg-muted p-3 text-sm" aria-live="polite">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Resultado calculado</p>
                      <p className="mt-1 text-muted-foreground">Revisa el resultado del informe generado y confirma la aprobación de la rendición.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <p className="text-xs text-muted-foreground">Total rendido</p>
                        <p className="font-semibold">{formatRequestCurrency(structuredReportTotal ?? 0, request.currency)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Anticipo</p>
                        <p className="font-semibold">{formatRequestCurrency(normalizeMoneyAmount(request.requested_amount) ?? 0, request.currency)}</p>
                        {request.relatedRequest && <p className="text-xs text-muted-foreground">{getRequestDisplayCode(request.relatedRequest)}</p>}
                      </div>
                    </div>
                    {rexanApprovalPreview && (
                      <div className="rounded-md border bg-background p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">Resultado</span>
                          <Badge variant={getRexanOutcomeBadgeTone(rexanApprovalPreview.outcome)}>{getComputedOutcomeLabel(rexanApprovalPreview.outcome)}</Badge>
                        </div>
                        {rexanApprovalPreview.outcome === REXAN_OUTCOME.EXACT ? (
                          <p className="mt-2 text-muted-foreground">El total rendido coincide con el anticipo. No queda diferencia pendiente.</p>
                        ) : (
                          <p className="mt-2 text-muted-foreground">
                            {getComputedOutcomeDifferenceLabel(rexanApprovalPreview.outcome)}: {formatRequestCurrency(rexanApprovalPreview.balanceAmount, request.currency)}.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="rounded-md bg-muted p-3 text-sm">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Monto del anticipo</p>
                      <p className="text-base font-semibold">{formatRequestCurrency(normalizeMoneyAmount(request.requested_amount) ?? 0, request.currency)}</p>
                      <p className="mt-2 text-muted-foreground">
                        Compara el gasto validado con el monto del anticipo. Si es igual, la rendición se aprueba sin saldo; si es menor, se registra devolución; si es mayor, el saldo adicional pasa a Cola de Pagos.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="validated-spent-amount">Gasto validado *</label>
                      <Input id="validated-spent-amount" type="number" min="0" step="0.01" value={validatedSpentAmount} onChange={(event) => setValidatedSpentAmount(event.target.value)} placeholder="0.00" />
                    </div>
                    <div className="rounded-md border p-3 text-sm">
                      <p className="font-medium">Ejemplos rápidos</p>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                        <li>Gasto validado igual al anticipo: rendición exacta, sin saldo pendiente.</li>
                        <li>Gasto validado menor al anticipo: devolución por la diferencia y constancia obligatoria.</li>
                        <li>Gasto validado mayor al anticipo: saldo adicional por pagar en Cola de Pagos.</li>
                      </ul>
                    </div>
                  </>
                )}
                {rexanApprovalPreview && !hasStructuredGeneratedReport && (
                  <div className="rounded-md border bg-muted p-3 text-sm" aria-live="polite">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">Resultado previsto</span>
                      <Badge variant={getRexanOutcomeBadgeTone(rexanApprovalPreview.outcome)}>{getRexanOutcomeLabel(rexanApprovalPreview.outcome)}</Badge>
                    </div>
                    <p className="mt-1 font-medium">{rexanApprovalPreview.message}</p>
                    <p className="mt-1 text-muted-foreground">{getRexanOutcomeDescription(rexanApprovalPreview.outcome)}</p>
                  </div>
                )}
                {isStructuredGeneratedDevolucion && !usesLegacyLineReturns && (
                  <section aria-label="Devolución registrada" className="space-y-3 rounded-md border bg-background p-3 text-sm">
                    <div className="space-y-1">
                      <p className="font-medium">Devolución registrada</p>
                      <p className="text-muted-foreground">El solicitante registra la devolución en el paso 3 «Genera y envía» › «Distribuir devolución», con sus constancias.</p>
                    </div>
                    {approvalRefund.error ? (
                      <div role="alert" className="space-y-2">
                        <p>{approvalRefund.error}</p>
                        <Button type="button" variant="outline" onClick={() => void approvalRefund.refetch()}>Volver a consultar</Button>
                      </div>
                    ) : approvalRefund.loading || !approvalRefundData ? (
                      <p role="status" className="text-muted-foreground">Consultando la devolución registrada…</p>
                    ) : globalRefundApproval && !approvalRefundData.legacy_blocked && (
                      <>
                        <dl className="grid gap-3 sm:grid-cols-3">
                          <div>
                            <dt className="text-xs text-muted-foreground">Debe devolver</dt>
                            <dd className="font-semibold">{formatRequestCurrency(Number(approvalRefundData.required), approvalRefundData.currency)}</dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted-foreground">Devuelto registrado</dt>
                            <dd className="font-semibold">{formatRequestCurrency(Number(approvalRefundData.registered), approvalRefundData.currency)}</dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted-foreground">Falta devolver</dt>
                            <dd className="font-semibold">{formatRequestCurrency(Number(approvalRefundData.pending), approvalRefundData.currency)}</dd>
                          </div>
                        </dl>
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">Constancias</p>
                          {globalRefundApproval.proofIds.length === 0 ? <p>Sin constancias registradas.</p> : (
                            <ul className="space-y-1">
                              {globalRefundApproval.proofIds.map((documentId) => {
                                const document = requestDocuments.documents.find((item) => item.id === documentId);
                                const name = document ? getRequestDocumentDisplayName(document) : "Constancia registrada";
                                const proofUrl = getSafeDocumentUrl(document?.drive_web_url);
                                return (
                                  <li key={documentId}>
                                    {proofUrl ? <a className="text-primary underline-offset-4 hover:underline focus-visible:underline" href={proofUrl} target="_blank" rel="noreferrer">{name}</a> : <span>{name}</span>}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                        <Badge variant={globalRefundApproval.ready ? "default" : "destructive"}>{globalRefundApproval.ready ? "completa" : "pendiente"}</Badge>
                        {globalRefundApproval.gap && (
                          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                            <p>{getRefundApprovalGapMessage(globalRefundApproval.gap, approvalRefundData.pending, approvalRefundData.currency)} Observa la rendición para que el solicitante adjunte la constancia en el paso 2 «Registra comprobantes», registre la devolución en el paso 3 «Genera y envía» › «Distribuir devolución», vuelva a generar el informe y lo envíe.</p>
                            <Button type="button" className="mt-3" variant="outline" onClick={handleRequestReturnProof}>
                              Solicitar corrección de devolución
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </section>
                )}
                {isStructuredGeneratedDevolucion && usesLegacyLineReturns && (
                  <div className="space-y-3 rounded-md border bg-background p-3 text-sm">
                    <div className="space-y-1">
                      <p className="font-medium">Constancias de devolución por línea POA</p>
                      <p className="text-muted-foreground">Revisa que cada línea con saldo a devolver tenga monto registrado y constancia propia. No se selecciona una constancia global para este informe generado.</p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-sm">
                        <thead className="text-xs uppercase text-muted-foreground">
                          <tr>
                            <th className="py-2 pr-3 font-medium">Línea POA</th>
                            <th className="py-2 pr-3 font-medium">Debe devolver</th>
                            <th className="py-2 pr-3 font-medium">Devuelto registrado</th>
                            <th className="py-2 pr-3 font-medium">Constancia</th>
                            <th className="py-2 font-medium">Estado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {structuredReturnRows.length === 0 ? (
                            <tr>
                              <td className="py-3 text-muted-foreground" colSpan={5}>No se encontraron líneas de devolución en el informe generado. Observa la rendición para que el solicitante regenere el informe actualizado.</td>
                            </tr>
                          ) : structuredReturnRows.map((row) => {
                            const proofUrl = getSafeDocumentUrl(row.proof?.drive_web_url);
                            return (
                              <tr key={row.allocationId}>
                                <td className="py-2 pr-3 font-medium">{row.label}</td>
                                <td className="py-2 pr-3">{formatRequestCurrency(row.expectedAmount, request.currency)}</td>
                                <td className="py-2 pr-3">{row.registeredAmount === null ? "Pendiente" : formatRequestCurrency(row.registeredAmount, request.currency)}</td>
                                <td className="py-2 pr-3">
                                  {row.proofName ? (
                                    proofUrl ? <a className="text-primary underline-offset-4 hover:underline focus-visible:underline" href={proofUrl} target="_blank" rel="noreferrer">{row.proofName}</a> : <span>{row.proofName}</span>
                                  ) : "Pendiente"}
                                </td>
                                <td className="py-2"><Badge variant={row.isComplete ? "default" : "destructive"}>{row.isComplete ? "válida" : "pendiente"}</Badge></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {isStructuredReturnIncomplete && (
                      <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                        <p>{structuredReturnRows.length === 0 ? "No hay detalle de líneas para validar la devolución."
                          : incompleteStructuredReturnRows.length === 0 ? "Las devoluciones registradas no suman el saldo a devolver."
                          : `Hay ${incompleteStructuredReturnRows.length === 1 ? "una línea pendiente" : `${incompleteStructuredReturnRows.length} líneas pendientes`}.`} Observa la rendición para que el solicitante corrija la devolución en el paso 3 «Genera y envía» › «Distribuir devolución», vuelva a generar el informe y lo envíe.</p>
                        <Button type="button" className="mt-3" variant="outline" onClick={handleRequestReturnProof}>
                          Solicitar corrección de devolución
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {rexanPreviewOutcome === REXAN_OUTCOME.DEVOLUCION && !isStructuredGeneratedDevolucion && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="return-proof-document">Constancia de devolución *</label>
                    <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                      Obligatorio para devolución: selecciona una constancia de devolución por {rexanApprovalPreview ? formatRequestCurrency(rexanApprovalPreview.balanceAmount, request.currency) : "la diferencia"} antes de aprobar.
                    </p>
                    {returnProofDocuments.length > 0 ? (
                      <Select value={returnProofDocumentId} onValueChange={setReturnProofDocumentId}>
                        <SelectTrigger id="return-proof-document"><SelectValue placeholder="Selecciona constancia" /></SelectTrigger>
                        <SelectContent>
                          {returnProofDocuments.map((document) => (
                            <SelectItem key={document.id} value={document.id}>{getRequestDocumentDisplayName(document)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                        <p>Para aprobar una devolución, pide al solicitante que adjunte la constancia en el paso 2 «Registra comprobantes» y registre la devolución en el paso 3 «Genera y envía» › «Distribuir devolución». Después debe volver a generar el informe y enviarlo.</p>
                        <Button type="button" variant="outline" onClick={handleRequestReturnProof}>
                          Solicitar constancia
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            <Textarea value={approveComment} onChange={(event) => setApproveComment(event.target.value)} rows={3} placeholder="Comentario opcional" />
            {approveError && (
              <p role="alert" className="text-sm text-destructive">
                {approveError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setApproveOpen(false)} disabled={approving}>Cancelar</Button>
            <Button type="button" onClick={() => void handleApprove()} disabled={approving || reviewBusy || isRexanReturnProofMissing || isStructuredReturnIncomplete}>{approving ? "Aprobando..." : reviewBusy ? "Actualizando..." : reviewCopy.approveSubmit}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!isPersonalContext && rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{reviewCopy.rejectTitle}</DialogTitle>
            <DialogDescription>{reviewCopy.rejectDescription}</DialogDescription>
          </DialogHeader>
          <Textarea value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} rows={4} placeholder="Motivo del rechazo *" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRejectOpen(false)} disabled={rejecting}>Cancelar</Button>
            <Button type="button" variant="destructive" onClick={() => void handleReject()} disabled={rejecting || reviewBusy}>{rejecting ? "Rechazando..." : reviewBusy ? "Actualizando..." : reviewCopy.rejectSubmit}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
