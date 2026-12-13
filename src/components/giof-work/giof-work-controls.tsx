"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CircleHelp, History } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  bulkAssignGiofWork,
  fetchGiofHistory,
  getGiofConflictMessage,
  registerGiofClaimableRefetch,
  useGiofAssignees,
  useGiofBulkSelfAssignment,
  useGiofClaimableWork,
  useGiofSelfClaim,
} from "@/hooks/use-giof-work";
import { ApiRequestError } from "@/lib/api-client";
import { ROLE_CODE, ROUTES } from "@/lib/constants";
import type { GiofHelpContext } from "@/lib/giof-assignment-help";
import {
  getGiofCurrentPageSelection,
  type GiofBulkSelectableWorkItem,
} from "@/lib/giof-bulk-selection";
import {
  isGiofManagerRole,
  isGiofWorkLifecycleEligible,
} from "@/lib/role-capabilities";
import { useAuthStore } from "@/stores/auth-store";
import {
  GIOF_CLAIMABLE_ASSIGNMENT_STATE,
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  GIOF_WORK_LEASE_STATE,
  GIOF_WORK_POOL,
  GIOF_WORK_SCOPE,
  type GiofAssigneeCandidate,
  type GiofAssignmentBlocker,
  type GiofAssignmentHistoryItem,
  type GiofClaimableWorkItem,
  type GiofSelfBulkAssignmentBlockCode,
  type GiofWorkMetadata,
  type GiofWorkPool,
  type GiofWorkScope,
} from "@/types/giof-work";
import { REQUEST_STATUS } from "@/types/requests";

export type GiofSelectableWorkItem = GiofBulkSelectableWorkItem;
export { getGiofCurrentPageSelection } from "@/lib/giof-bulk-selection";

interface GiofWorkScopeFilterProps {
  value: GiofWorkScope;
  assigneeId?: string;
  isManager: boolean;
  onChange: (scope: GiofWorkScope, assigneeId?: string) => void;
  helpContext: GiofHelpContext;
}

function getCandidateName(candidate: GiofAssigneeCandidate): string {
  return (
    `${candidate.firstName} ${candidate.lastName}`.trim() || "Usuario GIOF"
  );
}

function getHistoryUserName(
  item?: { first_name?: string | null; last_name?: string | null } | null,
): string {
  return `${item?.first_name ?? ""} ${item?.last_name ?? ""}`.trim() || "—";
}

const HISTORY_EVENT_LABELS: Readonly<Record<string, string>> = {
  AUTO_INITIAL: "Asignación inicial",
  MANUAL_ASSIGN: "Asignación manual",
  MANUAL_REASSIGN: "Reasignación manual",
};

const BLOCK_REASON_LABELS: Readonly<Record<string, string>> = {
  NOT_FOUND: "El trabajo ya no está disponible",
  INELIGIBLE_LIFECYCLE: "El estado actual no permite asignarlo",
  ASSIGNEE_MISMATCH: "El responsable cambió",
  VERSION_MISMATCH: "La asignación cambió desde que se seleccionó",
  ACTIVE_FOREIGN_LEASE: "Otra persona lo está usando",
};

export function getGiofAssignmentBlockerMessage(
  blocker: GiofAssignmentBlocker,
): string {
  const label = BLOCK_REASON_LABELS[blocker.reason] ?? "No se puede asignar";
  const status = blocker.currentStatus
    ? ` Estado: ${blocker.currentStatus}.`
    : "";
  const lease =
    blocker.reason === "ACTIVE_FOREIGN_LEASE" && blocker.leaseExpiresAt
      ? ` En uso hasta ${new Date(blocker.leaseExpiresAt).toLocaleString("es-PE")}.`
      : "";
  return `${label} (${blocker.reason}).${status}${lease}`;
}

