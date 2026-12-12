import { api, ApiRequestError, type ApiDownloadResult } from "@/lib/api-client";
import { SESSION_ERROR_CODE } from "@/lib/auth/session-end";
import { parseWorkbookPreview, parseBusinessWorkbookPreview, type WorkbookPreviewDto, type BusinessWorkbookPreviewDto } from "@/types/workbook-preview";
import type { ReviewActionResponse, ReviewActionReceipt } from "@/types/requests";
import {
  resolveSupplierIdentity,
  type SupplierIdentitySource,
} from "@/lib/request-supplier-policy";
import { USD_CONTRACT_NOTICE } from "@/lib/request-supplier-policy";
import {
  evaluateNonSupplierRequestEvidence,
  getPlannedCategoryPlacement,
  type RequestEvidenceContext,
  type EvidenceReceipt,
} from "@/lib/request-document-policy";
import {
  formatBusinessDate,
  formatBusinessDateTime,
  getDateOnlyUtcTime,
} from "@/lib/business-timezone";
import { ROLE_CODE, ROUTES } from "@/lib/constants";
import { isGiofOperationalRole, isOwnerOnlyRequestRole } from "@/lib/role-capabilities";
import { getSafeDocumentUrl } from "@/lib/safe-url";
import { getSafeOtherDocumentDisplayFilename } from "@/lib/other-document-display-name";
import {
  formatRexanActivationStatus,
  getPaymentCompletenessLabels,
} from "@/lib/integration-status-vocabulary";
import {
  REQUEST_RENDITION_SELECTOR_STATUSES,
  REQUEST_STATUS_SURFACE,
  formatRenditionQueueStatus,
  formatRequestStatus,
  type RequestStatusSurface,
} from "@/lib/request-status-vocabulary";
import type { Route } from "next";
import {
  ACCOUNT_TYPE,
  BANK_CODE,
  BANK_NAME_BY_CODE,
  BENEFICIARY_DOCUMENT_TYPE,
  REQUEST_STATUS,
  REQUEST_PAYMENT_STATUS,
  type RejectBankPaymentResponse,
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_SCOPE_TYPE,
  REQUEST_DOCUMENT_STORAGE_PROVIDER,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_DOCUMENT_UPLOAD_QUEUE_ERROR_KIND,
  REQUEST_DOCUMENT_UPLOAD_QUEUE_STATUS,
  SUPPLIER_DOCUMENT_ACTIVITY_STATE,
  SUPPLIER_DOCUMENT_ALLOWED_CATEGORIES,
  SUPPLIER_DOCUMENT_ELIGIBILITY_STATE,
  SUPPLIER_DOCUMENT_PROJECTION_REASON,
  SUPPLIER_DOCUMENT_PROJECTION_STATE,
  RENDITION_NEXT_STEP_ACTION,
  RENDITION_DEADLINE_STATE,
  REQUEST_TYPE,
  REXAN_OUTCOME,
  ADVANCE_SETTLEMENT_CTA_STATE,
  RENDITION_BUCKET,
  RENDITION_STATUS,
  RENDITION_SORT_DIRECTION,
  RENDITION_SORT_FIELD,
  type RenditionBucket,
  type AdvanceSettlementCta,
  type PaymentRequest,
  type RequestDetail,
  type RequestEditor,
  type RequestDetailPayment,
  type RequestDetailProofDocument,
  type RenditionInboxCounts,
  type RenditionInboxRow,
  type RenditionSortDirection,
  type RenditionSortField,
  type RenditionStatus,
  type RenditionDeadlineState,
  type RequestDocument,
  type SupplierDocumentEvidenceProjection,
  type SupplierProjectedDocument,
  type RequestDocumentCategory,
  type RequestAllocation,
  type RequestAllocationFundingSource,
  type RequestPayment,
  type RequestPaymentProof,
  type RequestStatusHistoryItem,
  type AccountType,
  type BankCode,
  type BeneficiaryDocumentType,
  type RequestBudgetPreview,
  type RequestAllocationsBudgetPreview,
  type RequiredDocumentChecklist,
  type RequiredDocumentChecklistItem,
  type BulkPaymentItemResult,
  type BulkPaymentRexanResult,
  type RequestDocumentUploadQueueItem,
  type RequestStatus,
  type RequestType,
  type RequestCurrency,
  type RexanOutcome,
  type RenditionNextStepGuidance,
  type RejectApprovedPaymentDto,
  type RejectApprovedPaymentLease,
  type RejectApprovedPaymentResponse,
  type PaymentRejectionProjection,
  type ExtraRequestDocumentMutationContext,
  type UploadExtraRequestDocumentInput,
  type RequestDocumentUploadResponse,
} from "@/types/requests";

export {
  REQUEST_REVIEW_QUERY_KEY,
  normalizeRequestReviewFilters,
  parseRequestReviewUrl,
  serializeRequestReviewUrl,
  updateRequestReviewUrl,
  type RequestReviewQueryKey,
  type RequestReviewUrlParseResult,
} from "@/lib/queue-filters/review";

export const ACTIVE_REVIEW_STATUSES = [
  REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.IN_VALIDATION,
  REQUEST_STATUS.OBSERVED,
] as const;

export const PAYMENT_QUEUE_STATUS = {
  PENDING: REQUEST_STATUS.APPROVED,
  PAID: REQUEST_STATUS.PAID,
  REJECTED: REQUEST_STATUS.REJECTED,
} as const;

export const PAYMENT_REJECTION_REASON_MAX_LENGTH = 1000;

export async function getRequestDocumentWorkbookPreview(
  requestId: string, documentId: string, signal: AbortSignal,
): Promise<WorkbookPreviewDto> {
  const value = await api.get<unknown>(
    `/requests/${encodeURIComponent(requestId)}/documents/${encodeURIComponent(documentId)}/preview?format=workbook`,
    { signal, cache: "no-store" },
  );
  signal.throwIfAborted();
  return parseWorkbookPreview(value, documentId);
}

export async function getRequestDocumentBusinessWorkbookPreview(
  requestId: string, documentId: string, signal: AbortSignal,
): Promise<BusinessWorkbookPreviewDto> {
  const value = await api.get<unknown>(
    `/requests/${encodeURIComponent(requestId)}/documents/${encodeURIComponent(documentId)}/preview?format=business-workbook`,
    { signal, cache: "no-store" },
  );
  signal.throwIfAborted();
  try { return parseBusinessWorkbookPreview(value, documentId); }
  catch { throw new ApiRequestError(415, { statusCode: 415, message: "Se requiere actualizar el visor del informe.", error: "Unsupported", timestamp: "", path: "" }); }
}

export function downloadRequestBusinessWorkbook(requestId: string, documentId: string, sourceRevision: string, signal: AbortSignal): Promise<ApiDownloadResult> {
  return api.workbookBlob(`/requests/${encodeURIComponent(requestId)}/documents/${encodeURIComponent(documentId)}/preview?format=business-workbook-download`, sourceRevision, { signal });
}

export function getRequestDocumentPreviewBlob(
  requestId: string,
  documentId: string,
  signal: AbortSignal,
): Promise<ApiDownloadResult> {
  return api.documentBlob(
    `/requests/${encodeURIComponent(requestId)}/documents/${encodeURIComponent(documentId)}/preview`,
    { signal },
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

const SUPPLIER_EVIDENCE_CONTRACT_ERROR =
  "La respuesta de evidencia de documentos no es válida.";

function hasValue<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return typeof value === "string" && values.includes(value as T);
}

function parseSupplierProjectedDocument(
  value: unknown,
): SupplierProjectedDocument {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !hasValue(
      Object.values(REQUEST_DOCUMENT_CATEGORY),
      value.stored_category,
    ) ||
    !hasValue(
      Object.values(REQUEST_DOCUMENT_CATEGORY),
      value.effective_category,
    ) ||
    !hasValue(
      Object.values(SUPPLIER_DOCUMENT_ACTIVITY_STATE),
      value.activity_state,
    ) ||
    !hasValue(
      Object.values(SUPPLIER_DOCUMENT_ELIGIBILITY_STATE),
      value.eligibility_state,
    ) ||
    typeof value.eligible !== "boolean" ||
    (value.reason_code !== null &&
      !hasValue(
        Object.values(SUPPLIER_DOCUMENT_PROJECTION_REASON),
        value.reason_code,
      ))
  ) {
    throw new Error(SUPPLIER_EVIDENCE_CONTRACT_ERROR);
  }

  return {
    id: value.id,
    stored_category: value.stored_category,
    effective_category: value.effective_category,
    activity_state: value.activity_state,
    eligibility_state: value.eligibility_state,
    eligible: value.eligible,
    reason_code: value.reason_code,
  };
}

export function parseSupplierDocumentEvidence(
  value: unknown,
): SupplierDocumentEvidenceProjection {
  if (
    !isRecord(value) ||
    !hasValue(Object.values(SUPPLIER_DOCUMENT_PROJECTION_STATE), value.state) ||
    typeof value.eligible !== "boolean" ||
    typeof value.primary_satisfied !== "boolean" ||
    (value.reason_code !== null &&
      !hasValue(
        Object.values(SUPPLIER_DOCUMENT_PROJECTION_REASON),
        value.reason_code,
      )) ||
    !Array.isArray(value.allowed_categories) ||
    !value.allowed_categories.every((category) =>
      hasValue(SUPPLIER_DOCUMENT_ALLOWED_CATEGORIES, category),
    ) ||
    !Array.isArray(value.documents)
  ) {
    throw new Error(SUPPLIER_EVIDENCE_CONTRACT_ERROR);
  }

  return {
    state: value.state,
    eligible: value.eligible,
    primary_satisfied: value.primary_satisfied,
    reason_code: value.reason_code,
    allowed_categories: value.allowed_categories,
    documents: value.documents.map(parseSupplierProjectedDocument),
  };
}

export function parsePaymentRejectionProjection(
  value: unknown,
): PaymentRejectionProjection | null {
  if (!isRecord(value)) return null;
  if (value.reason !== null && typeof value.reason !== "string") return null;
  if (typeof value.rejected_at !== "string" || !value.rejected_at.trim()) {
    return null;
  }

  let actor: PaymentRejectionProjection["actor"] = null;
  if (value.actor !== null) {
    if (!isRecord(value.actor) || typeof value.actor.id !== "string")
      return null;
    if (
      value.actor.first_name !== null &&
      typeof value.actor.first_name !== "string"
    )
      return null;
    if (
      value.actor.last_name !== null &&
      typeof value.actor.last_name !== "string"
    )
      return null;
    actor = {
      id: value.actor.id,
      first_name: value.actor.first_name,
      last_name: value.actor.last_name,
    };
  }

  return {
    reason: value.reason,
    rejected_at: value.rejected_at,
    actor,
  };
}

export async function rejectApprovedPayment<T extends ReviewActionResponse = "full">(
  requestId: string, input: RejectApprovedPaymentDto, lease: RejectApprovedPaymentLease, response?: T,
): Promise<T extends "receipt" ? ReviewActionReceipt : RejectApprovedPaymentResponse>;
export async function rejectApprovedPayment(
  requestId: string,
  input: RejectApprovedPaymentDto,
  lease: RejectApprovedPaymentLease,
  response?: ReviewActionResponse,
): Promise<RejectApprovedPaymentResponse | ReviewActionReceipt> {
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error("Ingresa el motivo del rechazo del pago.");
  }
  if (reason.length > PAYMENT_REJECTION_REASON_MAX_LENGTH) {
    throw new Error(
      `El motivo no puede superar ${PAYMENT_REJECTION_REASON_MAX_LENGTH} caracteres.`,
    );
  }

  return api.post<RejectApprovedPaymentResponse | ReviewActionReceipt>(
    `/requests/${requestId}/reject-payment${response ? `?response=${response}` : ""}`,
    { reason },
    {
      headers: {
        "x-giof-assignment-version": String(lease.assignmentVersion),
        "x-giof-lease-token": lease.token,
      },
    },
  );
}

export function canRejectBankPayment(
  request: PaymentRequest,
  roleCode?: string | null,
): boolean {
  const payment = request.payment;
  return (roleCode === ROLE_CODE.GIOF_MANAGER || roleCode === ROLE_CODE.GIOF_GESTOR) &&
    request.status === REQUEST_STATUS.PAID &&
    payment?.status === REQUEST_PAYMENT_STATUS.REGISTERED &&
    Boolean(payment.id) && payment.payment_request_id === request.id &&
    (request.request_type !== REQUEST_TYPE.ADVANCE_SETTLEMENT || isRexanExcessRequest(request)) &&
    !(request.request_type === REQUEST_TYPE.ADVANCE && request.advanceSettlements?.some(
      (child) => [REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID, REQUEST_STATUS.CLOSED].some(
        (status) => status === child.status),
    )) &&
    Number.isFinite(Number(payment.amount_paid)) && Number(payment.amount_paid) > 0;
}

export function getBankPaymentRejectionErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 401) return "Tu sesión expiró.";
    if (error.status === 403) return "No tienes autorización vigente para rechazar este pago.";
    if (error.body.code === "BANK_REJECTION_ADVANCE_ADMINISTRATIVE_REVIEW_REQUIRED") {
      return "El anticipo fue utilizado por una rendición finalizada y requiere revisión administrativa.";
    }
    if (error.body.code === "GIOF_LEASE_FOREIGN") return "Otro operador tiene una sesión activa sobre esta solicitud.";
    if (error.status === 409) return "El estado o la asignación del pago cambió.";
  }
  return "No se pudo confirmar el resultado del rechazo bancario.";
}

export async function rejectBankPayment(
  requestId: string,
  input: RejectApprovedPaymentDto,
  assignmentVersion?: string,
  signal?: AbortSignal,
): Promise<RejectBankPaymentResponse> {
  signal?.throwIfAborted();
  const reason = input.reason.trim();
  if (!reason || reason.length > PAYMENT_REJECTION_REASON_MAX_LENGTH) {
    throw new Error("Ingresa un motivo de 1 a 1000 caracteres.");
  }
  const result = await api.post<RejectBankPaymentResponse>(
    `/requests/${requestId}/reject-bank-payment`,
    { reason },
    { ...(signal ? { signal } : {}), retryUnauthorized: false, headers: assignmentVersion && /^\d+$/.test(assignmentVersion)
      ? { "x-giof-assignment-version": assignmentVersion } : {} },
  );
  if (!result || result.request_id !== requestId || !result.payment_id ||
    result.status !== REQUEST_PAYMENT_STATUS.BANK_REJECTED) {
    throw new Error("Respuesta de rechazo no válida. Actualiza para verificar el resultado.");
  }
  return result;
}

function getExtraDocumentMutationOptions(
  context: ExtraRequestDocumentMutationContext | undefined,
): RequestInit {
  context?.signal?.throwIfAborted();
  if (!context) {
    throw new Error("El contexto de autorización del documento extra no es válido.");
  }
  return {
    signal: context?.signal,
  };
}

export async function uploadExtraRequestDocument(
  requestId: string,
  input: UploadExtraRequestDocumentInput,
  context: ExtraRequestDocumentMutationContext | undefined,
): Promise<RequestDocumentUploadResponse> {
  const options = getExtraDocumentMutationOptions(context);
  if (
    typeof input.idempotency_key !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.idempotency_key)
  ) {
    throw new Error("La identidad de carga del documento extra no es válida.");
  }
  const formData = new FormData();
  formData.append("file", input.file);
  formData.append("document_category", input.document_category);
  if (
    input.document_category === REQUEST_DOCUMENT_CATEGORY.OTHER &&
    input.display_name
  ) {
    formData.append("display_name", input.display_name);
  }
  if (input.metadata_json) {
    const metadata = { ...input.metadata_json };
    delete metadata.document_purpose;
    delete metadata.giof_extra_document_v1;
    delete metadata.document_upload_provenance_v1;
    formData.append("metadata_json", JSON.stringify(metadata));
  }
  const headers = new Headers(options.headers);
  headers.set("Idempotency-Key", input.idempotency_key);
  return api.postForm<RequestDocumentUploadResponse>(
    `/requests/${requestId}/documents/extra`,
    formData,
    { ...options, headers },
  );
}

// Preparado para la futura confirmación; no habilita acciones visibles de borrado.
export async function deleteExtraRequestDocument(
  requestId: string,
  documentId: string,
  context: ExtraRequestDocumentMutationContext | undefined,
): Promise<void> {
  return api.delete<void>(
    `/requests/${requestId}/documents/extra/${documentId}`,
    getExtraDocumentMutationOptions(context),
  );
}

export const REQUEST_STEPPER_STATE = {
  COMPLETED: "completed",
  CURRENT: "current",
  PENDING: "pending",
} as const;

export type RequestStepperState =
  (typeof REQUEST_STEPPER_STATE)[keyof typeof REQUEST_STEPPER_STATE];

export const REXAN_OUTCOME_BADGE_TONE = {
  DEFAULT: "default",
  SECONDARY: "secondary",
  DESTRUCTIVE: "destructive",
  OUTLINE: "outline",
} as const;

export type RexanOutcomeBadgeTone =
  (typeof REXAN_OUTCOME_BADGE_TONE)[keyof typeof REXAN_OUTCOME_BADGE_TONE];

export const REQUEST_EDIT_STEP = {
  DATA: "data",
  DOCUMENTS: "documents",
  REVIEW: "review",
} as const;

export const REQUEST_STATE_CONFLICT_CODE = "REQUEST_STATE_CONFLICT";

export function isRequestStateConflict(
  error: unknown,
): error is ApiRequestError {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.body.code === REQUEST_STATE_CONFLICT_CODE
  );
}

export type RequestEditStep =
  (typeof REQUEST_EDIT_STEP)[keyof typeof REQUEST_EDIT_STEP];

export interface RequestEditStepperItem {
  step: RequestEditStep;
  label: string;
  state: RequestStepperState;
}

export interface RequestEditStepperOptions {
  isDataComplete?: boolean;
  isDocumentsComplete?: boolean;
  requestType?: RequestType | null;
}

export type RequestSubmitData = Pick<
  PaymentRequest,
  | "request_type"
  | "budget_planning_line_id"
  | "concept"
  | "beneficiary_name"
  | "beneficiary_document_type"
  | "beneficiary_document_number"
  | "bank_code"
  | "bank_name"
  | "account_type"
  | "bank_account"
  | "bank_cci"
> & { requested_amount: string | number };

export interface RequestAllocationSubmitData {
  budget_planning_line_id: string;
  amount: string | number;
}

export type RequestSubmitDataWithAllocations = RequestSubmitData &
  SupplierIdentitySource & {
    currency?: string | null;
    allocations?: RequestAllocationSubmitData[];
  };

export interface RequestStatusStepperItem {
  status: RequestStatus;
  label: string;
  state: RequestStepperState;
  date: string | null;
  isBranch: boolean;
  isResubmission?: boolean;
}

export interface RequestStatusStepperDates {
  created_at?: string | null;
  submitted_at?: string | null;
  observed_at?: string | null;
  approved_at?: string | null;
  rejected_at?: string | null;
  paid_at?: string | null;
  closed_at?: string | null;
  voided_at?: string | null;
}

export type RequestStatusLabelContext = Pick<
  PaymentRequest,
  "request_type" | "rexan_outcome"
>;

export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  [REQUEST_TYPE.ADVANCE]: "Anticipo",
  [REQUEST_TYPE.REIMBURSEMENT]: "Reembolso",
  [REQUEST_TYPE.SUPPLIER_PAYMENT]: "Pago a Proveedor",
  [REQUEST_TYPE.ADVANCE_SETTLEMENT]: "Rendición de anticipo",
};

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  [REQUEST_STATUS.DRAFT]: formatRequestStatus(REQUEST_STATUS.DRAFT, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.SUBMITTED]: formatRequestStatus(REQUEST_STATUS.SUBMITTED, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.OBSERVED]: formatRequestStatus(REQUEST_STATUS.OBSERVED, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.IN_VALIDATION]: formatRequestStatus(
    REQUEST_STATUS.IN_VALIDATION,
    { surface: REQUEST_STATUS_SURFACE.DETAIL },
  ),
  [REQUEST_STATUS.APPROVED]: formatRequestStatus(REQUEST_STATUS.APPROVED, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.REJECTED]: formatRequestStatus(REQUEST_STATUS.REJECTED, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.PAID]: formatRequestStatus(REQUEST_STATUS.PAID, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.CLOSED]: formatRequestStatus(REQUEST_STATUS.CLOSED, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
  [REQUEST_STATUS.VOIDED]: formatRequestStatus(REQUEST_STATUS.VOIDED, {
    surface: REQUEST_STATUS_SURFACE.DETAIL,
  }),
};

export const REXAN_OUTCOME_LABELS: Record<RexanOutcome, string> = {
  [REXAN_OUTCOME.EXACT]: "Rendición exacta",
  [REXAN_OUTCOME.DEVOLUCION]: "Devolución registrada",
  [REXAN_OUTCOME.EXCESS]: "Saldo a pagar",
};

