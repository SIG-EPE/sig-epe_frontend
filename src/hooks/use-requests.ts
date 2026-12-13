"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiRequestError } from "@/lib/api-client";
import type { ReviewActionResponse, ReviewActionResult, ReviewActionReceipt } from "@/types/requests";
import type { SaveConfirmReceiptInput, SaveConfirmReceiptResult } from "@/types/requests";
export { useBudgetPreview } from "@/hooks/use-request-currency";
import {
  useCachedResource,
  type CachedResourceCacheMode,
} from "@/hooks/use-cached-resource";
import {
  cachedQuery,
  getQueryCacheAuthNamespace,
  QUERY_CACHE_TTL_MS,
  stableSerialize,
} from "@/lib/query-cache";
import { QUERY_TAGS, invalidateRequestDomain } from "@/lib/query-tags";
import { useAuthStore } from "@/stores/auth-store";
import {
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_TYPE,
  REQUEST_STATUS,
  SUPPLIER_DOCUMENT_PROJECTION_STATE,
} from "@/types/requests";
import {
  GIOF_WORK_POOL,
  type GiofWorkLease,
  type GiofWorkScope,
} from "@/types/giof-work";
import { getGiofLeaseCredential, isGiofLeaseCurrent } from "@/lib/giof-work-lease-session";
import { canEditAssignedGiofWork, isGiofOperationalRole, isOwnerOnlyRequestRole } from "@/lib/role-capabilities";
import {
  normalizeRequestReviewFilters,
  parseSupplierDocumentEvidence,
  rejectApprovedPayment as submitApprovedPaymentRejection,
  serializeRequestReviewUrl,
  uploadExtraRequestDocument,
} from "@/lib/requests";
import type {
  AttachPaymentProofInput,
  BulkMarkPaidInput,
  BulkMarkPaidResponse,
  CompletePaymentDetailsInput,
  CompletePaymentDetailsResponse,
  CreateManualRenditionRowInput,
  ApproveRequestDto,
  ObserveRequestDto,
  PaymentRequest,
  PaymentQueueFilters,
  PaymentQueueResponse,
  RegisterPaymentInput,
  RegisterPaymentResponse,
  RexanActivation,
  RenditionsInboxFilters,
  RenditionsInboxResponse,
  RenditionInboxCounts,
  RequestPlanningLineLookupResponse,
  RequestPlanningLineFacetsResponse,
  RequestPlanningLineHydrateResponse,
  RequestPlanningLineLookupItem,
  RequestPlanningLineScope,
  RequestPlanningLineSearchItem,
  RequestPlanningLineSearchResponse,
  RequestReviewFilters,
  RequestReviewResponse,
  RequestDocument,
  RequestDocumentUploadResponse,
  RequestReceiptReview,
  ResolveRequestReceiptDuplicateInput,
  RequestRenditionReport,
  RequestRenditionGenerateResponse,
  RequestRenditionRow,
  RequestRenditionValidationResponse,
  UpdateRenditionRowInput,
  UpdateRequestReceiptReviewInput,
  UpsertRenditionLineReturnInput,
  UploadRequestDocumentInput,
  RejectRequestDto,
  RejectApprovedPaymentDto,
  RequestsListFilters,
  RequestsListResponse,
  SettlementContextResponse,
  SupplierDocumentEvidenceProjection,
  RequestType,
  ExtraRequestDocumentMutationContext,
  ValidateRenditionReportInput,
} from "@/types/requests";

function appendIfPresent(
  params: URLSearchParams,
  key: string,
  value: string | number | boolean | undefined,
): void {
  if (value !== undefined && value !== "") {
    params.set(key, String(value));
  }
}

export interface RequestResourceRefetchOptions {
  background?: boolean;
  force?: boolean;
  throwOnError?: boolean;
}

export interface RequestResourceState<T> {
  data: T | null;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  isLoading: boolean;
  error: Error | null;
  refetch: (options?: RequestResourceRefetchOptions) => Promise<void>;
}

export interface UseRequestsOptions {
  keepPreviousData?: boolean;
  cacheMode?: CachedResourceCacheMode;
  enabled?: boolean;
}

// Adding a row and generating the report run long single transactions on the server;
// past this wait the result is reported as uncertain and reconciled, never as success.
export const RENDITION_ACTION_TIMEOUT_MS = 60_000;

export class RenditionActionTimeoutError extends Error {
  constructor() {
    super(
      "La operación superó el tiempo de espera y su resultado es incierto.",
    );
    this.name = "RenditionActionTimeoutError";
  }
}

// Una respuesta perdida no demuestra que el servidor haya revertido la generación.
export class RenditionGenerationTransportError extends RenditionActionTimeoutError {
  constructor() {
    super();
    this.message = "Se perdió la respuesta de generación y el resultado es incierto. Sincroniza el informe antes de continuar.";
  }
}

function upsertById<T extends { id: string }>(items: T[], item: T): T[] {
  const existingIndex = items.findIndex(
    (candidate) => candidate.id === item.id,
  );
  if (existingIndex === -1) return [...items, item];
  return items.map((candidate, index) =>
    index === existingIndex ? item : candidate,
  );
}

export function getRequestsPath(filters?: RequestsListFilters): string {
  const params = new URLSearchParams();
  appendIfPresent(params, "page", filters?.page);
  appendIfPresent(params, "limit", filters?.limit);
  appendIfPresent(params, "status", filters?.status);
  if (filters?.statuses?.length) {
    params.set("statuses", filters.statuses.join(","));
  }
  appendIfPresent(params, "request_type", filters?.request_type);
  appendIfPresent(
    params,
    "budget_planning_line_id",
    filters?.budget_planning_line_id,
  );
  appendIfPresent(params, "org_unit_id", filters?.org_unit_id);
  appendIfPresent(params, "requester_id", filters?.requester_id);
  appendIfPresent(params, "date_from", filters?.date_from);
  appendIfPresent(params, "date_to", filters?.date_to);
  appendIfPresent(params, "date_field", filters?.date_field);
  appendIfPresent(params, "has_documents", filters?.has_documents);
  appendIfPresent(params, "drive_sync_status", filters?.drive_sync_status);
  appendIfPresent(params, "search", filters?.search);
  appendIfPresent(params, "scope", filters?.scope);
  appendIfPresent(params, "work_scope", filters?.work_scope);
  appendIfPresent(params, "assignee_id", filters?.assignee_id);
  if (filters?.with_status_counts) params.set("with_status_counts", "true");
  const query = params.toString();
  return `/requests${query ? `?${query}` : ""}`;
}

export function getRequestReviewPath(
  filters: RequestReviewFilters = {},
): string {
  const query = serializeRequestReviewUrl(filters).toString();
  return `/requests/review${query ? `?${query}` : ""}`;
}

export function getRequestReviewQueryKey(
  filters: RequestReviewFilters = {},
): readonly [typeof QUERY_TAGS.REQUESTS, "review", RequestReviewFilters] {
  return [
    QUERY_TAGS.REQUESTS,
    "review",
    normalizeRequestReviewFilters(filters),
  ];
}

export function getPaymentQueuePath(filters?: PaymentQueueFilters): string {
  const params = new URLSearchParams();
  appendIfPresent(params, "page", filters?.page);
  appendIfPresent(params, "limit", filters?.limit);
  appendIfPresent(params, "status", filters?.status);
  appendIfPresent(params, "pending_proof", filters?.pending_proof);
  appendIfPresent(params, "pending_details", filters?.pending_details);
  appendIfPresent(params, "pending_data", filters?.pending_data);
  appendIfPresent(params, "search", filters?.search);
  appendIfPresent(params, "work_scope", filters?.work_scope);
  appendIfPresent(params, "assignee_id", filters?.assignee_id);
  appendIfPresent(params, "approved_from", filters?.approved_from);
  appendIfPresent(params, "approved_to", filters?.approved_to);
  appendIfPresent(params, "paid_from", filters?.paid_from);
  appendIfPresent(params, "paid_to", filters?.paid_to);
  appendIfPresent(params, "rejected_from", filters?.rejected_from);
  appendIfPresent(params, "rejected_to", filters?.rejected_to);
  appendIfPresent(params, "source_account_key", filters?.source_account_key);
  appendIfPresent(params, "completeness", filters?.completeness);
  appendIfPresent(params, "drive_status", filters?.drive_status);
  appendIfPresent(params, "rexan_status", filters?.rexan_status);
  appendIfPresent(params, "currency", filters?.currency);
  appendIfPresent(params, "amount_min", filters?.amount_min);
  appendIfPresent(params, "amount_max", filters?.amount_max);
  appendIfPresent(params, "sort", filters?.sort);
  const query = params.toString();
  return `/requests/payment-queue${query ? `?${query}` : ""}`;
}

