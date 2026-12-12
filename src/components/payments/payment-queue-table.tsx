"use client";

import { Fragment, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  TABLE_BOUNDED_SCROLL_CONTAINER,
  TABLE_STICKY_END_CELL,
  TABLE_STICKY_END_HEAD,
  TABLE_STICKY_HEAD,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/requests/status-badge";
import { DriveProjectionState } from "@/components/requests/drive-projection-state";
import { PaymentAllocationProofCoverage } from "@/components/payments/payment-allocation-proof-coverage";
import { PaymentCompletenessStatus } from "@/components/payments/payment-completeness-status";
import {
  PaymentRowActions,
  type PaymentRowAction,
} from "@/components/payments/payment-row-actions";
import { getDriveRouteModelLabel } from "@/components/payments/payment-form-sections";
import { QueueTableRowsSkeleton } from "@/components/performance/route-skeletons";
import { ROUTES } from "@/lib/constants";
import { getSafeDocumentUrl } from "@/lib/safe-url";
import {
  REQUEST_TYPE_LABELS,
  formatRequestCurrency,
  formatRequestDate,
  getPaymentId,
  getPaymentProofDisplayItems,
  getPaymentRexanStatusLabel,
  getPlanningLineDisplay,
  getRegisteredByDisplayName,
  getRegisteredPartyDisplay,
  getRegisteredPartyDocumentLabel,
  getRequestPayableAmount,
  isRexanExcessRequest,
  canRejectBankPayment,
} from "@/lib/requests";
import { getPaymentCompletenessPresentation } from "@/lib/payment-completeness";
import {
  REQUEST_STATUS,
  REQUEST_PAYMENT_STATUS,
  type PaymentRejectionProjection,
  type PaymentRequest,
} from "@/types/requests";
import { GiofWorkStatus } from "@/components/giof-work/giof-work-controls";
import { GiofOwnershipActions } from "@/components/giof-work/giof-ownership-actions";
import {
  canManageGiofAssignments,
  canOperateAssignedGiofWork,
} from "@/lib/role-capabilities";
import { isGiofLeaseCurrent } from "@/lib/giof-work-lease-session";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  GIOF_WORK_LEASE_STATE,
  GIOF_WORK_POOL,
  type GiofBulkAssignmentMode,
  type GiofWorkLease,
} from "@/types/giof-work";
import { isGiofBulkSelectable } from "@/lib/giof-bulk-selection";
import { REQUEST_STATUS_SURFACE } from "@/lib/request-status-vocabulary";
import { PaymentValuation } from "./payment-valuation";
import { formatExactMoney, getExactPayablePrincipal } from "@/lib/payment-fx";

interface PaymentQueueTableProps {
  requests: PaymentRequest[];
  isLoading: boolean;
  onRegisterPayment: (request: PaymentRequest) => void;
  onRejectPayment?: (request: PaymentRequest) => void;
  onRejectBankPayment?: (request: PaymentRequest) => void;
  selectedRequestIds?: string[];
  onToggleRequest?: (requestId: string, checked: boolean) => void;
  onToggleAll?: (checked: boolean) => void;
  onCompletePaymentDetails?: (request: PaymentRequest) => void;
  onAttachPaymentProof?: (request: PaymentRequest) => void;
  onRetryRexanActivation?: (request: PaymentRequest) => void;
  currentUserId?: string | null;
  isGiofManager?: boolean;
  bulkAssignmentMode?: GiofBulkAssignmentMode | null;
  canManagePayments?: boolean;
  paymentLeases?: GiofWorkLease[];
  selectedAssignmentIds?: string[];
  onToggleAssignment?: (requestId: string, checked: boolean) => void;
  onToggleAllAssignments?: (checked: boolean) => void;
  maxSelectedRequests?: number;
  roleCode?: string | null;
  refetchPoolQueue?: (options?: { force?: boolean }) => Promise<void>;
}

interface PaymentSelectionCheckboxProps
  extends Omit<ComponentProps<"input">, "type" | "checked" | "onChange"> {
  checked: boolean | "indeterminate";
  onCheckedChange: (checked: boolean) => void;
}

// Mismo control nativo que Revisión y Rendiciones, con estado mixto en cabecera.
function PaymentSelectionCheckbox({
  checked,
  onCheckedChange,
  ...props
}: PaymentSelectionCheckboxProps) {
  return (
    <input
      {...props}
      type="checkbox"
      // Native disabled blocks the toggle; the not-allowed cursor and the
      // reason in title still show on hover (pointer events stay on).
      className="size-4 disabled:cursor-not-allowed"
      checked={checked === true}
      aria-checked={checked === "indeterminate" ? "mixed" : checked}
      ref={(input) => {
        if (input) input.indeterminate = checked === "indeterminate";
      }}
      onChange={(event) => onCheckedChange(event.target.checked)}
    />
  );
}