export const REXAN_OUTCOME_DESCRIPTIONS: Record<RexanOutcome, string> = {
  [REXAN_OUTCOME.EXACT]: "El gasto validado coincide con el anticipo recibido.",
  [REXAN_OUTCOME.DEVOLUCION]:
    "El gasto validado es menor al anticipo y requiere constancia de devolución.",
  [REXAN_OUTCOME.EXCESS]:
    "El gasto validado supera el anticipo y genera un saldo para pago.",
};

export const RENDITION_STATUS_LABELS: Record<RenditionStatus, string> = {
  [RENDITION_STATUS.PENDING]: formatRenditionQueueStatus(
    RENDITION_STATUS.PENDING,
  ),
  [RENDITION_STATUS.OVERDUE]: formatRenditionQueueStatus(
    RENDITION_STATUS.OVERDUE,
  ),
  [RENDITION_STATUS.IN_REVIEW]: formatRenditionQueueStatus(
    RENDITION_STATUS.IN_REVIEW,
  ),
  [RENDITION_STATUS.OBSERVED]: formatRenditionQueueStatus(
    RENDITION_STATUS.OBSERVED,
  ),
  [RENDITION_STATUS.SETTLED]: formatRenditionQueueStatus(
    RENDITION_STATUS.SETTLED,
  ),
};

export const RENDITION_STATUS_FILTER_OPTIONS =
  REQUEST_RENDITION_SELECTOR_STATUSES.map((value) => ({
    value,
    label: RENDITION_STATUS_LABELS[value],
  }));

export const RENDITION_SORT_OPTIONS = [
  { value: RENDITION_SORT_FIELD.LAST_ACTIVITY, label: "Última modificación" },
  { value: RENDITION_SORT_FIELD.DUE_DATE, label: "Fecha límite" },
  { value: RENDITION_SORT_FIELD.PAID_AT, label: "Fecha de pago" },
] as const;

export const RENDITION_DIRECTION_OPTIONS = [
  { value: RENDITION_SORT_DIRECTION.ASC, label: "Próximas primero" },
  { value: RENDITION_SORT_DIRECTION.DESC, label: "Más recientes primero" },
] as const;

export interface RenditionSummaryCard {
  key:
    "pending" | "due-soon" | "overdue" | "in-review" | "observed" | "settled";
  label: string;
  description: string;
  status?: RenditionStatus;
  bucket?: RenditionBucket;
}

export const RENDITION_SUMMARY_CARDS: RenditionSummaryCard[] = [
  {
    key: "pending",
    label: "Pendientes de rendición",
    description: "Anticipos pagados aún sin rendición.",
    status: RENDITION_STATUS.PENDING,
  },
  {
    key: "due-soon",
    label: "Próximas a vencer",
    description: "Vencen en los próximos 15 días.",
    bucket: RENDITION_BUCKET.DUE_SOON,
  },
  {
    key: "overdue",
    label: "Vencidas",
    description: "Anticipos que superaron la fecha límite.",
    status: RENDITION_STATUS.OVERDUE,
  },
  {
    key: "in-review",
    label: "En revisión",
    description: "Rendiciones enviadas para validación.",
    status: RENDITION_STATUS.IN_REVIEW,
  },
  {
    key: "observed",
    label: "Observadas",
    description: "Rendiciones devueltas con comentarios.",
    status: RENDITION_STATUS.OBSERVED,
  },
  {
    key: "settled",
    label: "Rendidas",
    description: "Anticipos cerrados con rendición completa.",
    status: RENDITION_STATUS.SETTLED,
  },
];

export function getRequestStatusLabel(
  status: RequestStatus,
  context?: RequestStatusLabelContext | null,
): string {
  const surface =
    context?.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
      ? REQUEST_STATUS_SURFACE.RENDITION_LIFECYCLE
      : REQUEST_STATUS_SURFACE.DETAIL;
  return formatRequestStatus(status, {
    surface,
    requestType: context?.request_type,
    rexanOutcome: context?.rexan_outcome,
  });
}

function getRequestStepperLabel(
  status: RequestStatus,
  context?: RequestStatusLabelContext | null,
  surface?: RequestStatusSurface,
): string {
  if (!surface) return getRequestStatusLabel(status, context);
  return formatRequestStatus(status, {
    surface,
    requestType: context?.request_type,
    rexanOutcome: context?.rexan_outcome,
  });
}

const REQUEST_APPROVAL_PATH = [
  REQUEST_STATUS.DRAFT,
  REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.APPROVED,
  REQUEST_STATUS.PAID,
] as const;

const REQUEST_BRANCH_STATUS = {
  OBSERVED: REQUEST_STATUS.OBSERVED,
  REJECTED: REQUEST_STATUS.REJECTED,
  VOIDED: REQUEST_STATUS.VOIDED,
} as const;

export const REQUEST_TYPE_OPTIONS = [
  {
    value: REQUEST_TYPE.ADVANCE,
    label: REQUEST_TYPE_LABELS[REQUEST_TYPE.ADVANCE],
  },
  {
    value: REQUEST_TYPE.SUPPLIER_PAYMENT,
    label: REQUEST_TYPE_LABELS[REQUEST_TYPE.SUPPLIER_PAYMENT],
  },
  {
    value: REQUEST_TYPE.REIMBURSEMENT,
    label: REQUEST_TYPE_LABELS[REQUEST_TYPE.REIMBURSEMENT],
  },
] as const;

