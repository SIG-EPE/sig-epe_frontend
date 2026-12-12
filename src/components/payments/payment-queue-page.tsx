"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useRouter, useSearchParams } from "next/navigation";

import { ApiRequestError } from "@/lib/api-client";
import { isPaymentExportReady } from "@/lib/business-queue-export-readiness";
import { ROLE_CODE } from "@/lib/constants";
import {
  downloadPaymentQueueExport,
  getAppliedPaymentQueueFilters,
  savePaymentQueueExport,
} from "@/lib/payment-queue-export";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InboxTabs, type InboxTab } from "@/components/inbox/inbox-tabs";
import {
  SummaryStrip,
  type SummaryItem,
} from "@/components/inbox/summary-strip";
import type { PaymentQueueSummary } from "@/types/requests";
import { usePaymentQueue, useRetryRexanActivation } from "@/hooks/use-requests";
import {
  canRejectBankPayment,
  getApiErrorMessage,
  getPaymentRexanStatusLabel,
} from "@/lib/requests";
import { cn } from "@/lib/utils";
import {
  REQUEST_STATUS,
  type PaymentRequest,
  type PaymentQueueRequest,
  type CompletePaymentDetailsResponse,
  type ReviewActionReceipt,
  type RegisterPaymentResponse,
} from "@/types/requests";
import { useAuthStore } from "@/stores/auth-store";
import {
  PaymentQueueTable,
  isBulkPaymentSelectable,
} from "./payment-queue-table";
import { BulkMarkPaidModal } from "./bulk-mark-paid-modal";
import { RegisterPaymentModal } from "./register-payment-modal";
import { CompletePaymentDetailsModal } from "./complete-payment-details-modal";
import { RejectApprovedPaymentModal } from "./reject-approved-payment-modal";
import { GiofBulkAssignmentBar } from "@/components/giof-work/giof-work-controls";
import { useGiofWorkLeaseSet } from "@/hooks/use-giof-work";
import { useDriveProjectionPolling } from "@/hooks/use-drive-projection-polling";
import {
  canManageGiofAssignments,
  canOperateAssignedGiofWork,
  canRetryGiofWork,
  isGiofManagerRole,
  isGiofOperationalRole,
} from "@/lib/role-capabilities";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  GIOF_WORK_POOL,
  GIOF_WORK_SCOPE,
  type GiofWorkScope,
} from "@/types/giof-work";
import {
  getGiofCurrentPageSelection,
  isGiofBulkSelectable,
  type GiofBulkSelectableWorkItem,
} from "@/lib/giof-bulk-selection";
import type { GiofWorkLease } from "@/types/giof-work";
import { isGiofLeaseCurrent } from "@/lib/giof-work-lease-session";
import {
  parsePaymentQueueUrl,
  PAYMENT_QUEUE_TAB,
  serializePaymentQueueUrl,
  updatePaymentQueueUrl,
  type PaymentQueueTab,
  type PaymentQueueUrlFilters,
} from "@/lib/queue-filters/payment";
import { QueueFilterReset } from "@/components/queue-filters/queue-filter-reset";
import { PaymentQueueFilters, PaymentQueueSortControl } from "./payment-queue-filters";
import { api } from "@/lib/api-client";
import {
  loadBulkMarkPaidRun,
  removeBulkMarkPaidRun,
  type BulkMarkPaidCommand,
  type BulkMarkPaidRunScope,
  type BulkMarkPaidRunState,
} from "@/lib/bulk-mark-paid-run-storage";
import type { BulkMarkPaidLease } from "@/hooks/use-bulk-mark-paid-orchestrator";
import {
  BULK_PAYMENT_RESULT_STATUS,
  type MarkPaidItemResult,
} from "@/types/requests";
import { formatExactMoney, getExactPayablePrincipal } from "@/lib/payment-fx";
import { invalidateRequestDomain } from "@/lib/query-tags";
import { readRecoveryDetails } from "@/lib/bounded-recovery-reader";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { getRequestDetail } from "@/lib/request-detail";

export function getPaymentRegisteredToast(result: RegisterPaymentResponse): {
  title: string;
  description: string;
} {
  return {
    title: `Pago registrado. ${getPaymentRexanStatusLabel(result.rexan_activation.status, false)}.`,
    description:
      "La carpeta de la solicitud se organizará en Drive en segundo plano; puede tardar algunos minutos.",
  };
}

interface PaymentCompletionOperationalContext {
  requestId: string;
  paymentId: string;
  userId: string;
  sessionId: string | null;
  ownerId: string;
  assignmentVersion: string;
  pool: typeof GIOF_WORK_POOL.PAYMENT;
}

function getCanonicalCompletionSnapshot(request: PaymentRequest): string {
  const payment = request.payment;
  return JSON.stringify({
    requestId: request.id,
    requestType: request.request_type,
    status: request.status,
    currency: request.currency,
    requestedAmount: request.requested_amount,
    rexanOutcome: request.rexan_outcome ?? null,
    rexanBalanceAmount: request.rexan_balance_amount ?? null,
    paymentId: payment?.id ?? request.payment_id ?? null,
    paidAt: payment?.paid_at ?? request.paid_at ?? null,
    amountPaid: payment?.amount_paid ?? request.amount_disbursed ?? null,
    sourceAccountKey: payment?.source_account_key ?? null,
    operationReference: payment?.operation_reference ?? null,
    proofDocumentId: payment?.proof_document_id ?? null,
    proofPending:
      payment?.proof_pending ??
      request.payment_proof_pending ??
      request.proof_pending,
    detailsPending:
      payment?.details_pending ??
      request.payment_details_pending ??
      request.details_pending,
    missingFields: [...(payment?.missing_fields ?? [])].sort(),
    valuation: payment?.valuation ?? request.valuation ?? null,
  });
}

function getPaymentCompletionOperationalContext(
  request: PaymentRequest,
  userId: string | undefined,
  sessionId: string | null,
): PaymentCompletionOperationalContext | null {
  const paymentId = request.payment?.id ?? request.payment_id;
  const work = request.giof_work;
  if (
    !userId ||
    !paymentId ||
    !work ||
    work.pool !== GIOF_WORK_POOL.PAYMENT ||
    !work.assigneeId
  )
    return null;
  return {
    userId,
    sessionId,
    requestId: request.id,
    paymentId,
    ownerId: work.assigneeId,
    assignmentVersion: work.assignmentVersion,
    pool: GIOF_WORK_POOL.PAYMENT,
  };
}

