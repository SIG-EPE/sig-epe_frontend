"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Plus,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { InboxTabs, inboxTabPanelProps, type InboxTab } from "@/components/inbox/inbox-tabs";
import { SummaryStrip } from "@/components/inbox/summary-strip";
import { AssignmentSelectionBar } from "@/components/inbox/assignment-selection-bar";
import {
  MAX_SELECTED_ROWS,
} from "@/components/inbox/selection-copy";
import { QueueFilterReset } from "@/components/queue-filters/queue-filter-reset";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CACHED_RESOURCE_CACHE_MODE } from "@/hooks/use-cached-resource";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useLastDefined } from "@/hooks/use-last-defined";
import { useRequestReview, useRequests } from "@/hooks/use-requests";
import { ApiRequestError } from "@/lib/api-client";
import { ROLE_CODE, ROUTES } from "@/lib/constants";
import {
  ACTIVE_REVIEW_STATUSES,
  REQUEST_LIST_SORT,
  REQUEST_LIST_SORT_OPTIONS,
  REQUEST_STATUS_FILTER_OPTIONS,
  REQUEST_STATUS_SUMMARY_CARDS,
  getRequestReviewQueueFilter,
  getRequestReviewQueueForStatus,
  parseRequestListSort,
  parseRequestReviewQueue,
  parseRequestStatusFilter,
  sortRequestsForList,
  type RequestListSort,
  type RequestReviewQueue,
} from "@/lib/requests";
import {
  parseRequestReviewUrl,
  serializeRequestReviewUrl,
  updateRequestReviewUrl,
} from "@/lib/queue-filters/review";
import {
  downloadRequestReviewExport,
  saveRequestReviewExport,
} from "@/lib/request-review-export";
import { useAuthStore } from "@/stores/auth-store";
import {
  DRIVE_SYNC_STATUS,
  REQUEST_LIST_DATE_FIELD,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type DriveSyncStatus,
  type RequestListDateField,
  type RequestReviewFilters as ReviewFilters,
  type RequestStatus,
  type RequestType,
} from "@/types/requests";
import { RequestListTable } from "./request-list-table";
import { RequestReviewFilters } from "./request-review-filters";
import {
  canManageGiofAssignments,
  ROLE_CAPABILITY,
  hasRoleCapability,
  isGiofManagerRole,
  isGiofOperationalRole,
} from "@/lib/role-capabilities";
import { REQUEST_STATUS_SURFACE } from "@/lib/request-status-vocabulary";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_POOL,
  GIOF_WORK_SCOPE,
  type GiofWorkScope,
} from "@/types/giof-work";
import {
  getGiofCurrentPageSelection,
  isGiofBulkSelectable,
  type GiofBulkSelectableWorkItem,
} from "@/lib/giof-bulk-selection";

const ALL_STATUSES_FILTER = "ALL";
// The review inbox opens on what is waiting for review; «Todos los estados» is kept in
// the URL as ALL_STATUSES_FILTER so choosing it does not snap back to this default.
const REVIEW_INBOX_DEFAULT_STATUS = REQUEST_STATUS.SUBMITTED;
type ReviewStatusTab =
  | typeof REQUEST_STATUS.SUBMITTED
  | typeof REQUEST_STATUS.OBSERVED
  | typeof REQUEST_STATUS.APPROVED
  | typeof REQUEST_STATUS.REJECTED
  | typeof ALL_STATUSES_FILTER;
const REVIEW_STATUS_TABS: ReadonlyArray<{
  value: ReviewStatusTab;
  label: string;
  tone?: InboxTab<ReviewStatusTab>["tone"];
}> = [
  { value: REQUEST_STATUS.SUBMITTED, label: "Por revisar" },
  { value: REQUEST_STATUS.OBSERVED, label: "Observadas", tone: "warn" },
  { value: REQUEST_STATUS.APPROVED, label: "Aprobadas" },
  { value: REQUEST_STATUS.REJECTED, label: "Rechazadas" },
  { value: ALL_STATUSES_FILTER, label: "Todas" },
];

/** The results area every tab bar of this page filters. */
const REQUEST_RESULTS_PANEL_ID = "request-results";

type MineView = "all" | "to_fix" | "in_progress" | "drafts" | "closed";
// Tabs of «Mis Solicitudes» group statuses by what the requester has to do next.
const MINE_VIEWS: ReadonlyArray<{
  value: MineView;
  label: string;
  statuses?: RequestStatus[];
  tone?: InboxTab<MineView>["tone"];
}> = [
  { value: "all", label: "Todas" },
  { value: "to_fix", label: "Por corregir", statuses: [REQUEST_STATUS.OBSERVED], tone: "warn" },
  {
    value: "in_progress",
    label: "En curso",
    statuses: [REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.IN_VALIDATION, REQUEST_STATUS.APPROVED],
  },
  { value: "drafts", label: "Borradores", statuses: [REQUEST_STATUS.DRAFT] },
  {
    value: "closed",
    label: "Cerradas",
    statuses: [
      REQUEST_STATUS.PAID,
      REQUEST_STATUS.REJECTED,
      REQUEST_STATUS.CLOSED,
      REQUEST_STATUS.VOIDED,
    ],
  },
];

function parseMineView(raw: string | null) {
  return MINE_VIEWS.find((view) => view.value === raw) ?? MINE_VIEWS[0];
}

/** Status tabs of the review inbox; counts come from status_facets, which ignore the status filter. */
function buildReviewStatusTabs(
  facets: Partial<Record<string, number>> | undefined,
): InboxTab<ReviewStatusTab>[] {
  const total = facets
    ? Object.values(facets).reduce<number>((sum, count) => sum + (count ?? 0), 0)
    : undefined;
  return REVIEW_STATUS_TABS.map((tab) => ({
    ...tab,
    count: !facets
      ? undefined
      : tab.value === ALL_STATUSES_FILTER
        ? total
        : (facets[tab.value] ?? 0),
  }));
}
const REQUEST_SEARCH_DEBOUNCE_MS = 500;
const REQUEST_SEARCH_MIN_LENGTH = 2;
const REQUESTS_RATE_LIMIT_MESSAGE =
  "Hay muchas búsquedas seguidas. Espera unos segundos e inténtalo nuevamente.";