export const BULK_PAYMENT_UNAVAILABLE_REASON = {
  NOT_PENDING: "Esta solicitud ya no está pendiente de pago.",
  NOT_AVAILABLE: "No disponible para pago en este momento. Actualiza la cola.",
  NOT_ASSIGNED: "Asígnate esta solicitud para pagarla.",
  IN_USE: "En uso por otra persona.",
  UNSUPPORTED_CURRENCY: "Moneda no soportada: actualiza la solicitud.",
} as const;

/**
 * Why a row cannot be selected for bulk payment, or null when it can. It only
 * explains the rule; who may pay is still decided by the assignment, the
 * server work access and the lease.
 */
export function getBulkPaymentUnavailableReason(
  request: PaymentRequest,
  currentUserId?: string | null,
): string | null {
  const work = request.giof_work;
  if (
    request.status !== REQUEST_STATUS.APPROVED ||
    request.payment ||
    request.payment_id
  )
    return BULK_PAYMENT_UNAVAILABLE_REASON.NOT_PENDING;
  if (!work || work.pool !== GIOF_WORK_POOL.PAYMENT || !currentUserId)
    return BULK_PAYMENT_UNAVAILABLE_REASON.NOT_AVAILABLE;
  const foreignLeaseIsActive = Boolean(
    work.lease?.ownerId &&
    work.lease.ownerId !== currentUserId &&
    work.lease.expiresAt &&
    new Date(work.lease.expiresAt).getTime() > Date.now(),
  );
  if (!canOperateAssignedGiofWork(work, currentUserId)) {
    const assignedToCurrentUser =
      work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.SELF ||
      work.assigneeId === currentUserId;
    if (!assignedToCurrentUser)
      return BULK_PAYMENT_UNAVAILABLE_REASON.NOT_ASSIGNED;
    return foreignLeaseIsActive ||
      work.leaseState === GIOF_WORK_LEASE_STATE.ACTIVE_OTHER
      ? BULK_PAYMENT_UNAVAILABLE_REASON.IN_USE
      : BULK_PAYMENT_UNAVAILABLE_REASON.NOT_AVAILABLE;
  }
  if (request.currency !== "USD" && request.currency !== "PEN")
    return BULK_PAYMENT_UNAVAILABLE_REASON.UNSUPPORTED_CURRENCY;
  if (foreignLeaseIsActive) return BULK_PAYMENT_UNAVAILABLE_REASON.IN_USE;
  return null;
}

export function isBulkPaymentSelectable(
  request: PaymentRequest,
  currentUserId?: string | null,
): boolean {
  return getBulkPaymentUnavailableReason(request, currentUserId) === null;
}

/**
 * The first available candidate in priority order becomes the row's main action;
 * the remaining candidates and the rare actions become secondary.
 */
function splitPaymentRowActions(
  candidates: (PaymentRowAction | undefined)[],
  rare: (PaymentRowAction | undefined)[],
): { primary?: PaymentRowAction; secondary: PaymentRowAction[] } {
  const [primary, ...rest] = candidates.filter(
    (action): action is PaymentRowAction => action !== undefined,
  );
  return {
    primary,
    secondary: [
      ...rest,
      ...rare.filter((action): action is PaymentRowAction => action !== undefined),
    ],
  };
}