function readBlockers(error: unknown): GiofAssignmentBlocker[] {
  if (!(error instanceof ApiRequestError)) return [];
  const body = error.body as unknown;
  if (typeof body !== "object" || body === null) return [];
  const message =
    "message" in body ? (body as { message?: unknown }).message : undefined;
  const source =
    typeof message === "object" && message !== null ? message : body;
  if (!("blocked_items" in source)) return [];
  const blockedItems = (source as { blocked_items?: unknown }).blocked_items;
  return Array.isArray(blockedItems)
    ? (blockedItems as GiofAssignmentBlocker[])
    : [];
}

export function GiofWorkScopeFilter({
  value,
  assigneeId,
  isManager,
  onChange,
  helpContext,
}: GiofWorkScopeFilterProps) {
  const assignees = useGiofAssignees({ enabled: isManager });
  const candidates = assignees.data ?? [];

  return (
    <div
      className="flex flex-col gap-2 sm:flex-row sm:items-center"
      aria-label="Filtro de asignación GIOF"
    >
      <Select
        value={value}
        onValueChange={(next) =>
          onChange(
            next as GiofWorkScope,
            next === GIOF_WORK_SCOPE.ASSIGNEE ? assigneeId : undefined,
          )
        }
      >
        <SelectTrigger
          className="sm:w-44"
          aria-label="Alcance de trabajo GIOF"
          data-testid="giof-work-scope-filter"
        >
          <SelectValue placeholder="Trabajo" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={GIOF_WORK_SCOPE.ALL}>Todos</SelectItem>
          <SelectItem value={GIOF_WORK_SCOPE.MINE}>Mi trabajo</SelectItem>
          {isManager && (
            <SelectItem value={GIOF_WORK_SCOPE.UNASSIGNED}>
              Sin asignar
            </SelectItem>
          )}
          {isManager && (
            <SelectItem value={GIOF_WORK_SCOPE.ASSIGNEE}>
              Por responsable
            </SelectItem>
          )}
        </SelectContent>
      </Select>
      {isManager && value === GIOF_WORK_SCOPE.ASSIGNEE && (
        <Select
          value={assigneeId}
          onValueChange={(next) => onChange(GIOF_WORK_SCOPE.ASSIGNEE, next)}
        >
          <SelectTrigger className="sm:w-56" data-testid="giof-assignee-filter">
            <SelectValue placeholder="Selecciona responsable" />
          </SelectTrigger>
          <SelectContent>
            {candidates.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {getCandidateName(candidate)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              asChild
              type="button"
              variant="outline"
              size="icon"
              className="shrink-0 self-start sm:self-auto"
            >
              <Link
                href={`${ROUTES.HELP_GIOF_ASSIGNMENT}?context=${helpContext}#${helpContext}`}
                aria-label="Abrir ayuda sobre asignación GIOF"
                data-testid={`giof-assignment-help-${helpContext}`}
              >
                <CircleHelp aria-hidden="true" className="size-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Ayuda sobre asignación GIOF</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  );
}

interface GiofWorkStatusProps {
  requestId: string;
  work?: GiofWorkMetadata;
  currentUserId?: string | null;
  isManager?: boolean;
}

export function GiofWorkStatus({
  requestId,
  work,
  currentUserId,
  isManager = false,
}: GiofWorkStatusProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<GiofAssignmentHistoryItem[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  if (!isGiofWorkLifecycleEligible(work)) return null;

  const hasActiveForeignLease = Boolean(
    work.leaseState === GIOF_WORK_LEASE_STATE.ACTIVE_OTHER ||
    (work.lease?.ownerId &&
      work.lease.ownerId !== currentUserId &&
      work.lease.expiresAt &&
      new Date(work.lease.expiresAt) > new Date()),
  );
  const isUnassigned =
    work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED ||
    work.assigneeId === null;
  const isOwnWork =
    !isUnassigned &&
    (work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.SELF ||
      work.assigneeId === currentUserId);
  // "Solo lectura" means the viewer cannot operate the work until it is
  // assigned to them. The assignee only lacks an open session, which opens
  // on its own when they act, so the badge is not shown to them.
  // Excepción: si otra persona tiene la sesión abierta, el servidor niega
  // canAcquire y el asignado tampoco puede operar.
  const showReadOnly = work.readOnly && !(isOwnWork && work.canAcquire);
  const readOnlyHint = isOwnWork
    ? "Solo consulta: otra persona está operando este trabajo. Podrás operarlo cuando lo libere."
    : "Solo consulta: asígnate este trabajo para operarlo.";
  const assigneeLabel = isUnassigned
    ? "Sin asignar"
    : isOwnWork
      ? "Asignada a ti"
      : !isManager && hasActiveForeignLease
        ? "En proceso por otra persona"
        : !isManager
          ? "Asignado a otra persona · No está siendo procesado"
          : work.assigneeName
            ? `Asignada a ${work.assigneeName}`
            : "Asignada a otra persona";
  const activeLease = Boolean(
    work.leaseState === GIOF_WORK_LEASE_STATE.ACTIVE_SELF ||
    work.leaseState === GIOF_WORK_LEASE_STATE.ACTIVE_OTHER ||
    (work.lease?.expiresAt && new Date(work.lease.expiresAt) > new Date()),
  );
  const pool = work.pool;

  async function openHistory(): Promise<void> {
    setHistoryOpen(true);
    setHistoryError(null);
    try {
      setHistory(await fetchGiofHistory(requestId, pool));
    } catch (error) {
      setHistoryError(getGiofConflictMessage(error));
    }
  }

  return (
    <div
      className="flex flex-wrap items-center gap-1"
      data-testid="giof-work-status"
    >
      <Badge
        variant={isUnassigned ? "outline" : "secondary"}
        aria-label={`Asignación GIOF: ${assigneeLabel}`}
      >
        {assigneeLabel}
      </Badge>
      {activeLease && (
        <Badge variant="outline" aria-label="Asignación GIOF: En uso">
          En uso
        </Badge>
      )}
      {showReadOnly && (
        <Badge
          variant="outline"
          aria-label="Asignación GIOF: Solo lectura"
          title={readOnlyHint}
        >
          Solo lectura
        </Badge>
      )}
      {isManager && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => void openHistory()}
          aria-label="Ver historial de asignación"
          data-testid="giof-history-button"
        >
          <History className="size-4" />
        </Button>
      )}
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Historial de asignación</DialogTitle>
            <DialogDescription>
              Eventos del pool {work.pool} para este trabajo.
            </DialogDescription>
          </DialogHeader>
          {historyError ? (
            <p className="text-sm text-destructive">{historyError}</p>
          ) : history.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay cambios de asignación.
            </p>
          ) : (
            <ol className="space-y-3">
              {history.map((item) => (
                <li key={item.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">
                      {HISTORY_EVENT_LABELS[item.event_type] ??
                        "Cambio de asignación"}
                    </span>
                    <time>
                      {new Date(
                        item.occurred_at ?? item.created_at,
                      ).toLocaleString("es-PE")}
                    </time>
                  </div>
                  <p className="text-muted-foreground">
                    {getHistoryUserName(item.fromAssignee)} →{" "}
                    {getHistoryUserName(item.toAssignee)}
                  </p>
                  {item.note && <p className="mt-1">Nota: {item.note}</p>}
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface GiofClaimableWorkPanelProps {
  pool: GiofWorkPool;
  pageSize?: number;
  refetchPoolQueue: (options?: { force?: boolean }) => Promise<void>;
}

function getClaimAssignmentLabel(item: GiofClaimableWorkItem): string {
  if ((item.assignmentState as string) === "OWN")
    return "Ya está asignado a ti";
  if (item.assignmentState === GIOF_CLAIMABLE_ASSIGNMENT_STATE.UNASSIGNED)
    return "Sin asignar";
  return "Asignado a otra persona · No está siendo procesado";
}

function getClaimableStageLabel(item: GiofClaimableWorkItem): string {
  if (item.pool === GIOF_WORK_POOL.REQUEST) return "Revisión de solicitud";
  if (item.pool === GIOF_WORK_POOL.REXAN) return "Revisión de rendición de anticipo";
  if (item.status === REQUEST_STATUS.PAID) {
    return "Seguimiento de pago pendiente: datos, constancia o activación de rendición";
  }
  return "Pago pendiente de transferencia";
}

export function GiofClaimableWorkPanel({
  pool,
  pageSize = 20,
  refetchPoolQueue,
}: GiofClaimableWorkPanelProps) {
  const roleCode = useAuthStore((state) => state.user?.role?.code);
  const isOperator =
    roleCode === ROLE_CODE.GIOF_GESTOR || roleCode === ROLE_CODE.GIOF_MANAGER;
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<GiofClaimableWorkItem | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const boundedPageSize = Math.min(50, Math.max(1, pageSize));
  const claimable = useGiofClaimableWork({
    pool,
    page,
    limit: boundedPageSize,
    enabled: isOperator,
  });
  const selfClaim = useGiofSelfClaim({
    pool,
    refetchClaimable: claimable.refetch,
    refetchPoolQueue,
  });
  useEffect(
    () => registerGiofClaimableRefetch(pool, claimable.refetch),
    [claimable.refetch, pool],
  );
  const totalPages = Math.max(1, Math.ceil(claimable.total / claimable.limit));

  if (!isOperator) return null;

  async function claim(item: GiofClaimableWorkItem): Promise<void> {
    if (selfClaim.isSubmitting) return;
    setStatus(null);
    selfClaim.clearError();
    try {
      const result = await selfClaim.claim({
        requestId: item.requestId,
        expectedVersion: Number(item.assignmentVersion),
      });
      setStatus(
        result.changed
          ? "Trabajo asignado a ti. La cola fue actualizada."
          : "El trabajo ya estaba asignado a ti. La cola fue actualizada.",
      );
      setSelected(null);
    } catch {
      // El hook conserva el mensaje accionable para anunciarlo en el panel.
    }
  }

  async function confirmClaim(): Promise<void> {
    if (!selected) return;
    await claim(selected);
  }

  return (
    <section
      className="space-y-3 rounded-md border p-4"
      aria-labelledby={`giof-claimable-${pool}`}
      data-testid={`giof-claimable-${pool}`}
    >
      <div>
        <h2 id={`giof-claimable-${pool}`} className="font-semibold">
          Trabajos que puedes tomar
        </h2>
        <p className="text-sm text-muted-foreground">
          Esta lista puede incluir trabajos sin asignar y trabajos asignados que
          no estén siendo procesados. La disponibilidad se valida nuevamente al
          confirmar.
        </p>
      </div>
      {claimable.isLoading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Cargando trabajo disponible...
        </p>
      ) : claimable.error ? (
        <p role="alert" className="text-sm text-destructive">
          {getGiofConflictMessage(claimable.error)}
        </p>
      ) : claimable.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No hay trabajo disponible para tomar en esta etapa.
        </p>
      ) : (
        <ul className="space-y-2">
          {claimable.items.map((item) => {
            const label = item.requestCode ?? "Trabajo sin código";
            const isPending = selfClaim.pendingRequestId === item.requestId;
            const isUnassigned =
              item.assignmentState ===
              GIOF_CLAIMABLE_ASSIGNMENT_STATE.UNASSIGNED;
            const isTakeover =
              item.assignmentState === GIOF_CLAIMABLE_ASSIGNMENT_STATE.TAKEOVER;
            const actionLabel = isUnassigned ? "Asignarme" : "Reasignarme";
            return (
              <li
                key={item.requestId}
                className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-sm">
                  <p className="font-medium">{label}</p>
                  <p>{getClaimableStageLabel(item)}</p>
                  <p className="text-muted-foreground">
                    {getClaimAssignmentLabel(item)}
                  </p>
                </div>
                {(isUnassigned || isTakeover) && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={selfClaim.isSubmitting}
                    aria-label={`${actionLabel} ${label}`}
                    onClick={() => {
                      setStatus(null);
                      selfClaim.clearError();
                      if (isUnassigned) void claim(item);
                      else setSelected(item);
                    }}
                  >
                    {isPending ? "Asignando..." : actionLabel}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {claimable.isRefreshing && (
        <p role="status" className="text-sm text-muted-foreground">
          Actualizando disponibilidad...
        </p>
      )}
      {status && (
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-emerald-700"
        >
          {status}
        </p>
      )}
      {selfClaim.error && (
        <p
          role="alert"
          aria-live="assertive"
          className="text-sm text-destructive"
        >
          {selfClaim.error.message}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Página {claimable.page} de {totalPages}. Total: {claimable.total}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              page <= 1 || claimable.isLoading || selfClaim.isSubmitting
            }
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            Anterior
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              page >= totalPages ||
              claimable.isLoading ||
              selfClaim.isSubmitting
            }
            onClick={() =>
              setPage((current) => Math.min(totalPages, current + 1))
            }
          >
            Siguiente
          </Button>
        </div>
      </div>
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open && !selfClaim.isSubmitting) setSelected(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reasignarme</DialogTitle>
            <DialogDescription>
              Este trabajo ya tiene responsable. Al continuar, pasará a estar
              asignado a ti. No hay una sesión de procesamiento activa.
            </DialogDescription>
          </DialogHeader>
          {selected && (
            <p className="text-sm">
              {selected.requestCode ?? "Trabajo seleccionado"}:{" "}
              {getClaimAssignmentLabel(selected)}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={selfClaim.isSubmitting}
              onClick={() => setSelected(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={selfClaim.isSubmitting}
              onClick={() => void confirmClaim()}
            >
              {selfClaim.isSubmitting
                ? "Reasignando..."
                : "Confirmar reasignación"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

interface GiofBulkAssignmentBarCommonProps {
  pool: GiofWorkPool;
  items: GiofSelectableWorkItem[];
  onClear: () => void;
}

interface GiofManagerBulkAssignmentBarProps
  extends GiofBulkAssignmentBarCommonProps {
  mode?: typeof GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET;
  onSuccess: () => Promise<void> | void;
  /**
   * Render only the action buttons, without the summary panel and «Limpiar», for a
   * host bar that already explains the selection and offers its own clear action.
   */
  inline?: boolean;
}

interface GiofSelfBulkAssignmentBarProps
  extends GiofBulkAssignmentBarCommonProps {
  mode: typeof GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF;
  refetchPoolQueue: (options?: { force?: boolean }) => Promise<void>;
  refetchClaimable?: (options?: { force?: boolean }) => Promise<void>;
  /** Hide "Limpiar" when another bar for the same selection already offers it. */
  showClear?: boolean;
  /**
   * Render only the trigger button, without the summary panel, for a host bar
   * that already explains the selection in its own words.
   */
  inline?: boolean;
  /** Trigger text; defaults to "Asignarme seleccionados". */
  triggerLabel?: string;
}

type GiofBulkAssignmentBarProps =
  | GiofManagerBulkAssignmentBarProps
  | GiofSelfBulkAssignmentBarProps;

const SELF_BULK_BLOCK_LABELS: Readonly<
  Record<GiofSelfBulkAssignmentBlockCode, string>
> = {
  NOT_FOUND_OR_POOL_MISMATCH:
    "El trabajo ya no está disponible en esta bandeja.",
  INELIGIBLE_LIFECYCLE: "El estado actual ya no permite asignarlo.",
  VERSION_CONFLICT: "La versión de asignación cambió. Actualiza la bandeja.",
  ACTIVE_FOREIGN_LEASE: "Otra persona tiene una sesión de trabajo activa.",
};

export function getGiofSelfAssignmentSelectionSummary(
  items: readonly GiofSelectableWorkItem[],
): string {
  const unassigned = items.filter(
    (item) =>
      item.work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED,
  ).length;
  const other = items.filter(
    (item) => item.work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.OTHER,
  ).length;
  const totalLabel = `${items.length} trabajo${items.length === 1 ? "" : "s"}`;
  const otherLabel =
    other === 1
      ? "1 asignado a otra persona"
      : `${other} asignados a otras personas`;
  const takeoverWarning =
    other === 0
      ? ""
      : other === 1
        ? " Este último cambiará de responsable."
        : " Estos últimos cambiarán de responsable.";

  return `${totalLabel}: ${unassigned} sin asignar y ${otherLabel}.${takeoverWarning}`;
}

export function GiofBulkAssignmentBar(props: GiofBulkAssignmentBarProps) {
  if (props.mode === GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF)
    return <GiofSelfBulkAssignmentBar {...props} />;
  return <GiofManagerBulkAssignmentBar {...props} />;
}

function GiofSelfBulkAssignmentBar({
  pool,
  items,
  onClear,
  refetchPoolQueue,
  refetchClaimable,
  showClear = true,
  inline = false,
  triggerLabel = "Asignarme seleccionados",
}: GiofSelfBulkAssignmentBarProps) {
  const [open, setOpen] = useState(false);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const eligibleItems = getGiofCurrentPageSelection(
    items,
    items.map((item) => item.requestId),
    GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF,
  );
  const labelsRef = useRef(new Map<string, string>());
  const assignment = useGiofBulkSelfAssignment({
    pool,
    onClearSelection: onClear,
    refetchPoolQueue,
    refetchClaimable,
  });

  useEffect(() => {
    if (assignment.result) summaryRef.current?.focus();
  }, [assignment.result]);

  useEffect(() => {
    for (const item of eligibleItems)
      labelsRef.current.set(item.requestId, item.label);
  }, [eligibleItems]);

  if (
    eligibleItems.length === 0 &&
    !assignment.result &&
    !assignment.error &&
    !open
  )
    return null;

  async function submit(): Promise<void> {
    if (assignment.isSubmitting || eligibleItems.length === 0) return;
    assignment.clearError();
    assignment.clearResult();
    await assignment
      .assign(
        eligibleItems.map((item) => ({
          requestId: item.requestId,
          expectedAssignmentVersion: Number(item.work.assignmentVersion),
        })),
      )
      .catch(() => undefined);
  }

  const counts = assignment.result?.counts;
  const selectionSummary = getGiofSelfAssignmentSelectionSummary(eligibleItems);
  return (
    <div
      className={
        inline
          ? "contents"
          : "mb-4 flex flex-col gap-3 rounded-md border bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between"
      }
      data-testid="giof-bulk-assignment-bar"
    >
      {inline ? null : <p className="text-sm">{selectionSummary}</p>}
      <div className={inline ? "contents" : "flex gap-2"}>
        {showClear && !inline && (
          <Button type="button" variant="outline" onClick={onClear}>
            Limpiar
          </Button>
        )}
        <Button
          type="button"
          size={inline ? "sm" : "default"}
          onClick={() => setOpen(true)}
          disabled={assignment.isSubmitting || eligibleItems.length === 0}
        >
          {triggerLabel}
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!assignment.isSubmitting) setOpen(nextOpen);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Asignarme trabajo seleccionado</DialogTitle>
            <DialogDescription>
              Cada elemento se valida y asigna por separado. Puede haber
              resultados mixtos: algunos trabajos pueden asignarse y otros
              quedar bloqueados. El permiso para editar se toma al abrir cada trabajo.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm">{selectionSummary}</p>
            <div className="max-h-40 overflow-y-auto rounded-md border p-2 text-sm">
              {eligibleItems.map((item) => (
                <p key={item.requestId}>{item.label}</p>
              ))}
            </div>
            {counts && (
              <div className="space-y-2">
                <p
                  ref={summaryRef}
                  role="status"
                  aria-live="polite"
                  tabIndex={-1}
                  className="font-medium"
                >
                  Resultado: {counts.assigned} asignado
                  {counts.assigned === 1 ? "" : "s"}, {counts.unchangedSelf} ya
                  asignado{counts.unchangedSelf === 1 ? "" : "s"} a ti y{" "}
                  {counts.blocked} bloqueado
                  {counts.blocked === 1 ? "" : "s"}.
                </p>
                <ol className="space-y-2" aria-label="Resultados por trabajo">
                  {assignment.result?.results.map((item) => {
                    const label =
                      labelsRef.current.get(item.requestId) ??
                      "Trabajo seleccionado";
                    const detail =
                      item.outcome === "ASSIGNED"
                        ? "Asignado a ti."
                        : item.outcome === "UNCHANGED_SELF"
                          ? "Ya estaba asignado a ti."
                          : item.code
                            ? SELF_BULK_BLOCK_LABELS[item.code]
                            : "No se pudo asignar.";
                    return (
                      <li
                        key={item.requestId}
                        className="rounded-md border p-2 text-sm"
                      >
                        {label}: {detail}
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
            {assignment.error && (
              <p
                className="rounded-md border border-destructive/40 p-3 text-sm text-destructive"
                role="alert"
                aria-live="assertive"
              >
                {assignment.error.message}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={assignment.isSubmitting}
            >
              {assignment.result ? "Cerrar" : "Cancelar"}
            </Button>
            {!assignment.result && (
              <Button
                type="button"
                onClick={() => void submit()}
                disabled={assignment.isSubmitting || eligibleItems.length === 0}
              >
                {assignment.isSubmitting
                  ? "Asignando..."
                  : "Confirmar asignación"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function GiofManagerBulkAssignmentBar({
  pool,
  items,
  onClear,
  onSuccess,
  inline = false,
}: GiofManagerBulkAssignmentBarProps) {
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [note, setNote] = useState("");
  const [blockers, setBlockers] = useState<GiofAssignmentBlocker[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const currentUser = useAuthStore((state) => state.user);
  // La Manager no tiene la autoasignación masiva del Gestor: se asigna desde esta barra.
  const isManager = isGiofManagerRole(currentUser?.role?.code);
  const assignees = useGiofAssignees({ enabled: open || isManager });
  const candidates = assignees.data ?? [];
  // «Asignarme» solo cuando la Manager figura en la misma lista de responsables
  // que valida el backend (usuarios activos de GIOF).
  const selfTargetId =
    isManager &&
    currentUser?.id &&
    candidates.some((candidate) => candidate.id === currentUser.id)
      ? currentUser.id
      : null;

  useEffect(() => {
    if (!open) return;
    setBlockers([]);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (open && assignees.error)
      setError(getGiofConflictMessage(assignees.error));
  }, [open, assignees.error]);

  if (items.length === 0) return null;

  // isSelf: viene de «Asignarme», que no lleva nota.
  async function submit(target: string | null, isSelf = false): Promise<void> {
    if (!target) {
      setError("Selecciona un responsable.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    setBlockers([]);
    try {
      const result = await bulkAssignGiofWork({
        pool,
        items: items.map((item) => ({
          requestId: item.requestId,
          expectedAssigneeId: item.work.assigneeId ?? null,
          expectedVersion: Number(item.work.assignmentVersion),
        })),
        targetAssigneeId: target,
        note: isSelf ? undefined : note.trim() || undefined,
      });
      if (result.changed === 0 && result.unchanged > 0)
        toast.info(
          isSelf
            ? "Todos los trabajos ya estaban asignados a ti."
            : "Todos los trabajos ya estaban asignados al responsable seleccionado.",
        );
      else
        toast.success(
          `${result.changed} trabajo${result.changed === 1 ? "" : "s"} asignado${result.changed === 1 ? "" : "s"}${isSelf ? " a ti" : ""}.`,
        );
      setOpen(false);
      setTargetId("");
      setNote("");
      onClear();
      await Promise.resolve(onSuccess()).catch(() => undefined);
    } catch (reason) {
      setBlockers(readBlockers(reason));
      setError(getGiofConflictMessage(reason));
      if (reason instanceof ApiRequestError && reason.status === 409) {
        await Promise.resolve(onSuccess()).catch(() => undefined);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  // La lista va en el diálogo de asignar. Los avisos van en ese diálogo o, como
  // «Asignarme» se hace en un clic y no abre ventana, en la propia barra.
  const selectedList = (
    <div className="max-h-40 overflow-y-auto rounded-md border p-2 text-sm">
      {items.map((item) => (
        <p key={item.requestId}>{item.label}</p>
      ))}
    </div>
  );
  const feedback = (
    <>
      {error && (
        <p
          className="rounded-md border border-destructive/40 p-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
      {blockers.length > 0 && (
        <div className="space-y-2" data-testid="giof-blocked-items">
          <p className="text-sm font-medium">Elementos bloqueados</p>
          {blockers.map((blocker, index) => (
            <div
              key={blocker.requestId}
              className="rounded-md border p-2 text-sm"
            >
              <span className="font-medium">
                {blocker.requestCode ??
                  items.find((item) => item.requestId === blocker.requestId)
                    ?.label ??
                  `Trabajo ${index + 1}`}
              </span>
              <span className="text-muted-foreground">
                {" "}
                · {getGiofAssignmentBlockerMessage(blocker)}
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div
      className={inline ? "contents" : "mb-4 space-y-3 rounded-md border bg-muted/40 p-3"}
      data-testid="giof-bulk-assignment-bar"
    >
      <div
        className={
          inline
            ? "contents"
            : "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        }
      >
        {inline ? null : (
          <p className="text-sm">
            {items.length} seleccionado{items.length === 1 ? "" : "s"} para
            asignación del mismo pool.
          </p>
        )}
        <div className={inline ? "contents" : "flex gap-2"}>
          {inline ? null : (
            <Button type="button" variant="outline" onClick={onClear}>
              Limpiar
            </Button>
          )}
          {selfTargetId && (
            <Button
              type="button"
              size={inline ? "sm" : "default"}
              onClick={() => void submit(selfTargetId, true)}
              disabled={isSubmitting || items.length > 50}
            >
              {isSubmitting ? "Asignando..." : "Asignarme"}
            </Button>
          )}
          <Button
            type="button"
            size={inline ? "sm" : "default"}
            variant={inline ? "outline" : "default"}
            onClick={() => setOpen(true)}
            disabled={isSubmitting || items.length > 50}
          >
            Asignar / reasignar
          </Button>
        </div>
      </div>
      {!open && (inline ? <div className="basis-full empty:hidden">{feedback}</div> : feedback)}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Asignar trabajo</DialogTitle>
            <DialogDescription>
              La operación es todo-o-nada para {items.length} elemento
              {items.length === 1 ? "" : "s"} del pool {pool}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label
                className="text-sm font-medium"
                htmlFor="giof-assignment-target"
              >
                Responsable
              </label>
              <Select value={targetId} onValueChange={setTargetId}>
                <SelectTrigger id="giof-assignment-target">
                  <SelectValue placeholder="Selecciona responsable" />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {getCandidateName(candidate)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label
                className="text-sm font-medium"
                htmlFor="giof-assignment-note"
              >
                Nota opcional
              </label>
              <Textarea
                id="giof-assignment-note"
                value={note}
                maxLength={1000}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {selectedList}
            {feedback}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={isSubmitting}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() => void submit(targetId)}
              disabled={isSubmitting || items.length < 1 || items.length > 50}
            >
              {isSubmitting ? "Asignando..." : "Confirmar asignación"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