const PAYMENT_VIEW_TABS: InboxTab<PaymentQueueTab>[] = [
  { value: PAYMENT_QUEUE_TAB.APPROVED, label: "Pendientes" },
  { value: PAYMENT_QUEUE_TAB.PAID, label: "Historial pagado" },
  { value: PAYMENT_QUEUE_TAB.PENDING_DATA, label: "Datos pendientes" },
  { value: PAYMENT_QUEUE_TAB.REJECTED, label: "Pagos rechazados" },
];

const CURRENCY_NAME: Record<string, string> = { PEN: "soles", USD: "dólares" };

/** unresolved_count counts payments still waiting on an exchange rate, not rates. */
function formatPendingRateCount(count: number | null | undefined): string {
  if (count === undefined || count === null) return "Hay pagos sin tipo de cambio";
  return count === 1 ? "1 pago sin tipo de cambio" : `${count} pagos sin tipo de cambio`;
}

/** Most rows one bulk action takes; the backend bulk endpoints accept up to 50. */
const MAX_SELECTED_ROWS = 50;

function countRequests(count: number): string {
  return count === 1 ? "1 solicitud" : `${count} solicitudes`;
}

interface PaymentSelectionCounts {
  marked: number;
  /** Marked rows the visible «Asignarme» button takes. */
  assignable: number;
  /** Marked rows «Asignar / reasignar» can move to someone else. */
  reassignable: number;
  payable: number;
  /** Self-assignable rows that already belong to someone else. */
  takeovers: number;
  toSelf: boolean;
  canPay: boolean;
}

/**
 * One plain sentence about the selection, so the bar reads without knowing the
 * system: what can be done with the marked rows and which rows each action takes.
 */
export function describePaymentSelection({
  marked,
  assignable,
  reassignable,
  payable,
  takeovers,
  toSelf,
  canPay,
}: PaymentSelectionCounts): string {
  const assignVerb = toSelf ? "asignártelas" : "asignarlas";
  if (marked === 0) {
    return canPay
      ? `Marca la casilla de las solicitudes con las que quieres trabajar. Después elige qué hacer con ellas: ${assignVerb} o registrar su pago.`
      : `Marca la casilla de las solicitudes con las que quieres trabajar. Después podrás ${assignVerb}.`;
  }
  const assignTo = toSelf ? "asignar a ti" : "asignar";
  const single = marked === 1;
  let sentence: string;
  if (assignable > 0 && payable > 0) {
    if (single) {
      sentence = `La solicitud marcada se puede ${assignTo} y está lista para registrar su pago.`;
    } else if (assignable === marked && payable === marked) {
      sentence = `Las ${marked} solicitudes marcadas se pueden ${assignTo} y están listas para registrar su pago.`;
    } else {
      const assignPart = assignable === 1 ? `1 se puede ${assignTo}` : `${assignable} se pueden ${assignTo}`;
      const payPart = payable === 1 ? "1 está lista para registrar su pago" : `${payable} están listas para registrar su pago`;
      sentence = `De las ${marked} solicitudes marcadas: ${assignPart} y ${payPart}. Cada botón actúa solo sobre las solicitudes que le corresponden.`;
    }
  } else if (payable > 0) {
    sentence = single
      ? "La solicitud marcada está lista para registrar su pago."
      : payable === marked
        ? `Las ${marked} solicitudes marcadas están listas para registrar su pago.`
        : `De las ${marked} solicitudes marcadas, ${payable === 1 ? "1 está lista" : `${payable} están listas`} para registrar su pago. Las demás no tienen acciones aquí.`;
  } else if (assignable > 0) {
    sentence = single
      ? `La solicitud marcada se puede ${assignTo}.`
      : assignable === marked
        ? `Las ${marked} solicitudes marcadas se pueden ${assignTo}.`
        : `De las ${marked} solicitudes marcadas, ${assignable === 1 ? "1 se puede" : `${assignable} se pueden`} ${assignTo}. Las demás no tienen acciones aquí.`;
  } else if (reassignable > 0) {
    sentence = single
      ? "Puedes cambiar el responsable de la solicitud marcada con «Asignar / reasignar»."
      : "Puedes cambiar el responsable de las solicitudes marcadas con «Asignar / reasignar».";
  } else {
    sentence = "Las solicitudes marcadas ya no tienen acciones disponibles. Quita la selección y vuelve a marcarlas.";
  }
  if (toSelf && takeovers > 0) {
    sentence +=
      takeovers === 1
        ? single
          ? " Ya tiene otro responsable: al asignártela, pasará a tu cargo."
          : " Una de ellas ya tiene otro responsable: al asignártela, pasará a tu cargo."
        : ` ${takeovers} de ellas ya tienen otro responsable: al asignártelas, pasarán a tu cargo.`;
  }
  return sentence;
}

/** Figures of the active view: its count, its amount per currency and the PEN equivalent. */
function buildPaymentSummaryItems(
  tab: PaymentQueueTab,
  summary: PaymentQueueSummary | null | undefined,
  fallbackCount: number,
): SummaryItem[] {
  const countLabel =
    tab === PAYMENT_QUEUE_TAB.APPROVED
      ? "Por pagar"
      : tab === PAYMENT_QUEUE_TAB.PENDING_DATA
        ? "Pagos por completar"
        : tab === PAYMENT_QUEUE_TAB.REJECTED
          ? "Pagos rechazados"
          : "Pagos";
  const amountPrefix =
    tab === PAYMENT_QUEUE_TAB.APPROVED
      ? "En"
      : tab === PAYMENT_QUEUE_TAB.REJECTED
        ? "No pagado en"
        : "Pagado en";
  const items: SummaryItem[] = [
    { label: countLabel, value: String(summary?.count ?? fallbackCount) },
  ];
  const amounts = Object.entries(summary?.payable_amount_by_currency ?? {});
  for (const [currency, amount] of amounts) {
    items.push({
      label: `${amountPrefix} ${CURRENCY_NAME[currency] ?? currency}`,
      value: formatExactMoney(amount, currency),
    });
  }
  if (amounts.length === 0) items.push({ label: "Monto", value: "—" });
  if (summary?.accounting_amount_pen !== undefined) {
    items.push({
      label: "Equivalente en soles",
      value: formatExactMoney(summary.accounting_amount_pen, "PEN"),
    });
  }
  return items;
}