export function getRenditionsPath(filters?: RenditionsInboxFilters): string {
  const params = new URLSearchParams();
  appendIfPresent(params, "page", filters?.page);
  appendIfPresent(params, "limit", filters?.limit);
  appendIfPresent(params, "status", filters?.status);
  appendIfPresent(params, "search", filters?.search);
  appendIfPresent(params, "due_from", filters?.due_from);
  appendIfPresent(params, "due_to", filters?.due_to);
  appendIfPresent(params, "deadline_from", filters?.deadline_from);
  appendIfPresent(params, "deadline_to", filters?.deadline_to);
  appendIfPresent(params, "deadline_bucket", filters?.deadline_bucket);
  appendIfPresent(params, "bucket", filters?.bucket);
  appendIfPresent(params, "sort", filters?.sort);
  appendIfPresent(params, "direction", filters?.direction);
  appendIfPresent(params, "work_scope", filters?.work_scope);
  appendIfPresent(params, "assignee_id", filters?.assignee_id);
  const query = params.toString();
  return `/requests/renditions${query ? `?${query}` : ""}`;
}

export function getRenditionCountsPath(
  filters?: Omit<
    RenditionsInboxFilters,
    "status" | "bucket" | "page" | "limit"
  >,
): string {
  const params = new URLSearchParams();
  appendIfPresent(params, "search", filters?.search);
  appendIfPresent(params, "due_from", filters?.due_from);
  appendIfPresent(params, "due_to", filters?.due_to);
  appendIfPresent(params, "deadline_from", filters?.deadline_from);
  appendIfPresent(params, "deadline_to", filters?.deadline_to);
  appendIfPresent(params, "sort", filters?.sort);
  appendIfPresent(params, "direction", filters?.direction);
  appendIfPresent(params, "work_scope", filters?.work_scope);
  appendIfPresent(params, "assignee_id", filters?.assignee_id);
  const query = params.toString();
  return `/requests/renditions/counts${query ? `?${query}` : ""}`;
}

type GiofWorkFilterFields = {
  work_scope?: GiofWorkScope;
  assignee_id?: string;
};

export function withoutGiofWorkFilters<T extends GiofWorkFilterFields>(
  filters: T,
): Omit<T, keyof GiofWorkFilterFields> {
  const {
    work_scope: _workScope,
    assignee_id: _assigneeId,
    ...legacyFilters
  } = filters;
  return legacyFilters;
}

function isLegacyGiofFilterRejection(error: unknown): boolean {
  if (!(error instanceof ApiRequestError) || error.status !== 400) return false;
  const messages = Array.isArray(error.body.message)
    ? error.body.message
    : [error.body.message];
  return messages.some((message) =>
    /property (work_scope|assignee_id) should not exist/i.test(message),
  );
}

export async function fetchGiofCompatibleQueue<T>(
  currentRequest: () => Promise<T>,
  legacyRequest: () => Promise<T>,
): Promise<T> {
  try {
    return await currentRequest();
  } catch (error) {
    if (!isLegacyGiofFilterRejection(error)) throw error;
    return legacyRequest();
  }
}

export function getStartAdvanceSettlementPath(requestId: string, response?: ReviewActionResponse): string {
  return `/requests/${requestId}/start-advance-settlement${response === "receipt" ? "?response=receipt" : ""}`;
}

export function getSettlementContextPath(requestId: string): string {
  return `/requests/${requestId}/settlement-context`;
}

export function getRenditionReportPath(requestId: string): string {
  return `/requests/${requestId}/rendition-report`;
}

export function useRequests(
  filters?: RequestsListFilters,
  options?: UseRequestsOptions,
) {
  const pageFilter = filters?.page;
  const limitFilter = filters?.limit;
  const statusFilter = filters?.status;
  const statusesFilter = filters?.statuses?.join(",") ?? "";
  const requestTypeFilter = filters?.request_type;
  const planningLineFilter = filters?.budget_planning_line_id;
  const orgUnitFilter = filters?.org_unit_id;
  const requesterFilter = filters?.requester_id;
  const dateFromFilter = filters?.date_from;
  const dateToFilter = filters?.date_to;
  const dateFieldFilter = filters?.date_field;
  const hasDocumentsFilter = filters?.has_documents;
  const driveSyncStatusFilter = filters?.drive_sync_status;
  const searchFilter = filters?.search;
  const scopeFilter = filters?.scope;

  const resource = useCachedResource<RequestsListResponse>({
    enabled: options?.enabled,
    key: [QUERY_TAGS.REQUESTS, "list", filters ?? {}],
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.REQUESTS],
    keepPreviousData: options?.keepPreviousData,
    cacheMode: options?.cacheMode,
    errorMessage: "Error al cargar solicitudes",
    queryFn: (signal) =>
      fetchGiofCompatibleQueue(
        () =>
          api.get<RequestsListResponse>(getRequestsPath(filters), { signal }),
        () =>
          api.get<RequestsListResponse>(
            getRequestsPath(
              filters ? withoutGiofWorkFilters(filters) : filters,
            ),
            { signal },
          ),
      ),
  });
  const data = resource.data;

  return {
    requests: data?.requests ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? pageFilter ?? 1,
    limit: data?.limit ?? limitFilter ?? 20,
    statusCounts: data?.status_counts,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

export function useRequestReview(
  filters: RequestReviewFilters = {},
  options?: UseRequestsOptions,
) {
  const normalizedFilters = normalizeRequestReviewFilters(filters);
  const resource = useCachedResource<RequestReviewResponse>({
    enabled: options?.enabled,
    key: getRequestReviewQueryKey(normalizedFilters),
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.REQUESTS],
    keepPreviousData: options?.keepPreviousData,
    cacheMode: options?.cacheMode,
    errorMessage: "Error al cargar solicitudes para revisión",
    queryFn: (signal) =>
      api.get<RequestReviewResponse>(getRequestReviewPath(normalizedFilters), {
        signal,
      }),
  });
  const data = resource.data;

  return {
    requests: data?.requests ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? normalizedFilters.page ?? 1,
    limit: data?.limit ?? normalizedFilters.limit ?? 20,
    summary: data?.summary ?? null,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

export function usePaymentQueue(
  filters?: PaymentQueueFilters,
  options?: UseRequestsOptions,
) {
  const pageFilter = filters?.page;
  const limitFilter = filters?.limit;
  const statusFilter = filters?.status;
  const pendingProofFilter = filters?.pending_proof;
  const pendingDetailsFilter = filters?.pending_details;
  const searchFilter = filters?.search;

  const resource = useCachedResource<PaymentQueueResponse>({
    enabled: options?.enabled,
    key: [QUERY_TAGS.PAYMENTS, "queue", filters ?? {}],
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.PAYMENTS, QUERY_TAGS.REQUESTS, QUERY_TAGS.DASHBOARD],
    errorMessage: "Error al cargar cola de pagos",
    queryFn: (signal) =>
      api.get<PaymentQueueResponse>(getPaymentQueuePath(filters), { signal }),
  });
  const data = resource.data;

  return {
    requests: data?.requests ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? pageFilter ?? 1,
    limit: data?.limit ?? limitFilter ?? 50,
    summary: data?.summary ?? null,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    isPreviousData: resource.isPreviousData,
    error: resource.error,
    refetch: resource.refetch,
  };
}

export function useRenditionsInbox(
  filters?: RenditionsInboxFilters,
  options?: UseRequestsOptions,
) {
  const pageFilter = filters?.page;
  const limitFilter = filters?.limit;
  const statusFilter = filters?.status;
  const bucketFilter = filters?.bucket;
  const searchFilter = filters?.search;
  const dueFromFilter = filters?.due_from;
  const dueToFilter = filters?.due_to;
  const sortFilter = filters?.sort;
  const directionFilter = filters?.direction;

  const resource = useCachedResource<RenditionsInboxResponse>({
    enabled: options?.enabled,
    key: [QUERY_TAGS.RENDITIONS, "inbox", filters ?? {}],
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.RENDITIONS, QUERY_TAGS.REQUESTS, QUERY_TAGS.DASHBOARD],
    errorMessage: "Error al cargar rendiciones",
    queryFn: (signal) =>
      fetchGiofCompatibleQueue(
        () =>
          api.get<RenditionsInboxResponse>(getRenditionsPath(filters), {
            signal,
          }),
        () =>
          api.get<RenditionsInboxResponse>(
            getRenditionsPath(
              filters ? withoutGiofWorkFilters(filters) : filters,
            ),
            { signal },
          ),
      ),
  });
  const data = resource.data;

  return {
    renditions: data?.renditions ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? pageFilter ?? 1,
    limit: data?.limit ?? limitFilter ?? 20,
    counts: data?.counts,
    summary: data?.summary ?? null,
    facets: data?.facets ?? null,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

export function useRenditionCounts(
  filters?: Omit<
    RenditionsInboxFilters,
    "status" | "bucket" | "page" | "limit"
  >,
) {
  const resource = useCachedResource<RenditionInboxCounts>({
    key: [QUERY_TAGS.RENDITIONS, "counts", filters ?? {}],
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.RENDITIONS, QUERY_TAGS.REQUESTS, QUERY_TAGS.DASHBOARD],
    errorMessage: "Error al cargar resumen de rendiciones",
    queryFn: () =>
      fetchGiofCompatibleQueue(
        () => api.get<RenditionInboxCounts>(getRenditionCountsPath(filters)),
        () =>
          api.get<RenditionInboxCounts>(
            getRenditionCountsPath(
              filters ? withoutGiofWorkFilters(filters) : filters,
            ),
          ),
      ),
  });

  return {
    counts: resource.data,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

export function useRegisterPayment() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const registerPayment = async (
    requestId: string,
    input: RegisterPaymentInput,
    operationalContext?: GiofWorkLease,
  ): Promise<RegisterPaymentResponse> => {
    setIsLoading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("paid_at", input.paid_at);
      formData.append("operation_reference", input.operation_reference);
      formData.append("amount_paid", String(input.amount_paid));
      if (input.bank_commission !== undefined) {
        formData.append("bank_commission", String(input.bank_commission));
      }
      if (input.notes?.trim()) {
        formData.append("notes", input.notes.trim());
      }
      formData.append("proof", input.proof);
      if (
        !operationalContext ||
        !isGiofLeaseCurrent(operationalContext, {
          requestId,
          pool: GIOF_WORK_POOL.PAYMENT,
          assignmentVersion: operationalContext.assignmentVersion,
        })
      ) {
        throw new Error(
          "La sesión de pago no está vigente. Cierra esta ventana y vuelve a Procesar desde la cola.",
        );
      }
      const result = await api.postForm<RegisterPaymentResponse>(
        `/requests/${requestId}/register-payment`,
        formData,
        {
          headers: {
            "x-giof-assignment-version": operationalContext.assignmentVersion,
            "x-giof-lease-token": operationalContext.token,
          },
        },
      );
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError =
        e instanceof Error ? e : new Error("Error al registrar pago");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { registerPayment, isLoading, error };
}

export function useRejectApprovedPayment() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const inFlightRef = useRef<Promise<ReviewActionReceipt> | null>(
    null,
  );

  const rejectApprovedPayment = (
    requestId: string,
    input: RejectApprovedPaymentDto,
    lease: GiofWorkLease,
  ): Promise<ReviewActionReceipt> => {
    if (inFlightRef.current) return inFlightRef.current;

    setIsLoading(true);
    setError(null);
    const request = submitApprovedPaymentRejection(requestId, input, lease, "receipt")
      .then((result) => {
        invalidateRequestDomain(requestId);
        return result;
      })
      .catch((caught: unknown) => {
        const nextError =
          caught instanceof Error
            ? caught
            : new Error("No se pudo rechazar el pago");
        setError(nextError);
        throw caught;
      })
      .finally(() => {
        inFlightRef.current = null;
        setIsLoading(false);
      });
    inFlightRef.current = request;
    return request;
  };

  return { rejectApprovedPayment, isLoading, error };
}

export function useRetryRexanActivation() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const retryRexanActivation = async (
    requestId: string,
  ): Promise<RexanActivation> => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.post<RexanActivation>(
        `/requests/${requestId}/rexan-activation/retry`,
        {},
      );
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError =
        e instanceof Error
          ? e
          : new Error("No se pudo reintentar la activación de rendición");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };
  return { retryRexanActivation, isLoading, error };
}