export function PaymentQueueTable({
  requests,
  isLoading,
  onRegisterPayment,
  onRejectPayment,
  onRejectBankPayment,
  selectedRequestIds = [],
  onToggleRequest,
  onToggleAll,
  onCompletePaymentDetails,
  onRetryRexanActivation,
  currentUserId,
  isGiofManager = false,
  bulkAssignmentMode,
  canManagePayments = true,
  paymentLeases = [],
  selectedAssignmentIds = [],
  onToggleAssignment,
  onToggleAllAssignments,
  maxSelectedRequests = 50,
  roleCode,
  refetchPoolQueue,
}: PaymentQueueTableProps) {
  if (isLoading) {
    return <QueueTableRowsSkeleton rows={5} columns={7} />;
  }

  if (requests.length === 0) {
    return (
      <p className="rounded-md border p-6 text-sm text-muted-foreground">
        No hay solicitudes para este filtro.
      </p>
    );
  }

  const selectableRequests = requests.filter((request) =>
    isBulkPaymentSelectable(request, currentUserId),
  );
  const effectiveBulkAssignmentMode =
    bulkAssignmentMode === undefined && isGiofManager
      ? GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET
      : (bulkAssignmentMode ?? undefined);
  const assignableRequests = effectiveBulkAssignmentMode
    ? requests.filter(
        (request) =>
          request.giof_work &&
          isGiofBulkSelectable(request.giof_work, effectiveBulkAssignmentMode),
      )
    : [];
  const allSelectableSelected =
    selectableRequests.length > 0 &&
    selectableRequests.every((request) =>
      selectedRequestIds.includes(request.id),
    );
  const allAssignableSelected =
    assignableRequests.length > 0 &&
    assignableRequests.every((request) =>
      selectedAssignmentIds.includes(request.id),
    );
  const someSelectableSelected = selectableRequests.some((request) =>
    selectedRequestIds.includes(request.id),
  );
  const someAssignableSelected = assignableRequests.some((request) =>
    selectedAssignmentIds.includes(request.id),
  );
  const showSelection = Boolean(
    (effectiveBulkAssignmentMode && onToggleAllAssignments) || onToggleRequest,
  );
  const anySelected = someSelectableSelected || someAssignableSelected;
  const everySelected =
    (assignableRequests.length === 0 || allAssignableSelected) &&
    (selectableRequests.length === 0 || allSelectableSelected) &&
    assignableRequests.length + selectableRequests.length > 0;
  const selectAllState = everySelected ? true : anySelected ? "indeterminate" : false;
  // Both lists come from one selection on the page, so the cap counts marked rows once.
  const markedCount = new Set([...selectedRequestIds, ...selectedAssignmentIds]).size;
  const selectionFull = markedCount >= maxSelectedRequests;

  return (
    <div>
      <Table containerClassName={TABLE_BOUNDED_SCROLL_CONTAINER}>
        <TableHeader>
          <TableRow>
            {showSelection ? (
              <TableHead className="sticky top-0 left-0 z-30 w-12 min-w-12 border-r bg-background px-1 py-2 text-center [&:has([role=checkbox])]:pr-1">
                <label className="inline-flex size-8 items-center justify-center">
                  <PaymentSelectionCheckbox
                    checked={selectAllState}
                    disabled={
                      assignableRequests.length === 0 &&
                      (!onToggleAll || selectableRequests.length === 0)
                    }
                    onCheckedChange={(checked) => {
                      if (assignableRequests.length > 0) onToggleAllAssignments?.(checked);
                      if (selectableRequests.length > 0) onToggleAll?.(checked);
                    }}
                    aria-label="Seleccionar las filas visibles"
                    title={`Seleccionar las filas visibles (hasta ${maxSelectedRequests} pagos)`}
                    data-testid="payment-select-all-checkbox"
                  />
                </label>
              </TableHead>
            ) : null}
            <TableHead className={cn(TABLE_STICKY_HEAD, "min-w-25")}>Código</TableHead>
            <TableHead className={TABLE_STICKY_HEAD}>Tipo</TableHead>
            <TableHead className={TABLE_STICKY_HEAD}>A nombre de</TableHead>
            <TableHead className={cn(TABLE_STICKY_HEAD, "text-right")}>Monto</TableHead>
            <TableHead className={TABLE_STICKY_HEAD}>Fechas / estado</TableHead>
            <TableHead className={TABLE_STICKY_HEAD}>Área</TableHead>
            <TableHead className={cn(TABLE_STICKY_HEAD, "min-w-24")}>
              Asignación
            </TableHead>
            <TableHead className={cn(TABLE_STICKY_END_HEAD, "text-right")}>Acciones</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.map((request) => {
            const bankRejected =
              request.payment?.status === REQUEST_PAYMENT_STATUS.BANK_REJECTED;
            const canOperate = canOperateAssignedGiofWork(
              request.giof_work,
              currentUserId,
            );
            const hasActivePaymentLease = Boolean(
              canOperate &&
              request.giof_work &&
              isGiofLeaseCurrent(
                paymentLeases.find((lease) => lease.requestId === request.id),
                {
                  requestId: request.id,
                  pool: GIOF_WORK_POOL.PAYMENT,
                  assignmentVersion: request.giof_work.assignmentVersion,
                  ownerId: currentUserId,
                },
              ),
            );
            const paymentUnavailableReason = getBulkPaymentUnavailableReason(
              request,
              currentUserId,
            );
            const allocationCount =
              request.allocation_count ?? request.allocations?.length ?? 0;
            const hasAllocations = allocationCount > 0;
            const isPendingPayment = request.status === REQUEST_STATUS.APPROVED;
            const paymentProofUrl =
              request.status === REQUEST_STATUS.PAID
                ? (getPaymentProofDisplayItems(request.payment).find(
                    (item) => item.url,
                  )?.url ??
                  getSafeDocumentUrl(
                    request.payment?.proofDocument?.drive_web_url,
                  ))
                : null;
            const firstAllocationLine =
              request.allocations?.[0]?.planning_line ??
              request.allocations?.[0]?.budgetPlanningLine;
            const areaSummary =
              allocationCount > 1
                ? `${allocationCount} líneas POA · ${request.allocations?.[0]?.org_unit?.name ?? getPlanningLineDisplay(firstAllocationLine)}`
                : (request.organizationalUnit?.name ??
                  request.allocations?.[0]?.org_unit?.name ??
                  getPlanningLineDisplay(
                    firstAllocationLine ?? request.budgetPlanningLine,
                  ));
            const registeredParty = getRegisteredPartyDisplay(request);
            const registeredPartyDocument =
              getRegisteredPartyDocumentLabel(request);
            const registeredBy = getRegisteredByDisplayName(request);
            const paymentCompleteness = getPaymentCompletenessPresentation({
              completeness: request.payment?.completeness,
              missing_fields: request.payment?.missing_fields,
              proof_pending:
                request.payment?.proof_pending ??
                request.payment_proof_pending ??
                request.proof_pending,
              details_pending:
                request.payment?.details_pending ??
                request.payment_details_pending ??
                request.details_pending,
            });
            const assignmentDisabledReason =
              request.status === REQUEST_STATUS.PAID
                ? "Trabajo de pago completo: no hay constancia ni referencia pendiente"
                : "No asignable en su estado actual";
            const rowAssignable = Boolean(
              effectiveBulkAssignmentMode &&
                request.giof_work &&
                isGiofBulkSelectable(request.giof_work, effectiveBulkAssignmentMode),
            );
            const rowPayable = Boolean(onToggleRequest) && !paymentUnavailableReason;
            const rowChecked =
              (rowAssignable && selectedAssignmentIds.includes(request.id)) ||
              (rowPayable && selectedRequestIds.includes(request.id));
            const capBlocked =
              (rowAssignable || rowPayable) && !rowChecked && selectionFull;
            const rowSelectable = (rowAssignable || rowPayable) && !capBlocked;
            const rowDisabledReason = capBlocked
                ? `Llegaste al máximo de ${maxSelectedRequests} solicitudes marcadas.`
                : onToggleRequest && paymentUnavailableReason
                  ? paymentUnavailableReason
                  : assignmentDisabledReason;
            const paymentRejection =
              request.status === REQUEST_STATUS.REJECTED &&
              "payment_rejection" in request
                ? (request.payment_rejection as PaymentRejectionProjection)
                : null;
            const paymentRejectionActor = paymentRejection?.actor
              ? [
                  paymentRejection.actor.first_name,
                  paymentRejection.actor.last_name,
                ]
                  .filter((value): value is string => Boolean(value?.trim()))
                  .join(" ") || "No informado"
              : "No informado";

            return (
              <Fragment key={request.id}>
                <TableRow data-testid="payment-queue-row">
                  {showSelection ? (
                    <TableCell
                      className="sticky left-0 z-10 w-12 min-w-12 border-r bg-background px-1 text-center [&:has([role=checkbox])]:pr-1"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {/* One box per row: it selects the row for every action it allows. */}
                      <label
                        className={cn(
                          "inline-flex size-8 items-center justify-center",
                          !rowSelectable && "cursor-not-allowed",
                        )}
                        title={rowSelectable ? undefined : rowDisabledReason}
                      >
                        <PaymentSelectionCheckbox
                          checked={rowChecked}
                          disabled={!rowSelectable}
                          title={rowSelectable ? undefined : rowDisabledReason}
                          onCheckedChange={(checked) => {
                            if (rowAssignable) onToggleAssignment?.(request.id, checked);
                            if (rowPayable) {
                              onToggleRequest?.(request.id, checked);
                            }
                          }}
                          aria-label={`Seleccionar ${request.request_code ?? request.sequential_number ?? request.id}`}
                          aria-describedby={
                            rowSelectable ? undefined : `payment-unavailable-${request.id}`
                          }
                          data-testid={
                            rowSelectable ? "payment-row-checkbox" : "payment-row-checkbox-unavailable"
                          }
                        />
                        {rowSelectable ? null : (
                          <span id={`payment-unavailable-${request.id}`} className="sr-only">
                            {rowDisabledReason}
                          </span>
                        )}
                      </label>
                    </TableCell>
                  ) : null}
                  <TableCell className="font-medium whitespace-nowrap">
                    {request.request_code ?? request.sequential_number ?? "—"}
                  </TableCell>
                  <TableCell className="min-w-24">
                    {REQUEST_TYPE_LABELS[request.request_type]}
                  </TableCell>
                  <TableCell className="max-w-48">
                    <div className="flex flex-col gap-1">
                      <span className="truncate font-medium" title={registeredParty}>
                        {registeredParty}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {registeredPartyDocument}
                      </span>
                      <span
                        className="truncate text-xs text-muted-foreground"
                        title={`Registrado por: ${registeredBy}`}
                      >
                        Registrado por: {registeredBy}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="min-w-32 text-right font-medium">
                    <div className="flex flex-col gap-1">
                      <span>
                        {formatExactMoney(
                          getExactPayablePrincipal(request),
                          request.currency ?? "Moneda sin resolver",
                        )}
                      </span>
                      {/* A PEN amount needs no valuation: it would only repeat itself. */}
                      {request.currency !== "PEN" ? (
                        <PaymentValuation
                          request={request}
                          monthlyReference={request.payment?.monthly_fx_reference}
                          valuation={
                            request.payment?.valuation ?? request.valuation
                          }
                        />
                      ) : null}
                      {isRexanExcessRequest(request) && (
                        <span className="text-xs font-normal text-muted-foreground">
                          Saldo de rendición
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="min-w-40">
                    <div className="flex flex-col gap-1">
                      {request.status === REQUEST_STATUS.PAID ? (
                        <>
                          <span className="text-sm">
                            Fecha de pago:{" "}
                            {formatRequestDate(
                              request.payment?.paid_at ?? request.paid_at,
                            )}
                          </span>
                          {request.payment?.drive_route_classified_at ? (
                            <span className="text-xs text-muted-foreground">
                              Registrado en SIG-EPE:{" "}
                              {formatRequestDate(
                                request.payment.drive_route_classified_at,
                              )}
                            </span>
                          ) : null}
                          {request.payment?.drive_routing_date ? (
                            <span className="text-xs text-muted-foreground">
                              Fecha de destino:{" "}
                              {formatRequestDate(
                                request.payment.drive_routing_date,
                              )}
                            </span>
                          ) : null}
                          <span className="text-xs text-muted-foreground">
                            {getDriveRouteModelLabel(
                              request.payment?.drive_route_model,
                            )}
                          </span>
                        </>
                      ) : request.status === REQUEST_STATUS.REJECTED &&
                        paymentRejection ? (
                        <>
                          <span className="text-sm">
                            Rechazado:{" "}
                            {formatRequestDate(paymentRejection.rejected_at)}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            Motivo: {paymentRejection.reason ?? "No informado"}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            Actor: {paymentRejectionActor}
                          </span>
                        </>
                      ) : (
                        <span className="text-sm">
                          Aprobado: {formatRequestDate(request.approved_at)}
                        </span>
                      )}
                      {bankRejected ? (
                        <Badge variant="destructive">Rechazado por el banco</Badge>
                      ) : (
                        <StatusBadge
                          status={request.status}
                          context={request}
                          surface={REQUEST_STATUS_SURFACE.PAYMENT}
                        />
                      )}
                      {request.rexan_activation && (
                        <Badge
                          variant={
                            request.rexan_activation.status === "FAILED"
                              ? "destructive"
                              : "secondary"
                          }
                        >
                          {getPaymentRexanStatusLabel(
                            request.rexan_activation.status,
                            false,
                          )}
                        </Badge>
                      )}
                      {request.payment ? (
                        <DriveProjectionState
                          payment={request.payment}
                          compact
                        />
                      ) : null}
                      {request.status === REQUEST_STATUS.PAID ? (
                        <PaymentCompletenessStatus request={request} />
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-32 truncate" title={areaSummary}>
                    {areaSummary}
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-24 items-start gap-2">
                      <GiofWorkStatus
                        requestId={request.id}
                        work={request.giof_work}
                        currentUserId={currentUserId}
                        isManager={canManageGiofAssignments(roleCode)}
                      />
                    </div>
                  </TableCell>
                  <TableCell className={cn(TABLE_STICKY_END_CELL, "text-right")}>
                    <div className="flex flex-col items-end gap-2">
                      {!bankRejected && request.giof_work && refetchPoolQueue && (
                        <GiofOwnershipActions
                          requestId={request.id}
                          label={request.request_code ?? "Pago"}
                          work={request.giof_work}
                          roleCode={roleCode}
                          currentUserId={currentUserId}
                          refetchPoolQueue={refetchPoolQueue}
                        />
                      )}
                      {request.status === REQUEST_STATUS.PAID ? (
                        <span className="text-sm text-muted-foreground">
                          {bankRejected ? "Registro histórico" : "Registrado"}
                        </span>
                      ) : null}
                      <PaymentRowActions
                        label={request.request_code ?? "Pago"}
                        {...splitPaymentRowActions(
                          [
                            !bankRejected && canManagePayments &&
                            request.status === REQUEST_STATUS.APPROVED &&
                            hasActivePaymentLease
                              ? {
                                  key: "register",
                                  label: "Registrar pago",
                                  testId: "register-payment-button",
                                  onSelect: () => onRegisterPayment(request),
                                }
                              : !bankRejected && canManagePayments &&
                                  request.status === REQUEST_STATUS.APPROVED &&
                                  canOperate
                                ? {
                                    key: "process",
                                    label: "Procesar",
                                    testId: "process-payment-button",
                                    onSelect: () => onRegisterPayment(request),
                                  }
                                : !bankRejected && canManagePayments &&
                                    paymentCompleteness.hasPendingDetails &&
                                    getPaymentId(request) &&
                                    canOperate
                                  ? {
                                      key: "complete",
                                      label: "Completar pago",
                                      testId: "complete-payment-details-button",
                                      onSelect: () => onCompletePaymentDetails?.(request),
                                    }
                                  : undefined,
                            !bankRejected && request.rexan_activation?.status === "FAILED" &&
                            onRetryRexanActivation &&
                            (canOperate || isGiofManager)
                              ? {
                                  key: "retry-rexan",
                                  label: "Reintentar rendición",
                                  testId: "retry-rexan-button",
                                  onSelect: () => onRetryRexanActivation(request),
                                }
                              : undefined,
                            request.status === REQUEST_STATUS.PAID || !canOperate
                              ? {
                                  key: "view",
                                  label:
                                    request.status === REQUEST_STATUS.PAID
                                      ? "Ver solicitud"
                                      : "Ver",
                                  href: `${ROUTES.REQUESTS}/${request.id}`,
                                }
                              : undefined,
                          ],
                          [
                            (request.status === REQUEST_STATUS.PAID || !canOperate) &&
                            paymentProofUrl
                              ? {
                                  key: "proof",
                                  label: "Ver constancia",
                                  href: paymentProofUrl,
                                  external: true,
                                }
                              : undefined,
                            canManagePayments &&
                            onRejectPayment &&
                            request.status === REQUEST_STATUS.APPROVED &&
                            request.giof_work?.pool === GIOF_WORK_POOL.PAYMENT &&
                            canOperate
                              ? {
                                  key: "reject",
                                  label: "Rechazar pago",
                                  testId: "reject-payment-button",
                                  destructive: true,
                                  onSelect: () => onRejectPayment(request),
                                }
                              : undefined,
                            onRejectBankPayment && canRejectBankPayment(request, roleCode)
                              ? {
                                  key: "reject-bank",
                                  label: "Rechazar por el banco",
                                  destructive: true,
                                  onSelect: () => onRejectBankPayment(request),
                                }
                              : undefined,
                          ],
                        )}
                      />
                    </div>
                  </TableCell>
                </TableRow>
                {hasAllocations && (
                  <TableRow data-testid="payment-allocation-accordion-row">
                    <TableCell
                      colSpan={(onToggleRequest ? 1 : 0) + 9}
                      className="bg-muted/30 p-0"
                    >
                      <details className="group px-4 py-3">
                        <summary
                          className="cursor-pointer text-sm font-medium text-muted-foreground group-open:mb-3"
                          data-testid="payment-allocation-accordion-summary"
                        >
                          {isPendingPayment
                            ? "Desglose de líneas POA incluidas en el pago"
                            : "Líneas POA cubiertas por la constancia global"}
                        </summary>
                        <PaymentAllocationProofCoverage
                          request={request}
                          mode="register-general-proof"
                        />
                      </details>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