export const REQUEST_STATUS_FILTER_OPTIONS = [
  {
    value: REQUEST_STATUS.DRAFT,
    label: formatRequestStatus(REQUEST_STATUS.DRAFT, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
  {
    value: REQUEST_STATUS.SUBMITTED,
    label: formatRequestStatus(REQUEST_STATUS.SUBMITTED, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
  {
    value: REQUEST_STATUS.OBSERVED,
    label: formatRequestStatus(REQUEST_STATUS.OBSERVED, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
  {
    value: REQUEST_STATUS.IN_VALIDATION,
    label: formatRequestStatus(REQUEST_STATUS.IN_VALIDATION, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
  {
    value: REQUEST_STATUS.APPROVED,
    label: formatRequestStatus(REQUEST_STATUS.APPROVED, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
  {
    value: REQUEST_STATUS.PAID,
    label: formatRequestStatus(REQUEST_STATUS.PAID, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
  {
    value: REQUEST_STATUS.REJECTED,
    label: formatRequestStatus(REQUEST_STATUS.REJECTED, {
      surface: REQUEST_STATUS_SURFACE.DETAIL,
    }),
  },
] as const;

export const REQUEST_STATUS_SUMMARY_CARDS = [
  { value: REQUEST_STATUS.DRAFT, label: "Borrador" },
  {
    value: REQUEST_STATUS.SUBMITTED,
    label: formatRequestStatus(REQUEST_STATUS.SUBMITTED, {
      surface: REQUEST_STATUS_SURFACE.DASHBOARD,
    }),
  },
  { value: REQUEST_STATUS.OBSERVED, label: "Observadas" },
  {
    value: REQUEST_STATUS.APPROVED,
    label: formatRequestStatus(REQUEST_STATUS.APPROVED, {
      surface: REQUEST_STATUS_SURFACE.DASHBOARD,
    }),
  },
  { value: REQUEST_STATUS.REJECTED, label: "Rechazadas" },
] as const;

export const REQUEST_DOCUMENT_CATEGORY_LABELS: Record<
  RequestDocumentCategory,
  string
> = {
  [REQUEST_DOCUMENT_CATEGORY.PXQ]: "PXQ",
  [REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT]: "Sustento de solicitud",
  [REQUEST_DOCUMENT_CATEGORY.RECEIPT]: "Comprobante",
  [REQUEST_DOCUMENT_CATEGORY.INVOICE]: "Factura",
  [REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT]: "Recibo por honorarios",
  [REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT]: "Boleta de venta",
  [REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT]: "Recibo de caja",
  [REQUEST_DOCUMENT_CATEGORY.QUOTATION]: "Cotización",
  [REQUEST_DOCUMENT_CATEGORY.EVIDENCE]: "Sustento",
  [REQUEST_DOCUMENT_CATEGORY.FOURTH_CATEGORY_SUSPENSION]:
    "Suspensión de cuarta categoría",
  [REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET]: "Hoja de movilidad",
  [REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION]: "Declaración jurada",
  [REQUEST_DOCUMENT_CATEGORY.CONTRACT]: "Contrato",
  [REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT]: "Informe de rendición",
  [REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF]: "Constancia de devolución",
  [REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF]: "Constancia de pago",
  [REQUEST_DOCUMENT_CATEGORY.OTHER]: "Otro documento",
};

export const REQUEST_DOCUMENT_CATEGORY_OPTIONS = Object.values(
  REQUEST_DOCUMENT_CATEGORY,
)
  .filter(
    (value) =>
      value !== REQUEST_DOCUMENT_CATEGORY.RECEIPT &&
      value !== REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET &&
      value !== REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION,
  )
  .map((value) => ({
    value,
    label: REQUEST_DOCUMENT_CATEGORY_LABELS[value],
  }));

export const REQUEST_DOCUMENT_ALLOWED_MIME_TYPES = {
  PDF: "application/pdf",
  JPEG: "image/jpeg",
  PNG: "image/png",
  XLS: "application/vnd.ms-excel",
  XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  DOCX: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  RAR: "application/vnd.rar",
  RAR_COMPRESSED: "application/x-rar-compressed",
  ZIP: "application/zip",
  ZIP_COMPRESSED: "application/x-zip-compressed",
} as const;

export const PAYMENT_PROOF_ACCEPT = [
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PDF,
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.JPEG,
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PNG,
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
].join(",");

export const PAYMENT_PROOF_ACCEPTED_FORMATS_LABEL = "PDF, JPG o PNG";

const REQUEST_DOCUMENT_EXCEL_EXTENSIONS = [".xls", ".xlsx"] as const;

export const REQUEST_DOCUMENT_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const REQUEST_DOCUMENT_MAX_BATCH_FILES = 20;
export const REQUEST_DOCUMENT_UPLOAD_QUEUE_DELAY_MS = 750;

export const REQUEST_DOCUMENT_ACCEPT = [
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PDF,
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.JPEG,
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PNG,
  ".jpg",
  ".jpeg",
  ".png",
  ".pdf",
].join(",");

export const REQUEST_DOCUMENT_EXCEL_ACCEPT = [
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLS,
  REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLSX,
  ...REQUEST_DOCUMENT_EXCEL_EXTENSIONS,
].join(",");

export const REQUEST_DOCUMENT_UPLOAD_SUCCESS_MESSAGE =
  "Documento adjuntado correctamente. El sistema puede enviar una notificación por correo según corresponda.";

export const REQUEST_DOCUMENT_UPLOAD_STATUS_LABELS: Record<string, string> = {
  [REQUEST_DOCUMENT_UPLOAD_STATUS.TEMPORARY]: "Temporal",
  [REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT]: "Guardado",
  [REQUEST_DOCUMENT_UPLOAD_STATUS.SYNC_PENDING]: "Sincronización pendiente",
  [REQUEST_DOCUMENT_UPLOAD_STATUS.SYNCED]: "Sincronizado",
  [REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED]: "Con incidencia de almacenamiento",
};

export const REQUEST_DOCUMENT_STORAGE_PROVIDER_LABELS: Record<string, string> =
  {
    [REQUEST_DOCUMENT_STORAGE_PROVIDER.LOCAL]: "Almacenamiento local",
    [REQUEST_DOCUMENT_STORAGE_PROVIDER.NOOP]: "Almacenamiento simulado",
    [REQUEST_DOCUMENT_STORAGE_PROVIDER.DRIVE]: "Google Drive",
    [REQUEST_DOCUMENT_STORAGE_PROVIDER.AZURE_BLOB]: "Azure Blob Storage",
  };

export const REQUEST_LIST_SORT = {
  REVIEW_PRIORITY: "REVIEW_PRIORITY",
  OLDEST_FIRST: "OLDEST_FIRST",
  NEWEST_FIRST: "NEWEST_FIRST",
} as const;

export type RequestListSort =
  (typeof REQUEST_LIST_SORT)[keyof typeof REQUEST_LIST_SORT];

export const REQUEST_LIST_SORT_OPTIONS = [
  { value: REQUEST_LIST_SORT.REVIEW_PRIORITY, label: "Prioridad de revisión" },
  { value: REQUEST_LIST_SORT.OLDEST_FIRST, label: "Más antiguas primero" },
  { value: REQUEST_LIST_SORT.NEWEST_FIRST, label: "Más recientes primero" },
] as const;

export const REQUEST_REVIEW_QUEUE = {
  PENDING_LEVEL_1: "pending-level-1",
  PENDING_LEVEL_2: "pending-level-2",
  OBSERVED_RETURNED: "observed-returned",
  BLOCKED: "blocked",
} as const;

export type RequestReviewQueue =
  (typeof REQUEST_REVIEW_QUEUE)[keyof typeof REQUEST_REVIEW_QUEUE];

export interface RequestReviewQueueFilter {
  status?: RequestStatus;
  sort: RequestListSort;
  unsupportedReason?: string;
}

export interface RequestReviewQueueCard {
  value: RequestReviewQueue;
  label: string;
  description: string;
}

export const REQUEST_REVIEW_QUEUE_CARDS: RequestReviewQueueCard[] = [
  {
    value: REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1,
    label: "Por revisar",
    description: "Solicitudes enviadas que requieren revisión GIOF.",
  },
  {
    value: REQUEST_REVIEW_QUEUE.PENDING_LEVEL_2,
    label: "En validación",
    description:
      "Solicitudes en validación operativa antes de la decisión final.",
  },
  {
    value: REQUEST_REVIEW_QUEUE.OBSERVED_RETURNED,
    label: "Observadas",
    description: "Solicitudes devueltas al solicitante para subsanación.",
  },
];

export function parseRequestListSort(value?: string | null): RequestListSort {
  if (Object.values(REQUEST_LIST_SORT).includes(value as RequestListSort)) {
    return value as RequestListSort;
  }
  return REQUEST_LIST_SORT.NEWEST_FIRST;
}

export function parseRequestStatusFilter(
  value?: string | null,
): RequestStatus | undefined {
  if (Object.values(REQUEST_STATUS).includes(value as RequestStatus)) {
    return value as RequestStatus;
  }
  return undefined;
}

export function parseRequestReviewQueue(
  value?: string | null,
): RequestReviewQueue | undefined {
  if (
    Object.values(REQUEST_REVIEW_QUEUE).includes(value as RequestReviewQueue)
  ) {
    return value as RequestReviewQueue;
  }
  return undefined;
}

export function getRequestReviewQueueFilter(
  queue: RequestReviewQueue,
): RequestReviewQueueFilter {
  if (queue === REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1) {
    return {
      status: REQUEST_STATUS.SUBMITTED,
      sort: REQUEST_LIST_SORT.REVIEW_PRIORITY,
    };
  }
  if (queue === REQUEST_REVIEW_QUEUE.PENDING_LEVEL_2) {
    return {
      status: REQUEST_STATUS.IN_VALIDATION,
      sort: REQUEST_LIST_SORT.OLDEST_FIRST,
    };
  }
  if (queue === REQUEST_REVIEW_QUEUE.OBSERVED_RETURNED) {
    return {
      status: REQUEST_STATUS.OBSERVED,
      sort: REQUEST_LIST_SORT.NEWEST_FIRST,
    };
  }
  return {
    sort: REQUEST_LIST_SORT.NEWEST_FIRST,
    unsupportedReason:
      "Funcionalidad en preparación. Esta vista estará disponible cuando se complete la habilitación operativa.",
  };
}

export function getRequestReviewQueueForStatus(
  status?: RequestStatus,
): RequestReviewQueue | undefined {
  if (status === REQUEST_STATUS.SUBMITTED)
    return REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1;
  if (status === REQUEST_STATUS.IN_VALIDATION)
    return REQUEST_REVIEW_QUEUE.PENDING_LEVEL_2;
  if (status === REQUEST_STATUS.OBSERVED)
    return REQUEST_REVIEW_QUEUE.OBSERVED_RETURNED;
  return undefined;
}

export function getRequestReviewQueueCount(
  requests: PaymentRequest[],
  queue: RequestReviewQueue,
): number {
  if (queue === REQUEST_REVIEW_QUEUE.BLOCKED) return 0;
  const filter = getRequestReviewQueueFilter(queue);
  return requests.filter((request) => request.status === filter.status).length;
}

const REQUEST_LIST_ACTION_KIND = {
  DETAIL: "detail",
  EDIT: "edit",
} as const;

export type RequestListActionKind =
  (typeof REQUEST_LIST_ACTION_KIND)[keyof typeof REQUEST_LIST_ACTION_KIND];

export interface RequestListAction {
  kind: RequestListActionKind;
  label: string;
  href: Route;
  testId: string;
}

export const BENEFICIARY_DOCUMENT_TYPE_LABELS: Record<
  BeneficiaryDocumentType,
  string
> = {
  [BENEFICIARY_DOCUMENT_TYPE.DNI]: "DNI",
  [BENEFICIARY_DOCUMENT_TYPE.CE]: "Carné de extranjería",
  [BENEFICIARY_DOCUMENT_TYPE.RUC]: "RUC",
};

export const BENEFICIARY_DOCUMENT_TYPE_OPTIONS = Object.values(
  BENEFICIARY_DOCUMENT_TYPE,
).map((value) => ({
  value,
  label: BENEFICIARY_DOCUMENT_TYPE_LABELS[value],
}));

export const BANK_OPTIONS = Object.values(BANK_CODE).map((value) => ({
  value,
  label: BANK_NAME_BY_CODE[value],
}));

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  [ACCOUNT_TYPE.SAVINGS]: "Ahorros",
  [ACCOUNT_TYPE.CHECKING]: "Corriente",
};

export const ACCOUNT_TYPE_OPTIONS = Object.values(ACCOUNT_TYPE).map(
  (value) => ({
    value,
    label: ACCOUNT_TYPE_LABELS[value],
  }),
);

export const MONTH_OPTIONS = [
  { value: 1, label: "Enero" },
  { value: 2, label: "Febrero" },
  { value: 3, label: "Marzo" },
  { value: 4, label: "Abril" },
  { value: 5, label: "Mayo" },
  { value: 6, label: "Junio" },
  { value: 7, label: "Julio" },
  { value: 8, label: "Agosto" },
  { value: 9, label: "Setiembre" },
  { value: 10, label: "Octubre" },
  { value: 11, label: "Noviembre" },
  { value: 12, label: "Diciembre" },
] as const;

export function formatRequestCurrency(
  amount: number,
  currency: string | null = "PEN",
): string {
  if (currency !== "PEN" && currency !== "USD")
    return `${amount.toFixed(2)} · Moneda pendiente de resolución`;
  return new Intl.NumberFormat("es-PE", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(amount);
}

export function normalizeMoneyAmount(
  value: number | string | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  const amount = typeof value === "string" ? Number(value) : value;
  return Number.isFinite(amount) ? amount : null;
}

export function toMoneyCents(
  value: number | string | null | undefined,
): number | null {
  const amount = normalizeMoneyAmount(value);
  return amount === null ? null : Math.round(amount * 100);
}

export function deriveRexanPreviewOutcome(
  requestedAmount: number | string | null | undefined,
  validatedSpentAmount: number | string | null | undefined,
): RexanOutcome | null {
  const requestedCents = toMoneyCents(requestedAmount);
  const spentCents = toMoneyCents(validatedSpentAmount);
  if (requestedCents === null || spentCents === null) return null;
  if (spentCents === requestedCents) return REXAN_OUTCOME.EXACT;
  if (spentCents < requestedCents) return REXAN_OUTCOME.DEVOLUCION;
  return REXAN_OUTCOME.EXCESS;
}

export interface RexanApprovalPreview {
  outcome: RexanOutcome;
  balanceAmount: number;
  message: string;
}

export function deriveRexanApprovalPreview(
  requestedAmount: number | string | null | undefined,
  validatedSpentAmount: number | string | null | undefined,
  currency: string | null = "PEN",
): RexanApprovalPreview | null {
  if (currency !== "PEN" && currency !== "USD") return null;
  const requestedCents = toMoneyCents(requestedAmount);
  const spentCents = toMoneyCents(validatedSpentAmount);
  if (requestedCents === null || spentCents === null) return null;

  const outcome = deriveRexanPreviewOutcome(
    requestedCents / 100,
    spentCents / 100,
  );
  if (!outcome) return null;

  const balanceAmount = Math.abs(spentCents - requestedCents) / 100;
  if (outcome === REXAN_OUTCOME.EXACT) {
    return {
      outcome,
      balanceAmount: 0,
      message: "Rendición exacta: no queda saldo pendiente.",
    };
  }

  if (outcome === REXAN_OUTCOME.DEVOLUCION) {
    return {
      outcome,
      balanceAmount,
      message: `Devolución: se debe registrar constancia por ${formatRequestCurrency(balanceAmount, currency)}.`,
    };
  }

  return {
    outcome,
    balanceAmount,
    message: `Saldo adicional por pagar: ${formatRequestCurrency(balanceAmount, currency)} pasará a Cola de Pagos.`,
  };
}

export function getRexanOutcomeLabel(outcome?: RexanOutcome | null): string {
  return outcome ? REXAN_OUTCOME_LABELS[outcome] : "Sin clasificación";
}

export function getRexanOutcomeDescription(
  outcome?: RexanOutcome | null,
): string {
  return outcome
    ? REXAN_OUTCOME_DESCRIPTIONS[outcome]
    : "La rendición aún no tiene clasificación registrada.";
}

export function getRexanOutcomeBadgeTone(
  outcome?: RexanOutcome | null,
): RexanOutcomeBadgeTone {
  if (outcome === REXAN_OUTCOME.EXACT) return REXAN_OUTCOME_BADGE_TONE.DEFAULT;
  if (outcome === REXAN_OUTCOME.DEVOLUCION)
    return REXAN_OUTCOME_BADGE_TONE.SECONDARY;
  if (outcome === REXAN_OUTCOME.EXCESS) return REXAN_OUTCOME_BADGE_TONE.OUTLINE;
  return REXAN_OUTCOME_BADGE_TONE.OUTLINE;
}

export function isRexanExcessRequest(
  request: Pick<
    PaymentRequest,
    "request_type" | "rexan_outcome" | "rexan_balance_amount"
  >,
): boolean {
  const balanceCents = toMoneyCents(request.rexan_balance_amount);
  return (
    request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT &&
    request.rexan_outcome === REXAN_OUTCOME.EXCESS &&
    balanceCents !== null &&
    balanceCents > 0
  );
}

export function getRequestPayableAmount(
  request: Pick<
    PaymentRequest,
    | "requested_amount"
    | "request_type"
    | "rexan_outcome"
    | "rexan_balance_amount"
  >,
): number {
  if (isRexanExcessRequest(request)) {
    return normalizeMoneyAmount(request.rexan_balance_amount) ?? 0;
  }
  return normalizeMoneyAmount(request.requested_amount) ?? 0;
}

export function formatRequestDate(value?: string | null): string {
  return formatBusinessDate(value);
}

export function parseRenditionStatusFilter(
  value?: string | null,
): RenditionStatus | undefined {
  if (Object.values(RENDITION_STATUS).includes(value as RenditionStatus)) {
    return value as RenditionStatus;
  }
  return undefined;
}

export function parseRenditionSortField(
  value?: string | null,
): RenditionSortField {
  if (
    Object.values(RENDITION_SORT_FIELD).includes(value as RenditionSortField)
  ) {
    return value as RenditionSortField;
  }
  return RENDITION_SORT_FIELD.LAST_ACTIVITY;
}

export function parseRenditionSortDirection(
  value?: string | null,
): RenditionSortDirection {
  if (
    Object.values(RENDITION_SORT_DIRECTION).includes(
      value as RenditionSortDirection,
    )
  ) {
    return value as RenditionSortDirection;
  }
  return RENDITION_SORT_DIRECTION.DESC;
}

export function getRenditionStatusLabel(status: string): string {
  return formatRenditionQueueStatus(status);
}

export function getRenditionStatusTone(
  status: RenditionStatus,
): "default" | "secondary" | "destructive" | "outline" {
  if (status === RENDITION_STATUS.OVERDUE) return "destructive";
  if (status === RENDITION_STATUS.SETTLED) return "default";
  if (
    status === RENDITION_STATUS.IN_REVIEW ||
    status === RENDITION_STATUS.OBSERVED
  )
    return "secondary";
  return "outline";
}

type RenditionDeadlineSource = Pick<
  RenditionInboxRow,
  | "deadline_date"
  | "deadline_state"
  | "calendar_days_to_deadline"
  | "scheduled_rendition_at"
  | "days_overdue"
  | "days_until_due"
  | "days_remaining"
  | "rendition_status"
  | "settlement_status"
>;

function getDateOnlyTime(value?: string | null): number | null {
  return getDateOnlyUtcTime(value);
}

const PRESENTED_RENDITION_LIFECYCLES = [
  REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.IN_VALIDATION,
] as const;

const COMPLETED_RENDITION_LIFECYCLES = [
  REQUEST_STATUS.APPROVED,
  REQUEST_STATUS.PAID,
  REQUEST_STATUS.CLOSED,
] as const;

function hasCanonicalDeadline(row: RenditionDeadlineSource): boolean {
  return (
    row.deadline_date !== undefined ||
    row.deadline_state !== undefined ||
    row.calendar_days_to_deadline !== undefined
  );
}

function isLifecycleIn(
  status: RequestStatus | null,
  lifecycles: readonly RequestStatus[],
): boolean {
  return status !== null && lifecycles.includes(status);
}

export function getRenditionDeadlineDate(
  row: RenditionDeadlineSource,
): string | null {
  return hasCanonicalDeadline(row)
    ? (row.deadline_date ?? null)
    : row.scheduled_rendition_at;
}

export function getRenditionDaysRemaining(
  row: RenditionDeadlineSource,
): number | null {
  if (hasCanonicalDeadline(row)) return row.calendar_days_to_deadline ?? null;
  if (typeof row.days_remaining === "number") return row.days_remaining;
  if (typeof row.days_until_due === "number") return row.days_until_due;
  if (typeof row.days_overdue === "number") return -Math.abs(row.days_overdue);
  return null;
}

function formatDeadlineDays(
  deadlineState: RenditionDeadlineState,
  days: number | null,
): string {
  if (deadlineState === RENDITION_DEADLINE_STATE.NONE)
    return "Sin fecha límite";
  if (deadlineState === RENDITION_DEADLINE_STATE.DUE_TODAY) return "Vence hoy";
  if (deadlineState === RENDITION_DEADLINE_STATE.PRESENTED) return "Presentada";
  if (deadlineState === RENDITION_DEADLINE_STATE.COMPLETED) return "Rendida";
  if (deadlineState === RENDITION_DEADLINE_STATE.OVERDUE && days !== null) {
    const elapsedDays = Math.abs(days);
    return `Vencida hace ${elapsedDays} día${elapsedDays === 1 ? "" : "s"}`;
  }
  if (deadlineState === RENDITION_DEADLINE_STATE.OPEN && days !== null) {
    return `${days} día${days === 1 ? "" : "s"} para vencer`;
  }
  return "Plazo vigente";
}

function isObservedRendition(row: RenditionDeadlineSource): boolean {
  return (
    row.rendition_status === RENDITION_STATUS.OBSERVED ||
    row.settlement_status === REQUEST_STATUS.OBSERVED
  );
}

export function getRenditionDueLabel(row: RenditionDeadlineSource): string {
  const deadlineDate = getRenditionDeadlineDate(row);
  // Past the deadline an observed rendition is counted as «Vencida»; the deadline
  // column shows how many days late it is.
  if (isObservedRendition(row)) {
    const days = getRenditionDaysRemaining(row);
    const overdue = hasCanonicalDeadline(row)
      ? row.deadline_state === RENDITION_DEADLINE_STATE.OVERDUE
      : days !== null && days < 0;
    if (overdue && days !== null && days < 0) {
      const elapsedDays = Math.abs(days);
      return `${elapsedDays} día${elapsedDays === 1 ? "" : "s"} de atraso`;
    }
  }
  if (hasCanonicalDeadline(row) && row.deadline_state) {
    const canonicalLabel = formatDeadlineDays(
      row.deadline_state,
      row.calendar_days_to_deadline ?? null,
    );
    if (deadlineDate || row.deadline_state === RENDITION_DEADLINE_STATE.NONE) {
      return deadlineDate && canonicalLabel === "Sin fecha límite"
        ? "Plazo vigente"
        : canonicalLabel;
    }
  }

  if (!deadlineDate) return "Sin fecha límite";
  if (
    isLifecycleIn(row.settlement_status, PRESENTED_RENDITION_LIFECYCLES) ||
    row.rendition_status === RENDITION_STATUS.IN_REVIEW
  ) {
    return "Presentada";
  }
  if (
    isLifecycleIn(row.settlement_status, COMPLETED_RENDITION_LIFECYCLES) ||
    row.rendition_status === RENDITION_STATUS.SETTLED
  ) {
    return "Rendida";
  }

  const days = getRenditionDaysRemaining(row);
  if (days === null) return "Plazo vigente";
  if (days < 0)
    return `Vencida hace ${Math.abs(days)} día${Math.abs(days) === 1 ? "" : "s"}`;
  if (days === 0) return "Vence hoy";
  return `${days} día${days === 1 ? "" : "s"} para vencer`;
}

export function isRenditionDueSoon(row: RenditionDeadlineSource): boolean {
  const days = getRenditionDaysRemaining(row);
  if (hasCanonicalDeadline(row)) {
    return (
      row.deadline_state === RENDITION_DEADLINE_STATE.OPEN &&
      days !== null &&
      days >= 1 &&
      days <= 15
    );
  }
  return (
    row.rendition_status === RENDITION_STATUS.PENDING &&
    days !== null &&
    days >= 0 &&
    days <= 15
  );
}

export interface PaymentProofDisplayItem {
  id: string;
  label: string;
  document: RequestDetailProofDocument | null;
  documentId: string | null;
  filename: string;
  url: string | null;
  paidAt: string | null;
  amountPaid: number | null;
  operationReference: string | null;
  isPrimary: boolean;
}

export function getRenditionSummaryCount(
  card: RenditionSummaryCard,
  counts: RenditionInboxCounts | null | undefined,
  rows: RenditionInboxRow[],
): number {
  if (card.key === "due-soon")
    return (
      counts?.due_soon ?? rows.filter((row) => isRenditionDueSoon(row)).length
    );
  if (!card.status) return 0;
  return (
    counts?.[card.status] ??
    rows.filter((row) => row.rendition_status === card.status).length
  );
}

export function getRenditionAction(
  row: Pick<
    RenditionInboxRow,
    "advance_id" | "settlement_request_id" | "rendition_status"
  >,
): { label: string; href: Route } {
  if (row.settlement_request_id) {
    return {
      label: "Ver",
      href: `${ROUTES.REQUESTS}/${row.settlement_request_id}` as Route,
    };
  }
  return {
    label:
      row.rendition_status === RENDITION_STATUS.SETTLED
        ? "Ver anticipo"
        : "Ver anticipo",
    href: `${ROUTES.REQUESTS}/${row.advance_id}` as Route,
  };
}

export function formatRequestDateTime(value?: string | null): string {
  return formatBusinessDateTime(value);
}

export function formatRequestDocumentSize(value: number | string): string {
  const bytes = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getRequestDocumentCategoryLabel(category: string): string {
  if (
    Object.values(REQUEST_DOCUMENT_CATEGORY).includes(
      category as RequestDocumentCategory,
    )
  ) {
    return REQUEST_DOCUMENT_CATEGORY_LABELS[
      category as RequestDocumentCategory
    ];
  }
  return "Categoría no reconocida";
}

export function getRequestDocumentUploadStatusLabel(
  status?: string | null,
): string {
  if (!status) return "Estado no informado";
  return (
    REQUEST_DOCUMENT_UPLOAD_STATUS_LABELS[status] ?? "Estado no reconocido"
  );
}

export function getRequestDocumentStorageProviderLabel(
  provider?: string | null,
): string {
  if (!provider) return "Proveedor no informado";
  return (
    REQUEST_DOCUMENT_STORAGE_PROVIDER_LABELS[provider] ??
    "Proveedor no reconocido"
  );
}

export function getRequestDocumentMimeLabel(mimeType?: string | null): string {
  if (mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PDF) return "PDF";
  if (mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.JPEG) return "JPEG";
  if (mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PNG) return "PNG";
  if (mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLS) return "XLS";
  if (mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLSX) return "XLSX";
  return "Tipo no reconocido";
}

const UTF8_LATIN1_MOJIBAKE_SEQUENCE = /[ÃÂ][\u0080-\u00bf]/g;

function countUtf8Latin1MojibakeSequences(value: string): number {
  return value.match(UTF8_LATIN1_MOJIBAKE_SEQUENCE)?.length ?? 0;
}

function decodePotentialUtf8Mojibake(value: string): string {
  const originalMojibakeScore = countUtf8Latin1MojibakeSequences(value);
  if (originalMojibakeScore === 0) return value;

  const characters = Array.from(value);
  if (characters.some((char) => char.charCodeAt(0) > 0xff)) return value;

  try {
    const bytes = Uint8Array.from(characters.map((char) => char.charCodeAt(0)));
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return countUtf8Latin1MojibakeSequences(decoded) < originalMojibakeScore
      ? decoded
      : value;
  } catch {
    return value;
  }
}

export function getRequestDocumentDisplayName(
  document: RequestDocument,
): string {
  const filename =
    document.original_filename ||
    document.safe_filename ||
    "Documento sin nombre";
  return decodePotentialUtf8Mojibake(filename);
}

export const OTHER_DOCUMENT_TITLE_ERROR = {
  LENGTH: "Ingresa un nombre de 3 a 120 caracteres.",
  FORBIDDEN:
    "Usa letras o números; no incluyas /, \\, <, >, comillas ni saltos de línea.",
} as const;

const OTHER_DOCUMENT_TITLE_PATTERN =
  /^[\p{L}\p{N}\p{M}\p{Zs}.,;:()\[\]\-_'&+#%]+$/u;
const OTHER_DOCUMENT_TITLE_CONTENT_PATTERN = /[\p{L}\p{N}]/u;
const OTHER_DOCUMENT_RESERVED_NAME_PATTERN =
  /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

export function validateOtherDocumentDisplayName(value: string): string | null {
  const normalized = value.normalize("NFKC").trim();
  const characterCount = Array.from(normalized).length;
  if (characterCount < 3 || characterCount > 120) {
    return OTHER_DOCUMENT_TITLE_ERROR.LENGTH;
  }
  if (
    !OTHER_DOCUMENT_TITLE_CONTENT_PATTERN.test(normalized) ||
    !OTHER_DOCUMENT_TITLE_PATTERN.test(normalized) ||
    OTHER_DOCUMENT_RESERVED_NAME_PATTERN.test(normalized) ||
    normalized.endsWith(".")
  ) {
    return OTHER_DOCUMENT_TITLE_ERROR.FORBIDDEN;
  }
  return null;
}

const OTHER_DOCUMENT_TITLE_MAX_LENGTH = 120;
const OTHER_DOCUMENT_TITLE_FALLBACK = "Documento extra";
const OTHER_DOCUMENT_TITLE_DISALLOWED_PATTERN =
  /[^\p{L}\p{N}\p{M}\p{Zs}.,;:()\[\]\-_'&+#%]/gu;

function trimOtherDocumentTitle(value: string): string {
  return value.replace(/\s+/gu, " ").replace(/[.\s]+$/u, "").trim();
}

/**
 * Suggests an OTHER document title from a file name: no extension, only the
 * characters the title validator accepts, and at most 120 characters. The
 * result always passes validateOtherDocumentDisplayName.
 */
export function getOtherDocumentTitleFromFileName(fileName: string): string {
  const withoutExtension = fileName.normalize("NFKC").replace(/\.[^.\s]+$/u, "");
  const cleaned = trimOtherDocumentTitle(
    withoutExtension.replace(OTHER_DOCUMENT_TITLE_DISALLOWED_PATTERN, " "),
  );
  const truncated = trimOtherDocumentTitle(
    Array.from(cleaned).slice(0, OTHER_DOCUMENT_TITLE_MAX_LENGTH).join(""),
  );
  if (!truncated) return OTHER_DOCUMENT_TITLE_FALLBACK;
  if (validateOtherDocumentDisplayName(truncated) === null) return truncated;
  const prefixed = trimOtherDocumentTitle(
    Array.from(`Documento ${truncated}`)
      .slice(0, OTHER_DOCUMENT_TITLE_MAX_LENGTH)
      .join(""),
  );
  return validateOtherDocumentDisplayName(prefixed) === null
    ? prefixed
    : OTHER_DOCUMENT_TITLE_FALLBACK;
}

interface SupplierOtherDocumentMetadata {
  displayName: string | null;
  originalFilename: string;
  isLegacy: boolean;
}

export function getSupplierOtherDocumentMetadata(
  document: RequestDocument,
): SupplierOtherDocumentMetadata {
  // Business title/provenance come from the ordinary document response;
  // supplier evidence stays privacy-minimal and eligibility-only.
  const supplierMetadata = document.metadata_json?.supplier_document_v2;
  const versionedMetadata =
    typeof supplierMetadata === "object" && supplierMetadata !== null
      ? supplierMetadata
      : null;
  const displayName =
    versionedMetadata &&
    "display_name" in versionedMetadata &&
    typeof versionedMetadata.display_name === "string" &&
    versionedMetadata.display_name.trim()
      ? versionedMetadata.display_name.trim()
      : null;
  const metadataOriginalFilename =
    versionedMetadata &&
    "original_filename" in versionedMetadata &&
    typeof versionedMetadata.original_filename === "string" &&
    versionedMetadata.original_filename.trim()
      ? versionedMetadata.original_filename.trim()
      : null;
  const originalFilename = decodePotentialUtf8Mojibake(
    metadataOriginalFilename ||
      document.original_filename ||
      "Documento sin nombre",
  );

  return {
    displayName,
    originalFilename,
    isLegacy: displayName === null,
  };
}

export function getOtherDocumentBusinessMetadata(document: RequestDocument): {
  displayName: string;
  originalFilename: string;
  titleSource: "CUSTOM" | "ORIGINAL_FILENAME" | "LEGACY";
} {
  const supplier = getSupplierOtherDocumentMetadata(document);
  const raw =
    document.metadata_json?.request_other_document_v1 ??
    document.metadata_json?.supplier_document_v2;
  const metadata =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const source =
    metadata?.title_source === "ORIGINAL_FILENAME"
      ? "ORIGINAL_FILENAME"
      : metadata?.display_name
        ? "CUSTOM"
        : "LEGACY";
  const originalFilename =
    typeof metadata?.original_filename === "string" &&
    metadata.original_filename.trim()
      ? decodePotentialUtf8Mojibake(metadata.original_filename)
      : supplier.originalFilename;
  const displayName =
    typeof metadata?.display_filename === "string" &&
    metadata.display_filename.trim()
      ? metadata.display_filename
      : source === "CUSTOM" &&
          typeof metadata?.display_name === "string" &&
          metadata.display_name.trim()
        ? metadata.display_name
        : originalFilename;
  return {
    displayName: getSafeOtherDocumentDisplayFilename(displayName),
    originalFilename: getSafeOtherDocumentDisplayFilename(originalFilename),
    titleSource: source,
  };
}

// Nombre de presentación común; conserva separado el filename original para transporte/descarga.
export function getRequestDocumentBusinessDisplayName(document: RequestDocument): string {
  return document.document_category === REQUEST_DOCUMENT_CATEGORY.OTHER
    ? getOtherDocumentBusinessMetadata(document).displayName
    : getRequestDocumentDisplayName(document);
}

export function getReturnProofDocuments(
  documents: RequestDocument[],
): RequestDocument[] {
  return documents.filter(
    (document) =>
      document.document_category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
  );
}

export function hasReturnProofDocument(documents: RequestDocument[]): boolean {
  return getReturnProofDocuments(documents).length > 0;
}

export function validateRexanReturnProofSelection(
  outcome: RexanOutcome | null,
  returnProofDocumentId?: string | null,
  documents: RequestDocument[] = [],
): string | null {
  if (outcome !== REXAN_OUTCOME.DEVOLUCION) return null;
  if (!hasReturnProofDocument(documents))
    return "Para aprobar una devolución, primero solicita o adjunta la constancia de devolución en PDF, JPG o PNG.";
  if (!returnProofDocumentId?.trim())
    return "Selecciona una constancia de devolución para aprobar esta rendición.";
  const selectedDocument = documents.find(
    (document) => document.id === returnProofDocumentId,
  );
  if (!selectedDocument)
    return "La constancia seleccionada no está disponible en los documentos adjuntos.";
  if (
    selectedDocument.document_category !==
    REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF
  )
    return "Selecciona un documento registrado como constancia de devolución.";
  return null;
}

function isExcelDocumentCategory(
  category?: RequestDocumentCategory | null,
): boolean {
  return (
    category === REQUEST_DOCUMENT_CATEGORY.PXQ ||
    category === REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT
  );
}

const REQUEST_DOCUMENT_PDF_IMAGE_EXTENSIONS = [
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
] as const;
const REQUEST_DOCUMENT_BROAD_EXTENSIONS = [
  ...REQUEST_DOCUMENT_PDF_IMAGE_EXTENSIONS,
  ".xlsx",
  ".docx",
  ".rar",
  ".zip",
] as const;
const REQUEST_DOCUMENT_PDF_XLSX_EXTENSIONS = [".pdf", ".xlsx"] as const;
const REQUEST_DOCUMENT_PDF_XLSX_DOCX_EXTENSIONS = [
  ...REQUEST_DOCUMENT_PDF_XLSX_EXTENSIONS,
  ".docx",
] as const;

function getTypedDocumentExtensions(
  category?: RequestDocumentCategory | null,
): readonly string[] | null {
  if (
    category === REQUEST_DOCUMENT_CATEGORY.CONTRACT ||
    category === REQUEST_DOCUMENT_CATEGORY.FOURTH_CATEGORY_SUSPENSION
  )
    return [".pdf"];
  if (
    category === REQUEST_DOCUMENT_CATEGORY.EVIDENCE ||
    category === REQUEST_DOCUMENT_CATEGORY.OTHER
  )
    return REQUEST_DOCUMENT_BROAD_EXTENSIONS;
  if (category === REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET)
    return REQUEST_DOCUMENT_PDF_XLSX_EXTENSIONS;
  if (category === REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION)
    return REQUEST_DOCUMENT_PDF_XLSX_DOCX_EXTENSIONS;
  if (
    category === REQUEST_DOCUMENT_CATEGORY.INVOICE ||
    category === REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT ||
    category === REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT ||
    category === REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT ||
    category === REQUEST_DOCUMENT_CATEGORY.QUOTATION
  )
    return REQUEST_DOCUMENT_PDF_IMAGE_EXTENSIONS;
  return null;
}

function isTypedDocumentMimeForExtension(
  mimeType: string,
  extension: string,
): boolean {
  if (extension === ".pdf")
    return mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PDF;
  if (extension === ".jpg" || extension === ".jpeg")
    return mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.JPEG;
  if (extension === ".png")
    return mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PNG;
  if (extension === ".xlsx")
    return mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLSX;
  if (extension === ".docx")
    return mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.DOCX;
  if (extension === ".rar")
    return (
      mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.RAR ||
      mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.RAR_COMPRESSED
    );
  if (extension === ".zip")
    return (
      mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.ZIP ||
      mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.ZIP_COMPRESSED
    );
  return false;
}

function getFileExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf(".");
  return dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : "";
}

function isExcelMimeOrExtension(
  mimeType?: string | null,
  filename?: string | null,
): boolean {
  const normalizedMime = mimeType?.toLowerCase();
  const extension = filename ? getFileExtension(filename) : "";
  return (
    normalizedMime === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLS ||
    normalizedMime === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.XLSX ||
    REQUEST_DOCUMENT_EXCEL_EXTENSIONS.includes(
      extension as (typeof REQUEST_DOCUMENT_EXCEL_EXTENSIONS)[number],
    )
  );
}

function isBaseDocumentMime(mimeType?: string | null): boolean {
  return (
    mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PDF ||
    mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.JPEG ||
    mimeType === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PNG
  );
}

function isPaymentProofMimeOrExtension(
  mimeType?: string | null,
  filename?: string | null,
): boolean {
  const normalizedMime = mimeType?.toLowerCase();
  const extension = filename ? getFileExtension(filename) : "";
  return (
    normalizedMime === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PDF ||
    normalizedMime === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.JPEG ||
    normalizedMime === REQUEST_DOCUMENT_ALLOWED_MIME_TYPES.PNG ||
    extension === ".pdf" ||
    extension === ".jpg" ||
    extension === ".jpeg" ||
    extension === ".png"
  );
}

export function getRequestDocumentAccept(
  category?: RequestDocumentCategory | null,
): string {
  const typedExtensions = getTypedDocumentExtensions(category);
  if (typedExtensions) return typedExtensions.join(",");
  return isExcelDocumentCategory(category)
    ? REQUEST_DOCUMENT_EXCEL_ACCEPT
    : REQUEST_DOCUMENT_ACCEPT;
}

export function getRequestDocumentAcceptedFormatsLabel(
  category?: RequestDocumentCategory | null,
): string {
  const typedExtensions = getTypedDocumentExtensions(category);
  if (typedExtensions)
    return typedExtensions
      .map((extension) => extension.slice(1).toUpperCase())
      .join(", ");
  return isExcelDocumentCategory(category) ? "XLS o XLSX" : "PDF, JPG o PNG";
}

export const REQUEST_DOCUMENT_PRESENTATION_GROUP = {
  REQUIRED: "required",
  SUPPORT: "support",
  FISCAL: "fiscal",
  COMPLEMENTARY: "complementary",
  OPERATIONAL: "operational",
} as const;

export const REQUEST_DOCUMENT_PRESENTATION_GROUP_LABELS = {
  [REQUEST_DOCUMENT_PRESENTATION_GROUP.REQUIRED]: "Documentos requeridos",
  [REQUEST_DOCUMENT_PRESENTATION_GROUP.SUPPORT]: "Sustentos",
  [REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL]: "Comprobantes y cotizaciones",
  [REQUEST_DOCUMENT_PRESENTATION_GROUP.COMPLEMENTARY]:
    "Documentos complementarios",
  [REQUEST_DOCUMENT_PRESENTATION_GROUP.OPERATIONAL]:
    "Documentos operativos (acción específica)",
} as const;

type PresentationGroup =
  (typeof REQUEST_DOCUMENT_PRESENTATION_GROUP)[keyof typeof REQUEST_DOCUMENT_PRESENTATION_GROUP];

const REQUEST_DOCUMENT_GROUP_BY_CATEGORY: Record<
  RequestDocumentCategory,
  PresentationGroup
> = {
  [REQUEST_DOCUMENT_CATEGORY.PXQ]: REQUEST_DOCUMENT_PRESENTATION_GROUP.REQUIRED,
  [REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT]: REQUEST_DOCUMENT_PRESENTATION_GROUP.SUPPORT,
  [REQUEST_DOCUMENT_CATEGORY.RECEIPT]: REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL,
  [REQUEST_DOCUMENT_CATEGORY.INVOICE]: REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL,
  [REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL,
  [REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT]: REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL,
  [REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT]: REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL,
  [REQUEST_DOCUMENT_CATEGORY.QUOTATION]: REQUEST_DOCUMENT_PRESENTATION_GROUP.FISCAL,
  [REQUEST_DOCUMENT_CATEGORY.EVIDENCE]: REQUEST_DOCUMENT_PRESENTATION_GROUP.SUPPORT,
  [REQUEST_DOCUMENT_CATEGORY.FOURTH_CATEGORY_SUSPENSION]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.COMPLEMENTARY,
  [REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.COMPLEMENTARY,
  [REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.COMPLEMENTARY,
  [REQUEST_DOCUMENT_CATEGORY.CONTRACT]: REQUEST_DOCUMENT_PRESENTATION_GROUP.COMPLEMENTARY,
  [REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.OPERATIONAL,
  [REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.OPERATIONAL,
  [REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF]:
    REQUEST_DOCUMENT_PRESENTATION_GROUP.OPERATIONAL,
  [REQUEST_DOCUMENT_CATEGORY.OTHER]: REQUEST_DOCUMENT_PRESENTATION_GROUP.COMPLEMENTARY,
};

export const REQUEST_DOCUMENT_PRESENTATION_OPERATION = {
  NONE: "none",
  STRUCTURED_REPORT_EXPORT: "structured-report-export",
  REXAN_ALLOCATION_RETURN: "rexan-allocation-return",
  PAYMENT_EXECUTION: "payment-execution",
} as const;

type PresentationOperation =
  (typeof REQUEST_DOCUMENT_PRESENTATION_OPERATION)[keyof typeof REQUEST_DOCUMENT_PRESENTATION_OPERATION];

export interface RequestDocumentPresentationEntry {
  category: RequestDocumentCategory;
  label: string;
  group: PresentationGroup;
  formats: string;
  scope: "REQUEST" | "REQUEST_OR_ALLOCATION";
  uploadMode: "generic" | "required-or-generic" | "operational";
  operation: PresentationOperation;
  statuses: readonly RequestStatus[];
  roles: readonly string[];
  note: string;
}

const OPERATION_BY_CATEGORY: Partial<
  Record<RequestDocumentCategory, PresentationOperation>
> = {
  [REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF]:
    REQUEST_DOCUMENT_PRESENTATION_OPERATION.PAYMENT_EXECUTION,
  [REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT]:
    REQUEST_DOCUMENT_PRESENTATION_OPERATION.STRUCTURED_REPORT_EXPORT,
  [REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF]:
    REQUEST_DOCUMENT_PRESENTATION_OPERATION.REXAN_ALLOCATION_RETURN,
};

// Matriz propuesta: NO sustituye el selector actual ni concede permiso de carga.
const OPERATION_NOTES: Partial<Record<RequestDocumentCategory, string>> = {
  [REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF]:
    "Operación de pago en APPROVED o PAID por GIOF gestor/manager, sujeta a asignación y controles del servidor; no es una carga genérica.",
  [REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT]:
    "En la rendición se genera desde la acción de informe, no se adjunta manualmente; en anticipo/reembolso el selector anterior sigue sujeto al servidor.",
  [REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF]:
    "En la rendición se adjunta desde la línea POA de devolución; en anticipo/reembolso el selector anterior sigue sujeto al servidor.",
  [REQUEST_DOCUMENT_CATEGORY.PXQ]:
    "Anticipo: un PXQ activo por solicitud, general o de cualquier línea POA.",
  [REQUEST_DOCUMENT_CATEGORY.RECEIPT]:
    "Reembolso: adjunta un documento de pago válido y vincúlalo a esta solicitud.",
};

export const REQUEST_DOCUMENT_PRESENTATION: Record<
  RequestDocumentCategory,
  RequestDocumentPresentationEntry
> = Object.values(REQUEST_DOCUMENT_CATEGORY).reduce<
  Record<RequestDocumentCategory, RequestDocumentPresentationEntry>
>(
  (matrix, category) => {
    const operation =
      OPERATION_BY_CATEGORY[category] ??
      REQUEST_DOCUMENT_PRESENTATION_OPERATION.NONE;
    matrix[category] = {
      category,
      label: REQUEST_DOCUMENT_CATEGORY_LABELS[category],
      group: REQUEST_DOCUMENT_GROUP_BY_CATEGORY[category],
      formats: getRequestDocumentAcceptedFormatsLabel(category),
      scope:
        category === REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF
          ? "REQUEST"
          : "REQUEST_OR_ALLOCATION",
      uploadMode:
        operation !== REQUEST_DOCUMENT_PRESENTATION_OPERATION.NONE
          ? "operational"
          : category === REQUEST_DOCUMENT_CATEGORY.PXQ ||
              category === REQUEST_DOCUMENT_CATEGORY.RECEIPT
            ? "required-or-generic"
            : "generic",
      operation,
      statuses:
        category === REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF
          ? [REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID]
          : [],
      roles:
        category === REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF
          ? [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER]
          : [],
      note:
        OPERATION_NOTES[category] ??
        "Sujeto a rol, estado, alcance y validación del servidor.",
    };
    return matrix;
  },
  {} as Record<RequestDocumentCategory, RequestDocumentPresentationEntry>,
);

export interface PlannedRequestDocumentCategory
  extends RequestDocumentPresentationEntry {
  placement: "required" | "grouped";
}

export function getPlannedRequestDocumentCategories(
  requestType: RequestType,
  pendingRequired: readonly RequestDocumentCategory[] = [],
): PlannedRequestDocumentCategory[] {
  if (requestType === REQUEST_TYPE.SUPPLIER_PAYMENT) return []; // Sus 4+7 tarjetas no se reemplazan.
  const categories =
    requestType === REQUEST_TYPE.ADVANCE_SETTLEMENT
      ? REQUEST_DOCUMENT_CATEGORY_OPTIONS.map((option) => option.value).filter(
          (category) =>
            category !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF &&
            category !== REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
        )
      : requestType === REQUEST_TYPE.ADVANCE ||
          requestType === REQUEST_TYPE.REIMBURSEMENT
        ? [
            ...REQUEST_DOCUMENT_CATEGORY_OPTIONS.map((option) => option.value),
            REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET,
            REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION,
          ]
        : [];
  return categories.map((category) => ({
    ...REQUEST_DOCUMENT_PRESENTATION[category],
    placement: getPlannedCategoryPlacement(
      requestType,
      category,
      pendingRequired,
    ),
  }));
}

export function validateRequestDocumentFile(
  file: File | null,
  category?: RequestDocumentCategory | null,
): string | null {
  const formatsLabel = getRequestDocumentAcceptedFormatsLabel(category);
  if (!file) return `Selecciona un archivo ${formatsLabel}.`;
  if (file.size === 0)
    return "El archivo está vacío. Selecciona un documento válido.";
  if (file.size > REQUEST_DOCUMENT_MAX_FILE_SIZE_BYTES)
    return "El archivo supera el máximo permitido de 10 MB.";
  const typedExtensions = getTypedDocumentExtensions(category);
  if (typedExtensions) {
    const extension = getFileExtension(file.name);
    return typedExtensions.includes(extension) &&
      isTypedDocumentMimeForExtension(file.type.toLowerCase(), extension)
      ? null
      : "Formato no permitido para la categoría seleccionada.";
  }
  if (isExcelDocumentCategory(category)) {
    return isExcelMimeOrExtension(file.type, file.name)
      ? null
      : "Formato no permitido. Adjunta PDF, JPG, PNG, XLS o XLSX según la categoría.";
  }
  const isAllowedBase = isBaseDocumentMime(file.type);
  if (!isAllowedBase) {
    return "Formato no permitido. Adjunta PDF, JPG, PNG, XLS o XLSX según la categoría.";
  }
  return null;
}

export interface RequestDocumentBatchValidationOptions {
  category: RequestDocumentCategory | "";
  requestAllocationId?: string;
  requiresAllocation: boolean;
  existingQueueCount?: number;
}

export interface RequestDocumentBatchValidationResult {
  accepted: RequestDocumentUploadQueueItem[];
  rejected: RequestDocumentUploadQueueItem[];
}

export function validateRequestDocumentBatch(
  files: File[],
  options: RequestDocumentBatchValidationOptions,
): RequestDocumentBatchValidationResult {
  if (!options.category) {
    return {
      accepted: [],
      rejected: files.map((file, index) =>
        buildRejectedQueueItem(
          file,
          index,
          REQUEST_DOCUMENT_CATEGORY.OTHER,
          "Selecciona una categoría para adjuntar documentos.",
        ),
      ),
    };
  }

  const category = options.category;
  const existingCount = options.existingQueueCount ?? 0;
  const availableSlots = Math.max(
    REQUEST_DOCUMENT_MAX_BATCH_FILES - existingCount,
    0,
  );
  const accepted: RequestDocumentUploadQueueItem[] = [];
  const rejected: RequestDocumentUploadQueueItem[] = [];

  files.forEach((file, index) => {
    const validationError = validateRequestDocumentFile(file, category);
    const allocationError =
      options.requiresAllocation && !options.requestAllocationId
        ? "Selecciona la línea POA a la que corresponden los comprobantes."
        : null;
    const capacityError =
      index >= availableSlots
        ? `Solo puedes cargar hasta ${REQUEST_DOCUMENT_MAX_BATCH_FILES} archivos por tanda.`
        : null;
    const errorMessage = validationError ?? allocationError ?? capacityError;
    const baseItem = {
      id: `${Date.now()}-${index}-${file.name}`,
      file,
      document_category: category,
      scope_type: options.requiresAllocation
        ? REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION
        : undefined,
      request_allocation_id: options.requiresAllocation
        ? options.requestAllocationId
        : undefined,
    };

    if (errorMessage) {
      rejected.push({
        ...baseItem,
        status: REQUEST_DOCUMENT_UPLOAD_QUEUE_STATUS.FAILED,
        error_kind: REQUEST_DOCUMENT_UPLOAD_QUEUE_ERROR_KIND.VALIDATION,
        error_message: errorMessage,
        retryable: false,
      });
      return;
    }

    accepted.push({
      ...baseItem,
      status: REQUEST_DOCUMENT_UPLOAD_QUEUE_STATUS.PENDING,
      retryable: true,
    });
  });

  return { accepted, rejected };
}

function buildRejectedQueueItem(
  file: File,
  index: number,
  category: RequestDocumentCategory,
  message: string,
): RequestDocumentUploadQueueItem {
  return {
    id: `${Date.now()}-${index}-${file.name}`,
    file,
    document_category: category,
    status: REQUEST_DOCUMENT_UPLOAD_QUEUE_STATUS.FAILED,
    error_kind: REQUEST_DOCUMENT_UPLOAD_QUEUE_ERROR_KIND.VALIDATION,
    error_message: message,
    retryable: false,
  };
}

export function getRequestDocumentUploadErrorCode(
  error: unknown,
): string | null {
  if (!(error instanceof ApiRequestError)) return null;
  const body = error.body as typeof error.body & { code?: unknown };
  return typeof body.code === "string" ? body.code : null;
}

export function isPaymentCompletionTerminalError(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    (error.status === 403 || error.status === 409)
  );
}

// fetch rechaza con TypeError solo cuando falla la red, y cada navegador usa su propio texto.
const FETCH_TRANSPORT_FAILURE = /^(?:failed to fetch|fetch failed|load failed|networkerror when attempting to fetch resource|network ?error|the network connection was lost)\b/i;

/** Falla de red de fetch: el servidor pudo recibir el pedido. Un TypeError del código local no lo es. */
export function isFetchTransportFailure(error: unknown): boolean {
  return error instanceof TypeError && FETCH_TRANSPORT_FAILURE.test(error.message.trim());
}

export function isRetryableRequestDocumentUploadError(error: unknown): boolean {
  // fetch rechaza con TypeError ante un fallo de red; AbortError no es reintentable.
  if (error instanceof TypeError) return true;
  if (
    error instanceof ApiRequestError &&
    typeof error.body.retryable === "boolean"
  ) {
    return error.body.retryable;
  }
  const code = getRequestDocumentUploadErrorCode(error);
  if (code === "DRIVE_RATE_LIMITED" || code === "DRIVE_STORAGE_FAILED")
    return true;
  return error instanceof ApiRequestError
    ? error.status === 429 || error.status >= 500
    : false;
}

export function validatePaymentProofFile(file: File | null): string | null {
  if (!file)
    return `Adjunta la constancia de pago en ${PAYMENT_PROOF_ACCEPTED_FORMATS_LABEL}.`;
  if (file.size === 0)
    return `La constancia está vacía. Adjunta un archivo ${PAYMENT_PROOF_ACCEPTED_FORMATS_LABEL} válido.`;
  if (file.size > REQUEST_DOCUMENT_MAX_FILE_SIZE_BYTES)
    return "La constancia supera el máximo permitido de 10 MB.";
  if (!isPaymentProofMimeOrExtension(file.type, file.name)) {
    return `Formato no permitido. Adjunta una constancia en ${PAYMENT_PROOF_ACCEPTED_FORMATS_LABEL}.`;
  }
  return null;
}

export function getPaymentQueueStatusLabel(status: RequestStatus): string {
  return formatRequestStatus(status, {
    surface: REQUEST_STATUS_SURFACE.PAYMENT,
  });
}

interface RegisteredPartySource extends SupplierIdentitySource {
  request_type?: string;
  registered_party_name?: string | null;
  registered_party_document_type?: string | null;
  registered_party_document_number?: string | null;
  supplier_name?: string | null;
  supplier_ruc?: string | null;
  beneficiary_name?: string | null;
  beneficiary_document_type?: string | null;
  beneficiary_document_number?: string | null;
}

function normalizeOptionalDisplay(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

function getRegisteredPartyDocumentParts(source: RegisteredPartySource): {
  type: string | null;
  number: string | null;
} {
  if (source.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT) {
    const supplier = resolveSupplierIdentity(source);
    return {
      type: supplier?.supplier_document_type ?? null,
      number: supplier?.supplier_document_number ?? null,
    };
  }
  const explicitType = normalizeOptionalDisplay(
    source.registered_party_document_type,
  );
  const explicitNumber = normalizeOptionalDisplay(
    source.registered_party_document_number,
  );
  if (explicitType || explicitNumber)
    return { type: explicitType, number: explicitNumber };

  const supplierRuc = normalizeOptionalDisplay(source.supplier_ruc);
  if (supplierRuc)
    return { type: BENEFICIARY_DOCUMENT_TYPE.RUC, number: supplierRuc };

  return {
    type: normalizeOptionalDisplay(source.beneficiary_document_type),
    number: normalizeOptionalDisplay(source.beneficiary_document_number),
  };
}

export function getRegisteredPartyDisplay(
  source: RegisteredPartySource,
): string {
  if (source.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT) {
    return (
      resolveSupplierIdentity(source)?.supplier_name ??
      "Proveedor pendiente de resolución"
    );
  }
  const explicitName = normalizeOptionalDisplay(source.registered_party_name);
  if (explicitName) return explicitName;

  const supplierName = normalizeOptionalDisplay(source.supplier_name);
  if (supplierName) return supplierName;

  return normalizeOptionalDisplay(source.beneficiary_name) ?? "—";
}

export function getRegisteredPartyDocumentLabel(
  source: RegisteredPartySource,
): string {
  const { type, number } = getRegisteredPartyDocumentParts(source);
  if (type && number) return `${type} ${number}`;
  return number ?? "—";
}

export function getRegisteredByDisplayName(request: PaymentRequest): string;
export function getRegisteredByDisplayName(request: RenditionInboxRow): string;
export function getRegisteredByDisplayName(
  request: PaymentRequest | RenditionInboxRow,
): string {
  if ("advance_id" in request) {
    return (
      normalizeOptionalDisplay(request.registered_by) ??
      normalizeOptionalDisplay(request.requester) ??
      "—"
    );
  }

  return getPaymentRequestCreatorDisplayName(request);
}

export function getPaymentRequestParty(request: PaymentRequest): string {
  return getRegisteredPartyDisplay(request);
}

export function getPaymentRequestCreatorDisplayName(
  request: Pick<PaymentRequest, "created_by_display_name" | "requester_name" | "requester"> | Pick<RequestDetail, "created_by_display_name" | "requester_name" | "requester">,
): string {
  const explicitDisplayName =
    request.created_by_display_name?.trim() || request.requester_name?.trim();
  if (explicitDisplayName) return explicitDisplayName;

  const requesterName = [
    request.requester && ("first_name" in request.requester ? request.requester.first_name : request.requester.firstName),
    request.requester && ("last_name" in request.requester ? request.requester.last_name : request.requester.lastName),
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ");

  return requesterName || "—";
}

const ADVANCE_SETTLEMENT_EDITABLE_STATUSES = [
  REQUEST_STATUS.DRAFT,
  REQUEST_STATUS.OBSERVED,
] as const;

const ADVANCE_SETTLEMENT_ACTIVE_STATUSES = [
  REQUEST_STATUS.DRAFT,
  REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.OBSERVED,
  REQUEST_STATUS.IN_VALIDATION,
] as const;

const ADVANCE_SETTLEMENT_SETTLED_STATUSES = [
  REQUEST_STATUS.APPROVED,
  REQUEST_STATUS.PAID,
  REQUEST_STATUS.CLOSED,
] as const;

export function getRequestDisplayCode(
  request: Pick<PaymentRequest, "request_code" | "sequential_number" | "id">,
): string {
  return request.request_code ?? request.sequential_number ?? request.id;
}

export function getActiveAdvanceSettlement(
  request: Pick<PaymentRequest, "advanceSettlements">,
): NonNullable<PaymentRequest["advanceSettlements"]>[number] | null {
  return getLatestAdvanceSettlementByStatuses(
    request,
    ADVANCE_SETTLEMENT_ACTIVE_STATUSES,
  );
}

function getLatestAdvanceSettlementByStatuses(
  request: Pick<PaymentRequest, "advanceSettlements">,
  statuses: readonly RequestStatus[],
): NonNullable<PaymentRequest["advanceSettlements"]>[number] | null {
  const settlements =
    request.advanceSettlements?.filter(
      (settlement) =>
        settlement.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT &&
        statuses.includes(settlement.status),
    ) ?? [];

  return (
    settlements.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )[0] ?? null
  );
}

function canAccessAdvanceSettlementCta(
  roleCode: string | null | undefined,
  request: Pick<PaymentRequest, "requester_id">,
  currentUserId?: string | null,
): boolean {
  // Misma regla que el servidor: cualquier rol operativo GIOF, o el dueño con un
  // rol que crea solicitudes. Admin y auditor solo inician la de su propio anticipo.
  if (isGiofOperationalRole(roleCode)) return true;
  return (
    isOwnerOnlyRequestRole(roleCode) &&
    Boolean(currentUserId) &&
    request.requester_id === currentUserId
  );
}

function getAdvanceSettlementHref(
  settlement: NonNullable<PaymentRequest["advanceSettlements"]>[number],
): string {
  const baseHref = `${ROUTES.REQUESTS}/${settlement.id}`;
  return ADVANCE_SETTLEMENT_EDITABLE_STATUSES.includes(
    settlement.status as (typeof ADVANCE_SETTLEMENT_EDITABLE_STATUSES)[number],
  )
    ? `${baseHref}/edit?step=documents`
    : baseHref;
}

export function getAdvanceSettlementCta(
  roleCode: string | null | undefined,
  request: Pick<
    PaymentRequest,
    "request_type" | "status" | "requester_id" | "advanceSettlements"
  >,
  currentUserId?: string | null,
): AdvanceSettlementCta | null {
  if (
    request.request_type !== REQUEST_TYPE.ADVANCE ||
    request.status !== REQUEST_STATUS.PAID
  )
    return null;
  if (!canAccessAdvanceSettlementCta(roleCode, request, currentUserId))
    return null;

  const activeSettlement = getActiveAdvanceSettlement(request);
  if (activeSettlement) {
    const isEditable = ADVANCE_SETTLEMENT_EDITABLE_STATUSES.includes(
      activeSettlement.status as (typeof ADVANCE_SETTLEMENT_EDITABLE_STATUSES)[number],
    );
    return {
      state: isEditable
        ? ADVANCE_SETTLEMENT_CTA_STATE.CONTINUE_EDITABLE
        : ADVANCE_SETTLEMENT_CTA_STATE.VIEW_EXISTING,
      label: isEditable ? "Continuar rendición" : "Ver rendición",
      description: isEditable
        ? `Este anticipo ya tiene una rendición editable vinculada (${getRequestDisplayCode(activeSettlement)}). Continúa desde la solicitud existente.`
        : `Este anticipo ya tiene una rendición en revisión vinculada (${getRequestDisplayCode(activeSettlement)}). Puedes revisar la solicitud existente.`,
      href: getAdvanceSettlementHref(activeSettlement),
      settlement: activeSettlement,
      canStartNew: false,
    };
  }

  const settledSettlement = getLatestAdvanceSettlementByStatuses(
    request,
    ADVANCE_SETTLEMENT_SETTLED_STATUSES,
  );
  if (settledSettlement) {
    return {
      state: ADVANCE_SETTLEMENT_CTA_STATE.COMPLETED,
      label: "Rendición completada",
      description: `Este anticipo ya fue rendido con la solicitud ${getRequestDisplayCode(settledSettlement)}. No se puede iniciar una nueva rendición.`,
      href: getAdvanceSettlementHref(settledSettlement),
      settlement: settledSettlement,
      canStartNew: false,
    };
  }

  const rejectedSettlement = getLatestAdvanceSettlementByStatuses(request, [
    REQUEST_STATUS.REJECTED,
  ]);
  if (rejectedSettlement) {
    return {
      state: ADVANCE_SETTLEMENT_CTA_STATE.RETRY_AFTER_REJECTED,
      label: "Iniciar nueva rendición",
      description: `La rendición anterior (${getRequestDisplayCode(rejectedSettlement)}) fue rechazada. Puedes iniciar un nuevo intento para este anticipo pagado.`,
      href: null,
      settlement: rejectedSettlement,
      canStartNew: true,
    };
  }

  return {
    state: ADVANCE_SETTLEMENT_CTA_STATE.CAN_START,
    label: "Iniciar rendición",
    description:
      "Inicia la rendición de este anticipo pagado y adjunta los documentos requeridos.",
    href: null,
    settlement: null,
    canStartNew: true,
  };
}

export function getRenditionNextStepGuidance(
  roleCode: string | null | undefined,
  request: Pick<
    PaymentRequest,
    "request_type" | "status" | "requester_id" | "advanceSettlements"
  >,
  currentUserId?: string | null,
): RenditionNextStepGuidance | null {
  if (
    request.request_type !== REQUEST_TYPE.ADVANCE ||
    request.status !== REQUEST_STATUS.PAID
  )
    return null;

  const requesterCta = getAdvanceSettlementCta(
    ROLE_CODE.SOLICITANTE_EPE,
    request,
    request.requester_id,
  );
  const isRequester =
    Boolean(roleCode) &&
    Boolean(currentUserId) &&
    currentUserId === request.requester_id;

  if (isRequester && requesterCta) {
    // El solicitante no tiene la Bandeja de Rendiciones: se lo guía con el botón que ve en esta ficha.
    const prepares = requesterCta.canStartNew || requesterCta.state === ADVANCE_SETTLEMENT_CTA_STATE.CONTINUE_EDITABLE;
    return {
      title: "Siguiente paso: preparar rendición",
      description: prepares
        ? `Prepara tu rendición con el botón "${requesterCta.label}". Cuando la envíes, Finanzas (GIOF) la revisará.`
        : "Ya enviaste tu rendición. Finanzas (GIOF) la está revisando.",
      actionLabel: requesterCta.label,
      action: requesterCta.href
        ? RENDITION_NEXT_STEP_ACTION.NAVIGATE
        : RENDITION_NEXT_STEP_ACTION.START,
      href: requesterCta.href,
    };
  }

  // Admin y auditor la ven igual que GIOF: solo navega a lecturas que pueden abrir.
  if (isGiofOperationalRole(roleCode) || isOversightRole(roleCode)) {
    const activeSettlement = getActiveAdvanceSettlement(request);
    return {
      title: "Siguiente paso: espera de rendición del solicitante",
      description:
        "El solicitante prepara y envía la rendición. GIOF revisa cuando la rendición aparezca enviada en la Bandeja de Rendiciones.",
      actionLabel: activeSettlement
        ? "Ver rendición vinculada"
        : "Ir a Bandeja de Rendiciones",
      action: RENDITION_NEXT_STEP_ACTION.NAVIGATE,
      href: activeSettlement
        ? `${ROUTES.REQUESTS}/${activeSettlement.id}`
        : ROUTES.RENDITIONS,
    };
  }

  return null;
}

export function getPaymentRequestRenditionStatus(
  request: Pick<
    PaymentRequest,
    "request_type" | "status" | "scheduled_rendition_at" | "advanceSettlements"
  >,
): RenditionStatus | null {
  if (
    request.request_type !== REQUEST_TYPE.ADVANCE ||
    request.status !== REQUEST_STATUS.PAID
  )
    return null;

  const settledSettlement = getLatestAdvanceSettlementByStatuses(
    request,
    ADVANCE_SETTLEMENT_SETTLED_STATUSES,
  );
  if (settledSettlement) return RENDITION_STATUS.SETTLED;

  const observedSettlement = getLatestAdvanceSettlementByStatuses(request, [
    REQUEST_STATUS.OBSERVED,
  ]);
  // Past its deadline an observed rendition counts as overdue, like the renditions inbox.
  if (observedSettlement) return isRenditionDueDatePast(request) ? RENDITION_STATUS.OVERDUE : RENDITION_STATUS.OBSERVED;

  const activeSettlement = getLatestAdvanceSettlementByStatuses(request, [
    REQUEST_STATUS.DRAFT,
    REQUEST_STATUS.SUBMITTED,
    REQUEST_STATUS.IN_VALIDATION,
  ]);
  if (activeSettlement) return RENDITION_STATUS.IN_REVIEW;

  if (isRenditionDueDatePast(request)) return RENDITION_STATUS.OVERDUE;

  return RENDITION_STATUS.PENDING;
}

function isRenditionDueDatePast(
  request: Pick<PaymentRequest, "scheduled_rendition_at">,
): boolean {
  const dueTime = getDateOnlyTime(request.scheduled_rendition_at);
  const todayTime = getDateOnlyTime(new Date().toISOString());
  return dueTime !== null && todayTime !== null && dueTime < todayTime;
}

/** Estado de la rendición en la ficha del anticipo: un borrador está en preparación, no en revisión. */
export function getPaymentRequestRenditionStatusLabel(
  request: Pick<
    PaymentRequest,
    "request_type" | "status" | "scheduled_rendition_at" | "advanceSettlements"
  >,
): string | null {
  const status = getPaymentRequestRenditionStatus(request);
  if (!status) return null;
  if (status === RENDITION_STATUS.OVERDUE && getLatestAdvanceSettlementByStatuses(request, [REQUEST_STATUS.OBSERVED]))
    return `${getRenditionStatusLabel(RENDITION_STATUS.OVERDUE)} · ${getRenditionStatusLabel(RENDITION_STATUS.OBSERVED)}`;
  const draft = status === RENDITION_STATUS.IN_REVIEW
    && getActiveAdvanceSettlement(request)?.status === REQUEST_STATUS.DRAFT;
  if (!draft) return getRenditionStatusLabel(status);
  // Un borrador vencido se muestra «Vencida»: el plazo pesa más que la preparación.
  return isRenditionDueDatePast(request)
    ? getRenditionStatusLabel(RENDITION_STATUS.OVERDUE)
    : formatRequestStatus(REQUEST_STATUS.DRAFT, { surface: REQUEST_STATUS_SURFACE.RENDITION_LIFECYCLE });
}

/** GIOF, Administración y Auditoría ven los intentos técnicos; el solicitante solo lo que debe resolver. */
export function canSeeRenditionOperationalDetails(roleCode: string | null | undefined): boolean {
  return isGiofOperationalRole(roleCode) || isOversightRole(roleCode);
}

export function canStartAdvanceSettlement(
  roleCode: string | null | undefined,
  request: Pick<
    PaymentRequest,
    "request_type" | "status" | "requester_id" | "advanceSettlements"
  >,
  currentUserId?: string | null,
): boolean {
  return Boolean(
    getAdvanceSettlementCta(roleCode, request, currentUserId)?.canStartNew,
  );
}

export function getNewAdvancePendingSettlementBlockMessage(
  requestType: RequestType,
  error?: unknown,
): string | null {
  if (requestType !== REQUEST_TYPE.ADVANCE) return null;
  if (error === undefined || error === null) {
    return "No puedes crear un nuevo anticipo porque tienes dos o más anticipos pagados pendientes de rendición.";
  }
  const backendPendingMessage = error
    ? getApiErrorMessages(error).find(
        (message) =>
          /anticipo|advance/i.test(message) &&
          /pendiente|pending|rendici[oó]n|settlement/i.test(message),
      )
    : undefined;
  return backendPendingMessage ?? null;
}

export function getRequestEditStep(value?: string | null): RequestEditStep {
  if (
    value === REQUEST_EDIT_STEP.DOCUMENTS ||
    value === REQUEST_EDIT_STEP.REVIEW
  )
    return value;
  return REQUEST_EDIT_STEP.DATA;
}

export function getRequestEditStepperItems(
  activeStep: RequestEditStep,
  options: RequestEditStepperOptions = {},
): RequestEditStepperItem[] {
  const steps = [
    REQUEST_EDIT_STEP.DATA,
    REQUEST_EDIT_STEP.DOCUMENTS,
    REQUEST_EDIT_STEP.REVIEW,
  ] as const;
  const labels: Record<RequestEditStep, string> =
    options.requestType === REQUEST_TYPE.ADVANCE_SETTLEMENT
      ? {
          [REQUEST_EDIT_STEP.DATA]: "Datos del anticipo",
          [REQUEST_EDIT_STEP.DOCUMENTS]: "Sustentos de rendición",
          [REQUEST_EDIT_STEP.REVIEW]: "Revisión de rendición",
        }
      : {
          [REQUEST_EDIT_STEP.DATA]: "Datos",
          [REQUEST_EDIT_STEP.DOCUMENTS]: "Documentos",
          [REQUEST_EDIT_STEP.REVIEW]: "Revisión/Envío",
        };
  const completeness: Record<RequestEditStep, boolean> = {
    [REQUEST_EDIT_STEP.DATA]: options.isDataComplete ?? true,
    [REQUEST_EDIT_STEP.DOCUMENTS]: options.isDocumentsComplete ?? true,
    [REQUEST_EDIT_STEP.REVIEW]: true,
  };
  const activeIndex = steps.indexOf(activeStep);

  return steps.map((step, index) => ({
    step,
    label: labels[step],
    state:
      step === activeStep
        ? REQUEST_STEPPER_STATE.CURRENT
        : index < activeIndex && completeness[step]
          ? REQUEST_STEPPER_STATE.COMPLETED
          : REQUEST_STEPPER_STATE.PENDING,
  }));
}

export function hasPaymentProofPending(
  request: Pick<
    PaymentRequest,
    "payment_proof_pending" | "proof_pending" | "payment"
  >,
): boolean {
  return Boolean(
    request.payment_proof_pending ??
    request.proof_pending ??
    request.payment?.proof_pending,
  );
}

export function hasPaymentDetailsPending(
  request: Pick<
    PaymentRequest,
    "payment_details_pending" | "details_pending" | "payment"
  >,
): boolean {
  return Boolean(
    request.payment_details_pending ??
    request.details_pending ??
    request.payment?.details_pending,
  );
}

export function hasPaymentSourcePending(
  request: Pick<PaymentRequest, "payment">,
): boolean {
  return request.payment?.drive_projection_status === "SOURCE_REQUIRED";
}

export function getPaymentId(
  request: Pick<PaymentRequest, "payment_id" | "payment">,
): string | null {
  return request.payment_id ?? request.payment?.id ?? null;
}

export function getRequestPaymentProofEntries(
  payment?: Pick<RequestPayment, "proof_entries" | "proofs"> | null,
): RequestPaymentProof[] {
  return (payment?.proof_entries ?? payment?.proofs ?? []).slice(0, 1);
}

export function getPaymentProofDocumentName(
  document?: Pick<
    RequestDocument,
    "original_filename" | "safe_filename"
  > | null,
): string {
  return (
    document?.original_filename?.trim() ||
    document?.safe_filename?.trim() ||
    "Constancia de pago"
  );
}

function getPaymentProofDocumentKey(
  documentId: string | null | undefined,
  document?: Pick<RequestDocument, "id"> | null,
): string | null {
  return document?.id ?? documentId ?? null;
}

export function getPaymentProofDisplayItems(
  payment?: Pick<
    RequestPayment,
    | "id"
    | "paid_at"
    | "amount_paid"
    | "operation_reference"
    | "proof_document_id"
    | "proofDocument"
    | "proof_entries"
    | "proofs"
  > | RequestDetailPayment | null,
): PaymentProofDisplayItem[] {
  if (!payment) return [];

  const items: PaymentProofDisplayItem[] = [];
  const seen = new Set<string>();
  const primaryDocumentKey = getPaymentProofDocumentKey(
    payment.proof_document_id,
    payment.proofDocument,
  );
  if (primaryDocumentKey || payment.proof_document_id) {
    const key =
      primaryDocumentKey ?? payment.proof_document_id ?? "primary-proof";
    seen.add(key);
    items.push({
      id: key,
      label: "Constancia de pago",
      document: payment.proofDocument ?? null,
      documentId: payment.proof_document_id ?? primaryDocumentKey,
      filename: getPaymentProofDocumentName(payment.proofDocument),
      url: getSafeDocumentUrl(payment.proofDocument?.drive_web_url),
      paidAt: payment.paid_at,
      amountPaid: normalizeMoneyAmount(payment.amount_paid),
      operationReference: payment.operation_reference,
      isPrimary: true,
    });
  }

  if (items.length > 0) return items;

  getRequestPaymentProofEntries("proof_entries" in payment || "proofs" in payment ? payment : null).forEach((proof) => {
    const key =
      getPaymentProofDocumentKey(
        proof.proof_document_id,
        proof.proof_document,
      ) ?? proof.id;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({
      id: key,
      label: "Constancia de pago",
      document: proof.proof_document ?? null,
      documentId: proof.proof_document_id,
      filename: getPaymentProofDocumentName(proof.proof_document),
      url: getSafeDocumentUrl(proof.proof_document?.drive_web_url),
      paidAt: proof.paid_at,
      amountPaid: normalizeMoneyAmount(proof.amount_paid),
      operationReference: proof.operation_reference,
      isPrimary: false,
    });
  });

  return items;
}

export function getPaymentProofEntriesForAllocation(
  payment: Pick<RequestPayment, "proof_entries" | "proofs"> | null | undefined,
  allocationId: string | null | undefined,
): RequestPaymentProof[] {
  if (!allocationId) return [];
  return getRequestPaymentProofEntries(payment).filter((proof) =>
    proof.allocations.some(
      (allocation) => allocation.request_allocation_id === allocationId,
    ),
  );
}

export function hasAllocationPaymentProofCoverage(
  payment: Pick<RequestPayment, "proof_entries" | "proofs"> | null | undefined,
  allocationId: string | null | undefined,
): boolean {
  return getPaymentProofEntriesForAllocation(payment, allocationId).length > 0;
}

export function hasAllAllocationPaymentProofCoverage(
  request: Pick<PaymentRequest, "allocations" | "payment">,
): boolean {
  const allocations = request.allocations ?? [];
  if (allocations.length === 0) return false;
  return allocations.every((allocation) =>
    hasAllocationPaymentProofCoverage(request.payment, allocation.id),
  );
}

export function getAllocationProofCoverageLabel(
  allocation: Pick<RequestAllocation, "id">,
  payment: Pick<RequestPayment, "proof_entries" | "proofs"> | null | undefined,
): string {
  return hasAllocationPaymentProofCoverage(payment, allocation.id)
    ? "Cubierta por la constancia global"
    : "Constancia pendiente";
}

export function getAllocationFinanciersLabel(
  financiers?: RequestAllocationFundingSource[] | null,
): string {
  const names =
    financiers
      ?.map((financier) => financier.name ?? financier.code)
      .filter((value): value is string => Boolean(value?.trim())) ?? [];
  return names.length > 0 ? names.join(", ") : "Financiadores no informados";
}

export function getPaymentPendingBadges(
  request: Pick<
    PaymentRequest,
    | "payment_proof_pending"
    | "proof_pending"
    | "payment_details_pending"
    | "details_pending"
    | "payment"
  >,
): string[] {
  return getPaymentCompletenessLabels({
    proofPending: hasPaymentProofPending(request),
    referencePending: hasPaymentDetailsPending(request),
    sourceAccountPending: hasPaymentSourcePending(request),
  });
}

export function getBulkPaymentResultLabel(
  result: Pick<BulkPaymentItemResult, "status" | "error">,
): string {
  return result.status.toLowerCase() === "success"
    ? "Pago registrado"
    : (result.error ?? "No se pudo registrar");
}

export function getPaymentEmailStatusLabel(status?: string | null): string {
  if (!status) return "Correo no informado";
  const normalized = status.toLowerCase();
  if (normalized === "queued") return "Correo en cola";
  if (normalized === "sent") return "Correo enviado";
  if (normalized === "failed") return "Correo con incidencia";
  if (normalized === "skipped") return "Correo omitido";
  return status;
}

export function getPaymentRexanStatusLabel(
  status?: string | null,
  preserveLegacyCopy = true,
): string {
  if (!status) return "Estado de rendición no informado";
  return formatRexanActivationStatus(status, preserveLegacyCopy);
}

export function getBulkPaymentRexanHref(
  rexan?: BulkPaymentRexanResult | null,
): string | null {
  if (!rexan) return null;
  const requestId = rexan.settlement_request_id;
  return requestId ? `${ROUTES.REQUESTS}/${requestId}` : null;
}

function hasText(value?: string | null): boolean {
  return Boolean(value?.trim());
}

const REQUEST_SUBMIT_VALIDATION_STEP = {
  DATA: "data",
} as const;

export type RequestSubmitValidationStep =
  (typeof REQUEST_SUBMIT_VALIDATION_STEP)[keyof typeof REQUEST_SUBMIT_VALIDATION_STEP];

export const REQUEST_SUBMIT_FIELD = {
  SUPPLIER_DOCUMENT_NUMBER: "supplier_document_number",
  BUDGET_PLANNING_LINE_ID: "budget_planning_line_id",
  REQUESTED_AMOUNT: "requested_amount",
  CONCEPT: "concept",
  BENEFICIARY_NAME: "beneficiary_name",
  BENEFICIARY_DOCUMENT_TYPE: "beneficiary_document_type",
  BENEFICIARY_DOCUMENT_NUMBER: "beneficiary_document_number",
  BANK_CODE: "bank_code",
  BANK_NAME: "bank_name",
  ACCOUNT_TYPE: "account_type",
  BANK_ACCOUNT: "bank_account",
  BANK_CCI: "bank_cci",
} as const;

export type RequestSubmitField =
  (typeof REQUEST_SUBMIT_FIELD)[keyof typeof REQUEST_SUBMIT_FIELD];

export interface RequestSubmitValidationIssue {
  field: RequestSubmitField;
  step: RequestSubmitValidationStep;
  message: string;
}

export interface RequestReviewNavigationIssues {
  dataIssues: RequestSubmitValidationIssue[];
  documentMessages: string[];
  canEnterReview: boolean;
}

export function validateRequestDataForSubmitIssues(
  request: RequestSubmitDataWithAllocations,
): RequestSubmitValidationIssue[] {
  const issues: RequestSubmitValidationIssue[] = [];
  if (request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT) return issues;

  const beneficiaryDocumentNumber =
    request.beneficiary_document_number?.trim().toUpperCase() ?? "";
  const bankAccount = request.bank_account?.trim() ?? "";
  const bankCci = request.bank_cci?.trim() ?? "";
  const bankName = request.bank_name?.trim() ?? "";
  const requiresCci = isBankCciRequired(request.bank_code);

  function addIssue(field: RequestSubmitField, message: string): void {
    issues.push({ field, step: REQUEST_SUBMIT_VALIDATION_STEP.DATA, message });
  }

  if (
    request.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT &&
    !resolveSupplierIdentity(request)
  ) {
    addIssue(
      REQUEST_SUBMIT_FIELD.SUPPLIER_DOCUMENT_NUMBER,
      "Completa el nombre y documento válido del proveedor (RUC, DNI o CE).",
    );
  }

  const allocations = request.allocations ?? [];
  const hasAllocations = allocations.length > 0;
  if (hasAllocations) {
    const seenLineIds = new Set<string>();
    allocations.forEach((allocation) => {
      if (!hasText(allocation.budget_planning_line_id))
        addIssue(
          REQUEST_SUBMIT_FIELD.BUDGET_PLANNING_LINE_ID,
          "Selecciona una línea POA.",
        );
      if (Number(allocation.amount) <= 0)
        addIssue(
          REQUEST_SUBMIT_FIELD.REQUESTED_AMOUNT,
          "El monto de la línea POA debe ser mayor a cero.",
        );
      if (
        allocation.budget_planning_line_id &&
        seenLineIds.has(allocation.budget_planning_line_id)
      ) {
        addIssue(
          REQUEST_SUBMIT_FIELD.BUDGET_PLANNING_LINE_ID,
          "Esta línea POA ya fue agregada; edite el monto del bloque existente.",
        );
      }
      seenLineIds.add(allocation.budget_planning_line_id);
    });
  } else if (!hasText(request.budget_planning_line_id))
    addIssue(
      REQUEST_SUBMIT_FIELD.BUDGET_PLANNING_LINE_ID,
      "Selecciona una línea POA.",
    );
  if (
    hasAllocations
      ? allocations.reduce(
          (total, allocation) => total + Number(allocation.amount || 0),
          0,
        ) <= 0
      : Number(request.requested_amount) <= 0
  )
    addIssue(
      REQUEST_SUBMIT_FIELD.REQUESTED_AMOUNT,
      "Ingresa un monto mayor a cero.",
    );
  if (!hasText(request.concept))
    addIssue(
      REQUEST_SUBMIT_FIELD.CONCEPT,
      "Describe el concepto o justificación.",
    );
  else if (request.concept.trim().length > 120)
    addIssue(
      REQUEST_SUBMIT_FIELD.CONCEPT,
      "El concepto o justificación debe tener máximo 120 caracteres.",
    );
  if (!hasText(request.beneficiary_name))
    addIssue(
      REQUEST_SUBMIT_FIELD.BENEFICIARY_NAME,
      "Ingresa el nombre del beneficiario.",
    );
  if (!request.beneficiary_document_type)
    addIssue(
      REQUEST_SUBMIT_FIELD.BENEFICIARY_DOCUMENT_TYPE,
      "Selecciona el tipo de documento del beneficiario.",
    );
  if (!beneficiaryDocumentNumber)
    addIssue(
      REQUEST_SUBMIT_FIELD.BENEFICIARY_DOCUMENT_NUMBER,
      "Ingresa el número de documento del beneficiario.",
    );
  if (
    request.beneficiary_document_type === BENEFICIARY_DOCUMENT_TYPE.DNI &&
    !/^\d{8}$/.test(beneficiaryDocumentNumber)
  ) {
    addIssue(
      REQUEST_SUBMIT_FIELD.BENEFICIARY_DOCUMENT_NUMBER,
      "El DNI del beneficiario debe tener 8 dígitos.",
    );
  }
  if (
    request.beneficiary_document_type === BENEFICIARY_DOCUMENT_TYPE.RUC &&
    !/^\d{11}$/.test(beneficiaryDocumentNumber)
  ) {
    addIssue(
      REQUEST_SUBMIT_FIELD.BENEFICIARY_DOCUMENT_NUMBER,
      "El RUC del beneficiario debe tener 11 dígitos.",
    );
  }
  if (
    request.beneficiary_document_type === BENEFICIARY_DOCUMENT_TYPE.CE &&
    !/^[A-Z0-9]{6,12}$/.test(beneficiaryDocumentNumber)
  ) {
    addIssue(
      REQUEST_SUBMIT_FIELD.BENEFICIARY_DOCUMENT_NUMBER,
      "El carné de extranjería del beneficiario debe tener de 6 a 12 letras o números.",
    );
  }
  if (
    !request.bank_code ||
    !Object.values(BANK_CODE).includes(request.bank_code)
  )
    addIssue(
      REQUEST_SUBMIT_FIELD.BANK_CODE,
      "Selecciona el banco del beneficiario.",
    );
  if (isOtherBank(request.bank_code) && !bankName)
    addIssue(REQUEST_SUBMIT_FIELD.BANK_NAME, "Ingresa el nombre del banco.");
  else if (isOtherBank(request.bank_code) && bankName.length > 100)
    addIssue(
      REQUEST_SUBMIT_FIELD.BANK_NAME,
      "El nombre del banco debe tener máximo 100 caracteres.",
    );
  if (
    !request.account_type ||
    !Object.values(ACCOUNT_TYPE).includes(request.account_type)
  )
    addIssue(
      REQUEST_SUBMIT_FIELD.ACCOUNT_TYPE,
      "Selecciona el tipo de cuenta bancaria.",
    );
  if (!/^\d{6,30}$/.test(bankAccount))
    addIssue(
      REQUEST_SUBMIT_FIELD.BANK_ACCOUNT,
      "Ingresa una cuenta bancaria de 6 a 30 dígitos.",
    );
  if (requiresCci && !bankCci)
    addIssue(REQUEST_SUBMIT_FIELD.BANK_CCI, "Ingresa el CCI de 20 dígitos.");
  else if (requiresCci && !/^\d{20}$/.test(bankCci))
    addIssue(
      REQUEST_SUBMIT_FIELD.BANK_CCI,
      "El CCI debe tener exactamente 20 dígitos.",
    );

  return issues.filter(
    (issue, index, currentIssues) =>
      currentIssues.findIndex(
        (currentIssue) =>
          currentIssue.field === issue.field &&
          currentIssue.message === issue.message,
      ) === index,
  );
}

export function validateRequestDataForSubmit(
  request: RequestSubmitDataWithAllocations,
): string[] {
  return Array.from(
    new Set(
      validateRequestDataForSubmitIssues(request).map((issue) => issue.message),
    ),
  );
}

export function getRequestReviewNavigationIssues(
  request: RequestSubmitDataWithAllocations,
  checklist: Pick<RequiredDocumentChecklist, "isComplete" | "missingMessages">,
): RequestReviewNavigationIssues {
  const dataIssues = validateRequestDataForSubmitIssues(request);
  const documentMessages = checklist.isComplete
    ? []
    : checklist.missingMessages;

  return {
    dataIssues,
    documentMessages,
    canEnterReview: dataIssues.length === 0 && documentMessages.length === 0,
  };
}

const REQUEST_PXQ_REQUIRED_RULE: Omit<
  RequiredDocumentChecklistItem,
  "satisfied"
> = {
  key: "request-pxq",
  category: REQUEST_DOCUMENT_CATEGORY.PXQ,
  label: "PXQ",
  description:
    "Adjunta un PXQ asociado a la solicitud. Puede pertenecer a cualquiera de sus líneas POA.",
  required: true,
  acceptedFormatsLabel: "Formato PXQ permitido",
  missingMessage: "Falta adjuntar Excel PxQ.",
};

const REQUIRED_DOCUMENT_RULES: Record<
  RequestType,
  Omit<RequiredDocumentChecklistItem, "satisfied">[]
> = {
  [REQUEST_TYPE.ADVANCE]: [REQUEST_PXQ_REQUIRED_RULE],
  [REQUEST_TYPE.REIMBURSEMENT]: [],
  [REQUEST_TYPE.SUPPLIER_PAYMENT]: [],
  [REQUEST_TYPE.ADVANCE_SETTLEMENT]: [],
};

export function getRequiredDocumentChecklist(
  requestType: RequestType,
  documents: RequestDocument[],
  request?: RequestEvidenceContext,
  receipts: readonly EvidenceReceipt[] = [],
  annualUit?: string | null,
  supplierEvidence?: Pick<
    SupplierDocumentEvidenceProjection,
    "primary_satisfied"
  > | null,
): RequiredDocumentChecklist {
  if (requestType === REQUEST_TYPE.SUPPLIER_PAYMENT) {
    const context = request ?? {
      id: "",
      request_type: requestType,
      currency: null,
      requested_amount: "0",
    };
    const activeContractPresent = documents.some(
      (document) =>
        document.payment_request_id === context.id &&
        document.deleted_at == null &&
        document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT &&
        document.document_category === REQUEST_DOCUMENT_CATEGORY.CONTRACT &&
        document.mime_type.toLowerCase() === "application/pdf",
    );
    const items: RequiredDocumentChecklistItem[] = [
      {
        key: "request-primary",
        category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
        label: "Documento principal",
        description:
          "Adjunta al menos una Factura, Recibo por honorarios, Boleta, Recibo de caja, Cotización o Contrato/convenio.",
        required: true,
        satisfied: supplierEvidence?.primary_satisfied === true,
        acceptedFormatsLabel: "PDF, JPG, JPEG o PNG",
        missingMessage: "Debes adjuntar al menos uno.",
      },
      {
        key: "supplier-contract",
        category: REQUEST_DOCUMENT_CATEGORY.CONTRACT,
        label: "Contrato / convenio",
        description:
          context.currency === "USD"
            ? USD_CONTRACT_NOTICE
            : "Documento PDF opcional. Cuando el total en soles alcanza o supera ½ UIT del año de la solicitud, se recomienda adjuntarlo.",
        required: false,
        satisfied: activeContractPresent,
        acceptedFormatsLabel: "PDF",
        missingMessage: "",
      },
    ];
    const missingMessages = items
      .filter((item) => item.required && !item.satisfied)
      .map((item) => item.missingMessage);
    return {
      items,
      conditionalNotes: [],
      missingMessages,
      isComplete: missingMessages.length === 0,
    };
  }
  if (requestType === REQUEST_TYPE.REIMBURSEMENT) {
    const context = request ?? {
      id: "",
      request_type: requestType,
      currency: null,
      requested_amount: "0",
    };
    const evidence = evaluateNonSupplierRequestEvidence(
      context,
      documents,
      receipts,
    );
    const item: RequiredDocumentChecklistItem = {
      key: "request-primary",
      category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      label: "Comprobante real vinculado",
      description:
        "Adjunta un documento de pago válido y vincúlalo a esta solicitud.",
      required: true,
      satisfied: evidence.primarySatisfied,
      acceptedFormatsLabel: "PDF, JPG, JPEG o PNG",
      missingMessage:
        "Falta adjuntar un comprobante real activo para continuar con el reembolso.",
    };
    const missingMessages = item.satisfied ? [] : [item.missingMessage];
    return {
      items: [item],
      conditionalNotes: [],
      missingMessages,
      isComplete: missingMessages.length === 0,
    };
  }
  const rules = REQUIRED_DOCUMENT_RULES[requestType] ?? [];
  const items = rules.map((rule): RequiredDocumentChecklistItem => {
    const satisfied = documents.some(
      (document) =>
        document.document_category === rule.category &&
        document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT,
    );

    return { ...rule, satisfied };
  });
  const missingMessages = items
    .filter((item) => item.required && !item.satisfied)
    .map((item) => item.missingMessage);

  return {
    items,
    conditionalNotes: [],
    missingMessages,
    isComplete: missingMessages.length === 0,
  };
}

export function getMissingDocumentMessagesFromError(error: unknown): string[] {
  const policy = getRequestErrorPolicy(error);
  if (policy)
    return policy.step === REQUEST_EDIT_STEP.DOCUMENTS ? [policy.message] : [];
  return getApiErrorMessages(error).filter((message) =>
    /falta adjuntar|documento|required document|missing document/i.test(
      message,
    ),
  );
}

export function getRequestErrorStep(error: unknown): RequestEditStep | null {
  return (
    getRequestErrorPolicy(error)?.step ??
    (getMissingDocumentMessagesFromError(error).length > 0
      ? REQUEST_EDIT_STEP.DOCUMENTS
      : null)
  );
}

export function getRequestDocumentPermissionMessage(
  roleCode: string | null | undefined,
  status: RequestStatus,
  request: Pick<PaymentRequest, "requester_id" | "request_type">,
  currentUserId?: string | null,
): string | null {
  if (canManageRequestDocuments(roleCode, status, request, currentUserId))
    return null;
  if (
    status === REQUEST_STATUS.REJECTED ||
    status === REQUEST_STATUS.CLOSED ||
    status === REQUEST_STATUS.VOIDED
  ) {
    return "La solicitud está en un estado final y sus documentos ya no pueden modificarse.";
  }
  if (isOversightRole(roleCode) && request.requester_id !== currentUserId) {
    return "Tu rol solo permite consultar los documentos de solicitudes de otras personas.";
  }
  if (
    roleCode === ROLE_CODE.SOLICITANTE_EPE &&
    request.requester_id !== currentUserId
  ) {
    return "Solo el solicitante titular puede modificar documentos en esta solicitud.";
  }
  // Admin y auditor dueños siguen la misma regla que el solicitante titular.
  if (
    isOwnerOnlyRequestRole(roleCode) &&
    request.requester_id === currentUserId
  ) {
    return "Como solicitante titular, solo puedes modificar documentos en borrador u observación.";
  }
  if (
    isGiofOperationalRole(roleCode) &&
    request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT &&
    status === REQUEST_STATUS.OBSERVED
  ) {
    return "GIOF solo puede revisar los documentos de una rendición observada; el solicitante titular debe corregirlos.";
  }
  if (isGiofOperationalRole(roleCode)) {
    return "Para cargar o eliminar documentos, debes tener la asignación y el bloqueo de trabajo GIOF vigentes.";
  }
  return "Tu rol no tiene permisos para cargar o eliminar documentos en este estado.";
}

function getHistoryDateByStatus(
  statusHistory: RequestStatusHistoryItem[] | undefined,
  status: RequestStatus,
): string | null {
  return (
    statusHistory?.find((item) => item.to_status === status)?.created_at ?? null
  );
}

function getRequestStepperDate(
  status: RequestStatus,
  statusHistory: RequestStatusHistoryItem[] | undefined,
  dates: RequestStatusStepperDates,
): string | null {
  const historyDate = getHistoryDateByStatus(statusHistory, status);
  if (historyDate) return historyDate;

  if (status === REQUEST_STATUS.DRAFT) return dates.created_at ?? null;
  if (status === REQUEST_STATUS.SUBMITTED) return dates.submitted_at ?? null;
  if (status === REQUEST_STATUS.OBSERVED) return dates.observed_at ?? null;
  if (status === REQUEST_STATUS.APPROVED) return dates.approved_at ?? null;
  if (status === REQUEST_STATUS.REJECTED) return dates.rejected_at ?? null;
  if (status === REQUEST_STATUS.PAID) return dates.paid_at ?? null;
  if (status === REQUEST_STATUS.CLOSED) return dates.closed_at ?? null;
  if (status === REQUEST_STATUS.VOIDED) return dates.voided_at ?? null;
  return null;
}

function hasStepperStatus(
  statusHistory: RequestStatusHistoryItem[] | undefined,
  status: RequestStatus,
): boolean {
  return Boolean(
    statusHistory?.some(
      (item) => item.to_status === status || item.from_status === status,
    ),
  );
}

function isApprovedRexanWithoutPayment(
  status: RequestStatus,
  context?: RequestStatusLabelContext | null,
): boolean {
  return (
    status === REQUEST_STATUS.APPROVED &&
    context?.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT &&
    (context.rexan_outcome === REXAN_OUTCOME.EXACT ||
      context.rexan_outcome === REXAN_OUTCOME.DEVOLUCION)
  );
}

function getRequestStepperPath(
  status: RequestStatus,
  statusHistory?: RequestStatusHistoryItem[],
  context?: RequestStatusLabelContext | null,
): RequestStatus[] {
  const path: RequestStatus[] = isApprovedRexanWithoutPayment(status, context)
    ? REQUEST_APPROVAL_PATH.filter(
        (stepStatus) => stepStatus !== REQUEST_STATUS.PAID,
      )
    : [...REQUEST_APPROVAL_PATH];
  const shouldShowValidation =
    status === REQUEST_STATUS.IN_VALIDATION ||
    hasStepperStatus(statusHistory, REQUEST_STATUS.IN_VALIDATION);
  if (shouldShowValidation) path.splice(2, 0, REQUEST_STATUS.IN_VALIDATION);
  if (
    status === REQUEST_STATUS.CLOSED ||
    hasStepperStatus(statusHistory, REQUEST_STATUS.CLOSED)
  ) {
    path.push(REQUEST_STATUS.CLOSED);
  }

  const branchIndex = path.indexOf(REQUEST_STATUS.SUBMITTED) + 1;
  if (status === REQUEST_BRANCH_STATUS.REJECTED) {
    return [...path.slice(0, branchIndex), REQUEST_STATUS.REJECTED];
  }
  if (status === REQUEST_BRANCH_STATUS.VOIDED) {
    const voidedIndex = hasStepperStatus(
      statusHistory,
      REQUEST_STATUS.SUBMITTED,
    )
      ? branchIndex
      : 1;
    return [...path.slice(0, voidedIndex), REQUEST_STATUS.VOIDED];
  }

  if (
    status === REQUEST_BRANCH_STATUS.OBSERVED ||
    hasStepperStatus(statusHistory, REQUEST_BRANCH_STATUS.OBSERVED)
  ) {
    path.splice(branchIndex, 0, REQUEST_STATUS.OBSERVED);
  }

  return path;
}

export function getRequestStatusStepperItems(
  status: RequestStatus,
  statusHistory?: RequestStatusHistoryItem[],
  dates: RequestStatusStepperDates = {},
  context?: RequestStatusLabelContext | null,
  surface?: RequestStatusSurface,
): RequestStatusStepperItem[] {
  const cycle = getResubmissionCycle(status, statusHistory);
  const steps = getRequestStepperPath(status, statusHistory, context).flatMap(
    (stepStatus) =>
      stepStatus === REQUEST_STATUS.OBSERVED && cycle
        ? [
            { status: stepStatus, isResubmission: false },
            { status: REQUEST_STATUS.SUBMITTED, isResubmission: true },
          ]
        : [{ status: stepStatus, isResubmission: false }],
  );
  // A resubmission step repeats SUBMITTED, so the current step is the last match.
  let currentIndex = -1;
  steps.forEach((step, index) => {
    if (step.status === status) currentIndex = index;
  });
  const safeCurrentIndex = currentIndex >= 0 ? currentIndex : 0;
  const terminalBranch =
    status === REQUEST_STATUS.REJECTED || status === REQUEST_STATUS.VOIDED;

  return steps.map(({ status: stepStatus, isResubmission }, index) => {
    const isBranch =
      stepStatus === REQUEST_STATUS.OBSERVED ||
      stepStatus === REQUEST_STATUS.REJECTED ||
      stepStatus === REQUEST_STATUS.VOIDED;
    const state =
      index === safeCurrentIndex && stepStatus === status
        ? REQUEST_STEPPER_STATE.CURRENT
        : index < safeCurrentIndex &&
            !(terminalBranch && index > safeCurrentIndex)
          ? REQUEST_STEPPER_STATE.COMPLETED
          : REQUEST_STEPPER_STATE.PENDING;
    const cycleDate = !cycle
      ? null
      : isResubmission
        ? cycle.resubmittedAt
        : stepStatus === REQUEST_STATUS.SUBMITTED
          ? cycle.firstSubmittedAt
          : stepStatus === REQUEST_STATUS.OBSERVED
            ? cycle.observedAt
            : null;

    return {
      status: stepStatus,
      label: isResubmission
        ? REQUEST_RESUBMISSION_LABEL
        : getRequestStepperLabel(stepStatus, context, surface),
      state,
      date: cycleDate ?? getRequestStepperDate(stepStatus, statusHistory, dates),
      isBranch,
      ...(isResubmission ? { isResubmission: true } : {}),
    };
  });
}

export const REQUEST_RESUBMISSION_LABEL = "Corrección enviada";

interface ResubmissionCycle {
  firstSubmittedAt: string;
  observedAt: string;
  resubmittedAt: string;
}

// The last observation was followed by a new submission and the request is not observed now.
function getResubmissionCycle(
  status: RequestStatus,
  statusHistory: RequestStatusHistoryItem[] | undefined,
): ResubmissionCycle | null {
  if (!statusHistory || status === REQUEST_STATUS.OBSERVED) return null;
  const entriesTo = (target: RequestStatus) =>
    statusHistory
      .filter(
        (item) =>
          item.to_status === target && item.from_status !== item.to_status,
      )
      .map((item) => item.created_at)
      .sort((a, b) => getComparableTime(a) - getComparableTime(b));
  const submitted = entriesTo(REQUEST_STATUS.SUBMITTED);
  const observed = entriesTo(REQUEST_STATUS.OBSERVED);
  const resubmittedAt = submitted.at(-1);
  const observedAt = observed.at(-1);
  if (!resubmittedAt || !observedAt) return null;
  if (getComparableTime(resubmittedAt) <= getComparableTime(observedAt)) {
    return null;
  }
  return { firstSubmittedAt: submitted[0], observedAt, resubmittedAt };
}

export function getRequestTimelineDate(request: PaymentRequest): string | null {
  const candidates = [
    request.updated_at,
    request.submitted_at,
    request.created_at,
  ].filter((value): value is string => Boolean(value));
  if (candidates.length === 0) return null;
  return candidates.reduce((latest, value) =>
    getComparableTime(value) > getComparableTime(latest) ? value : latest,
  );
}

export function getRequestTimelineLabel(request: PaymentRequest): string {
  const timelineDate = getRequestTimelineDate(request);
  if (
    timelineDate === request.updated_at &&
    request.updated_at !== request.created_at &&
    request.updated_at !== request.submitted_at
  )
    return "Modificación";
  if (timelineDate === request.submitted_at) return "Envío";
  return "Creación";
}

function getComparableTime(value?: string | null): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function compareRequestDateAsc(a: PaymentRequest, b: PaymentRequest): number {
  return (
    getComparableTime(getRequestTimelineDate(a)) -
    getComparableTime(getRequestTimelineDate(b))
  );
}

function compareRequestDateDesc(a: PaymentRequest, b: PaymentRequest): number {
  return compareRequestDateAsc(b, a);
}

export function sortRequestsForList(
  requests: PaymentRequest[],
  sort: RequestListSort,
): PaymentRequest[] {
  return [...requests].sort((a, b) => {
    if (sort === REQUEST_LIST_SORT.NEWEST_FIRST)
      return compareRequestDateDesc(a, b);
    if (sort === REQUEST_LIST_SORT.OLDEST_FIRST)
      return compareRequestDateAsc(a, b);

    const aSubmitted = a.status === REQUEST_STATUS.SUBMITTED;
    const bSubmitted = b.status === REQUEST_STATUS.SUBMITTED;
    if (aSubmitted !== bSubmitted) return aSubmitted ? -1 : 1;
    if (aSubmitted && bSubmitted) return compareRequestDateAsc(a, b);
    return compareRequestDateDesc(a, b);
  });
}

export function getRequestMonthLabel(month?: number | null): string {
  return MONTH_OPTIONS.find((option) => option.value === month)?.label ?? "—";
}

interface RequestErrorPolicy {
  message: string;
  step: RequestEditStep;
}

// The currency of a created request is immutable: POA allocations and receipts
// are stored in it, and monthly USD requests keep their FX cohort.
export const REQUEST_CURRENCY_IMMUTABLE_MESSAGE =
  "La moneda no se puede cambiar en una solicitud ya creada. Si la moneda es incorrecta, coordina con GIOF el rechazo y crea una nueva solicitud.";

// GIOF no ve los borradores: no hay rechazo que coordinar, basta con no enviarlo.
export const DRAFT_CURRENCY_IMMUTABLE_MESSAGE =
  "La moneda no se puede cambiar en una solicitud ya creada. Si la moneda es incorrecta, deja este borrador sin enviar y crea una nueva solicitud.";

const MONTHLY_FX_REFERENCE_REQUIRED_CODE = "MONTHLY_FX_REFERENCE_REQUIRED";
const MONTHLY_FX_REFERENCE_REQUIRED_PREFIX =
  "Falta el tipo de cambio referencial del mes. Un usuario GIOF Manager debe registrarlo en Catálogos › Tipo de cambio mensual;";

// Approval and payment of a monthly USD request need the month's reference rate.
export const MONTHLY_FX_REFERENCE_REQUIRED_MESSAGE = {
  APPROVAL: `${MONTHLY_FX_REFERENCE_REQUIRED_PREFIX} luego vuelve a aprobar la solicitud.`,
  PAYMENT: `${MONTHLY_FX_REFERENCE_REQUIRED_PREFIX} luego vuelve a registrar el pago.`,
} as const;

export function isMonthlyFxReferenceRequiredCode(code: unknown): boolean {
  return code === MONTHLY_FX_REFERENCE_REQUIRED_CODE;
}

export function isMonthlyFxReferenceRequiredError(
  error: unknown,
): error is ApiRequestError {
  return (
    error instanceof ApiRequestError &&
    isMonthlyFxReferenceRequiredCode(error.body.code)
  );
}

// El servidor nombra el mes exigido: al pagar es el de la fecha efectiva del
// pago, que puede no ser el mes actual. La constante solo cubre respuestas sin texto.
export function getMonthlyFxReferenceRequiredMessage(
  serverMessage: unknown,
  retry: keyof typeof MONTHLY_FX_REFERENCE_REQUIRED_MESSAGE,
): string {
  return typeof serverMessage === "string" && serverMessage.trim()
    ? serverMessage.trim()
    : MONTHLY_FX_REFERENCE_REQUIRED_MESSAGE[retry];
}

const REQUEST_ERROR_POLICIES: Readonly<Record<string, RequestErrorPolicy>> = {
  SUPPLIER_IDENTITY_REQUIRED: {
    message:
      "Completa el nombre y documento válido del proveedor, independientemente del beneficiario bancario.",
    step: REQUEST_EDIT_STEP.DATA,
  },
  SUPPLIER_IDENTITY_INVALID: {
    message:
      "Revisa el nombre, tipo y número de documento del proveedor: RUC de 11 dígitos, DNI de 8 o CE de 6 a 12 letras o números.",
    step: REQUEST_EDIT_STEP.DATA,
  },
  SUPPLIER_IDENTITY_CONFLICT: {
    message:
      "La identidad del proveedor y el RUC registrado no coinciden. Actualiza la solicitud y revisa los datos antes de guardar nuevamente.",
    step: REQUEST_EDIT_STEP.DATA,
  },
  SUPPLIER_PRIMARY_DOCUMENT_REQUIRED: {
    message:
      "Debes adjuntar al menos un documento principal del proveedor: Factura, Recibo por honorarios, Boleta o Recibo de caja.",
    step: REQUEST_EDIT_STEP.DOCUMENTS,
  },
  SUPPLIER_DOCUMENT_INELIGIBLE: {
    message:
      "El servidor no reconoce un documento principal elegible. Revisa su estado o vuelve a adjuntarlo antes de continuar.",
    step: REQUEST_EDIT_STEP.DOCUMENTS,
  },
  UIT_NOT_CONFIGURED: {
    message:
      "El servidor no pudo resolver la UIT para una validación anterior. La recomendación de contrato no bloquea el formulario; vuelve a intentar cuando el servicio esté actualizado.",
    step: REQUEST_EDIT_STEP.REVIEW,
  },
  CONTRACT_REQUIRED_BY_UIT: {
    message:
      "El servidor aplicó una validación anterior de contrato. El contrato es opcional en el formulario; vuelve a intentar cuando el servicio esté actualizado.",
    step: REQUEST_EDIT_STEP.REVIEW,
  },
  POA_CURRENCY_MISMATCH: {
    message:
      "Revisa la moneda de la solicitud, sus líneas POA y comprobantes. Las líneas deben tener una moneda homogénea y compatible; no conviertas ni cambies la etiqueta de los importes existentes.",
    step: REQUEST_EDIT_STEP.DATA,
  },
  LEGACY_CURRENCY_RESOLUTION_REQUIRED: {
    message:
      "Hay una moneda histórica pendiente de resolución autorizada en la solicitud o sus datos relacionados. No asumas soles; actualiza los datos después de resolverla.",
    step: REQUEST_EDIT_STEP.DATA,
  },
  MONTHLY_FX_CURRENCY_IMMUTABLE: {
    message: REQUEST_CURRENCY_IMMUTABLE_MESSAGE,
    step: REQUEST_EDIT_STEP.DATA,
  },
  SETTLEMENT_BALANCE_MISMATCH: {
    message:
      "El saldo de la rendición no coincide con el anticipo y sus comprobantes. Revisa los importes y la devolución antes de continuar.",
    step: REQUEST_EDIT_STEP.DOCUMENTS,
  },
  REIMBURSEMENT_RECEIPT_REQUIRED: {
    message:
      "Falta un comprobante real activo vinculado a esta solicitud de reembolso. El Excel PxQ no lo sustituye.",
    step: REQUEST_EDIT_STEP.DOCUMENTS,
  },
};

function getRequestErrorPolicy(error: unknown): RequestErrorPolicy | null {
  if (
    !(error instanceof ApiRequestError) ||
    typeof error.body.code !== "string"
  )
    return null;
  return Object.hasOwn(REQUEST_ERROR_POLICIES, error.body.code)
    ? REQUEST_ERROR_POLICIES[error.body.code]
    : null;
}

/** Reemplaza cualquier texto técnico: un código, un UUID o un mensaje en inglés nunca llegan al usuario. */
export const API_ERROR_GENERIC_MESSAGE =
  "No pudimos completar la acción. Recarga la página y, si vuelve a pasar, avisa a Finanzas (GIOF).";

/** A session that ended is explained in plain words: the soft session end already offers to sign in again. */
export const SESSION_REJECTED_MESSAGE = "Tu sesión terminó. Vuelve a iniciar sesión.";
export const SESSION_UNAVAILABLE_MESSAGE = "No pudimos conectar. Revisa tu conexión y vuelve a intentarlo.";

/** Devolución registrada con el modelo anterior: la revisa GIOF, el solicitante no puede resolverla. */
export const REFUND_LEGACY_REVIEW_MESSAGE =
  "Esta rendición tiene devoluciones registradas con el sistema anterior. Finanzas (GIOF) tiene que revisarlas antes de continuar.";
const REFUND_CHANGED_MESSAGE =
  "La rendición cambió mientras trabajabas. Recarga la página y revisa la devolución antes de guardar.";
const REFUND_INCOMPLETE_MESSAGE =
  "Falta registrar toda la devolución. Revisa el monto pendiente y su constancia.";

// El filtro HTTP del servidor asigna estos códigos por estado: no identifican la regla para soporte.
const HTTP_STATUS_ERROR_CODES = new Set(["BAD_REQUEST", "CONFLICT", "RATE_LIMITED", "SERVICE_UNAVAILABLE"]);
const MACHINE_CODE_MESSAGE = /^[A-Z0-9_:.\- ]+$/;
const MACHINE_CODE_PREFIX = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\s*:/;
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SPANISH_TEXT_HINT = /[áéíóúñü¿¡]|\b(?:el|la|los|las|de|del|que|para|por|un|una|con|sin|se|su|tu|es|no|ya|al|y)\b/i;
// Unicode-aware boundaries instead of \b, which treats an accented letter as a word break («atómicamente»).
// The leading boundary consumes a character instead of using lookbehind, which Safari before 16.4 cannot parse.
const ENGLISH_TEXT_HINT = /(?:^|[^\p{L}\p{N}_])(?:backend|fallback|message|the|is|are|was|were|be|been|must|should|cannot|not|does|did|before|after|required|requires|exception|invalid|unknown|outcome|current|reload|retry|please|failed|fetch|found|already|exists|allowed|only|with|for|from|this|that|and|of|to|in|on|at|by|an|it|missing|unavailable|incomplete|changed|conflict|forbidden|unauthorized|expired|network|internal|server)(?![\p{L}\p{N}_])/iu;

// Familias sin texto propio: dicen de qué trata el error y conservan el código para soporte.
const API_ERROR_FAMILY_MESSAGES: readonly (readonly [prefix: string, message: string])[] = [
  ["GLOBAL_REFUND_", "Hubo un problema con la devolución. Recarga la página y revísala. Si vuelve a pasar, avisa a Finanzas (GIOF)."],
  ["SETTLEMENT_FUNDING_", "No pudimos revisar el anticipo pagado. Recarga la página y, si vuelve a pasar, avisa a Finanzas (GIOF)."],
];

const API_ERROR_CODE_MESSAGES: Readonly<Record<string, string>> = {
  [SESSION_ERROR_CODE.REJECTED]: SESSION_REJECTED_MESSAGE,
  [SESSION_ERROR_CODE.UNAVAILABLE]: SESSION_UNAVAILABLE_MESSAGE,
  OTHER_DISPLAY_NAME_REQUIRED:
    "Ingresa un nombre personalizado para el documento Otro documento.",
  OTHER_DISPLAY_NAME_INVALID:
    "El nombre personalizado de Otro documento no es válido. Usa de 3 a 120 caracteres permitidos.",
  PAYMENT_ALREADY_EXISTS:
    "Esta solicitud ya tiene un pago registrado. Actualiza la cola para ver su estado.",
  PAYMENT_PROOF_ALREADY_EXISTS:
    "Esta solicitud ya tiene una constancia global de pago.",
  PAYMENT_STATE_UNRESOLVED:
    "La constancia de pago requiere un pago registrado en esta solicitud. Gestiona la constancia desde el pago correspondiente.",
  PAYMENT_COMPLETION_COMMAND_CONFLICT:
    "La finalización del pago ya fue aceptada con otro comando o contenido.",
  PAYMENT_ALREADY_COMPLETED:
    "La finalización del pago ya fue aceptada con otro comando o contenido.",
  PAYMENT_COMPLETION_CAS_CONFLICT:
    "La finalización cambió concurrentemente; vuelve a consultar el pago.",
  PAYMENT_AMOUNT_MISMATCH:
    "El pago debe cubrir el importe completo de la solicitud; no se admiten pagos parciales.",
  REQUEST_STATE_CONFLICT:
    "La solicitud cambió de estado. Actualiza la cola antes de continuar.",
  GIOF_WORK_ASSIGNMENT_REQUIRED:
    "Este trabajo debe estar asignado a tu usuario antes de procesarlo.",
  GIOF_WORK_LEASE_REQUIRED:
    "Tu sesión de trabajo venció o no corresponde. Vuelve a abrir este trabajo desde la bandeja.",
  GIOF_ASSIGNMENT_VERSION_REQUIRED:
    "Falta el contexto vigente de asignación. Actualiza la bandeja y vuelve a abrir este trabajo.",
  GIOF_ASSIGNMENT_VERSION_STALE:
    "La asignación cambió mientras procesabas este trabajo. Actualiza la bandeja y vuelve a adquirir la sesión.",
  GIOF_LEASE_TOKEN_REQUIRED:
    "Falta la sesión operativa de este trabajo. Vuelve a abrirlo desde la bandeja.",
  GIOF_LEASE_EXPIRED:
    "La sesión operativa venció. Actualiza la bandeja y vuelve a abrir este trabajo.",
  GIOF_LEASE_FOREIGN:
    "La sesión de este trabajo pertenece a otra persona o a otro proceso. Actualiza la bandeja antes de continuar.",
  GIOF_NOT_ASSIGNED_OWNER:
    "Este trabajo no está asignado a tu usuario o cambió de responsable. Actualiza la bandeja.",
  GIOF_OPERATION_FORBIDDEN:
    "Tu usuario no puede ejecutar este trabajo. Actualiza la bandeja o solicita una nueva asignación.",
  GIOF_LIFECYCLE_CONFLICT:
    "Este trabajo no está disponible para edición en su estado actual. Actualiza la bandeja.",
  PAYMENT_PAID_AT_IN_FUTURE:
    "La fecha efectiva del pago supera el máximo permitido por la política vigente. Revisa la fecha y hora de pago.",
  PAYMENT_ROUTE_POLICY_UNAVAILABLE:
    "El registro de pagos está temporalmente cerrado porque la política de destino no está disponible. No reintentes hasta que Operaciones confirme la configuración.",
  PAYMENT_BULK_DAILY_UNAVAILABLE:
    "El pago masivo no está disponible con destinos diarios. Registra cada pago individualmente con su cuenta de origen y constancia.",
  PAYMENT_REJECTION_STATE_CONFLICT:
    "La solicitud ya no está aprobada para pago. Actualiza la cola antes de continuar.",
  PAYMENT_REJECTION_STATUS_CONFLICT:
    "La solicitud ya no está aprobada para pago. Actualiza la cola antes de continuar.",
  PAYMENT_EXECUTION_EXISTS:
    "La solicitud ya tiene ejecución de pago y no puede rechazarse. Actualiza la cola.",
  PAYMENT_PROOF_EMPTY:
    "La constancia está vacía. Adjunta un archivo PDF, JPG o PNG válido.",
  PAYMENT_PROOF_UNSUPPORTED_CONTENT:
    "El contenido de la constancia debe ser PDF, JPG o PNG.",
  PAYMENT_PROOF_EXTENSION_MISMATCH:
    "La extensión de la constancia no coincide con su contenido.",
  PAYMENT_PROOF_MIME_MISMATCH:
    "El tipo declarado de la constancia no coincide con su contenido.",
  PAYMENT_PROOF_MALFORMED_PDF:
    "La constancia PDF está dañada o no se puede leer.",
  PAYMENT_PROOF_MALFORMED_JPEG:
    "La constancia JPG está dañada o no se puede leer.",
  PAYMENT_PROOF_MALFORMED_PNG:
    "La constancia PNG está dañada o no se puede leer.",
  DOCUMENT_FILE_TOO_LARGE:
    "El archivo supera el máximo permitido de 10 MB.",
  DOCUMENT_FILE_EMPTY: "El archivo está vacío. Elige otro archivo.",
  DOCUMENT_CATEGORY_NOT_ALLOWED_FOR_REQUEST:
    "Este tipo de documento no se puede adjuntar en esta solicitud. Elige otro tipo.",
  INSTITUTIONAL_ISSUER_EXCLUDED:
    "El RUC institucional no puede registrarse como emisor de este comprobante. Corrige el proveedor antes de confirmar.",
  OCR_RETRY_IN_PROGRESS:
    "Ya hay una lectura en curso para este comprobante. Espera su resultado antes de reintentar.",
  // REXAN source guards reject inside the transaction, so nothing was saved.
  RECEIPT_SOURCE_STALE:
    "El comprobante cambió desde que lo abriste. Recarga el comprobante para ver los datos vigentes antes de volver a guardar.",
  RECEIPT_SOURCE_REPAIR_REQUIRED:
    "No pudimos revisar este comprobante. Recarga el comprobante y revisa su gasto en el informe antes de corregirlo.",
  RECEIPT_SOURCE_NOT_INCLUDED:
    "Este comprobante todavía no está en el informe. Agrégalo al informe y vuelve a intentarlo.",
  RECEIPT_OCR_BUSY:
    "Todavía estamos leyendo este comprobante. Espera un momento y vuelve a intentarlo.",
  REXAN_REFUND_RECONCILIATION_REQUIRED:
    "Este cambio no coincide con la devolución que registraste. Corrige primero la devolución en el paso 3 y vuelve a guardar.",
  REXAN_REFUND_TRANSITION_STALE:
    "La rendición o su devolución cambió mientras guardabas. Recarga los datos y revisa el cambio antes de reintentar.",
  REXAN_REFUND_SOURCE_UNAVAILABLE:
    "No se pudo verificar el anticipo pagado ni la devolución vigente, así que no se guardó el cambio. Recarga la rendición e inténtalo de nuevo.",
  REXAN_REFUND_BANK_RECONCILIATION_REQUIRED:
    "Para quitar un depósito guardado, confirma que no fue una transferencia real y escribe el motivo.",
  REXAN_REFUND_PROOF_RETIREMENT_REQUIRED:
    "Revisa la devolución y sus constancias antes de guardar este cambio.",
  NO_RETURN_EVIDENCE:
    "Falta registrar la devolución del dinero que no usaste. Adjunta la constancia en el paso 2 «Registra comprobantes» y regístrala en el paso 3 «Genera y envía».",
  GLOBAL_REFUND_NOT_EDITABLE:
    "La devolución ya no se puede cambiar en el estado actual de la rendición. Recarga la página para ver su estado.",
  GLOBAL_REFUND_REPORT_NOT_EDITABLE:
    "El informe ya no se puede cambiar en el estado actual de la rendición. Recarga la página para ver su estado.",
  GLOBAL_REFUND_NOT_READY:
    "La devolución todavía no está completa. Revisa los pasos pendientes y vuelve a intentarlo.",
  GLOBAL_REFUND_REVISION_STALE: REFUND_CHANGED_MESSAGE,
  GLOBAL_REFUND_PLAN_CHANGED: REFUND_CHANGED_MESSAGE,
  GLOBAL_REFUND_GENERATED_STALE: REFUND_CHANGED_MESSAGE,
  GLOBAL_REFUND_DISTRIBUTION_CHANGED: REFUND_CHANGED_MESSAGE,
  GLOBAL_REFUND_LEGACY_CHANGED: REFUND_CHANGED_MESSAGE,
  GLOBAL_REFUND_PROOF_REQUIRED:
    "Primero adjunta la constancia de la devolución en el paso 2 «Registra comprobantes».",
  GLOBAL_REFUND_PROOF_INELIGIBLE:
    "Esa constancia no se puede usar en esta devolución. Adjunta la constancia del depósito de esta rendición.",
  GLOBAL_REFUND_PROOF_REUSED:
    "Esa constancia ya está en otro depósito. Elige otra constancia.",
  GLOBAL_REFUND_PROOF_LINKED:
    "Esa constancia está en un depósito guardado. Quítala del depósito antes de borrarla.",
  GLOBAL_REFUND_COVERAGE_REQUIRED: REFUND_INCOMPLETE_MESSAGE,
  // The server sends it when the report has NO money to return, so a return proof is not needed.
  GLOBAL_REFUND_RETURN_REQUIRED:
    "Esta rendición no tiene dinero por devolver, así que no necesita una constancia de devolución.",
  GLOBAL_REFUND_INCOMPLETE: REFUND_INCOMPLETE_MESSAGE,
  GLOBAL_REFUND_NOT_FINALIZED: REFUND_INCOMPLETE_MESSAGE,
  GLOBAL_REFUND_OVER_REGISTERED:
    "El monto registrado supera lo que tienes que devolver. Revisa los montos.",
  GLOBAL_REFUND_SPLIT_SUM_MISMATCH:
    "La suma por línea no coincide con el monto del depósito. Revisa los montos.",
  GLOBAL_REFUND_SOURCE_CAP_EXCEEDED:
    "El monto de una línea supera lo que corresponde devolver en esa línea. Revisa los montos.",
  GLOBAL_REFUND_LINE_NOTE_REQUIRED: "Escribe el motivo de la devolución.",
  GLOBAL_REFUND_POSITIVE_AMOUNT_REQUIRED: "Ingresa un monto mayor a cero.",
  GLOBAL_REFUND_ACCESS_DENIED: "No tienes permiso para cambiar esta devolución.",
  GLOBAL_REFUND_EXPORT_PENDING:
    "El informe se está preparando. Espera unos minutos y recarga la página.",
  GLOBAL_REFUND_LEGACY_REVIEW_REQUIRED: REFUND_LEGACY_REVIEW_MESSAGE,
  SETTLEMENT_FUNDING_UNAVAILABLE:
    "No pudimos revisar el anticipo pagado en este momento. Espera un momento y vuelve a intentarlo.",
  SETTLEMENT_FUNDING_CURRENT_REPORT_CONFLICT:
    "La rendición cambió mientras trabajabas. Recarga la página y vuelve a intentarlo.",
  DUPLICATE_REVIEW_STALE:
    "El comprobante cambió mientras lo revisabas. Recarga la página y vuelve a revisarlo.",
  DUPLICATE_REVIEW_LOCKED:
    "Este comprobante ya forma parte de un informe generado y no se puede volver a revisar.",
  DUPLICATE_REVIEW_INVALID:
    "Elige una decisión y escribe un motivo de 10 a 1000 caracteres.",
};

/** El código que el servidor puso como mensaje completo o como prefijo «CODIGO: …». */
function getMachineCodeFromMessage(message: string): string | null {
  const text = message.trim();
  if (MACHINE_CODE_MESSAGE.test(text) && /[A-Z]{2}/.test(text)) return text.replace(/[\s:.-]+$/, "");
  return MACHINE_CODE_PREFIX.exec(text)?.[1] ?? null;
}

function getApiErrorCodeMessages(code: string | null): string[] | null {
  if (!code) return null;
  if (Object.hasOwn(REQUEST_ERROR_POLICIES, code)) return [REQUEST_ERROR_POLICIES[code].message];
  if (Object.hasOwn(API_ERROR_CODE_MESSAGES, code)) return [API_ERROR_CODE_MESSAGES[code]];
  const family = API_ERROR_FAMILY_MESSAGES.find(([prefix]) => code.startsWith(prefix));
  return family ? [family[1], `Código: ${code}`] : null;
}

/** Texto en español para un código del servidor mostrado fuera de un error, por ejemplo en un pendiente. */
export function getErrorCodeExplanation(code: string): string {
  return getApiErrorCodeMessages(code)?.[0] ?? API_ERROR_GENERIC_MESSAGE;
}

// «no» is both Spanish and English: any English function word marks the text as English.
function looksEnglish(message: string): boolean {
  return ENGLISH_TEXT_HINT.test(message);
}

function looksSpanish(message: string): boolean {
  return SPANISH_TEXT_HINT.test(message) && !looksEnglish(message);
}

function isTechnicalErrorText(message: string): boolean {
  return getMachineCodeFromMessage(message) !== null || UUID_TEXT.test(message) || looksEnglish(message);
}

function getSupportErrorCode(code: string | null): string | null {
  return code && !HTTP_STATUS_ERROR_CODES.has(code) ? code : null;
}

/** Cambia los textos técnicos por el mensaje genérico y deja el código solo como dato para soporte. */
function withoutTechnicalErrorText(messages: string[], code: string | null): string[] {
  const safe = messages.map(message => isTechnicalErrorText(message) ? API_ERROR_GENERIC_MESSAGE : message);
  if (!safe.includes(API_ERROR_GENERIC_MESSAGE)) return safe;
  const supportCode = getSupportErrorCode(code)
    ?? messages.map(getMachineCodeFromMessage).map(getSupportErrorCode).find(Boolean) ?? null;
  return [...new Set(safe), ...(supportCode ? [`Código: ${supportCode}`] : [])];
}

export function getApiErrorMessages(error: unknown): string[] {
  const policy = getRequestErrorPolicy(error);
  if (policy) return [policy.message];
  if (error instanceof ApiRequestError) {
    const code = typeof error.body.code === "string" ? error.body.code : null;
    if (code === "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED") {
      const message = error.body.message;
      // El servidor obtiene el resultado propuesto del plan financiero canónico.
      // Versiones anteriores sin ese mensaje conservan un fallback sin inferir el resultado.
      return [
        typeof message === "string" && [
          "Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar.",
          "Quedaría en EXCESO: no admite constancias de devolución. Revisa las existentes antes de guardar.",
        ].includes(message)
          ? message
          : "Revisa la devolución y sus constancias antes de guardar este cambio.",
      ];
    }
    const codeMessages = getApiErrorCodeMessages(code);
    if (codeMessages) {
      // El texto en español del servidor es más preciso (nombra el paso exacto): el mapa solo lo reemplaza
      // si falta, es un código o está en inglés. Las políticas por paso conservan su propio texto.
      const serverMessage = typeof error.body.message === "string" ? error.body.message.trim() : "";
      // Se exige evidencia de español: una palabra suelta como «Foreign» deja el texto del mapa.
      const usesServerText = looksSpanish(serverMessage) && !isTechnicalErrorText(serverMessage)
        && !Object.hasOwn(REQUEST_ERROR_POLICIES, code ?? "");
      return usesServerText ? [serverMessage] : codeMessages;
    }
    if (error.status === 403)
      return [
        "No tienes permiso para realizar esta acción o tu asignación ya no está vigente.",
      ];
    const message = error.body.message;
    const allowValidationFallback =
      (error.status === 400 || error.status === 422) && !code;
    const messages = Array.isArray(message)
      ? message.filter((item): item is string => typeof item === "string")
      : typeof message === "string" ? [message] : null;
    if (messages) {
      // El servidor a veces manda el código como mensaje de un 409/400 genérico.
      const derived = messages.map(item => getApiErrorCodeMessages(getMachineCodeFromMessage(item)));
      if (messages.length > 0 && derived.every(Boolean)) return [...new Set(derived.flatMap(item => item ?? []))];
      return withoutTechnicalErrorText(
        messages.map((item) => mapApiValidationMessage(item, allowValidationFallback)),
        code,
      );
    }
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return withoutTechnicalErrorText([mapApiValidationMessage(error.message)], null);
  }

  return ["Ocurrió un error inesperado. Intenta nuevamente."];
}

function mapApiValidationMessage(message: string, allowFallback = true): string {
  const validationMessageMap: Record<string, string> = {
    "budget_planning_line_id is required": "Selecciona una línea POA.",
    "budget_month must be between 1 and 12":
      "Selecciona un mes presupuestal válido.",
    "requested_amount must be greater than 0": "Ingresa un monto mayor a cero.",
    "concept is required": "Describe el concepto o justificación.",
    "beneficiary_name is required": "Ingresa el nombre del beneficiario.",
    "beneficiary_document_type is required":
      "Selecciona el tipo de documento del beneficiario.",
    "beneficiary_document_number is required":
      "Ingresa el número de documento del beneficiario.",
    "beneficiary_document_number must contain exactly 8 digits for DNI":
      "El DNI del beneficiario debe tener 8 dígitos.",
    "beneficiary_document_number must contain exactly 11 digits for RUC":
      "El RUC del beneficiario debe tener 11 dígitos.",
    "beneficiary_document_number must contain 6 to 12 alphanumeric characters for CE":
      "El carné de extranjería del beneficiario debe tener de 6 a 12 letras o números.",
    "bank_code is required": "Selecciona el banco del beneficiario.",
    "account_type is required": "Selecciona el tipo de cuenta bancaria.",
    "bank_account must contain 6 to 30 digits":
      "Ingresa una cuenta bancaria de 6 a 30 dígitos.",
    "bank_cci is required for non-BCP banks": "Ingresa el CCI de 20 dígitos.",
    "bank_cci must contain exactly 20 digits":
      "El CCI debe tener exactamente 20 dígitos.",
  };

  if (validationMessageMap[message]) return validationMessageMap[message];
  if (
    allowFallback &&
    /^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*\s+(is required|must|should|invalid|exactly|between)\b/.test(
      message,
    )
  ) {
    return "Revisa los datos ingresados. Hay un campo obligatorio o con formato inválido.";
  }

  return message;
}

export function getApiErrorMessage(error: unknown): string {
  return getApiErrorMessages(error).join("\n");
}

export function isBudgetPreviewBlocking(
  preview:
    RequestBudgetPreview | RequestAllocationsBudgetPreview | null | undefined,
): boolean {
  if (preview && "hard_blocked" in preview) return preview.hard_blocked;
  return Boolean(
    preview?.willExceedOrgUnitCeiling ||
    (preview?.orgUnitBlockingErrors?.length ?? 0) > 0,
  );
}

export function getBeneficiaryDocumentPlaceholder(
  documentType?: BeneficiaryDocumentType | "",
): string {
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.RUC) return "11 dígitos";
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.CE)
    return "6 a 12 letras o números";
  return "8 dígitos";
}

export function getBeneficiaryDocumentHelp(
  documentType?: BeneficiaryDocumentType | "",
): string {
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.RUC)
    return "Ingresa el RUC de 11 dígitos.";
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.CE)
    return "Ingresa el carné de extranjería, de 6 a 12 caracteres alfanuméricos.";
  return "Ingresa el DNI de 8 dígitos.";
}

export function getBeneficiaryDocumentMaxLength(
  documentType?: BeneficiaryDocumentType | "",
): number {
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.RUC) return 11;
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.CE) return 12;
  return 8;
}

export function sanitizeDigits(value: string, maxLength: number): string {
  return value.replace(/\D/g, "").slice(0, maxLength);
}

export function sanitizeBeneficiaryDocumentNumber(
  value: string,
  documentType?: BeneficiaryDocumentType | "",
): string {
  if (documentType === BENEFICIARY_DOCUMENT_TYPE.CE) {
    return value
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase()
      .slice(0, getBeneficiaryDocumentMaxLength(documentType));
  }

  return sanitizeDigits(value, getBeneficiaryDocumentMaxLength(documentType));
}

export function getBeneficiaryDocumentInputMode(
  documentType?: BeneficiaryDocumentType | "",
): "numeric" | "text" {
  return documentType === BENEFICIARY_DOCUMENT_TYPE.CE ? "text" : "numeric";
}

export function sanitizeBudgetMessage(message: string): string {
  return message.replace(/budget_ceiling/gi, "límite presupuestal");
}

export function isKnownBankCode(value: string): value is BankCode {
  return Object.values(BANK_CODE).includes(value as BankCode);
}

export function isBcpBank(bankCode?: BankCode | null): boolean {
  return bankCode === BANK_CODE.BCP;
}

export function isOtherBank(bankCode?: BankCode | null): boolean {
  return bankCode === BANK_CODE.OTROS_BANCOS;
}

export function isBankCciRequired(bankCode?: BankCode | null): boolean {
  return Boolean(bankCode && isKnownBankCode(bankCode) && !isBcpBank(bankCode));
}

export function getPlanningLineDisplay(
  line:
    | { line_code?: string | null; resource_description?: string | null }
    | null
    | undefined,
): string {
  if (!line) return "—";
  const code = line.line_code?.trim();
  const description = line.resource_description?.trim();
  if (code && description) return `${code} — ${description}`;
  return code ?? description ?? "—";
}

/** Raíz canónica EDITOR/DETAIL; FULL conserva su alias histórico sin modificar el DTO. */
export function getPlanningLineSummary(request: PaymentRequest | RequestEditor | RequestDetail) {
  return "view" in request ? request.planning_line : request.budgetPlanningLine;
}

export function isRequestReviewRole(roleCode?: string | null): boolean {
  return isGiofOperationalRole(roleCode);
}

const GIOF_OPERATIONAL_ERROR_CODE = {
  ASSIGNMENT_VERSION_REQUIRED: "GIOF_ASSIGNMENT_VERSION_REQUIRED",
  ASSIGNMENT_VERSION_STALE: "GIOF_ASSIGNMENT_VERSION_STALE",
  LEASE_TOKEN_REQUIRED: "GIOF_LEASE_TOKEN_REQUIRED",
  LEASE_EXPIRED: "GIOF_LEASE_EXPIRED",
  LEASE_FOREIGN: "GIOF_LEASE_FOREIGN",
  NOT_ASSIGNED_OWNER: "GIOF_NOT_ASSIGNED_OWNER",
  OPERATION_FORBIDDEN: "GIOF_OPERATION_FORBIDDEN",
  LIFECYCLE_CONFLICT: "GIOF_LIFECYCLE_CONFLICT",
} as const;

export function isGiofOperationalContextError(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return false;
  if (error.status === 409) return true;
  const code = typeof error.body.code === "string" ? error.body.code : "";
  return Object.values(GIOF_OPERATIONAL_ERROR_CODE).some(
    (candidate) => candidate === code,
  );
}

export function canReviewRequest(
  roleCode: string | null | undefined,
  status: RequestStatus,
): boolean {
  return isRequestReviewRole(roleCode) && status === REQUEST_STATUS.SUBMITTED;
}

export function canCorrectObservedRequest(
  roleCode: string | null | undefined,
  status: RequestStatus,
): boolean {
  return Boolean(roleCode) && status === REQUEST_STATUS.OBSERVED;
}

export function canEditDraftRequest(
  roleCode: string | null | undefined,
  status: RequestStatus,
): boolean {
  return Boolean(roleCode) && status === REQUEST_STATUS.DRAFT;
}

export function canEditRequest(
  roleCode: string | null | undefined,
  status: RequestStatus,
): boolean {
  return (
    canEditDraftRequest(roleCode, status) ||
    canCorrectObservedRequest(roleCode, status)
  );
}

/** Admin and auditor oversee every request but only manage the ones they own. */
function isOversightRole(roleCode: string | null | undefined): boolean {
  return roleCode === ROLE_CODE.ADMIN_SISTEMA || roleCode === ROLE_CODE.AUDITOR_DIRECCION;
}

export function canManageRequestDocuments(
  roleCode: string | null | undefined,
  status: RequestStatus,
  request: Pick<PaymentRequest, "requester_id" | "request_type" | "giof_work">,
  currentUserId?: string | null,
): boolean {
  const isTerminal =
    status === REQUEST_STATUS.REJECTED ||
    status === REQUEST_STATUS.CLOSED ||
    status === REQUEST_STATUS.VOIDED;
  if (isTerminal) return false;
  const isOwnerEditable =
    (status === REQUEST_STATUS.DRAFT || status === REQUEST_STATUS.OBSERVED) &&
    Boolean(currentUserId) &&
    request.requester_id === currentUserId;
  // Admin y auditor no tienen una regla propia: en sus solicitudes rige la del
  // dueño (borrador u observación) y las ajenas solo las consultan.
  if (isOwnerEditable) return true;
  if (isGiofOperationalRole(roleCode))
    return Boolean(request.giof_work?.canEdit);
  return false;
}

export function getRequestListActions(
  roleCode: string | null | undefined,
  status: RequestStatus,
  requestId: string,
  requesterId?: string | null,
  currentUserId?: string | null,
): RequestListAction[] {
  const detailHref = `${ROUTES.REQUESTS}/${requestId}` as Route;
  const editHref = `${detailHref}/edit` as Route;
  const isOwner = Boolean(
    currentUserId && requesterId && currentUserId === requesterId,
  );

  if (canReviewRequest(roleCode, status)) {
    return [
      {
        kind: REQUEST_LIST_ACTION_KIND.DETAIL,
        label: "Gestionar",
        href: detailHref,
        testId: "request-detail-link",
      },
    ];
  }

  if (isOwner && canEditDraftRequest(roleCode, status)) {
    return [
      {
        kind: REQUEST_LIST_ACTION_KIND.EDIT,
        label: "Continuar edición",
        href: editHref,
        testId: "request-edit-link",
      },
    ];
  }

  if (isOwner && canCorrectObservedRequest(roleCode, status)) {
    return [
      {
        kind: REQUEST_LIST_ACTION_KIND.EDIT,
        label: "Corregir",
        href: editHref,
        testId: "request-edit-link",
      },
      {
        kind: REQUEST_LIST_ACTION_KIND.DETAIL,
        label: "Ver",
        href: detailHref,
        testId: "request-detail-link",
      },
    ];
  }

  return [
    {
      kind: REQUEST_LIST_ACTION_KIND.DETAIL,
      label: "Ver detalle",
      href: detailHref,
      testId: "request-detail-link",
    },
  ];
}

export function getRequestObserverName(
  observer:
    | {
        firstName?: string | null;
        lastName?: string | null;
        email?: string | null;
      }
    | null
    | undefined,
): string {
  const name = [observer?.firstName, observer?.lastName]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ");
  return name || observer?.email || "Revisor GIOF";
}
