"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { QueueTableRowsSkeleton } from "@/components/performance/route-skeletons";
import {
  TABLE_STICKY_END_CELL,
  TABLE_STICKY_END_HEAD,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatRequestCurrency,
  formatRequestDate,
  getRenditionAction,
  getRenditionDeadlineDate,
  getRenditionDueLabel,
  getRenditionStatusLabel,
  getRenditionStatusTone,
  getRegisteredByDisplayName,
  getRegisteredPartyDisplay,
  getRegisteredPartyDocumentLabel,
} from "@/lib/requests";
import type { RenditionInboxRow } from "@/types/requests";
import { GiofWorkStatus } from "@/components/giof-work/giof-work-controls";
import { GiofOwnershipActions } from "@/components/giof-work/giof-ownership-actions";
import {
  canManageGiofAssignments,
  canOperateAssignedGiofWork,
} from "@/lib/role-capabilities";
import {
  REQUEST_STATUS_SURFACE,
  formatRequestStatus,
} from "@/lib/request-status-vocabulary";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  type GiofBulkAssignmentMode,
} from "@/types/giof-work";
import { isGiofBulkSelectable } from "@/lib/giof-bulk-selection";

interface RenditionsTableProps {
  renditions: RenditionInboxRow[];
  isLoading: boolean;
  currentUserId?: string | null;
  isGiofManager?: boolean;
  bulkAssignmentMode?: GiofBulkAssignmentMode | null;
  selectedAssignmentIds?: string[];
  onToggleAssignment?: (requestId: string, checked: boolean) => void;
  onToggleAllAssignments?: (checked: boolean) => void;
  roleCode?: string | null;
  refetchPoolQueue?: (options?: { force?: boolean }) => Promise<void>;
}