export function PaymentQueuePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((state) => state.user);
  // Todo login trae un token nuevo: suscribirse a él garantiza releer la identidad.
  useAuthStore((state) => state.accessToken);
  // Identidad de la sesión: usuario, rol y generación de la caché. Renovar el token
  // no la cambia (el refresh desliza sessionExpiresAt); un login, un logout u otro
  // usuario o rol sí.
  const sessionIdentity = getQueryCacheAuthNamespace();
  const roleCode = user?.role?.code;
  const isGiofManager = isGiofManagerRole(roleCode);
  const canManageAssignments = canManageGiofAssignments(roleCode);
  const canManagePayments = isGiofOperationalRole(roleCode);
  const canRetryRexan = canRetryGiofWork(roleCode);
  const leaseSet = useGiofWorkLeaseSet((requestId, error) => {
    if (completionRequest?.id !== requestId) return;
    toast.error(error.message);
    setIsCompletionModalOpen(false);
    setCompletionRequest(null);
    setCompletionSnapshot(null);
    setCompletionOperationalContext(null);
    void activeQueue.refetch({ force: true });
  });
  const { retryRexanActivation, isLoading: isRetryingRexan } =
    useRetryRexanActivation();
  const [selectedRequest, setSelectedRequest] = useState<PaymentRequest | null>(
    null,
  );
  const [paymentOperationalContext, setPaymentOperationalContext] =
    useState<GiofWorkLease | null>(null);
  const [completionRequest, setCompletionRequest] =
    useState<PaymentRequest | null>(null);
  const [completionSnapshot, setCompletionSnapshot] = useState<string | null>(
    null,
  );
  const [completionOperationalContext, setCompletionOperationalContext] =
    useState<PaymentCompletionOperationalContext | null>(null);
  // One selection for every bulk action: the actions read which marked rows they apply to.
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [bulkRequests, setBulkRequests] = useState<PaymentRequest[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCompletionModalOpen, setIsCompletionModalOpen] = useState(false);
  const completionCleanupRef = useRef(new Set<string>());
  const [rejectionRequest, setRejectionRequest] =
    useState<PaymentRequest | null>(null);
  const [rejectionLease, setRejectionLease] = useState<GiofWorkLease | null>(
    null,
  );
  const [isRejectionOpen, setIsRejectionOpen] = useState(false);
  const [bankRejectionIntent, setBankRejectionIntent] = useState(false);
  const [isExportingPayment, setIsExportingPayment] = useState(false);
  const paymentExportControllerRef = useRef<AbortController | null>(null);
  const paymentExportInFlightRef = useRef(false);
  const parsedUrl = parsePaymentQueueUrl(
    new URLSearchParams(searchParams.toString()),
  );
  const urlFilters = parsedUrl.filters;
  const tab = urlFilters.tab ?? PAYMENT_QUEUE_TAB.APPROVED;
  const isPaymentAssignmentSurface =
    tab === PAYMENT_QUEUE_TAB.APPROVED ||
    tab === PAYMENT_QUEUE_TAB.PENDING_DATA ||
    tab === PAYMENT_QUEUE_TAB.PAID;
  const bulkAssignmentMode =
    canManagePayments && isPaymentAssignmentSurface
      ? GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET
      : undefined;
  // POST /giof-work/assignments/self/bulk accepts every pool but only the
  // active GIOF_GESTOR role; a Manager assigns themselves through the target bar.
  const canSelfAssignPayments =
    bulkAssignmentMode !== undefined && roleCode === ROLE_CODE.GIOF_GESTOR;
  const roleFilterInvalid = canManageAssignments
    ? false
    : canManagePayments
      ? Boolean(
          urlFilters.assignee_id ||
          (urlFilters.work_scope &&
            urlFilters.work_scope !== GIOF_WORK_SCOPE.ALL &&
            urlFilters.work_scope !== GIOF_WORK_SCOPE.MINE),
        )
      : Boolean(urlFilters.work_scope || urlFilters.assignee_id);
  const hasInvalidUrl =
    parsedUrl.invalidKeys.length > 0 ||
    parsedUrl.unknownKeys.length > 0 ||
    roleFilterInvalid;
  const workScope: GiofWorkScope | undefined = canManagePayments
    ? (urlFilters.work_scope ?? GIOF_WORK_SCOPE.ALL)
    : undefined;
  const workAssigneeId =
    canManageAssignments && workScope === GIOF_WORK_SCOPE.ASSIGNEE
      ? urlFilters.assignee_id
      : undefined;
  const appliedPaymentFilters = getAppliedPaymentQueueFilters(
    urlFilters,
    workScope,
    workAssigneeId,
  );
  const activeQueue = usePaymentQueue(appliedPaymentFilters, {
    enabled: !hasInvalidUrl,
  });
  const displayedRequests = activeQueue.requests;
  const currentBankRequest = bankRejectionIntent
    ? displayedRequests.find(
        (row) => row.id === rejectionRequest?.id &&
          row.payment?.id === rejectionRequest?.payment?.id &&
          canRejectBankPayment(row, roleCode),
      ) ?? null
    : null;
  useEffect(() => {
    if (bankRejectionIntent && isRejectionOpen && !currentBankRequest) {
      setIsRejectionOpen(false);
      setRejectionRequest(null);
      setRejectionLease(null);
    }
  }, [bankRejectionIntent, isRejectionOpen, currentBankRequest]);
  const displayedError = activeQueue.error;
  const displayedIsLoading = activeQueue.isLoading;
  const displayedIsRefreshing = activeQueue.isRefreshing;
  const displayedTotal = activeQueue.total;
  const displayedLimit = activeQueue.limit || 50;
  const page = activeQueue.page;
  const totalPages = Math.max(1, Math.ceil(displayedTotal / displayedLimit));
  const viewIdentity = serializePaymentQueueUrl({
    ...urlFilters,
    work_scope: workScope,
    assignee_id: workAssigneeId,
  }).toString();
  const canonicalQuery = canManagePayments
    ? viewIdentity
    : serializePaymentQueueUrl(urlFilters).toString();
  const rawQuery = searchParams.toString();
  const canExportPayment =
    roleCode === ROLE_CODE.GIOF_GESTOR ||
    roleCode === ROLE_CODE.GIOF_MANAGER ||
    roleCode === ROLE_CODE.AUDITOR_DIRECCION ||
    roleCode === ROLE_CODE.ADMIN_SISTEMA;

  useEffect(
    () => () => paymentExportControllerRef.current?.abort(),
    [viewIdentity, roleCode, user?.id],
  );

  async function exportPaymentExcel(): Promise<void> {
    if (paymentExportInFlightRef.current || !canExportPayment || hasInvalidUrl)
      return;
    const controller = new AbortController();
    paymentExportControllerRef.current = controller;
    paymentExportInFlightRef.current = true;
    setIsExportingPayment(true);
    try {
      const download = await downloadPaymentQueueExport(
        appliedPaymentFilters,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      savePaymentQueueExport(download);
      toast.success("Excel de la Cola de Pagos descargado correctamente.");
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      )
        toast.error("La descarga del Excel fue cancelada.");
      else if (error instanceof ApiRequestError && error.status === 403)
        toast.error("No tienes permisos para exportar la Cola de Pagos.");
      else if (
        error instanceof ApiRequestError &&
        error.status === 422 &&
        error.body.code === "PAYMENT_EXPORT_ROW_LIMIT_EXCEEDED"
      )
        toast.error(
          "El Excel supera el máximo de 10,000 pagos. Ajusta los filtros activos.",
        );
      else if (error instanceof ApiRequestError && error.status === 400)
        toast.error("Revisa los filtros activos antes de exportar el Excel.");
      else
        toast.error(
          "No se pudo descargar el Excel de pagos. Inténtalo nuevamente.",
        );
    } finally {
      if (paymentExportControllerRef.current === controller) {
        paymentExportControllerRef.current = null;
        paymentExportInFlightRef.current = false;
        setIsExportingPayment(false);
      }
    }
  }

  useEffect(() => {
    if (
      !isCompletionModalOpen ||
      !completionRequest ||
      !completionSnapshot ||
      !completionOperationalContext
    )
      return;
    const live = displayedRequests.find(
      (request) => request.id === completionRequest.id,
    );
    const currentSnapshot = live ? getCanonicalCompletionSnapshot(live) : null;
    const currentOperationalContext = live
      ? getPaymentCompletionOperationalContext(live, user?.id, sessionIdentity)
      : null;
    if (
      currentSnapshot === completionSnapshot &&
      JSON.stringify(currentOperationalContext) ===
        JSON.stringify(completionOperationalContext)
    )
      return;
    toast.error(
      "El contexto del pago cambió. Actualiza la bandeja y vuelve a abrir este trabajo.",
    );
    setIsCompletionModalOpen(false);
    setCompletionRequest(null);
    setCompletionSnapshot(null);
    setCompletionOperationalContext(null);
    void leaseSet
      .release(completionRequest.id)
      .catch(() => undefined)
      .finally(() => leaseSet.clearLocal());
    void activeQueue.refetch({ force: true });
  }, [
    completionRequest,
    completionSnapshot,
    completionOperationalContext,
    displayedRequests,
    isCompletionModalOpen,
    sessionIdentity,
    user?.id,
  ]);

  useEffect(() => {
    if (!hasInvalidUrl && rawQuery !== canonicalQuery) {
      replacePaymentUrl(new URLSearchParams(canonicalQuery));
    }
  }, [canonicalQuery, hasInvalidUrl, rawQuery]);
  // La corrida guardada debe sobrevivir a una recarga de la pestaña, y la generación
  // de la caché vuelve a empezar en cada carga: el alcance usa usuario y rol, como el
  // namespace del store. Una sesión nueva igual borra las corridas (clearAuth/setAuth).
  const bulkRunScope: BulkMarkPaidRunScope | null =
    canManagePayments && user?.id
      ? {
          userId: user.id,
          sessionId: `${user.id}:${roleCode ?? "sin-rol"}`,
          pageIdentity: viewIdentity || "payments-default",
        }
      : null;
  const recoveryAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { recoveryAbortRef.current?.abort(); },
    [user?.id, roleCode, sessionIdentity, viewIdentity, bulkOpen]);
  const resultIdentity = displayedRequests
    .map(
      (request) =>
        `${request.id}:${request.giof_work?.assignmentVersion ?? "missing"}`,
    )
    .join("|");
  const assignmentItems: GiofBulkSelectableWorkItem[] =
    displayedRequests.flatMap((request) => {
      const work = request.giof_work;
      return work
        ? [
            {
              requestId: request.id,
              label: request.request_code ?? "Pago",
              work,
            },
          ]
        : [];
    });
  const canPayRows = canManagePayments && tab === PAYMENT_QUEUE_TAB.APPROVED;
  const assignableRowIds = bulkAssignmentMode
    ? assignmentItems
        .filter((item) => isGiofBulkSelectable(item.work, bulkAssignmentMode))
        .map((item) => item.requestId)
    : [];
  const payableRowIds = canPayRows
    ? displayedRequests
        .filter((request) => isBulkPaymentSelectable(request, user?.id))
        .map((request) => request.id)
    : [];
  const selectedAssignmentIds = selectedRowIds.filter((id) =>
    assignableRowIds.includes(id),
  );
  const selectedPaymentIds = selectedRowIds.filter((id) =>
    payableRowIds.includes(id),
  );
  // A marked id stops counting once no action applies to it (for example after a
  // refetch), so the count, the cap and the table all read the same rows.
  const actionableRowIds = new Set([...assignableRowIds, ...payableRowIds]);
  const markedRowIds = selectedRowIds.filter((id) => actionableRowIds.has(id));

  function markRows(ids: string[]): void {
    setSelectedRowIds((current) =>
      [
        ...new Set([
          ...current.filter((id) => actionableRowIds.has(id)),
          ...ids,
        ]),
      ].slice(0, MAX_SELECTED_ROWS),
    );
  }

  function unmarkRows(ids: string[]): void {
    const drop = new Set(ids);
    setSelectedRowIds((current) => current.filter((id) => !drop.has(id)));
  }

  function toggleRow(requestId: string, checked: boolean): void {
    if (checked) markRows([requestId]);
    else unmarkRows([requestId]);
  }

  const selectedAssignmentItems = bulkAssignmentMode
    ? getGiofCurrentPageSelection(
        assignmentItems,
        selectedAssignmentIds,
        bulkAssignmentMode,
      )
    : [];
  const hasVisiblePendingDriveProjection = displayedRequests.some(
    (request) =>
      request.payment?.drive_projection_status === "PENDING" ||
      request.payment?.drive_projection_status === "PROCESSING",
  );

  useDriveProjectionPolling({
    hasPendingProjection: hasVisiblePendingDriveProjection,
    resourceKey: `${getQueryCacheAuthNamespace()}:${viewIdentity}`,
    refetch: () => activeQueue.refetch({ force: true }),
  });

  useEffect(() => {
    setSelectedRowIds([]);
  }, [bulkAssignmentMode, resultIdentity, viewIdentity]);

  useEffect(() => {
    if (!bulkRunScope) return;
    const recovered = loadBulkMarkPaidRun(bulkRunScope);
    if (!recovered) return;
    setBulkRequests(
      recovered.commands
        .map((command) =>
          displayedRequests.find((request) => request.id === command.requestId),
        )
        .filter((request): request is PaymentQueueRequest => Boolean(request)),
    );
    setBulkOpen(true);
  }, [
    bulkRunScope?.pageIdentity,
    bulkRunScope?.sessionId,
    bulkRunScope?.userId,
  ]);

  async function openRegisterPayment(request: PaymentRequest) {
    const work = request.giof_work;
    if (
      !work ||
      work.pool !== GIOF_WORK_POOL.PAYMENT ||
      !canOperateAssignedGiofWork(work, user?.id)
    ) {
      toast.error(
        "Este pago no tiene una asignación operativa vigente para tu usuario. Actualiza la cola.",
      );
      return;
    }
    let context = paymentOperationalContext;
    if (
      !isGiofLeaseCurrent(context, {
        requestId: request.id,
        pool: GIOF_WORK_POOL.PAYMENT,
        assignmentVersion: work.assignmentVersion,
        ownerId: user?.id,
      })
    ) {
      try {
        context = await leaseSet.acquire(request.id, work, [
          request.payment?.id ?? "",
        ]);
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Actualiza la cola antes de continuar.",
        );
        await activeQueue.refetch();
        return;
      }
    }
    if (
      !isGiofLeaseCurrent(context, {
        requestId: request.id,
        pool: GIOF_WORK_POOL.PAYMENT,
        assignmentVersion: work.assignmentVersion,
        ownerId: user?.id,
      })
    ) {
      toast.error(
        "No se pudo establecer una sesión de pago vigente. Actualiza la cola y vuelve a intentar.",
      );
      await leaseSet.release(request.id);
      await activeQueue.refetch();
      return;
    }
    setPaymentOperationalContext(context);
    setSelectedRequest(request);
    setIsModalOpen(true);
  }

  async function openRejectPayment(request: PaymentRequest): Promise<void> {
    setBankRejectionIntent(false);
    const work = request.giof_work;
    if (
      request.status !== REQUEST_STATUS.APPROVED ||
      !canManagePayments ||
      !work ||
      work.pool !== GIOF_WORK_POOL.PAYMENT ||
      !canOperateAssignedGiofWork(work, user?.id)
    ) {
      toast.error(
        "Este pago no tiene una asignación de pago vigente para tu usuario. Actualiza la cola.",
      );
      await activeQueue.refetch({ force: true });
      return;
    }

    try {
      const lease = await leaseSet.acquire(request.id, work);
      if (
        !isGiofLeaseCurrent(lease, {
          requestId: request.id,
          pool: GIOF_WORK_POOL.PAYMENT,
          assignmentVersion: work.assignmentVersion,
          ownerId: user?.id,
        })
      ) {
        throw new Error(
          "No se pudo establecer una sesión de pago vigente. Actualiza la cola.",
        );
      }
      setRejectionRequest(request);
      setRejectionLease(lease);
      setIsRejectionOpen(true);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo abrir el rechazo. Actualiza la cola.",
      );
      await leaseSet.release(request.id);
      await activeQueue.refetch({ force: true });
    }
  }

  async function refreshAfterPaymentRejection(
    result: ReviewActionReceipt,
  ): Promise<void> {
    const requestId = result.id;
    if (requestId) unmarkRows([requestId]);
    setBulkRequests((current) =>
      requestId ? current.filter((row) => row.id !== requestId) : current,
    );
    if (bulkRunScope) {
      const persistedRun = loadBulkMarkPaidRun(bulkRunScope, {
        recover: false,
      });
      if (
        persistedRun?.commands.some(
          (command) => command.requestId === requestId,
        )
      ) {
        removeBulkMarkPaidRun(bulkRunScope);
      }
    }
    setRejectionLease(null);
    invalidateRequestDomain(requestId);
    await activeQueue.refetch({ force: true });
  }

  async function refreshAfterPaymentRejectionFailure(): Promise<void> {
    if (rejectionRequest?.id) {
      invalidateRequestDomain(rejectionRequest.id);
    }
    await activeQueue.refetch({ force: true });
  }

  async function acquireBulkLease(
    command: BulkMarkPaidCommand,
  ): Promise<BulkMarkPaidLease> {
    if (!canManagePayments || !user?.id)
      throw new Error("Sin permiso para marcar pagos.");
    const current = displayedRequests.find(
      (request) => request.id === command.requestId,
    );
    if (!current)
      throw new Error(
        "La solicitud ya no está en la página actual. Actualiza la cola.",
      );
    const work = current.giof_work;
    if (!work || !isBulkPaymentSelectable(current, user.id))
      throw new Error("La asignación cambió. Actualiza la cola.");
    const lease = await leaseSet.acquire(current.id, work);
    if (
      !isGiofLeaseCurrent(lease, {
        requestId: current.id,
        pool: GIOF_WORK_POOL.PAYMENT,
        assignmentVersion: work.assignmentVersion,
        ownerId: user.id,
      })
    )
      throw new Error("La sesión de pago ya no está vigente. Actualiza la cola.");
    return {
      requestId: current.id,
      assignmentVersion: Number(lease.assignmentVersion),
      leaseToken: lease.token,
    };
  }

  async function reconcileBulkRun(
    recovered: BulkMarkPaidRunState,
    signal: AbortSignal,
  ): Promise<MarkPaidItemResult[]> {
    recoveryAbortRef.current?.abort();
    const controller = new AbortController();
    recoveryAbortRef.current = controller;
    const readSignal = AbortSignal.any([signal, controller.signal]);
    const session = getQueryCacheAuthNamespace();
    const rows = await readRecoveryDetails(
      recovered.commands,
      async (command, signal) => {
        if (session !== getQueryCacheAuthNamespace()) throw new DOMException('Sesión cambiada', 'AbortError');
        const row = await getRequestDetail(command.requestId, signal);
        if (session !== getQueryCacheAuthNamespace()) throw new DOMException('Sesión cambiada', 'AbortError');
        if (row.view !== "detail" || row.id !== command.requestId) throw new Error("Respuesta de recuperación inválida");
        return row;
      },
      readSignal,
    );
    return rows.flatMap((row, index) => {
      if (row.status !== REQUEST_STATUS.PAID) return [];
      const command = recovered.commands[index];
      return [
        {
          request_id: row.id,
          command_id: command.commandId,
          outcome: BULK_PAYMENT_RESULT_STATUS.ALREADY_PROCESSED,
          payment_id: row.payment?.id ?? null,
          code: "RECOVERED_PAID",
          message: "El servidor confirma que el pago ya está registrado.",
          original: {
            amount: getExactPayablePrincipal(row),
            currency: row.currency,
          },
          actual_disbursement: null,
          valuation: row.payment?.valuation ?? row.valuation ?? null,
          missing_fields: [...(row.payment?.missing_fields ?? [])],
          rexan_activation: row.rexan_activation ?? null,
        },
      ];
    });
  }

  async function clearPaymentOperationalContext(
    refresh = false,
  ): Promise<void> {
    const requestId =
      selectedRequest?.id ?? paymentOperationalContext?.requestId;
    setPaymentOperationalContext(null);
    if (requestId) await leaseSet.release(requestId);
    if (refresh) await activeQueue.refetch();
  }

  async function refreshAfterPayment(result: RegisterPaymentResponse) {
    setPaymentOperationalContext(null);
    await leaseSet.release(result.request.id);
    await activeQueue.refetch().catch(() => undefined);
    const notice = getPaymentRegisteredToast(result);
    toast.success(notice.title, { description: notice.description });
  }

  function refreshAfterCompletion(
    acknowledgement: CompletePaymentDetailsResponse,
  ): void {
    const cleanupIdentity = `${acknowledgement.request_id}:${acknowledgement.payment_id}:${acknowledgement.completed_at ?? "pending"}`;
    if (completionCleanupRef.current.has(cleanupIdentity)) return;
    completionCleanupRef.current.add(cleanupIdentity);
    const capturedLease = leaseSet.captureAndFence(acknowledgement.request_id);
    setCompletionSnapshot(null);
    setCompletionOperationalContext(null);
    setCompletionRequest(null);
    setIsCompletionModalOpen(false);
    toast.success("Pago completado.");
    void Promise.allSettled([
      capturedLease
        ? leaseSet.releaseCaptured(capturedLease)
        : Promise.resolve(),
      activeQueue.refetch({ force: true }),
    ]);
  }

  function setTab(nextStatus: PaymentQueueTab) {
    changeFilters({ tab: nextStatus, completeness: undefined });
  }

  async function openCompletePaymentDetails(request: PaymentRequest) {
    const operationalContext = getPaymentCompletionOperationalContext(
      request,
      user?.id,
      sessionIdentity,
    );
    if (!operationalContext) {
      toast.error(
        "Este pago no tiene un contexto de pago vigente. Actualiza la cola.",
      );
      return;
    }
    if (request.giof_work) {
      if (!canOperateAssignedGiofWork(request.giof_work, user?.id)) return;
      try {
        const lease = await leaseSet.acquire(request.id, request.giof_work, [
          request.payment?.id ?? request.payment_id ?? "",
        ]);
        if (
          !isGiofLeaseCurrent(lease, {
            requestId: request.id,
            pool: GIOF_WORK_POOL.PAYMENT,
            assignmentVersion: request.giof_work.assignmentVersion,
            ownerId: user?.id,
          })
        ) {
          throw new Error(
            "No se pudo establecer una sesión de pago vigente. Actualiza la cola.",
          );
        }
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Actualiza la cola.",
        );
        return;
      }
    }
    setCompletionRequest(request);
    setCompletionSnapshot(getCanonicalCompletionSnapshot(request));
    setCompletionOperationalContext(operationalContext);
    setIsCompletionModalOpen(true);
  }

  async function prepareCompletionSubmit(): Promise<void> {
    const current = completionRequest;
    const expectedSnapshot = completionSnapshot;
    const expectedOperationalContext = completionOperationalContext;
    if (!current || !expectedSnapshot || !expectedOperationalContext) {
      throw new Error(
        "El contexto del pago ya no está vigente. Vuelve a abrirlo desde la bandeja.",
      );
    }
    try {
      const renewed = await leaseSet.renew(current.id);
      if (
        getCanonicalCompletionSnapshot(current) !== expectedSnapshot ||
        renewed.requestId !== expectedOperationalContext.requestId ||
        renewed.ownerId !== expectedOperationalContext.ownerId ||
        renewed.ownerId !== user?.id ||
        renewed.assignmentVersion !==
          expectedOperationalContext.assignmentVersion ||
        renewed.pool !== expectedOperationalContext.pool ||
        expectedOperationalContext.paymentId !==
          (current.payment?.id ?? current.payment_id) ||
        expectedOperationalContext.userId !== user?.id ||
        // Se lee la identidad vigente: un logout o login durante el renew no pasa.
        expectedOperationalContext.sessionId !== getQueryCacheAuthNamespace()
      ) {
        throw new Error(
          "El contexto del pago cambió. Actualiza la bandeja y vuelve a abrir este trabajo.",
        );
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "El contexto del pago cambió. Actualiza la bandeja y vuelve a abrir este trabajo.";
      toast.error(message);
      await leaseSet.release(current.id).catch(() => undefined);
      leaseSet.clearLocal();
      setIsCompletionModalOpen(false);
      setCompletionRequest(null);
      setCompletionSnapshot(null);
      setCompletionOperationalContext(null);
      await activeQueue.refetch({ force: true }).catch(() => undefined);
      throw error;
    }
  }

  async function retryRexan(request: PaymentRequest) {
    if (!canRetryRexan || isRetryingRexan) return;
    if (request.giof_work) {
      if (!canOperateAssignedGiofWork(request.giof_work, user?.id)) return;
      try {
        await leaseSet.acquire(request.id, request.giof_work);
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Actualiza la cola.",
        );
        return;
      }
    }
    await retryRexanActivation(request.id);
    await leaseSet.release(request.id);
    await activeQueue.refetch();
    toast.success("Rendición programada para reintento.");
  }

  function replacePaymentUrl(params: URLSearchParams): void {
    const query = params.toString();
    // Switching tabs or filters keeps the reader where they are on the page.
    if (query) router.replace(`/payments?${query}`, { scroll: false });
    else router.replace("/payments", { scroll: false });
  }

  function changeFilters(patch: Partial<PaymentQueueUrlFilters>): void {
    replacePaymentUrl(
      updatePaymentQueueUrl(new URLSearchParams(viewIdentity), patch),
    );
  }

  function clearFilters(): void {
    replacePaymentUrl(
      serializePaymentQueueUrl({
        tab,
        work_scope: canManagePayments ? GIOF_WORK_SCOPE.ALL : undefined,
      }),
    );
  }

  function toggleAssignment(requestId: string, checked: boolean): void {
    const item = assignmentItems.find(
      (candidate) => candidate.requestId === requestId,
    );
    if (
      !bulkAssignmentMode ||
      !item ||
      !isGiofBulkSelectable(item.work, bulkAssignmentMode)
    )
      return;
    toggleRow(requestId, checked);
  }

  const canSelectRows =
    Boolean(bulkAssignmentMode) ||
    (canManagePayments && tab === PAYMENT_QUEUE_TAB.APPROVED);
  const selectedRowCount = markedRowIds.length;
  // Same rows the self-assignment button takes, so its label and the sentence match it.
  const selfAssignableItems = canSelfAssignPayments
    ? getGiofCurrentPageSelection(
        selectedAssignmentItems,
        selectedAssignmentItems.map((item) => item.requestId),
        GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF,
      )
    : [];
  const selectionExplanation = describePaymentSelection({
    marked: selectedRowCount,
    assignable: canSelfAssignPayments
      ? selfAssignableItems.length
      : selectedAssignmentItems.length,
    reassignable: selectedAssignmentItems.length,
    payable: selectedPaymentIds.length,
    takeovers: selfAssignableItems.filter(
      (item) => item.work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.OTHER,
    ).length,
    toSelf: canSelfAssignPayments,
    canPay: canPayRows,
  });

  return (
    <div data-inbox className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Cola de Pagos</h1>
          <p className="text-muted-foreground">
            Transfiere lo aprobado y sigue cada pago hasta cerrarlo.
          </p>
        </div>
        {isPaymentExportReady() && canExportPayment && !hasInvalidUrl ? (
          <div className="flex flex-col items-end gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isExportingPayment}
                aria-busy={isExportingPayment}
                onClick={() => void exportPaymentExcel()}
              >
                {isExportingPayment ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                {isExportingPayment ? "Exportando Excel..." : "Exportar Excel"}
              </Button>
              {isExportingPayment ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={paymentExportControllerRef.current?.signal.aborted}
                  onClick={() => paymentExportControllerRef.current?.abort()}
                >
                  Cancelar descarga
                </Button>
              ) : null}
            </div>
            <span className="text-xs text-muted-foreground">
              Las cuatro vistas, con los filtros aplicados
            </span>
          </div>
        ) : null}
      </header>

      <InboxTabs
        label="Vista de pagos"
        tabs={PAYMENT_VIEW_TABS}
        value={tab}
        onChange={setTab}
      />

      <SummaryStrip
        items={buildPaymentSummaryItems(
          tab,
          activeQueue.summary,
          displayedTotal,
        )}
        warning={
          activeQueue.summary?.accounting_amount_pen !== undefined &&
          !activeQueue.summary.totals_complete
            ? `${formatPendingRateCount(activeQueue.summary.unresolved_count)}: el equivalente en soles es parcial.`
            : undefined
        }
      />

      {hasInvalidUrl ? (
        <QueueFilterReset
          message="No se pudieron aplicar los filtros de la URL. Restablécelos para continuar sin exponer parámetros inválidos."
          onReset={() =>
            replacePaymentUrl(
              serializePaymentQueueUrl({
                work_scope: canManagePayments ? GIOF_WORK_SCOPE.ALL : undefined,
              }),
            )
          }
        />
      ) : (
        <PaymentQueueFilters
          filters={{
            ...urlFilters,
            work_scope: workScope,
            assignee_id: workAssigneeId,
          }}
          isManager={canManageAssignments}
          isOperational={canManagePayments}
          summary={activeQueue.summary}
          total={displayedTotal}
          isLoading={displayedIsLoading}
          isRefreshing={displayedIsRefreshing}
          onChange={changeFilters}
          onClear={clearFilters}
        />
      )}

      <Card className="gap-0 py-0" role="region" aria-label="Resultados de pagos">
        <CardContent className="px-0">
          {canSelectRows ? (
            <>
              <div
                role="region"
                aria-label="Selección"
                className={cn(
                  "space-y-1.5 border-b px-4 py-2.5",
                  selectedRowCount > 0 ? "bg-primary/5" : "bg-muted/40",
                )}
              >
                <div className="flex min-h-9 flex-wrap items-center gap-3">
                  {selectedRowCount > 0 ? (
                    <strong className="text-sm">
                      {selectedRowCount === 1
                        ? "1 solicitud marcada"
                        : `${selectedRowCount} solicitudes marcadas`}
                    </strong>
                  ) : null}
                  <span className="flex-1" />
                  {canSelfAssignPayments ? (
                    // Hides itself when no marked row can be self-assigned, and stays
                    // mounted while its confirmation or result is open.
                    <GiofBulkAssignmentBar
                      mode={GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF}
                      pool={GIOF_WORK_POOL.PAYMENT}
                      items={selectedAssignmentItems}
                      onClear={() => unmarkRows(selectedAssignmentIds)}
                      refetchPoolQueue={(options) => activeQueue.refetch(options)}
                      showClear={false}
                      inline
                      triggerLabel={`Asignarme ${countRequests(selfAssignableItems.length)}`}
                    />
                  ) : null}
                  {bulkAssignmentMode === GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET &&
                  selectedAssignmentItems.length > 0 ? (
                    <GiofBulkAssignmentBar
                      pool={GIOF_WORK_POOL.PAYMENT}
                      items={selectedAssignmentItems}
                      onClear={() => unmarkRows(selectedAssignmentIds)}
                      onSuccess={() => activeQueue.refetch()}
                      inline
                    />
                  ) : null}
                  {canPayRows && selectedPaymentIds.length > 0 ? (
                    <Button
                      size="sm"
                      disabled={bulkOpen}
                      onClick={() => {
                        setBulkRequests(
                          displayedRequests.filter((row) =>
                            selectedPaymentIds.includes(row.id),
                          ),
                        );
                        setBulkOpen(true);
                      }}
                    >
                      Registrar el pago de {countRequests(selectedPaymentIds.length)}
                    </Button>
                  ) : null}
                  {selectedRowCount > 0 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSelectedRowIds([])}
                    >
                      Quitar selección
                    </Button>
                  ) : null}
                  {selectedRowCount > 0 ? (
                    <span className="h-6 w-px bg-border" aria-hidden="true" />
                  ) : null}
                  <PaymentQueueSortControl
                    value={urlFilters.sort}
                    onChange={(sort) => changeFilters({ sort })}
                  />
                </div>
                {/* Only the sentence is live: it already says the count and what each action takes. */}
                <p aria-live="polite" className="max-w-4xl text-sm text-foreground/80">
                  {selectionExplanation}
                </p>
              </div>
              {selectedRowCount >= MAX_SELECTED_ROWS ? (
                <p
                  role="status"
                  className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900"
                >
                  <strong>Llegaste al máximo de {MAX_SELECTED_ROWS} solicitudes marcadas.</strong>{" "}
                  Para marcar otra, primero desmarca alguna.
                </p>
              ) : null}
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-3 border-b bg-muted/40 px-4 py-2">
              <PaymentQueueSortControl
                value={urlFilters.sort}
                onChange={(sort) => changeFilters({ sort })}
              />
            </div>
          )}
          {displayedIsRefreshing && !displayedError && (
            <p
              className="mb-3 rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
              role="status"
            >
              Actualizando cola de pagos...
            </p>
          )}
          {displayedError ? (
            <div className="space-y-3 rounded-md border border-destructive/40 p-4">
              <p className="text-sm text-destructive">
                {getApiErrorMessage(displayedError)}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void activeQueue.refetch()}
              >
                Reintentar
              </Button>
            </div>
          ) : (
            <PaymentQueueTable
              requests={displayedRequests}
              selectedRequestIds={selectedPaymentIds}
              onToggleRequest={canPayRows ? toggleRow : undefined}
              onToggleAll={
                canPayRows
                  ? (checked) =>
                      checked
                        ? markRows(payableRowIds)
                        : unmarkRows(payableRowIds)
                  : undefined
              }
              maxSelectedRequests={MAX_SELECTED_ROWS}
              isLoading={displayedIsLoading}
              onRegisterPayment={openRegisterPayment}
              onRejectPayment={
                canManagePayments && tab === PAYMENT_QUEUE_TAB.APPROVED
                  ? openRejectPayment
                  : undefined
              }
              onRejectBankPayment={(request) => {
                if (!user?.id || !canRejectBankPayment(request, roleCode)) return;
                setBankRejectionIntent(true);
                setRejectionRequest(request);
                setRejectionLease(null);
                setIsRejectionOpen(true);
              }}
              onCompletePaymentDetails={openCompletePaymentDetails}
              onRetryRexanActivation={canRetryRexan ? retryRexan : undefined}
              currentUserId={user?.id}
              roleCode={roleCode}
              refetchPoolQueue={(options) => activeQueue.refetch(options)}
              isGiofManager={
                isGiofManager && tab !== PAYMENT_QUEUE_TAB.REJECTED
              }
              bulkAssignmentMode={bulkAssignmentMode ?? null}
              canManagePayments={
                canManagePayments && tab !== PAYMENT_QUEUE_TAB.REJECTED
              }
              paymentLeases={leaseSet.leases}
              selectedAssignmentIds={selectedAssignmentIds}
              onToggleAssignment={
                bulkAssignmentMode ? toggleAssignment : undefined
              }
              onToggleAllAssignments={(checked) =>
                checked
                  ? markRows(assignableRowIds)
                  : unmarkRows(assignableRowIds)
              }
            />
          )}
          {totalPages > 1 ? (
            <div
              className="mt-4 flex items-center justify-between"
              aria-label="Paginación de pagos"
            >
              <p className="text-sm text-muted-foreground">
                Página {page} de {totalPages}. Total: {displayedTotal}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1 || displayedIsLoading || bulkOpen}
                  onClick={() => {
                    if (!bulkOpen)
                      changeFilters({ page: Math.max(1, page - 1) });
                  }}
                >
                  Anterior
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={
                    page >= totalPages || displayedIsLoading || bulkOpen
                  }
                  onClick={() =>
                    changeFilters({ page: Math.min(totalPages, page + 1) })
                  }
                >
                  Siguiente
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <RegisterPaymentModal
        request={selectedRequest}
        operationalContext={paymentOperationalContext}
        open={isModalOpen}
        onOpenChange={(open) => {
          setIsModalOpen(open);
          if (!open) {
            void clearPaymentOperationalContext();
            setSelectedRequest(null);
          }
        }}
        onOperationalContextInvalid={() => clearPaymentOperationalContext(true)}
        onSuccess={refreshAfterPayment}
      />
      <BulkMarkPaidModal
        requests={bulkRequests}
        open={bulkOpen}
        scope={bulkRunScope}
        pageRequestIds={displayedRequests.map((request) => request.id)}
        acquireLease={acquireBulkLease}
        releaseLease={(requestId) => leaseSet.release(requestId)}
        refetchQueue={(options) => activeQueue.refetch(options)}
        reconcileRun={reconcileBulkRun}
        onOpenChange={(open) => {
          setBulkOpen(open);
          if (!open) {
            void Promise.all(
              bulkRequests.map((row) => leaseSet.release(row.id)),
            );
            unmarkRows(bulkRequests.map((row) => row.id));
          }
        }}
        onSuccess={async () => {
          unmarkRows(bulkRequests.map((row) => row.id));
          await activeQueue.refetch({ force: true }).catch(() => undefined);
        }}
      />
      <CompletePaymentDetailsModal
        request={completionRequest}
        open={isCompletionModalOpen}
        onOpenChange={(open) => {
          setIsCompletionModalOpen(open);
          if (!open && completionRequest) {
            setCompletionSnapshot(null);
            setCompletionOperationalContext(null);
            void leaseSet.release(completionRequest.id);
          }
        }}
        beforeSubmit={prepareCompletionSubmit}
        onSuccess={refreshAfterCompletion}
      />
      <RejectApprovedPaymentModal
        captureCommittedCompletion={leaseSet.captureCommittedActionCompletion}
        bankIntent={bankRejectionIntent}
        onBankSuccess={async (result) => {
          invalidateRequestDomain(result.request_id);
          await activeQueue.refetch({ force: true }).catch(() => undefined);
        }}
        request={bankRejectionIntent ? currentBankRequest : rejectionRequest}
        lease={rejectionLease}
        open={isRejectionOpen}
        onOpenChange={(open, prepaymentCommitted = false) => {
          setIsRejectionOpen(open);
          if (!open) {
            const requestId = rejectionRequest?.id;
            setRejectionRequest(null);
            setRejectionLease(null);
            if (requestId && !bankRejectionIntent && !prepaymentCommitted) void leaseSet.release(requestId);
          }
        }}
        onFailureRefresh={refreshAfterPaymentRejectionFailure}
        onSuccess={refreshAfterPaymentRejection}
      />
    </div>
  );
}