const REQUEST_HISTORY_DATE_MODE = {
  EXACT: "exact",
  RANGE: "range",
} as const;

const REQUEST_SCOPE = {
  MINE: "mine",
  REVIEW: "review",
  HISTORY: "history",
} as const;

type RequestHistoryDateMode =
  (typeof REQUEST_HISTORY_DATE_MODE)[keyof typeof REQUEST_HISTORY_DATE_MODE];
type RequestScope = (typeof REQUEST_SCOPE)[keyof typeof REQUEST_SCOPE];

const scopeTabs: InboxTab<RequestScope>[] = [
  { value: REQUEST_SCOPE.MINE, label: "Mis solicitudes" },
  { value: REQUEST_SCOPE.HISTORY, label: "Historial" },
];

function getServerSearchValue(value: string): string | undefined {
  const trimmedValue = value.trim();
  return trimmedValue.length >= REQUEST_SEARCH_MIN_LENGTH
    ? trimmedValue
    : undefined;
}

function getRequestsListErrorMessage(
  error: Error,
  useSafeReviewMessage = false,
): string {
  if (error instanceof ApiRequestError && error.status === 429)
    return REQUESTS_RATE_LIMIT_MESSAGE;
  if (/throttlerexception|too many requests/i.test(error.message))
    return REQUESTS_RATE_LIMIT_MESSAGE;
  if (useSafeReviewMessage)
    return "No se pudieron cargar las solicitudes para revisión. Reintenta en unos segundos.";
  return error.message;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function getRequestReviewExportErrorMessage(error: unknown): string {
  if (isAbortError(error)) return "La descarga del Excel fue cancelada.";
  if (error instanceof ApiRequestError) {
    if (error.status === 400)
      return "Revisa los filtros activos antes de exportar el Excel.";
    if (error.status === 401)
      return "Tu sesión no está disponible. Vuelve a iniciar sesión para descargar el Excel.";
    if (error.status === 403)
      return "No tienes permisos para exportar la Bandeja de Revisión.";
    if (error.status === 422) {
      if (error.body.code === "BUSINESS_REVIEW_EXPORT_ROW_LIMIT_EXCEEDED")
        return "El Excel supera el máximo de 10,000 filas por hoja. Ajusta los filtros activos.";
      const { count, max } = error.body;
      if (
        error.body.code === "REQUEST_REVIEW_EXPORT_ROW_LIMIT_EXCEEDED" &&
        typeof count === "number" &&
        Number.isSafeInteger(count) &&
        typeof max === "number" &&
        Number.isSafeInteger(max)
      ) {
        const formatter = new Intl.NumberFormat("es-PE");
        return `El Excel tendría ${formatter.format(count)} filas y el máximo permitido es ${formatter.format(max)}. Ajusta los filtros activos.`;
      }
      return "No se pudo generar el Excel con los filtros activos. Ajusta los filtros e inténtalo nuevamente.";
    }
    if (error.status === 429)
      return "Hay muchas exportaciones seguidas. Espera unos segundos e inténtalo nuevamente.";
  }
  return "No se pudo descargar el Excel. Inténtalo nuevamente.";
}

/** The history summary shows the statuses that still need someone: review, correction and payment. */
const HISTORY_SUMMARY_STATUSES: readonly RequestStatus[] = [
  REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.OBSERVED,
  REQUEST_STATUS.APPROVED,
];

export function RequestsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawStatusParam = searchParams.get("status");
  const searchParamsSignature = searchParams.toString();
  const queryStatus = parseRequestStatusFilter(rawStatusParam);
  const queryQueue = parseRequestReviewQueue(searchParams.get("queue"));
  const isExplicitAllStatuses = rawStatusParam === ALL_STATUSES_FILTER;
  const querySearch = searchParams.get("search") ?? "";
  const [search, setSearch] = useState(querySearch);
  const debouncedSearch = useDebouncedValue(
    search.trim(),
    REQUEST_SEARCH_DEBOUNCE_MS,
  );
  const serverSearch = searchParams.has("search")
    ? getServerSearchValue(debouncedSearch)
    : undefined;
  const [status, setStatus] = useState<RequestStatus | undefined>(queryStatus);
  const [activeQueue, setActiveQueue] = useState<
    RequestReviewQueue | undefined
  >(queryQueue ?? getRequestReviewQueueForStatus(queryStatus));
  const [sort, setSort] = useState<RequestListSort>(
    parseRequestListSort(searchParams.get("sort")),
  );
  const [dateFrom, setDateFrom] = useState(searchParams.get("date_from") ?? "");
  const [dateTo, setDateTo] = useState(searchParams.get("date_to") ?? "");
  const [dateMode, setDateMode] = useState<RequestHistoryDateMode>(() => {
    const initialDateFrom = searchParams.get("date_from") ?? "";
    const initialDateTo = searchParams.get("date_to") ?? "";
    return initialDateFrom && initialDateFrom === initialDateTo
      ? REQUEST_HISTORY_DATE_MODE.EXACT
      : REQUEST_HISTORY_DATE_MODE.RANGE;
  });
  const [dateField, setDateField] = useState<RequestListDateField>(
    (searchParams.get("date_field") as RequestListDateField | null) ??
      REQUEST_LIST_DATE_FIELD.UPDATED_AT,
  );
  const [requestType, setRequestType] = useState<RequestType | undefined>(
    (searchParams.get("request_type") as RequestType | null) ?? undefined,
  );
  const [requesterId, setRequesterId] = useState(
    searchParams.get("requester_id") ?? "",
  );
  const [orgUnitId, setOrgUnitId] = useState(
    searchParams.get("org_unit_id") ?? "",
  );
  const [planningLineId, setPlanningLineId] = useState(
    searchParams.get("budget_planning_line_id") ?? "",
  );
  const [hasDocuments, setHasDocuments] = useState<string>(
    searchParams.get("has_documents") ?? "ALL",
  );
  const [driveSyncStatus, setDriveSyncStatus] = useState<
    DriveSyncStatus | undefined
  >(
    (searchParams.get("drive_sync_status") as DriveSyncStatus | null) ??
      undefined,
  );
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(() =>
    Boolean(
      searchParams.get("requester_id") ||
      searchParams.get("org_unit_id") ||
      searchParams.get("budget_planning_line_id") ||
      searchParams.get("has_documents") ||
      searchParams.get("drive_sync_status"),
    ),
  );
  const [selectedAssignmentIds, setSelectedAssignmentIds] = useState<string[]>(
    [],
  );
  const [isExportingReview, setIsExportingReview] = useState(false);
  const reviewExportControllerRef = useRef<AbortController | null>(null);
  const reviewExportInFlightRef = useRef(false);

  useEffect(() => {
    const nextStatus = parseRequestStatusFilter(searchParams.get("status"));
    const nextQueue =
      parseRequestReviewQueue(searchParams.get("queue")) ??
      getRequestReviewQueueForStatus(nextStatus);
    const nextDateFrom = searchParams.get("date_from") ?? "";
    const nextDateTo = searchParams.get("date_to") ?? "";

    setSearch(searchParams.get("search") ?? "");
    setStatus(nextStatus);
    setActiveQueue(nextQueue);
    setSort(parseRequestListSort(searchParams.get("sort")));
    setDateFrom(nextDateFrom);
    setDateTo(nextDateTo);
    setDateMode(
      nextDateFrom && nextDateFrom === nextDateTo
        ? REQUEST_HISTORY_DATE_MODE.EXACT
        : REQUEST_HISTORY_DATE_MODE.RANGE,
    );
    setDateField(
      (searchParams.get("date_field") as RequestListDateField | null) ??
        REQUEST_LIST_DATE_FIELD.UPDATED_AT,
    );
    setRequestType(
      (searchParams.get("request_type") as RequestType | null) ?? undefined,
    );
    setRequesterId(searchParams.get("requester_id") ?? "");
    setOrgUnitId(searchParams.get("org_unit_id") ?? "");
    setPlanningLineId(searchParams.get("budget_planning_line_id") ?? "");
    setHasDocuments(searchParams.get("has_documents") ?? "ALL");
    setDriveSyncStatus(
      (searchParams.get("drive_sync_status") as DriveSyncStatus | null) ??
        undefined,
    );
    setShowAdvancedFilters(
      Boolean(
        searchParams.get("requester_id") ||
        searchParams.get("org_unit_id") ||
        searchParams.get("budget_planning_line_id") ||
        searchParams.get("has_documents") ||
        searchParams.get("drive_sync_status"),
      ),
    );
  }, [searchParamsSignature]);
  useEffect(() => () => reviewExportControllerRef.current?.abort(), []);
  const page = Number(searchParams.get("page") ?? "1") || 1;
  const limit = Number(searchParams.get("limit") ?? "20") || 20;
  const user = useAuthStore((state) => state.user);
  const roleCode = user?.role?.code;
  const isGiofOperational = isGiofOperationalRole(roleCode);
  const isGiofManager = isGiofManagerRole(roleCode);
  const canManageAssignments = canManageGiofAssignments(roleCode);
  const isRolePending = roleCode === undefined;
  const canUseHistory = hasRoleCapability(
    roleCode,
    ROLE_CAPABILITY.REQUEST_HISTORY,
  );
  const rawScope = searchParams.get("scope");
  const requestScope: RequestScope =
    rawScope === REQUEST_SCOPE.HISTORY && (canUseHistory || isRolePending)
      ? REQUEST_SCOPE.HISTORY
      : rawScope === REQUEST_SCOPE.REVIEW &&
          (isGiofOperational || isRolePending)
        ? REQUEST_SCOPE.REVIEW
        : REQUEST_SCOPE.MINE;
  const isReviewInbox = requestScope === "review";
  const isHistory = requestScope === "history";
  const isMine = requestScope === REQUEST_SCOPE.MINE;
  const mineView = isMine ? parseMineView(searchParams.get("view")) : MINE_VIEWS[0];
  const isGiofReviewInbox = isReviewInbox && isGiofOperational;
  const rawWorkScope = searchParams.get("work_scope");
  const workScope: GiofWorkScope =
    isGiofOperational &&
    Object.values(GIOF_WORK_SCOPE).includes(rawWorkScope as GiofWorkScope)
      ? (rawWorkScope as GiofWorkScope)
      : GIOF_WORK_SCOPE.ALL;
  const workAssigneeId =
    workScope === GIOF_WORK_SCOPE.ASSIGNEE
      ? (searchParams.get("assignee_id") ?? undefined)
      : undefined;
  const activeQueueFilter = activeQueue
    ? getRequestReviewQueueFilter(activeQueue)
    : undefined;
  const isUnsupportedQueue = Boolean(activeQueueFilter?.unsupportedReason);
  const defaultReviewStatuses =
    isReviewInbox && !status && !activeQueue && !isExplicitAllStatuses
      ? [...ACTIVE_REVIEW_STATUSES]
      : undefined;
  const reviewUrlParams = new URLSearchParams(searchParams.toString());
  reviewUrlParams.delete("scope");
  if (isExplicitAllStatuses) reviewUrlParams.delete("status");
  const parsedReviewUrl = parseRequestReviewUrl(reviewUrlParams);
  // Only the review inbox reads its URL with this parser; other views have their own keys.
  const hasUnsupportedReviewUrl =
    isReviewInbox &&
    (parsedReviewUrl.invalidKeys.length > 0 ||
      parsedReviewUrl.unknownKeys.length > 0);
  const reviewFilters: ReviewFilters = {
    ...parsedReviewUrl.filters,
    work_scope: parsedReviewUrl.filters.work_scope ?? GIOF_WORK_SCOPE.ALL,
    status:
      parsedReviewUrl.filters.status ??
      (isExplicitAllStatuses ? undefined : REVIEW_INBOX_DEFAULT_STATUS),
  };
  const canonicalReviewParams = new URLSearchParams({
    scope: REQUEST_SCOPE.REVIEW,
  });
  serializeRequestReviewUrl(reviewFilters).forEach((value, key) =>
    canonicalReviewParams.append(key, value),
  );
  if (!reviewFilters.status)
    canonicalReviewParams.set("status", ALL_STATUSES_FILTER);
  const canonicalReviewQuery = canonicalReviewParams.toString();

  useEffect(() => {
    if (
      isGiofReviewInbox &&
      !hasUnsupportedReviewUrl &&
      searchParamsSignature !== canonicalReviewQuery
    ) {
      router.replace(`${ROUTES.REQUESTS}?${canonicalReviewQuery}`);
    }
  }, [
    canonicalReviewQuery,
    hasUnsupportedReviewUrl,
    isGiofReviewInbox,
    router,
    searchParamsSignature,
  ]);
  const legacyResource = useRequests(
    {
      page,
      limit,
      search: serverSearch,
      // Tab and summary counts come from the backend, over every matching request.
      with_status_counts: !isReviewInbox,
      status: isUnsupportedQueue || mineView.statuses ? undefined : status,
      statuses: isUnsupportedQueue
        ? undefined
        : (mineView.statuses ?? defaultReviewStatuses),
      scope: requestScope,
      work_scope: isReviewInbox && isGiofOperational ? workScope : undefined,
      assignee_id:
        isReviewInbox && canManageAssignments ? workAssigneeId : undefined,
      date_from: isHistory ? dateFrom || undefined : undefined,
      date_to: isHistory ? dateTo || undefined : undefined,
      date_field: isHistory ? dateField : undefined,
      request_type: isHistory ? requestType : undefined,
      requester_id: isHistory ? requesterId.trim() || undefined : undefined,
      org_unit_id: isHistory ? orgUnitId.trim() || undefined : undefined,
      budget_planning_line_id: isHistory
        ? planningLineId.trim() || undefined
        : undefined,
      has_documents:
        isHistory && hasDocuments !== "ALL"
          ? hasDocuments === "true"
          : undefined,
      drive_sync_status: isHistory ? driveSyncStatus : undefined,
    },
    {
      keepPreviousData: false,
      cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
      enabled: !isReviewInbox,
    },
  );
  // Only for the notice: how many requests wait for my correction, and the first one.
  const toFixResource = useRequests(
    { page: 1, limit: 1, scope: requestScope, statuses: [REQUEST_STATUS.OBSERVED] },
    {
      keepPreviousData: false,
      cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
      enabled: isMine,
    },
  );
  const reviewResource = useRequestReview(reviewFilters, {
    keepPreviousData: false,
    cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
    enabled: isReviewInbox && isGiofOperational && !hasUnsupportedReviewUrl,
  });
  const requests =
    isReviewInbox && !isRolePending
      ? reviewResource.requests
      : isReviewInbox
        ? []
        : legacyResource.requests;
  const total =
    isReviewInbox && !isRolePending
      ? reviewResource.total
      : isReviewInbox
        ? 0
        : legacyResource.total;
  const isLoading = isReviewInbox
    ? isRolePending || reviewResource.isLoading
    : legacyResource.isLoading;
  const isRefreshing = isReviewInbox
    ? reviewResource.isRefreshing
    : legacyResource.isRefreshing;
  const error = isReviewInbox ? reviewResource.error : legacyResource.error;
  const refetch = isReviewInbox
    ? reviewResource.refetch
    : legacyResource.refetch;
  const displayedRequests = isReviewInbox
    ? requests
    : sortRequestsForList(requests, sort);
  const displayedTotal = total;
  // A page change reloads without the previous data (total 0), so the pager keeps
  // the last total of the same query; any other change starts over.
  const pagerQueryKey = (() => {
    const params = new URLSearchParams(searchParamsSignature);
    params.delete("page");
    return params.toString();
  })();
  const lastTotal = useLastDefined(isLoading ? undefined : displayedTotal, pagerQueryKey);
  const pagerTotal = lastTotal ?? 0;
  const totalPages = Math.max(1, Math.ceil(pagerTotal / limit));
  const bulkAssignmentMode = isGiofReviewInbox
    ? GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET
    : undefined;
  const assignmentItems: GiofBulkSelectableWorkItem[] =
    displayedRequests.flatMap((request) => {
      const work = request.giof_work;
      return work
        ? [
            {
              requestId: request.id,
              label: request.request_code ?? "Solicitud",
              work,
            },
          ]
        : [];
    });
  const selectedAssignmentItems = bulkAssignmentMode
    ? getGiofCurrentPageSelection(
        assignmentItems,
        selectedAssignmentIds,
        bulkAssignmentMode,
      )
    : [];
  // POST /giof-work/assignments/self/bulk accepts every pool but only the
  // active GIOF_GESTOR role; a Manager assigns themselves through the target bar.
  const canSelfAssignReview =
    bulkAssignmentMode !== undefined &&
    !hasUnsupportedReviewUrl &&
    roleCode === ROLE_CODE.GIOF_GESTOR;
  const assignmentResultIdentity = assignmentItems
    .map((item) => `${item.requestId}:${item.work.assignmentVersion}`)
    .join("|");

  useEffect(() => {
    setSelectedAssignmentIds([]);
  }, [assignmentResultIdentity, bulkAssignmentMode, canonicalReviewQuery]);

  function replaceQuery(
    nextValues: Record<string, string | number | undefined>,
  ) {
    const nextParams = new URLSearchParams(searchParams.toString());

    Object.entries(nextValues).forEach(([key, value]) => {
      if (value === undefined || value === "") {
        nextParams.delete(key);
        return;
      }
      nextParams.set(key, String(value));
    });

    const query = nextParams.toString();
    router.replace(query ? `${ROUTES.REQUESTS}?${query}` : ROUTES.REQUESTS);
  }

  function setStatusFilter(value: RequestStatus | undefined) {
    const nextQueue = isGiofReviewInbox
      ? getRequestReviewQueueForStatus(value)
      : undefined;
    setActiveQueue(nextQueue);
    setStatus(value);
    replaceQuery({
      status: value ?? ALL_STATUSES_FILTER,
      queue: nextQueue,
      page: 1,
    });
  }

  function setSortOption(value: RequestListSort) {
    setSort(value);
    replaceQuery({ sort: value, page: 1 });
  }

  function resetInvalidReviewFilters() {
    router.replace(
      `${ROUTES.REQUESTS}?scope=review&work_scope=${GIOF_WORK_SCOPE.ALL}&status=${REVIEW_INBOX_DEFAULT_STATUS}`,
    );
  }

  function setSearchFilter(value: string) {
    setSearch(value);
    replaceQuery({ search: value.trim() || undefined, page: 1 });
  }

  function setMineView(view: MineView) {
    setStatus(undefined);
    replaceQuery({ view: view === "all" ? undefined : view, status: undefined, page: 1 });
  }

  function setScopeFilter(scope: RequestScope) {
    setActiveQueue(undefined);
    setStatus(undefined);
    replaceQuery({ scope, status: undefined, queue: undefined, view: undefined, page: 1 });
  }

  function updateReviewFilters(patch: Partial<ReviewFilters>) {
    setSelectedAssignmentIds([]);
    const currentParams = new URLSearchParams(searchParams.toString());
    if (isExplicitAllStatuses) currentParams.delete("status");
    const nextParams = updateRequestReviewUrl(currentParams, patch);
    // Clearing the status, or keeping an earlier «Todos los estados», is written as the
    // explicit marker; an absent status would reopen the inbox on its default.
    if (
      !nextParams.has("status") &&
      ("status" in patch || isExplicitAllStatuses)
    )
      nextParams.set("status", ALL_STATUSES_FILTER);
    router.replace(`${ROUTES.REQUESTS}?${nextParams.toString()}`);
  }

  function clearReviewFilters() {
    setSelectedAssignmentIds([]);
    router.replace(
      `${ROUTES.REQUESTS}?scope=review&work_scope=${GIOF_WORK_SCOPE.ALL}&status=${REVIEW_INBOX_DEFAULT_STATUS}`,
    );
  }

  function toggleAssignment(requestId: string, checked: boolean) {
    const item = assignmentItems.find(
      (candidate) => candidate.requestId === requestId,
    );
    if (
      !bulkAssignmentMode ||
      !item ||
      !isGiofBulkSelectable(item.work, bulkAssignmentMode)
    )
      return;
    setSelectedAssignmentIds((current) =>
      checked
        ? [...new Set([...current, requestId])].slice(0, MAX_SELECTED_ROWS)
        : current.filter((id) => id !== requestId),
    );
  }

  async function exportReviewExcel() {
    if (
      reviewExportInFlightRef.current ||
      !isReviewInbox ||
      !isGiofOperational ||
      hasUnsupportedReviewUrl
    )
      return;

    const controller = new AbortController();
    reviewExportControllerRef.current = controller;
    reviewExportInFlightRef.current = true;
    setIsExportingReview(true);

    try {
      const download = await downloadRequestReviewExport(
        reviewFilters,
        controller.signal,
      );
      if (controller.signal.aborted)
        throw new DOMException("Aborted", "AbortError");
      saveRequestReviewExport(download);
      toast.success("Excel de Bandeja de Revisión descargado correctamente.");
    } catch (exportError) {
      toast.error(getRequestReviewExportErrorMessage(exportError));
    } finally {
      if (reviewExportControllerRef.current === controller) {
        reviewExportControllerRef.current = null;
        reviewExportInFlightRef.current = false;
        setIsExportingReview(false);
      }
    }
  }

  function cancelReviewExport() {
    reviewExportControllerRef.current?.abort();
  }

  function setAdvancedFilter(key: string, value: string | undefined) {
    replaceQuery({ [key]: value, page: 1 });
  }

  function setHistoryExactDateFilter(value: string) {
    setDateFrom(value);
    setDateTo(value);
    replaceQuery({
      date_from: value || undefined,
      date_to: value || undefined,
      page: 1,
    });
  }

  function setHistoryDateMode(nextMode: RequestHistoryDateMode) {
    setDateMode(nextMode);
    if (nextMode === REQUEST_HISTORY_DATE_MODE.EXACT) {
      const exactDate = dateFrom || dateTo;
      setDateFrom(exactDate);
      setDateTo(exactDate);
      replaceQuery({
        date_from: exactDate || undefined,
        date_to: exactDate || undefined,
        page: 1,
      });
    }
  }

  function clearHistoryFilters() {
    setSearch("");
    setStatus(undefined);
    setActiveQueue(undefined);
    setDateFrom("");
    setDateTo("");
    setDateMode(REQUEST_HISTORY_DATE_MODE.RANGE);
    setDateField(REQUEST_LIST_DATE_FIELD.UPDATED_AT);
    setRequestType(undefined);
    setRequesterId("");
    setOrgUnitId("");
    setPlanningLineId("");
    setHasDocuments("ALL");
    setDriveSyncStatus(undefined);
    replaceQuery({
      search: undefined,
      status: undefined,
      queue: undefined,
      date_from: undefined,
      date_to: undefined,
      date_field: undefined,
      request_type: undefined,
      requester_id: undefined,
      org_unit_id: undefined,
      budget_planning_line_id: undefined,
      has_documents: undefined,
      drive_sync_status: undefined,
      page: 1,
    });
  }

  const activeHistoryFiltersCount = [
    serverSearch,
    status,
    dateFrom || dateTo,
    dateField !== REQUEST_LIST_DATE_FIELD.UPDATED_AT ? dateField : undefined,
    requestType,
    requesterId.trim(),
    orgUnitId.trim(),
    planningLineId.trim(),
    hasDocuments !== "ALL" ? hasDocuments : undefined,
    driveSyncStatus,
  ].filter(Boolean).length;

  const toFixCount = isMine ? toFixResource.total : 0;
  const firstToFix = toFixResource.requests[0];
  // The list reloads without its previous data, so the tabs keep the last counts.
  const statusCounts = useLastDefined(
    isReviewInbox ? undefined : legacyResource.statusCounts,
    requestScope,
  );
  const reviewStatusFacets = useLastDefined(
    reviewResource.summary?.status_facets,
    String(isReviewInbox),
  );
  const mineTabs: InboxTab<MineView>[] = MINE_VIEWS.map((view) => ({
    value: view.value,
    label: view.label,
    tone: view.tone,
    count: !statusCounts
      ? undefined
      : Object.entries(statusCounts)
          .filter(([status]) => !view.statuses || view.statuses.includes(status as RequestStatus))
          .reduce((sum, [, count]) => sum + (count ?? 0), 0),
  }));
  const reviewStatusTabs = buildReviewStatusTabs(reviewStatusFacets);
  const reviewStatusValue = (reviewFilters.status ?? ALL_STATUSES_FILTER) as ReviewStatusTab;
  const showsReviewStatusTabs = isReviewInbox && isGiofOperational && !hasUnsupportedReviewUrl;
  const showsScopeTabs = canUseHistory && !isReviewInbox;
  // The table is the one panel every tab bar filters; the most specific bar shown
  // names it. With no tab bar on screen it is a plain area.
  const resultsPanelProps = showsReviewStatusTabs
    ? inboxTabPanelProps(REQUEST_RESULTS_PANEL_ID, reviewStatusTabs, reviewStatusValue)
    : isMine
      ? inboxTabPanelProps(REQUEST_RESULTS_PANEL_ID, mineTabs, mineView.value)
      : showsScopeTabs
        ? inboxTabPanelProps(REQUEST_RESULTS_PANEL_ID, scopeTabs, requestScope)
        : {};

  function getStatusCount(cardStatus: RequestStatus) {
    // Until the counts arrive a dash, not a 0 that reads as a real figure.
    return statusCounts ? String(statusCounts[cardStatus] ?? 0) : "—";
  }

  function goToPage(nextPage: number) {
    // The review inbox writes its canonical query, which keeps the other filters.
    if (isReviewInbox) updateReviewFilters({ page: nextPage });
    else replaceQuery({ page: nextPage });
  }

  return (
    <div data-inbox className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-bold tracking-tight"
            data-testid="requests-page-title"
          >
            {isHistory
              ? "Historial de Solicitudes"
              : isReviewInbox
                ? "Bandeja de Revisión"
                : "Mis Solicitudes"}
          </h1>
          <p className="text-muted-foreground">
            {isHistory
              ? "El historial de todas las solicitudes de la organización."
              : isReviewInbox
                ? "Abre una solicitud enviada para observarla, aprobarla o rechazarla."
                : "Crea solicitudes de pago y sigue en qué paso está cada una."}
          </p>
        </div>
        {requestScope === REQUEST_SCOPE.MINE && (
          <Button
            onClick={() => router.push(ROUTES.REQUESTS_NEW)}
            data-testid="new-request-button"
          >
            <Plus className="h-4 w-4" />
            Nueva solicitud
          </Button>
        )}
            {isReviewInbox && (isGiofOperational || isRolePending) && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void exportReviewExcel()}
              disabled={
                isRolePending ||
                hasUnsupportedReviewUrl ||
                isExportingReview
              }
              aria-busy={isExportingReview}
              aria-describedby="request-review-export-state"
            >
              {isExportingReview ? (
                <Loader2
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              {isExportingReview ? "Exportando Excel..." : "Exportar Excel"}
            </Button>
            {isExportingReview && (
              <Button
                type="button"
                variant="ghost"
                onClick={cancelReviewExport}
              >
                Cancelar descarga
              </Button>
            )}
            <span
              id="request-review-export-state"
              className={
                isExportingReview
                  ? "text-sm text-muted-foreground"
                  : "sr-only"
              }
              role={isExportingReview ? "status" : undefined}
              aria-live="polite"
            >
              {isExportingReview
                ? "Preparando el Excel. La cancelación es best-effort."
                : isRolePending
                  ? "Esperando la información del rol para habilitar la exportación."
                  : hasUnsupportedReviewUrl
                    ? "Restablece los filtros inválidos antes de exportar."
                    : "Exporta todo el universo que coincide con los filtros activos."}
            </span>
          </div>
        )}
      </header>

      {showsScopeTabs && (
        <InboxTabs
          label="Alcance de solicitudes"
          tabs={scopeTabs}
          value={requestScope}
          onChange={setScopeFilter}
          panelId={REQUEST_RESULTS_PANEL_ID}
        />
      )}

      {isMine && (
        <InboxTabs
          label="Qué tienes que hacer"
          tabs={mineTabs}
          value={mineView.value}
          onChange={setMineView}
          panelId={REQUEST_RESULTS_PANEL_ID}
        />
      )}

      {toFixCount > 0 && (
        <section
          aria-label="Solicitudes por corregir"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950"
        >
          <p className="text-sm">
            <strong>
              {toFixCount === 1
                ? "Tienes 1 solicitud por corregir."
                : `Tienes ${toFixCount} solicitudes por corregir.`}
            </strong>{" "}
            {toFixCount === 1
              ? `GIOF dejó comentarios en ${firstToFix?.request_code ?? "tu solicitud"}.`
              : "GIOF dejó comentarios en cada una."}
          </p>
          <Button
            size="sm"
            onClick={() =>
              toFixCount === 1 && firstToFix
                ? router.push(`${ROUTES.REQUESTS}/${firstToFix.id}`)
                : setMineView("to_fix")
            }
          >
            {toFixCount === 1 ? "Corregir ahora" : "Ver las solicitudes por corregir"}
          </Button>
        </section>
      )}

      {isHistory && (
        <SummaryStrip
          items={[
            { label: "Solicitudes", value: String(displayedTotal), hint: "con los filtros aplicados" },
            ...REQUEST_STATUS_SUMMARY_CARDS.filter((card) =>
              HISTORY_SUMMARY_STATUSES.includes(card.value),
            ).map((card) => ({ label: card.label, value: getStatusCount(card.value) })),
          ]}
        />
      )}

      {isReviewInbox && hasUnsupportedReviewUrl && (
        <QueueFilterReset
          message="No se pudieron aplicar los filtros de la URL. Restablécelos y vuelve a intentarlo."
          onReset={resetInvalidReviewFilters}
        />
      )}

      {activeQueueFilter?.unsupportedReason && (
        <p
          className="rounded-md border border-dashed p-3 text-sm text-muted-foreground"
          data-testid="requests-review-queue-note"
        >
          {activeQueueFilter.unsupportedReason}
        </p>
      )}

      <Card>
        <CardHeader className="gap-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <p className="text-sm text-muted-foreground">
              {lastTotal === undefined
                ? "Cargando solicitudes…"
                : `${lastTotal} ${lastTotal === 1 ? "solicitud" : "solicitudes"}`}
            </p>
            {!isReviewInbox && (
              <div className="flex w-full flex-col gap-2 lg:max-w-3xl">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    value={search}
                    onChange={(event) => setSearchFilter(event.target.value)}
                    placeholder="Buscar por código, concepto, beneficiario o línea POA..."
                    aria-label="Buscar solicitudes"
                    className="h-11 pl-9"
                    data-testid="requests-search-input"
                  />
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                  {requestScope !== REQUEST_SCOPE.MINE && (
                    <Select
                      value={
                        isExplicitAllStatuses
                          ? ALL_STATUSES_FILTER
                          : (status ?? ALL_STATUSES_FILTER)
                      }
                      onValueChange={(value) =>
                        setStatusFilter(
                          value === ALL_STATUSES_FILTER
                            ? undefined
                            : (value as RequestStatus),
                        )
                      }
                    >
                      <SelectTrigger
                        className="sm:w-44"
                        data-testid="requests-status-filter"
                      >
                        <SelectValue placeholder="Estado" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_STATUSES_FILTER}>
                          Ver todo
                        </SelectItem>
                        {REQUEST_STATUS_FILTER_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {!isReviewInbox && (
                    <Select
                      value={sort}
                      onValueChange={(value) =>
                        setSortOption(value as RequestListSort)
                      }
                    >
                      <SelectTrigger
                        className="sm:w-52"
                        data-testid="requests-sort-control"
                      >
                        <SelectValue placeholder="Orden" />
                      </SelectTrigger>
                      <SelectContent>
                        {REQUEST_LIST_SORT_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {isHistory && activeHistoryFiltersCount > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={clearHistoryFilters}
                      data-testid="requests-clear-history-filters"
                    >
                      <X className="h-4 w-4" />
                      Limpiar ({activeHistoryFiltersCount})
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>

          {showsReviewStatusTabs && (
            <InboxTabs
              label="Estado de revisión"
              tabs={reviewStatusTabs}
              value={reviewStatusValue}
              panelId={REQUEST_RESULTS_PANEL_ID}
              onChange={(next) =>
                updateReviewFilters({
                  status: next === ALL_STATUSES_FILTER ? undefined : next,
                })
              }
            />
          )}
          {isReviewInbox && isGiofOperational && !hasUnsupportedReviewUrl && (
            <RequestReviewFilters
              filters={reviewFilters}
              isManager={canManageAssignments}
              total={reviewResource.total}
              summary={reviewResource.summary}
              isLoading={reviewResource.isLoading}
              isRefreshing={reviewResource.isRefreshing}
              onChange={updateReviewFilters}
              onClear={clearReviewFilters}
            />
          )}

          {isHistory && (
            <div
              className="space-y-4 rounded-xl border bg-muted/20 p-4"
              data-testid="requests-history-filters"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                <div className="space-y-2 lg:w-52">
                  <label
                    className="text-sm font-medium"
                    htmlFor="history-date-mode"
                  >
                    Tipo de filtro de fecha
                  </label>
                  <Select
                    value={dateMode}
                    onValueChange={(value) =>
                      setHistoryDateMode(value as RequestHistoryDateMode)
                    }
                  >
                    <SelectTrigger id="history-date-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={REQUEST_HISTORY_DATE_MODE.EXACT}>
                        Fecha exacta
                      </SelectItem>
                      <SelectItem value={REQUEST_HISTORY_DATE_MODE.RANGE}>
                        Rango de fechas
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {dateMode === REQUEST_HISTORY_DATE_MODE.EXACT ? (
                  <div className="space-y-2 lg:w-48">
                    <label
                      className="text-sm font-medium"
                      htmlFor="history-exact-date"
                    >
                      Fecha
                    </label>
                    <Input
                      id="history-exact-date"
                      type="date"
                      value={dateFrom}
                      onChange={(event) =>
                        setHistoryExactDateFilter(event.target.value)
                      }
                      aria-label="Fecha exacta"
                    />
                  </div>
                ) : (
                  <>
                    <div className="space-y-2 lg:w-48">
                      <label
                        className="text-sm font-medium"
                        htmlFor="history-date-from"
                      >
                        Desde
                      </label>
                      <Input
                        id="history-date-from"
                        type="date"
                        value={dateFrom}
                        onChange={(event) => {
                          setDateFrom(event.target.value);
                          setAdvancedFilter(
                            "date_from",
                            event.target.value || undefined,
                          );
                        }}
                        aria-label="Fecha desde"
                      />
                    </div>
                    <div className="space-y-2 lg:w-48">
                      <label
                        className="text-sm font-medium"
                        htmlFor="history-date-to"
                      >
                        Hasta
                      </label>
                      <Input
                        id="history-date-to"
                        type="date"
                        value={dateTo}
                        onChange={(event) => {
                          setDateTo(event.target.value);
                          setAdvancedFilter(
                            "date_to",
                            event.target.value || undefined,
                          );
                        }}
                        aria-label="Fecha hasta"
                      />
                    </div>
                  </>
                )}
                <div className="space-y-2 lg:w-60">
                  <label
                    className="text-sm font-medium"
                    htmlFor="history-date-field"
                  >
                    Campo de fecha
                  </label>
                  <Select
                    value={dateField}
                    onValueChange={(value) => {
                      setDateField(value as RequestListDateField);
                      setAdvancedFilter("date_field", value);
                    }}
                  >
                    <SelectTrigger id="history-date-field">
                      <SelectValue placeholder="Campo fecha" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={REQUEST_LIST_DATE_FIELD.UPDATED_AT}>
                        Última actualización
                      </SelectItem>
                      <SelectItem value={REQUEST_LIST_DATE_FIELD.CREATED_AT}>
                        Creación
                      </SelectItem>
                      <SelectItem value={REQUEST_LIST_DATE_FIELD.SUBMITTED_AT}>
                        Envío
                      </SelectItem>
                      <SelectItem value={REQUEST_LIST_DATE_FIELD.APPROVED_AT}>
                        Aprobación
                      </SelectItem>
                      <SelectItem value={REQUEST_LIST_DATE_FIELD.PAID_AT}>
                        Pago
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 lg:w-56">
                  <label
                    className="text-sm font-medium"
                    htmlFor="history-request-type"
                  >
                    Tipo
                  </label>
                  <Select
                    value={requestType ?? "ALL"}
                    onValueChange={(value) => {
                      const next =
                        value === "ALL" ? undefined : (value as RequestType);
                      setRequestType(next);
                      setAdvancedFilter("request_type", next);
                    }}
                  >
                    <SelectTrigger id="history-request-type">
                      <SelectValue placeholder="Tipo" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos los tipos</SelectItem>
                      <SelectItem value={REQUEST_TYPE.ADVANCE}>
                        Anticipo
                      </SelectItem>
                      <SelectItem value={REQUEST_TYPE.REIMBURSEMENT}>
                        Reembolso
                      </SelectItem>
                      <SelectItem value={REQUEST_TYPE.SUPPLIER_PAYMENT}>
                        Pago a proveedor
                      </SelectItem>
                      <SelectItem value={REQUEST_TYPE.ADVANCE_SETTLEMENT}>
                        Rendición
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Fecha exacta envía el mismo día como inicio y fin; el backend
                usa fin inclusivo del día completo.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {activeHistoryFiltersCount > 0 && (
                  <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                    {activeHistoryFiltersCount} filtros activos
                  </span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAdvancedFilters((value) => !value)}
                >
                  {showAdvancedFilters ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                  Filtros técnicos opcionales
                </Button>
              </div>
              {showAdvancedFilters && (
                <div className="grid gap-3 border-t pt-4 sm:grid-cols-2 xl:grid-cols-5">
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="history-requester-id"
                    >
                      Solicitante (UUID)
                    </label>
                    <Input
                      id="history-requester-id"
                      value={requesterId}
                      onChange={(event) => {
                        setRequesterId(event.target.value);
                        setAdvancedFilter(
                          "requester_id",
                          event.target.value.trim() || undefined,
                        );
                      }}
                      placeholder="Pegar UUID"
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="history-org-unit-id"
                    >
                      Unidad organizacional (UUID)
                    </label>
                    <Input
                      id="history-org-unit-id"
                      value={orgUnitId}
                      onChange={(event) => {
                        setOrgUnitId(event.target.value);
                        setAdvancedFilter(
                          "org_unit_id",
                          event.target.value.trim() || undefined,
                        );
                      }}
                      placeholder="Pegar UUID"
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="history-planning-line-id"
                    >
                      Línea POA (UUID)
                    </label>
                    <Input
                      id="history-planning-line-id"
                      value={planningLineId}
                      onChange={(event) => {
                        setPlanningLineId(event.target.value);
                        setAdvancedFilter(
                          "budget_planning_line_id",
                          event.target.value.trim() || undefined,
                        );
                      }}
                      placeholder="Pegar UUID"
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="history-has-documents"
                    >
                      Documentos
                    </label>
                    <Select
                      value={hasDocuments}
                      onValueChange={(value) => {
                        setHasDocuments(value);
                        setAdvancedFilter(
                          "has_documents",
                          value === "ALL" ? undefined : value,
                        );
                      }}
                    >
                      <SelectTrigger id="history-has-documents">
                        <SelectValue placeholder="Documentos" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">
                          Con o sin documentos
                        </SelectItem>
                        <SelectItem value="true">Con documentos</SelectItem>
                        <SelectItem value="false">Sin documentos</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="history-drive-status"
                    >
                      Estado Drive
                    </label>
                    <Select
                      value={driveSyncStatus ?? "ALL"}
                      onValueChange={(value) => {
                        const next =
                          value === "ALL"
                            ? undefined
                            : (value as DriveSyncStatus);
                        setDriveSyncStatus(next);
                        setAdvancedFilter("drive_sync_status", next);
                      }}
                    >
                      <SelectTrigger id="history-drive-status">
                        <SelectValue placeholder="Estado Drive" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">Todos Drive</SelectItem>
                        {Object.values(DRIVE_SYNC_STATUS).map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardHeader>
        <CardContent {...resultsPanelProps}>
          {bulkAssignmentMode && !hasUnsupportedReviewUrl ? (
            <div className="-mx-6 mb-4">
              <AssignmentSelectionBar
                items={selectedAssignmentItems}
                pool={GIOF_WORK_POOL.REQUEST}
                canSelfAssign={canSelfAssignReview}
                onClear={() => setSelectedAssignmentIds([])}
                onAssigned={() => refetch()}
              />
            </div>
          ) : null}
          {isRefreshing && !error && (
            <p
              className="mb-3 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
              role="status"
            >
              Actualizando solicitudes...
            </p>
          )}
          {hasUnsupportedReviewUrl ? null : error ? (
            <div
              className="space-y-3 rounded-md border border-destructive/40 p-4"
              role="alert"
            >
              <p className="text-sm text-destructive">
                {getRequestsListErrorMessage(error, isReviewInbox)}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void refetch()}
              >
                Reintentar
              </Button>
            </div>
          ) : (
            <RequestListTable
              requests={displayedRequests}
              isLoading={isLoading}
              roleCode={roleCode}
              currentUserId={user?.id}
              operationalContext={isReviewInbox || isHistory}
              showResponsible={isReviewInbox || isHistory}
              showAssignment={isReviewInbox}
              isGiofManager={isGiofManager && isReviewInbox}
              bulkAssignmentMode={bulkAssignmentMode}
              selectedAssignmentIds={selectedAssignmentIds}
              onToggleAssignment={toggleAssignment}
              onToggleAllAssignments={(checked) =>
                setSelectedAssignmentIds(
                  checked
                    ? displayedRequests
                        .filter(
                          (request) =>
                            request.giof_work &&
                            bulkAssignmentMode &&
                            isGiofBulkSelectable(
                              request.giof_work,
                              bulkAssignmentMode,
                            ),
                        )
                        .map((request) => request.id)
                        .slice(0, MAX_SELECTED_ROWS)
                    : [],
                )
              }
              statusSurface={
                isReviewInbox
                  ? REQUEST_STATUS_SURFACE.REVIEW
                  : REQUEST_STATUS_SURFACE.DETAIL
              }
              refetchPoolQueue={(options) => refetch(options)}
            />
          )}
          {totalPages > 1 && (
            <nav
              aria-label="Paginación de solicitudes"
              className="mt-4 flex flex-wrap items-center justify-between gap-2"
            >
              <p className="text-sm text-muted-foreground">
                {!isLoading && displayedRequests.length > 0
                  ? `Mostrando ${(page - 1) * limit + 1}–${(page - 1) * limit + displayedRequests.length} de ${displayedTotal} solicitudes.`
                  : `Cargando la página ${page} de ${totalPages}…`}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || isLoading}
                  onClick={() => goToPage(Math.max(1, page - 1))}
                >
                  Anterior
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages || isLoading}
                  onClick={() => goToPage(Math.min(totalPages, page + 1))}
                >
                  Siguiente
                </Button>
              </div>
            </nav>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