export function useRetryDrivePaymentProjection() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const retryDrivePaymentProjection = async (
    paymentId: string,
    reason: string,
  ): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      await api.post(`/request-payments/${paymentId}/drive-projection/retry`, {
        reason: reason.trim(),
      });
      invalidateRequestCaches();
    } catch (caught) {
      const nextError =
        caught instanceof Error
          ? caught
          : new Error("No se pudo reintentar la proyección de Drive");
      setError(nextError);
      throw caught;
    } finally {
      setIsLoading(false);
    }
  };

  return { retryDrivePaymentProjection, isLoading, error };
}

export function useBulkMarkPaid() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const bulkMarkPaid = async (
    input: BulkMarkPaidInput,
  ): Promise<BulkMarkPaidResponse> => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.post<BulkMarkPaidResponse>(
        "/requests/bulk/mark-paid",
        input,
      );
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError =
        e instanceof Error ? e : new Error("Error al marcar pagos");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { bulkMarkPaid, isLoading, error };
}

export function useCompletePaymentDetails() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const completePaymentDetails = async (
    paymentId: string,
    input: CompletePaymentDetailsInput,
  ): Promise<CompletePaymentDetailsResponse> => {
    setIsLoading(true);
    setError(null);
    try {
      const formData = new FormData();
      if (input.command_id) formData.append("command_id", input.command_id);
      if (input.final_fx_rate !== undefined)
        formData.append("final_fx_rate", input.final_fx_rate);
      if (input.final_fx_confirmed !== undefined)
        formData.append("final_fx_confirmed", String(input.final_fx_confirmed));
      if (input.proof) formData.append("proof", input.proof);
      if (input.operation_reference?.trim())
        formData.append(
          "operation_reference",
          input.operation_reference.trim(),
        );
      if (input.bank_commission !== undefined)
        formData.append("bank_commission", String(input.bank_commission));
      if (input.notes?.trim()) formData.append("notes", input.notes.trim());
      if (input.proof_document_id?.trim())
        formData.append("proof_document_id", input.proof_document_id.trim());
      const browserHashDuration = input.browser_hash_duration_ms;
      const options =
        typeof browserHashDuration === "number" &&
        Number.isFinite(browserHashDuration)
          ? {
              headers: {
                "x-payment-proof-hash-duration-ms": String(
                  Math.round(
                    Math.min(60_000, Math.max(0, browserHashDuration)),
                  ),
                ),
              },
            }
          : undefined;
      return await api.patchForm<CompletePaymentDetailsResponse>(
        `/request-payments/${paymentId}/details`,
        formData,
        options,
      );
    } catch (e) {
      const nextError =
        e instanceof Error ? e : new Error("Error al completar datos del pago");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { completePaymentDetails, isLoading, error };
}

export async function attachPaymentProof(
  paymentId: string,
  input: AttachPaymentProofInput,
): Promise<PaymentRequest> {
  const formData = new FormData();
  if (input.proof) formData.append("proof", input.proof);
  if (input.proof_document_id?.trim())
    formData.append("proof_document_id", input.proof_document_id.trim());
  if (input.operation_reference?.trim())
    formData.append("operation_reference", input.operation_reference.trim());
  if (input.paid_at?.trim()) formData.append("paid_at", input.paid_at.trim());
  if (input.amount_paid !== undefined)
    formData.append("amount_paid", String(input.amount_paid));
  if (input.notes?.trim()) formData.append("notes", input.notes.trim());
  const result = await api.postForm<PaymentRequest>(
    `/request-payments/${paymentId}/proofs`,
    formData,
  );
  invalidateRequestCaches();
  return result;
}

export function useAttachPaymentProof() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const submitPaymentProof = async (
    paymentId: string,
    input: AttachPaymentProofInput,
  ): Promise<PaymentRequest> => {
    setIsLoading(true);
    setError(null);
    try {
      return await attachPaymentProof(paymentId, input);
    } catch (e) {
      const nextError =
        e instanceof Error
          ? e
          : new Error("Error al guardar la constancia de pago");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { attachPaymentProof: submitPaymentProof, isLoading, error };
}

export function useStartAdvanceSettlement<T extends ReviewActionResponse = "full">(response?: T) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const startAdvanceSettlement = async (
    requestId: string,
  ): Promise<ReviewActionResult<T>> => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.post<ReviewActionResult<T>>(
        getStartAdvanceSettlementPath(requestId, response),
      );
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError =
        e instanceof Error ? e : new Error("Error al iniciar la rendición");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { startAdvanceSettlement, isLoading, error };
}

export function useSettlementContext(requestId?: string, enabled = true) {
  const [context, setContext] = useState<SettlementContextResponse | null>(
    null,
  );
  const hasLoadedContextRef = useRef(false);
  const [isInitialLoading, setIsInitialLoading] = useState(
    Boolean(requestId && enabled),
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);

  const refetch = useCallback(
    async (options?: RequestResourceRefetchOptions) => {
      if (!requestId || !enabled || authIsLoading || !accessToken) return;
      const background =
        options?.background === true || hasLoadedContextRef.current;
      setIsInitialLoading(!background);
      setIsRefreshing(background);
      setError(null);
      try {
        setContext(
          await api.get<SettlementContextResponse>(
            getSettlementContextPath(requestId),
          ),
        );
        hasLoadedContextRef.current = true;
      } catch (e) {
        setError(
          e instanceof Error
            ? e
            : new Error("Error al cargar el contexto de rendición"),
        );
      } finally {
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [accessToken, authIsLoading, enabled, requestId],
  );

  useEffect(() => {
    if (!requestId || !enabled) {
      setContext(null);
      hasLoadedContextRef.current = false;
      setError(null);
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }
    if (authIsLoading || !accessToken) return;
    void refetch();
  }, [accessToken, authIsLoading, enabled, refetch, requestId]);

  return {
    context,
    data: context,
    isInitialLoading,
    isRefreshing,
    isLoading: isInitialLoading,
    error,
    refetch,
  };
}

export function useRequestDocuments(
  requestId?: string,
  options?: Pick<UseRequestsOptions, "enabled">,
) {
  const enabled = options?.enabled ?? true;
  const [documents, setDocuments] = useState<RequestDocument[]>([]);
  const hasLoadedDocumentsRef = useRef(false);
  const fetchedDocumentsIdentityRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadedIdentityRef = useRef<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(
    Boolean(requestId && enabled),
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => Boolean(state.accessToken));
  useAuthStore((state) => state.user);
  useAuthStore((state) => state.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const identity = stableSerialize([session, requestId, enabled]);
  const currentIdentityRef = useRef(identity);
  currentIdentityRef.current = identity;
  const confirmedWritePendingRef = useRef(false);

  const refetch = useCallback(
    async (options?: RequestResourceRefetchOptions) => {
      if (!requestId || !enabled || authIsLoading || !accessToken) return;
      if (session !== getQueryCacheAuthNamespace()) return;
      const generation = ++generationRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const background =
        options?.background === true || hasLoadedDocumentsRef.current;
      setIsInitialLoading(!background);
      setIsRefreshing(background);
      setError(null);
      try {
        const result = await api.get<RequestDocument[]>(
          `/requests/${requestId}/documents`,
          { signal: controller.signal },
        );
        if (generation !== generationRef.current || controller.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        setDocuments(result);
        fetchedDocumentsIdentityRef.current = identity;
        confirmedWritePendingRef.current = false;
        loadedIdentityRef.current = identity;
        hasLoadedDocumentsRef.current = true;
      } catch (e) {
        if (generation !== generationRef.current || controller.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        const failure = e instanceof Error ? e : new Error("Error al cargar documentos");
        setError(confirmedWritePendingRef.current
          ? new Error(`Archivo guardado; sincronización pendiente. Reintenta la lectura sin volver a adjuntar. ${failure.message}`)
          : failure);
        // Los callers de cargas necesitan distinguir commit de sincronización; el refetch legacy conserva su contrato.
        if (options?.throwOnError) throw failure;
      } finally {
        if (generation !== generationRef.current) return;
        if (abortControllerRef.current === controller) abortControllerRef.current = null;
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [accessToken, authIsLoading, enabled, requestId, session, identity],
  );

  useEffect(() => {
    setDocuments([]);
    hasLoadedDocumentsRef.current = false;
    confirmedWritePendingRef.current = false;
    setError(null);
    if (!requestId || !enabled || authIsLoading || !accessToken) {
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }
    void refetch();
    return () => {
      generationRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [accessToken, authIsLoading, enabled, refetch, requestId, identity]);

  const upsertDocument = (document: RequestDocument): void => {
    if (currentIdentityRef.current !== identity || document.payment_request_id !== requestId || session !== getQueryCacheAuthNamespace() || !accessToken || !enabled) return;
    generationRef.current += 1;
    abortControllerRef.current?.abort();
    loadedIdentityRef.current = identity;
    hasLoadedDocumentsRef.current = true;
    confirmedWritePendingRef.current = true;
    setDocuments((current) => upsertById(current, document));
    setIsInitialLoading(false);
    setIsRefreshing(false);
  };
  const removeDocument = (documentId: string): void => {
    if (currentIdentityRef.current !== identity || session !== getQueryCacheAuthNamespace() || !accessToken || !enabled) return;
    generationRef.current += 1;
    abortControllerRef.current?.abort();
    setDocuments((current) =>
      current.filter((document) => document.id !== documentId),
    );
    setIsInitialLoading(false);
    setIsRefreshing(false);
  };

  return {
    documents: accessToken && enabled && loadedIdentityRef.current === identity ? documents : [],
    hasFetched: Boolean(accessToken && enabled && !authIsLoading && !confirmedWritePendingRef.current && fetchedDocumentsIdentityRef.current === identity && loadedIdentityRef.current === identity),
    data: accessToken && enabled && loadedIdentityRef.current === identity ? documents : [],
    isInitialLoading,
    isRefreshing,
    isLoading: isInitialLoading,
    error,
    refetch,
    upsertDocument,
    removeDocument,
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function useSupplierDocumentEvidence(
  requestId?: string,
  requestType?: RequestType | null,
  options?: Pick<UseRequestsOptions, "enabled">,
) {
  const enabled =
    (options?.enabled ?? true) &&
    Boolean(requestId) &&
    requestType === REQUEST_TYPE.SUPPLIER_PAYMENT;
  const [evidence, setEvidence] =
    useState<SupplierDocumentEvidenceProjection | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(enabled);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const hasLoadedRef = useRef(false);
  const generationRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);
  const session = useAuthStore(() => getQueryCacheAuthNamespace());
  const identity = `${session}:${requestId}:${enabled}:${Boolean(accessToken)}:${authIsLoading}`;
  const identityRef = useRef(identity);
  const currentIdentityRef = useRef(identity);
  currentIdentityRef.current = identity;
  const visibleEvidence = identityRef.current === identity ? evidence : null;

  const retry = useCallback(async (): Promise<void> => {
    if (!requestId || !enabled || authIsLoading || !accessToken) return;
    const generation = ++generationRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    if (identityRef.current !== identity) {
      identityRef.current = identity;
      hasLoadedRef.current = false;
      setEvidence(null);
    }
    const background = hasLoadedRef.current;
    setIsInitialLoading(!background);
    setIsRefreshing(background);
    setError(null);

    try {
      const response = await api.get<unknown>(
        `/requests/${requestId}/document-evidence`,
        { signal: controller.signal },
      );
      if (generation !== generationRef.current || currentIdentityRef.current !== identity || session !== getQueryCacheAuthNamespace()) return;
      setEvidence(parseSupplierDocumentEvidence(response));
      hasLoadedRef.current = true;
    } catch (caught) {
      if (
        generation !== generationRef.current ||
        currentIdentityRef.current !== identity || session !== getQueryCacheAuthNamespace() ||
        controller.signal.aborted ||
        isAbortError(caught)
      ) {
        return;
      }
      setError(
        caught instanceof Error
          ? caught
          : new Error("No se pudo confirmar el estado de los documentos."),
      );
    } finally {
      if (generation === generationRef.current) {
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [accessToken, authIsLoading, enabled, requestId, identity, session]);

  useEffect(() => {
    if (!enabled || authIsLoading || !accessToken) {
      generationRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      hasLoadedRef.current = false;
      identityRef.current = identity;
      setEvidence(null);
      setError(null);
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }
    void retry();
    return () => {
      generationRef.current += 1;
      abortControllerRef.current?.abort();
    };
  }, [accessToken, authIsLoading, enabled, retry, identity]);

  const commitEvidence = (
    nextEvidence: SupplierDocumentEvidenceProjection,
  ): void => {
    if (currentIdentityRef.current !== identity || session !== getQueryCacheAuthNamespace() || !enabled || authIsLoading || !accessToken) return;
    generationRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    hasLoadedRef.current = true;
    identityRef.current = identity;
    setEvidence(parseSupplierDocumentEvidence(nextEvidence));
    setError(null);
    setIsInitialLoading(false);
    setIsRefreshing(false);
  };

  const isBlocking =
    enabled &&
    (isInitialLoading ||
      isRefreshing ||
      error !== null ||
      visibleEvidence === null ||
      !visibleEvidence.primary_satisfied ||
      visibleEvidence.state !== SUPPLIER_DOCUMENT_PROJECTION_STATE.READY);

  return {
    evidence: visibleEvidence,
    data: visibleEvidence,
    isInitialLoading,
    isRefreshing,
    isLoading: isInitialLoading,
    isBlocking,
    error,
    retry,
    refetch: retry,
    commitEvidence,
  };
}

export function useRequestReceiptReviews(
  requestId?: string,
  options?: Pick<UseRequestsOptions, "enabled">,
) {
  const enabled = options?.enabled ?? true;
  const [receipts, setReceipts] = useState<RequestReceiptReview[]>([]);
  const hasLoadedReceiptsRef = useRef(false);
  const fetchedReceiptsIdentityRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadedIdentityRef = useRef<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(
    Boolean(requestId && enabled),
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => Boolean(state.accessToken));
  useAuthStore((state) => state.user);
  useAuthStore((state) => state.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const identity = stableSerialize([session, requestId, enabled]);

  const refetch = useCallback(
    async (options?: RequestResourceRefetchOptions) => {
      if (!requestId || !enabled || authIsLoading || !accessToken) return;
      if (session !== getQueryCacheAuthNamespace()) return;
      const generation = ++generationRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const background =
        options?.background === true || hasLoadedReceiptsRef.current;
      setIsInitialLoading(!background);
      setIsRefreshing(background);
      setError(null);
      try {
        const result = await api.get<RequestReceiptReview[]>(
          `/requests/${requestId}/receipts`,
          { signal: controller.signal },
        );
        if (generation !== generationRef.current || controller.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        setReceipts(result);
        fetchedReceiptsIdentityRef.current = identity;
        loadedIdentityRef.current = identity;
        hasLoadedReceiptsRef.current = true;
      } catch (e) {
        if (generation !== generationRef.current || controller.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        setError(
          e instanceof Error
            ? e
            : new Error("Error al cargar lectura automática de comprobantes"),
        );
      } finally {
        if (generation !== generationRef.current) return;
        if (abortControllerRef.current === controller) abortControllerRef.current = null;
        setIsInitialLoading(false);
        setIsRefreshing(false);
      }
    },
    [accessToken, authIsLoading, enabled, requestId, session, identity],
  );

  useEffect(() => {
    setReceipts([]);
    hasLoadedReceiptsRef.current = false;
    setError(null);
    if (!requestId || !enabled || authIsLoading || !accessToken) {
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }
    void refetch();
    return () => {
      generationRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [accessToken, authIsLoading, enabled, refetch, requestId, identity]);

  const upsertReceipt = (receipt: RequestReceiptReview): void => {
    if (session !== getQueryCacheAuthNamespace() || !accessToken || !enabled) return;
    generationRef.current += 1;
    abortControllerRef.current?.abort();
    loadedIdentityRef.current = identity;
    hasLoadedReceiptsRef.current = true;
    setIsInitialLoading(false);
    setIsRefreshing(false);
    setReceipts((current) => {
      const existingIndex = current.findIndex(
        (candidate) => candidate.receipt.id === receipt.receipt.id,
      );
      if (existingIndex === -1) return [...current, receipt];
      return current.map((candidate, index) =>
        index === existingIndex ? receipt : candidate,
      );
    });
  };

  return {
    receipts: accessToken && enabled && loadedIdentityRef.current === identity ? receipts : [],
    hasFetched: Boolean(accessToken && enabled && !authIsLoading && fetchedReceiptsIdentityRef.current === identity && loadedIdentityRef.current === identity),
    data: accessToken && enabled && loadedIdentityRef.current === identity ? receipts : [],
    isInitialLoading,
    isRefreshing,
    isLoading: isInitialLoading,
    error,
    refetch,
    upsertReceipt,
  };
}

export function useRequestRenditionReport(requestId?: string, enabled = true) {
  const [report, setReport] = useState<RequestRenditionReport | null>(null);
  const hasLoadedReportRef = useRef(false);
  const [isInitialLoading, setIsInitialLoading] = useState(
    Boolean(requestId && enabled),
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);
  useAuthStore((state) => state.user);
  useAuthStore((state) => state.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const reportIdentity = `${session}:${requestId}:${enabled}:${Boolean(accessToken)}`;
  const reportIdentityRef = useRef({ key: reportIdentity });
  const loadedReportIdentityRef = useRef<string | null>(null);
  if (reportIdentityRef.current.key !== reportIdentity) reportIdentityRef.current = { key: reportIdentity };
  const reportReadSequence = useRef(0);
  const reportAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    setReport(null);
    loadedReportIdentityRef.current = null;
    hasLoadedReportRef.current = false;
    setError(null);
    return () => { reportReadSequence.current += 1; reportAbortRef.current?.abort(); };
  }, [reportIdentity]);

  const fetchReport = useCallback(
    async (options?: RequestResourceRefetchOptions, throwOnError = false) => {
      if (!requestId || !enabled || authIsLoading || !accessToken || session !== getQueryCacheAuthNamespace()
        || reportIdentityRef.current.key !== reportIdentity) return;
      const identity = reportIdentityRef.current;
      const sequence = ++reportReadSequence.current;
      reportAbortRef.current?.abort();
      const controller = new AbortController();
      reportAbortRef.current = controller;
      const namespace = getQueryCacheAuthNamespace();
      const current = () => !controller.signal.aborted && reportIdentityRef.current === identity && sequence === reportReadSequence.current && namespace === getQueryCacheAuthNamespace();
      const background =
        options?.background === true || hasLoadedReportRef.current;
      setIsInitialLoading(!background);
      setIsRefreshing(background);
      setError(null);
      try {
        const fresh = await api.get<RequestRenditionReport>(getRenditionReportPath(requestId), { signal: controller.signal });
        if (!current()) return;
        setReport(fresh);
        loadedReportIdentityRef.current = identity.key;
        hasLoadedReportRef.current = true;
        return fresh;
      } catch (e) {
        if (!current()) return;
        const nextError =
          e instanceof Error
            ? e
            : new Error("Error al cargar informe de rendición");
        setError(nextError);
        if (throwOnError) throw nextError;
      } finally {
        if (current()) {
          setIsInitialLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [accessToken, authIsLoading, enabled, requestId, session, reportIdentity],
  );

  const refetch = useCallback(
    async (options?: RequestResourceRefetchOptions): Promise<void> => { await fetchReport(options); },
    [fetchReport],
  );

  const refetchOrThrow = useCallback(
    (options?: RequestResourceRefetchOptions) => fetchReport(options, true),
    [fetchReport],
  );

  useEffect(() => {
    if (!requestId || !enabled) {
      setReport(null);
      hasLoadedReportRef.current = false;
      setError(null);
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }
    if (authIsLoading || !accessToken) return;
    void refetch();
  }, [accessToken, authIsLoading, enabled, refetch, requestId, reportIdentity]);

  const canUpdateReport = () => Boolean(accessToken && enabled && session === getQueryCacheAuthNamespace()
    && reportIdentityRef.current.key === reportIdentity);
  const cancelReportRead = () => {
    reportReadSequence.current += 1; reportAbortRef.current?.abort();
    setIsInitialLoading(false); setIsRefreshing(false);
  };
  const replaceReport = (nextReport: RequestRenditionReport): void => {
    if (!canUpdateReport()) return;
    cancelReportRead();
    loadedReportIdentityRef.current = reportIdentity;
    hasLoadedReportRef.current = true;
    setReport(nextReport);
  };
  const upsertReportRow = (row: RequestRenditionRow): void => {
    if (!canUpdateReport() || loadedReportIdentityRef.current !== reportIdentity) return;
    cancelReportRead();
    hasLoadedReportRef.current = true;
    setReport((current) =>
      current ? { ...current, rows: upsertById(current.rows, row) } : current,
    );
  };
  const removeReportRow = (rowId: string): void => {
    if (!canUpdateReport() || loadedReportIdentityRef.current !== reportIdentity) return;
    cancelReportRead();
    setReport((current) =>
      current
        ? { ...current, rows: current.rows.filter((row) => row.id !== rowId) }
        : current,
    );
  };

  return {
    report: loadedReportIdentityRef.current === reportIdentity && accessToken && enabled ? report : null,
    data: loadedReportIdentityRef.current === reportIdentity && accessToken && enabled ? report : null,
    isInitialLoading,
    isRefreshing,
    isLoading: isInitialLoading,
    error,
    refetch,
    refetchOrThrow,
    replaceReport,
    upsertReportRow,
    removeReportRow,
  };
}

// The requester who owns the rendition (an administrator included) marks it while it is still editable; any GIOF operational role keeps
// the capability it has, under the same assignment rule as the rest of its operation.
export function canDeclareRenditionZeroExpense(request: Pick<PaymentRequest, "id" | "giof_work" | "request_type" | "status" | "requester_id">): boolean {
  const { user, accessToken, isLoading } = useAuthStore.getState();
  const work = request.giof_work;
  if (!isLoading && accessToken && user && isOwnerOnlyRequestRole(user.role?.code)
    && request.requester_id === user.id && request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
    && (request.status === REQUEST_STATUS.DRAFT || request.status === REQUEST_STATUS.OBSERVED)) return true;
  return Boolean(!isLoading && accessToken && user && isGiofOperationalRole(user.role?.code)
    && request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
    && request.status !== REQUEST_STATUS.PAID && work?.pool === GIOF_WORK_POOL.REXAN
    && canEditAssignedGiofWork(work, user.id) && !work.readOnly
    && isGiofLeaseCurrent(getGiofLeaseCredential(request.id), {
      requestId: request.id, pool: GIOF_WORK_POOL.REXAN,
      assignmentVersion: work.assignmentVersion, ownerId: user.id,
    }));
}

export function useRequestRenditionReportActions() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const validationAbortRef = useRef<AbortController | null>(null);
  const actor = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  useEffect(() => () => validationAbortRef.current?.abort(), [actor, accessToken]);

  async function run<T>(
    fallbackMessage: string,
    action: () => Promise<T>,
  ): Promise<T> {
    setIsLoading(true);
    setError(null);
    try {
      const result = await action();
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError = e instanceof Error ? e : new Error(fallbackMessage);
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  }

  async function runWithTimeout<T>(
    fallbackMessage: string,
    action: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const signal = AbortSignal.timeout(RENDITION_ACTION_TIMEOUT_MS);
    return run(fallbackMessage, async () => {
      try {
        return await action(signal);
      } catch (error) {
        if (
          signal.aborted ||
          (error instanceof DOMException &&
            (error.name === "AbortError" || error.name === "TimeoutError"))
        ) {
          throw new RenditionActionTimeoutError();
        }
        throw error;
      }
    });
  }

  return {
    isLoading,
    error,
    addReceiptRow: (
      requestId: string,
      receiptId: string,
      requestAllocationId?: string,
    ) =>
      runWithTimeout("Error al agregar comprobante al informe", (signal) =>
        api.post<RequestRenditionRow>(
          `${getRenditionReportPath(requestId)}/rows/from-receipt/${receiptId}`,
          requestAllocationId
            ? { request_allocation_id: requestAllocationId }
            : {},
          { signal },
        ),
      ),
    createManualRow: (
      requestId: string,
      input: CreateManualRenditionRowInput,
    ) =>
      run("Error al agregar fila manual al informe", () =>
        api.post<RequestRenditionRow>(
          `${getRenditionReportPath(requestId)}/rows/manual`,
          input,
        ),
      ),
    updateRow: (
      requestId: string,
      rowId: string,
      input: UpdateRenditionRowInput,
    ) =>
      run("Error al actualizar fila del informe", () =>
        api.patch<RequestRenditionRow>(
          `${getRenditionReportPath(requestId)}/rows/${rowId}`,
          input,
        ),
      ),
    deleteRow: (requestId: string, rowId: string) =>
      run("Error al quitar fila del informe", () =>
        api.delete<RequestRenditionRow>(
          `${getRenditionReportPath(requestId)}/rows/${rowId}`,
        ),
      ),
    validateReport: (requestId: string, input?: ValidateRenditionReportInput, request?: import("@/types/requests").RequestReadRequest) =>
      run("Error al validar informe de rendición", async () => {
        if (input?.zero_expense_allocation_ids === undefined) {
          return api.post<RequestRenditionValidationResponse>(`${getRenditionReportPath(requestId)}/validate`, undefined, undefined);
        }
        if (!request || request.id !== requestId || !canDeclareRenditionZeroExpense(request)
          || input.zero_expense_allocation_ids.some((id) => !request.allocations?.some((allocation) => allocation.id === id))) {
          throw new Error("La declaración requiere la asignación GIOF y un lease vigente de esta rendición.");
        }
        const initialUser = useAuthStore.getState().user;
        const initialToken = useAuthStore.getState().accessToken;
        const controller = new AbortController();
        validationAbortRef.current = controller;
        try {
          const result = await api.post<RequestRenditionValidationResponse>(
            `${getRenditionReportPath(requestId)}/validate`, input,
            { signal: controller.signal, retryUnauthorized: false },
          );
          controller.signal.throwIfAborted();
          if (useAuthStore.getState().user !== initialUser || useAuthStore.getState().accessToken !== initialToken
            || !canDeclareRenditionZeroExpense(request)) throw new DOMException("Contexto de validación cambió", "AbortError");
          return result;
        } finally {
          if (validationAbortRef.current === controller) validationAbortRef.current = null;
        }
      }),
    generateReport: (requestId: string) =>
      runWithTimeout("Error al generar informe de rendición", async (signal) => {
        try {
          return await api.post<RequestRenditionGenerateResponse>(
          `${getRenditionReportPath(requestId)}/generate`,
          undefined,
          { signal },
          );
        } catch (error) {
          if (error instanceof TypeError) throw new RenditionGenerationTransportError();
          throw error;
        }
      }),
    upsertLineReturn: (
      requestId: string,
      allocationId: string,
      input: UpsertRenditionLineReturnInput,
    ) =>
      run("Error al guardar devolución de línea POA", () =>
        api.patch<RequestRenditionReport>(
          `${getRenditionReportPath(requestId)}/line-returns/${allocationId}`,
          input,
        ),
      ),
    deleteLineReturn: (requestId: string, allocationId: string) =>
      run("Error al quitar devolución de línea POA", () =>
        api.delete<{ deleted: true }>(
          `${getRenditionReportPath(requestId)}/line-returns/${allocationId}`,
        ),
      ),
  };
}

export function useUpdateRequestReceiptReview() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const operationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
    };
  }, []);

  const updateReceiptReview = async (
    requestId: string,
    receiptId: string,
    input: UpdateRequestReceiptReviewInput,
    signal?: AbortSignal,
  ): Promise<RequestReceiptReview> => {
    signal?.throwIfAborted();
    if (!mountedRef.current) {
      throw new DOMException("Review no longer active", "AbortError");
    }
    const operation = ++operationRef.current;
    const isCurrent = () =>
      mountedRef.current && operation === operationRef.current;
    const assertCurrent = () => {
      signal?.throwIfAborted();
      if (!isCurrent()) {
        throw new DOMException("Review no longer active", "AbortError");
      }
    };
    const onAbort = () => {
      if (isCurrent()) setIsLoading(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    setIsLoading(true);
    setError(null);
    try {
      assertCurrent();
      const result = await api.patch<RequestReceiptReview>(
        `/requests/${requestId}/receipts/${receiptId}`,
        input,
        ...(signal ? [{ signal }] : []),
      );
      // Aborting cannot undo an accepted PATCH. Reconcile on reopen, never
      // publish its late result or refresh caches for an obsolete operation.
      assertCurrent();
      invalidateRequestCaches();
      return result;
    } catch (e) {
      assertCurrent();
      const nextError =
        e instanceof Error
          ? e
          : new Error("Error al actualizar datos del comprobante");
      setError(nextError);
      throw e;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (isCurrent() && !signal?.aborted) setIsLoading(false);
    }
  };

  const saveAndConfirmReceipt = async (requestId: string, receiptId: string, input: SaveConfirmReceiptInput, signal: AbortSignal): Promise<SaveConfirmReceiptResult> => {
    signal.throwIfAborted();
    const result = await api.post<SaveConfirmReceiptResult>(
      `/requests/${encodeURIComponent(requestId)}/receipts/${encodeURIComponent(receiptId)}/save-and-confirm`,
      input, { signal, retryUnauthorized: false },
    );
    signal.throwIfAborted();
    invalidateRequestCaches();
    return result;
  };
  return { updateReceiptReview, saveAndConfirmReceipt, isLoading, error };
}

export function useResolveRequestReceiptDuplicate() {
  const resolveReceiptDuplicate = async (
    requestId: string,
    receiptId: string,
    input: ResolveRequestReceiptDuplicateInput,
    signal: AbortSignal,
  ): Promise<RequestReceiptReview> => {
    const reason = input.reason.trim();
    if (
      reason.length < 10 ||
      reason.length > 1000 ||
      !/^[a-f0-9]{64}$/.test(input.snapshot)
    ) {
      throw new Error("Revisa el motivo y actualiza la revisión del comprobante.");
    }
    const result = await api.post<RequestReceiptReview>(
      `/requests/${encodeURIComponent(requestId)}/receipts/${encodeURIComponent(receiptId)}/duplicate-review`,
      { action: input.action, reason, snapshot: input.snapshot },
      { signal, retryUnauthorized: false },
    );
    signal.throwIfAborted();
    invalidateRequestCaches();
    return result;
  };
  return { resolveReceiptDuplicate };
}

export function useConfirmRequestReceiptReview() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const confirmReceiptReview = async (
    requestId: string,
    receiptId: string,
  ): Promise<RequestReceiptReview> => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.post<RequestReceiptReview>(
        `/requests/${requestId}/receipts/${receiptId}/confirm`,
      );
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError =
        e instanceof Error
          ? e
          : new Error("Error al confirmar datos del comprobante");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { confirmReceiptReview, isLoading, error };
}

export function useRetryRequestReceiptOcr() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const inFlightRef = useRef(false);

  const retryReceiptOcr = async (
    requestId: string,
    receiptId: string,
    reason?: string,
  ): Promise<RequestReceiptReview> => {
    if (inFlightRef.current) throw new Error("OCR_RETRY_IN_PROGRESS");
    inFlightRef.current = true;
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.post<RequestReceiptReview>(
        `/requests/${requestId}/receipts/${receiptId}/retry-ocr`,
        reason ? { reason } : {},
      );
      invalidateRequestCaches();
      return result;
    } catch (cause) {
      const nextError =
        cause instanceof Error
          ? cause
          : new Error("No se pudo completar el reintento de lectura");
      setError(nextError);
      throw cause;
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
    }
  };

  return { retryReceiptOcr, isLoading, error };
}

export function useUploadExtraRequestDocument(
  context:
    | ExtraRequestDocumentMutationContext
    | undefined
    | (() => ExtraRequestDocumentMutationContext),
) {
  return useUploadRequestDocument((requestId, input) => {
    if (
      (input.scope_type && input.scope_type !== "REQUEST") ||
      input.request_allocation_id ||
      input.document_section
    ) {
      return Promise.reject(
        new Error("Los documentos extra solo admiten alcance de solicitud."),
      );
    }
    return uploadExtraRequestDocument(
      requestId,
      { ...input, idempotency_key: input.idempotency_key ?? "" },
      typeof context === "function" ? context() : context,
    );
  });
}

export function useUploadRequestDocument(
  sendDocument?: (
    requestId: string,
    input: UploadRequestDocumentInput,
  ) => Promise<RequestDocumentUploadResponse>,
) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const uploadDocument = async (
    requestId: string,
    input: UploadRequestDocumentInput,
  ): Promise<RequestDocumentUploadResponse> => {
    setIsLoading(true);
    setError(null);
    try {
      const sendOrdinaryDocument = async () => {
        const formData = new FormData();
        formData.append("file", input.file);
        formData.append("document_category", input.document_category);
        if (
          input.document_category === REQUEST_DOCUMENT_CATEGORY.OTHER &&
          input.display_name
        ) {
          formData.append("display_name", input.display_name);
        }
        if (
          input.scope_type &&
          input.document_category !== REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF
        ) {
          formData.append("scope_type", input.scope_type);
        }
        if (
          input.request_allocation_id &&
          input.document_category !== REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF
        ) {
          formData.append("request_allocation_id", input.request_allocation_id);
        }
        if (input.document_section) {
          formData.append("document_section", input.document_section);
        }
        if (input.metadata_json) {
          formData.append("metadata_json", JSON.stringify(input.metadata_json));
        }
        return api.postForm<RequestDocumentUploadResponse>(
          `/requests/${requestId}/documents`,
          formData,
          {
            headers: {
              "Idempotency-Key": input.idempotency_key ?? crypto.randomUUID(),
            },
          },
        );
      };
      const result = await (sendDocument
        ? sendDocument(requestId, input)
        : sendOrdinaryDocument());
      if (result.supplier_document_evidence) {
        result.supplier_document_evidence = parseSupplierDocumentEvidence(
          result.supplier_document_evidence,
        );
      }
      invalidateRequestCaches();
      return result;
    } catch (e) {
      const nextError =
        e instanceof Error ? e : new Error("Error al adjuntar documento");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { uploadDocument, isLoading, error };
}

export function useDeleteRequestDocument() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const deleteDocument = async (
    requestId: string,
    documentId: string,
  ): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      await api.delete<void>(`/requests/${requestId}/documents/${documentId}`);
      invalidateRequestCaches();
    } catch (e) {
      const nextError =
        e instanceof Error ? e : new Error("Error al eliminar documento");
      setError(nextError);
      throw e;
    } finally {
      setIsLoading(false);
    }
  };

  return { deleteDocument, isLoading, error };
}

export interface RequestPlanningLineLookupFilters {
  search?: string;
  fiscal_year_id?: string;
  org_unit_id?: string;
  planning_type?: string;
  program_id?: string;
  component_id?: string;
  operative_action_id?: string;
  category_id?: string;
  territory_id?: string;
  scope?: RequestPlanningLineScope;
}

function appendPlanningLineLookupParam(
  params: URLSearchParams,
  key: keyof RequestPlanningLineLookupFilters,
  value?: string,
): void {
  const normalized = value?.trim();
  if (normalized) params.set(key, normalized);
}

export function buildRequestPlanningLinesPath(
  filters: RequestPlanningLineLookupFilters = {},
): string {
  const params = new URLSearchParams();
  appendPlanningLineLookupParam(params, "search", filters.search);
  appendPlanningLineLookupParam(
    params,
    "fiscal_year_id",
    filters.fiscal_year_id,
  );
  appendPlanningLineLookupParam(params, "org_unit_id", filters.org_unit_id);
  appendPlanningLineLookupParam(params, "planning_type", filters.planning_type);
  appendPlanningLineLookupParam(params, "program_id", filters.program_id);
  appendPlanningLineLookupParam(params, "component_id", filters.component_id);
  appendPlanningLineLookupParam(
    params,
    "operative_action_id",
    filters.operative_action_id,
  );
  appendPlanningLineLookupParam(params, "category_id", filters.category_id);
  appendPlanningLineLookupParam(params, "territory_id", filters.territory_id);
  appendPlanningLineLookupParam(params, "scope", filters.scope);
  const query = params.toString();
  return `/requests/lookups/planning-lines${query ? `?${query}` : ""}`;
}

export function invalidateRequestCaches(): void {
  invalidateRequestDomain();
}

function normalizeLookupFilters(
  filters?: RequestPlanningLineLookupFilters | string,
): RequestPlanningLineLookupFilters {
  return typeof filters === "string" ? { search: filters } : (filters ?? {});
}

export function useRequestPlanningLines(
  filters?: RequestPlanningLineLookupFilters | string,
) {
  const [data, setData] = useState<RequestPlanningLineLookupResponse | null>(
    null,
  );
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [forceNonce, setForceNonce] = useState(0);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);
  const lookupFilters = normalizeLookupFilters(filters);
  const lookupKey = stableSerialize(lookupFilters);

  const refetch = useCallback(
    async (options?: RequestResourceRefetchOptions & { force?: boolean }) => {
      if (options?.force) setForceNonce((current) => current + 1);
      else setRefreshNonce((current) => current + 1);
    },
    [],
  );

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    let cancelled = false;
    const hasPreviousData = data !== null;
    setIsInitialLoading(!hasPreviousData);
    setIsRefreshing(hasPreviousData);
    setError(null);

    cachedQuery<RequestPlanningLineLookupResponse>({
      key: ["requests", "planning-lines", lookupFilters],
      ttlMs: QUERY_CACHE_TTL_MS.POA_LOOKUP,
      tags: ["requests", "poa", "budget"],
      force: forceNonce > 0,
      queryFn: () =>
        api.get<RequestPlanningLineLookupResponse>(
          buildRequestPlanningLinesPath(lookupFilters),
        ),
    })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setError(
            e instanceof Error ? e : new Error("Error al cargar líneas POA"),
          );
      })
      .finally(() => {
        if (!cancelled) {
          setIsInitialLoading(false);
          setIsRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, authIsLoading, lookupKey, refreshNonce, forceNonce]);

  const normalizedSearch = lookupFilters.search?.trim().toLowerCase() ?? "";
  const lines = (data?.lines ?? []).filter((line) => {
    if (!normalizedSearch) return true;
    return [
      line.line_code,
      line.resource_description,
      line.org_unit?.name,
      line.program?.name,
      line.action?.name,
      line.action?.component?.name,
      line.category?.name,
      line.territory?.name,
    ]
      .filter((value): value is string => typeof value === "string")
      .some((value) => value.toLowerCase().includes(normalizedSearch));
  });

  return {
    lines,
    total: data?.total ?? 0,
    isLoading: isInitialLoading,
    isInitialLoading,
    isRefreshing,
    error,
    refetch,
  };
}

export interface RequestPlanningLineSearchFilters extends RequestPlanningLineLookupFilters {
  page?: number;
  limit?: number;
}

function mapLightPlanningLine(
  item: RequestPlanningLineSearchItem,
): RequestPlanningLineLookupItem {
  return {
    id: item.id,
    currency:
      item.currency === "PEN" || item.currency === "USD" ? item.currency : null,
    line_code: item.line_code,
    resource_description: item.resource_description,
    planning_type: item.planning_type,
    type_resource: null,
    unit_price: null,
    quantity: null,
    total_cost: 0,
    status: "APPROVED",
    fiscal_year: item.fiscal_year
      ? { ...item.fiscal_year, status: "ACTIVE" }
      : null,
    org_unit: item.org_unit,
    program: item.program,
    action: item.operative_action
      ? { ...item.operative_action, component: item.component }
      : null,
    category: item.category,
    territory: item.territory,
    monthly_summary: [],
  };
}

function buildLightPlanningLinesPath(
  endpoint: "search" | "facets",
  filters: RequestPlanningLineSearchFilters,
): string {
  const params = new URLSearchParams();
  for (const [key, rawValue] of Object.entries(filters)) {
    if (rawValue === undefined || rawValue === null || rawValue === "")
      continue;
    params.set(key, String(rawValue).trim());
  }
  return `/requests/lookups/planning-lines/${endpoint}?${params.toString()}`;
}

export function useRequestPlanningLineSearch(
  filters: RequestPlanningLineSearchFilters,
  enabled: boolean,
) {
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<RequestPlanningLineLookupItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const requestToken = useRef(0);
  const normalizedSearch = filters.search?.trim().toLowerCase() ?? "";
  const filterKey = stableSerialize({
    ...filters,
    search: undefined,
    page: undefined,
  });

  useEffect(() => {
    if (normalizedSearch.length === 1) {
      setDebouncedSearch(normalizedSearch);
      setItems([]);
      setTotal(0);
      setHasMore(false);
      return;
    }
    const timeoutId = window.setTimeout(
      () => setDebouncedSearch(normalizedSearch),
      300,
    );
    return () => window.clearTimeout(timeoutId);
  }, [normalizedSearch]);

  useEffect(() => {
    setPage(1);
    setItems([]);
    setTotal(0);
    setHasMore(false);
  }, [debouncedSearch, filterKey]);

  useEffect(() => {
    if (!enabled || debouncedSearch.length === 1) return;
    const controller = new AbortController();
    const token = ++requestToken.current;
    const hasPrevious = items.length > 0 && page === 1;
    setIsLoading(!hasPrevious);
    setIsRefreshing(hasPrevious);
    setError(null);
    const requestFilters = {
      ...filters,
      search: debouncedSearch || undefined,
      page,
      limit: Math.min(filters.limit ?? 25, 50),
    };

    void cachedQuery<RequestPlanningLineSearchResponse>({
      key: ["requests", "planning-lines", "search", requestFilters],
      ttlMs: QUERY_CACHE_TTL_MS.POA_LOOKUP,
      tags: ["requests", "poa", "budget"],
      force: retryNonce > 0,
      signal: controller.signal,
      queryFn: (signal) =>
        api.get<RequestPlanningLineSearchResponse>(
          buildLightPlanningLinesPath("search", requestFilters),
          { signal },
        ),
    })
      .then((result) => {
        if (token !== requestToken.current) return;
        const nextItems = result.items.map(mapLightPlanningLine);
        setItems((current) => {
          if (page === 1) return nextItems;
          const byId = new Map(current.map((item) => [item.id, item]));
          nextItems.forEach((item) => byId.set(item.id, item));
          return [...byId.values()];
        });
        setTotal(result.total);
        setHasMore(result.has_more);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || token !== requestToken.current) return;
        setError(
          reason instanceof Error
            ? reason
            : new Error("Error al buscar líneas POA"),
        );
      })
      .finally(() => {
        if (token !== requestToken.current) return;
        setIsLoading(false);
        setIsRefreshing(false);
      });

    return () => controller.abort();
  }, [enabled, debouncedSearch, filterKey, page, retryNonce]);

  return {
    items,
    total,
    hasMore,
    isLoading,
    isRefreshing,
    error,
    loadMore: () => hasMore && !isLoading && setPage((current) => current + 1),
    retry: () => setRetryNonce((current) => current + 1),
  };
}

export function useRequestPlanningLineFacets(
  filters: RequestPlanningLineLookupFilters,
  enabled: boolean,
) {
  const [data, setData] = useState<RequestPlanningLineFacetsResponse | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const key = stableSerialize(filters);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    void cachedQuery<RequestPlanningLineFacetsResponse>({
      key: ["requests", "planning-lines", "facets", filters],
      ttlMs: QUERY_CACHE_TTL_MS.POA_LOOKUP,
      tags: ["requests", "poa", "budget"],
      signal: controller.signal,
      queryFn: (signal) =>
        api.get<RequestPlanningLineFacetsResponse>(
          buildLightPlanningLinesPath("facets", filters),
          { signal },
        ),
    })
      .then(setData)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason
              : new Error("Error al cargar filtros POA"),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [enabled, key]);

  return { data, isLoading, error };
}

export function useHydrateRequestPlanningLines(ids: string[]) {
  const [items, setItems] = useState<RequestPlanningLineLookupItem[]>([]);
  const [unavailableIds, setUnavailableIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const idsKey = ids.join("|");

  useEffect(() => {
    if (ids.length === 0) {
      setItems([]);
      setUnavailableIds([]);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    void cachedQuery<RequestPlanningLineHydrateResponse>({
      key: ["requests", "planning-lines", "hydrate", ids],
      ttlMs: QUERY_CACHE_TTL_MS.POA_LOOKUP,
      tags: ["requests", "poa", "budget"],
      force: retryNonce > 0,
      signal: controller.signal,
      queryFn: (signal) =>
        api.post<RequestPlanningLineHydrateResponse>(
          "/requests/lookups/planning-lines/hydrate",
          { ids },
          { signal },
        ),
    })
      .then((result) => {
        setItems(result.items.map(mapLightPlanningLine));
        setUnavailableIds(result.unavailable_ids);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason
              : new Error("Error al recuperar líneas POA seleccionadas"),
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [idsKey, retryNonce]);

  return {
    items,
    unavailableIds,
    isLoading,
    error,
    retry: () => setRetryNonce((current) => current + 1),
  };
}

export function useSubmitRequest<T extends ReviewActionResponse = "full">(response?: T) {
  const [isLoading, setIsLoading] = useState(false);

  const submitRequest = async (id: string): Promise<ReviewActionResult<T>> => {
    setIsLoading(true);
    try {
      const submitted = await api.post<ReviewActionResult<T>>(
        `/requests/${id}/submit${response === "receipt" ? "?response=receipt" : ""}`,
      );
      invalidateRequestCaches();
      return submitted;
    } finally {
      setIsLoading(false);
    }
  };

  return { submitRequest, isLoading };
}

export function useObserveRequest<T extends ReviewActionResponse = "full">(response?: T) {
  const [isLoading, setIsLoading] = useState(false);

  const observeRequest = async (
    id: string,
    dto: ObserveRequestDto,
  ): Promise<ReviewActionResult<T>> => {
    setIsLoading(true);
    try {
      const observed = await api.post<ReviewActionResult<T>>(
        `/requests/${id}/observe${response === "receipt" ? "?response=receipt" : ""}`,
        dto,
      );
      invalidateRequestCaches();
      return observed;
    } finally {
      setIsLoading(false);
    }
  };

  return { observeRequest, isLoading };
}

export function useApproveRequest<T extends ReviewActionResponse = "full">(response?: T) {
  const [isLoading, setIsLoading] = useState(false);

  const approveRequest = async (
    id: string,
    dto: ApproveRequestDto = {},
  ): Promise<ReviewActionResult<T>> => {
    setIsLoading(true);
    try {
      const approved = await api.post<ReviewActionResult<T>>(
        `/requests/${id}/approve${response === "receipt" ? "?response=receipt" : ""}`,
        dto,
      );
      invalidateRequestCaches();
      return approved;
    } finally {
      setIsLoading(false);
    }
  };

  return { approveRequest, isLoading };
}

export function useRejectRequest<T extends ReviewActionResponse = "full">(response?: T) {
  const [isLoading, setIsLoading] = useState(false);

  const rejectRequest = async (
    id: string,
    dto: RejectRequestDto,
  ): Promise<ReviewActionResult<T>> => {
    setIsLoading(true);
    try {
      const rejected = await api.post<ReviewActionResult<T>>(
        `/requests/${id}/reject${response === "receipt" ? "?response=receipt" : ""}`,
        dto,
      );
      invalidateRequestCaches();
      return rejected;
    } finally {
      setIsLoading(false);
    }
  };

  return { rejectRequest, isLoading };
}