export function RenditionsTable({
  renditions,
  isLoading,
  currentUserId,
  isGiofManager = false,
  bulkAssignmentMode,
  selectedAssignmentIds = [],
  onToggleAssignment,
  onToggleAllAssignments,
  roleCode,
  refetchPoolQueue,
}: RenditionsTableProps) {
  if (isLoading) {
    return <QueueTableRowsSkeleton rows={5} columns={8} />;
  }

  if (renditions.length === 0) {
    return (
      <p className="rounded-md border p-6 text-sm text-muted-foreground">
        No hay rendiciones para este filtro.
      </p>
    );
  }

  const effectiveBulkAssignmentMode =
    bulkAssignmentMode === undefined && isGiofManager
      ? GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET
      : (bulkAssignmentMode ?? undefined);
  const assignableRenditions = effectiveBulkAssignmentMode
    ? renditions.filter(
        (row) =>
          row.giof_work?.requestId &&
          isGiofBulkSelectable(row.giof_work, effectiveBulkAssignmentMode),
      )
    : [];
  const showsAssignmentSelection = effectiveBulkAssignmentMode !== undefined;

  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>
            {showsAssignmentSelection && (
              <TableHead className="w-10">
                <span className="sr-only">Seleccionar para asignar</span>
              </TableHead>
            )}
            <TableHead>Código</TableHead>
            <TableHead>A nombre de</TableHead>
            <TableHead className="text-right">Monto</TableHead>
            <TableHead>Fecha de pago</TableHead>
            <TableHead>Plazo</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Asignación</TableHead>
            <TableHead className={TABLE_STICKY_END_HEAD}>Acciones</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {showsAssignmentSelection &&
            onToggleAllAssignments &&
            assignableRenditions.length > 0 && (
              <TableRow>
                <TableCell colSpan={9}>
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={assignableRenditions.every((row) =>
                        selectedAssignmentIds.includes(
                          row.giof_work?.requestId as string,
                        ),
                      )}
                      onChange={(event) =>
                        onToggleAllAssignments(event.target.checked)
                      }
                    />
                    Seleccionar esta página
                  </label>
                </TableCell>
              </TableRow>
            )}
          {renditions.map((row) => {
            const action = getRenditionAction(row);
            const primaryRequestCode =
              row.settlement_request_code ?? row.request_code ?? row.advance_id;
            const originRequestCode =
              row.advance_request_code ?? row.request_code;
            const registeredParty = getRegisteredPartyDisplay(row);
            const registeredPartyDocument =
              getRegisteredPartyDocumentLabel(row);
            const registeredBy = getRegisteredByDisplayName(row);
            const canOperate = canOperateAssignedGiofWork(
              row.giof_work,
              currentUserId,
            );
            const deadlineDate = getRenditionDeadlineDate(row);
            const deadlineLabel = getRenditionDueLabel(row);
            const formattedDeadlineDate = deadlineDate
              ? formatRequestDate(deadlineDate)
              : null;
            const derivedStatusLabel = getRenditionStatusLabel(
              row.rendition_status,
            );
            const renditionLifecycleLabel = row.settlement_status
              ? formatRequestStatus(row.settlement_status, {
                  surface: REQUEST_STATUS_SURFACE.RENDITION_LIFECYCLE,
                })
              : null;
            return (
              <TableRow key={row.advance_id} data-testid="rendition-row">
                {showsAssignmentSelection && (
                  <TableCell>
                    {row.giof_work?.requestId ? (
                      // Same 32px hit area as the payments queue: the box stays small.
                      <label
                        className={cn(
                          "inline-flex size-8 items-center justify-center",
                          !isGiofBulkSelectable(row.giof_work, effectiveBulkAssignmentMode!) && "cursor-not-allowed",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={selectedAssignmentIds.includes(
                            row.giof_work.requestId,
                          )}
                          disabled={
                            !isGiofBulkSelectable(
                              row.giof_work,
                              effectiveBulkAssignmentMode!,
                            )
                          }
                          title={
                            isGiofBulkSelectable(
                              row.giof_work,
                              effectiveBulkAssignmentMode!,
                            )
                              ? "Seleccionar para asignar"
                              : "Rendición finalizada: no tiene seguimiento pendiente"
                          }
                          onChange={(event) =>
                            onToggleAssignment?.(
                              row.giof_work?.requestId as string,
                              event.target.checked,
                            )
                          }
                          aria-label={
                            isGiofBulkSelectable(
                              row.giof_work,
                              effectiveBulkAssignmentMode!,
                            )
                              ? `Seleccionar ${primaryRequestCode} para asignar`
                              : `${primaryRequestCode}: rendición finalizada`
                          }
                        />
                      </label>
                    ) : null}
                  </TableCell>
                )}
                <TableCell className="min-w-44 max-w-60 font-medium">
                  <div className="flex flex-col">
                    <span className="whitespace-nowrap">{primaryRequestCode}</span>
                    {originRequestCode &&
                      originRequestCode !== primaryRequestCode && (
                        <span className="text-xs text-muted-foreground">
                          Origen / anticipo:{" "}
                          <span className="whitespace-nowrap">{originRequestCode}</span>
                        </span>
                      )}
                    <span className="text-xs text-muted-foreground">
                      {row.concept}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="max-w-52">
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
                <TableCell className="text-right font-medium">
                  {formatRequestCurrency(
                    row.amount_paid ?? row.requested_amount,
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatRequestDate(row.paid_at)}
                </TableCell>
                <TableCell
                  className="whitespace-nowrap"
                  aria-label={
                    formattedDeadlineDate
                      ? `Plazo: ${formattedDeadlineDate}. ${deadlineLabel}.`
                      : `Plazo: ${deadlineLabel}.`
                  }
                >
                  <div className="flex flex-col gap-1">
                    {formattedDeadlineDate && (
                      <span>{formattedDeadlineDate}</span>
                    )}
                    <span
                      className={
                        formattedDeadlineDate
                          ? "text-xs text-muted-foreground"
                          : undefined
                      }
                    >
                      {deadlineLabel}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    <Badge
                      className="whitespace-nowrap"
                      variant={getRenditionStatusTone(row.rendition_status)}
                      aria-label={`Estado derivado de rendición: ${derivedStatusLabel}`}
                    >
                      {derivedStatusLabel}
                    </Badge>
                    {renditionLifecycleLabel ? (
                      <Badge
                        className="whitespace-nowrap"
                        variant="outline"
                        aria-label={`Lifecycle de rendición: ${renditionLifecycleLabel}`}
                      >
                        {renditionLifecycleLabel}
                      </Badge>
                    ) : null}
                    {row.settlement_request_id && (
                      <span className="text-xs text-muted-foreground">
                        {row.settlement_documents_complete
                          ? "Sustentos completos"
                          : "Faltan documentos"}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {row.giof_work?.requestId && (
                    <GiofWorkStatus
                      requestId={row.giof_work.requestId}
                      work={row.giof_work}
                      currentUserId={currentUserId}
                      isManager={canManageGiofAssignments(roleCode)}
                    />
                  )}
                </TableCell>
                <TableCell className={TABLE_STICKY_END_CELL}>
                  <div className="flex min-w-40 w-full flex-col gap-2 [&_button]:h-auto [&_button]:min-h-9 [&_button]:w-full [&_button]:whitespace-normal [&_button]:py-2">
                    {row.giof_work?.requestId && refetchPoolQueue && (
                      <GiofOwnershipActions
                        requestId={row.giof_work.requestId}
                        label={primaryRequestCode}
                        work={row.giof_work}
                        roleCode={roleCode}
                        currentUserId={currentUserId}
                        refetchPoolQueue={refetchPoolQueue}
                      />
                    )}
                    <Button
                      asChild
                      size="sm"
                      className="h-auto min-h-9 w-full whitespace-normal py-2 text-center"
                      variant={row.settlement_request_id ? "default" : "outline"}
                    >
                      <Link
                        href={
                          row.settlement_request_id && canOperate
                            ? `${action.href}?mode=process`
                            : `${action.href}?context=operational`
                        }
                      >
                        {row.settlement_request_id && row.giof_work && !canOperate
                          ? "Ver"
                          : action.label}
                      </Link>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
