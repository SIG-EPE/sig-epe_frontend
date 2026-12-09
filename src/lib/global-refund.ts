import { api, ApiRequestError } from "@/lib/api-client";
import type { GlobalRefundCurrentRead, GlobalRefundMovementInput, GlobalRefundRead, GlobalRefundReadBase, PatchGlobalRefundInput, PatchGlobalRefundEvidenceInput } from "@/types/global-refund";
import type { RequestRenditionReport } from "@/types/requests";
import { refundCents, refundDecimal } from "@/lib/global-refund-draft";

/** Proyección de importes nativos pagados; nunca usa planificación ni valoración PEN para USD. */
export function currentPaidPrincipal(data: GlobalRefundRead | null, currency: string | null | undefined): string | null {
  if (!data || data.legacy_blocked || !data.source_fingerprint || data.reconciliation_required
    || !data.accepted_rows_coherent || !data.coherence.accepted_rows_coherent || data.coherence.state !== "COHERENT"
    || data.status === "UNKNOWN" || data.status === "CONFLICT"
    || data.captured_plan_fingerprint !== null && data.captured_plan_fingerprint !== data.plan_fingerprint
    || data.currency !== currency || !data.sources.length) return null;
  const allocations = new Set<string>();
  const executions = new Set<string>();
  let total = BigInt(0);
  for (const source of data.sources) {
    const amount = refundCents(source.original_amount);
    if (source.currency !== currency || !source.source_allocation_id || !source.origin_execution_id
      || allocations.has(source.source_allocation_id) || executions.has(source.origin_execution_id)
      || amount === null || amount <= BigInt(0)) return null;
    allocations.add(source.source_allocation_id);
    executions.add(source.origin_execution_id);
    total += amount;
  }
  // El formateador existente usa Number; no redondear una suma que exceda sus centavos exactos.
  return total <= BigInt(Number.MAX_SAFE_INTEGER) ? refundDecimal(total) : null;
}

/** Solo datos actuales del servidor; cero no distingue EXACT de EXCESS. */
/** Saved bank amount above the current required amount, in cents; null when not over. */
export function refundOverRegisteredCents(data: GlobalRefundRead | null | undefined): bigint | null {
  if (!data || data.legacy_blocked) return null;
  const registered = refundCents(data.registered);
  const required = refundCents(data.required);
  return registered !== null && required !== null && registered > required ? registered - required : null;
}

/** A saved operation the requester left as registered: same bank amount, proofs and distribution. */
export function refundRowKeptAsRegistered(row: GlobalRefundMovementInput, baseline: Pick<GlobalRefundReadBase, "movements">): boolean {
  const saved = baseline.movements.find(movement => movement.id === row.id);
  if (!saved) return false;
  const amount = refundCents(row.actual_amount);
  const shape = (splits: readonly { source_allocation_id: string; origin_execution_id: string; amount: string }[]) => splits
    .map(split => `${split.source_allocation_id}|${split.origin_execution_id}|${refundCents(split.amount)}`).sort().join(",");
  return amount !== null && amount === refundCents(saved.actual_amount)
    && [...row.document_ids].sort().join(",") === [...saved.document_ids].sort().join(",")
    && shape(row.splits) === shape(saved.splits);
}

export function hasKnownNoRefund(data: GlobalRefundRead | null | undefined): boolean {
  return Boolean(data && !data.legacy_blocked && data.required === "0.00"
    && data.source_fingerprint && !data.reconciliation_required
    && data.accepted_rows_coherent && data.coherence.accepted_rows_coherent
    && data.coherence.state === "COHERENT" && data.blockers.length === 0
    && data.registered === "0.00" && data.pending === "0.00");
}

export const REFUND_APPROVAL_GAP = {
  NOT_REGISTERED: "NOT_REGISTERED",
  PENDING: "PENDING",
  REVIEW: "REVIEW",
  REPORT_OUTDATED: "REPORT_OUTDATED",
} as const;
export type RefundApprovalGap = (typeof REFUND_APPROVAL_GAP)[keyof typeof REFUND_APPROVAL_GAP];

export interface GlobalRefundApprovalReadiness {
  ready: boolean;
  gap: RefundApprovalGap | null;
  proofIds: string[];
}

/**
 * Misma regla que aplica el servidor al aprobar una devolución registrada en
 * «Distribuir devolución»: lo registrado cubre lo requerido, con constancias,
 * y el informe enviado se generó con esa misma devolución (can_send).
 * Las devoluciones anteriores por línea (legacy_blocked) usan su propia regla.
 */
export function getGlobalRefundApprovalReadiness(data: GlobalRefundCurrentRead): GlobalRefundApprovalReadiness {
  const proofIds = [...new Set(data.movements.flatMap(movement => movement.document_ids))];
  if (data.refund_id === null) return { ready: false, gap: REFUND_APPROVAL_GAP.NOT_REGISTERED, proofIds };
  if (!data.can_finalize) {
    const pending = refundCents(data.pending);
    return { ready: false, gap: pending !== null && pending > BigInt(0) ? REFUND_APPROVAL_GAP.PENDING : REFUND_APPROVAL_GAP.REVIEW, proofIds };
  }
  if (!data.can_send) return { ready: false, gap: REFUND_APPROVAL_GAP.REPORT_OUTDATED, proofIds };
  return { ready: true, gap: null, proofIds };
}

/** La autorización de envío también cambia al publicarse un nuevo Excel. */
export function globalRefundReportSource(report: RequestRenditionReport | null | undefined): string {
  return JSON.stringify([report?.id, report?.currency, report?.rows, report?.allocation_coverage,
    report?.zero_expense_allocation_ids, report?.zero_expense_declaration_valid,
    report?.status, report?.settlement_report_document_id, report?.exported_at]);
}

const money = (value: unknown): value is string => typeof value === "string" && /^\d+\.\d{2}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const fingerprint = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const nullableText = (value: unknown) => value === null || typeof value === "string";
const nullableMoney = (value: unknown) => value === null || money(value);

/** Rechaza respuestas parciales; nunca convierte un dato ausente en cero. */
export function parseGlobalRefundRead(value: unknown): GlobalRefundRead {
  if (!record(value) || !(value.refund_id === null || typeof value.refund_id === "string")
    || typeof value.revision !== "string" || !/^\d+$/.test(value.revision)
    || typeof value.report_revision !== "string" || !/^[a-f0-9]{64}$/.test(value.report_revision)
    || !["PEN", "USD"].includes(String(value.currency)) || !money(value.required)
    || !Number.isSafeInteger(value.legacy_count) || Number(value.legacy_count) < 0
    || typeof value.can_finalize !== "boolean" || !Array.isArray(value.movements) || value.movements.length > 50
    || !fingerprint(value.plan_fingerprint) || !(value.captured_plan_fingerprint === null || fingerprint(value.captured_plan_fingerprint))
    || !(value.source_fingerprint === null || fingerprint(value.source_fingerprint)) || typeof value.reconciliation_required !== "boolean"
    || !(value.legacy_snapshot_fingerprint === undefined || value.legacy_snapshot_fingerprint === null || fingerprint(value.legacy_snapshot_fingerprint))
    || !Array.isArray(value.sources) || !value.sources.every((source: unknown) => record(source)
      && typeof source.source_allocation_id === "string" && typeof source.origin_execution_id === "string"
      && typeof source.budget_planning_line_id === "string" && typeof source.org_unit_id === "string"
      && Number.isInteger(source.fiscal_year) && source.currency === value.currency
      && nullableText(source.line_code) && nullableText(source.resource_description)
      && money(source.original_amount) && nullableMoney(source.original_amount_pen)
      && money(source.required_return_amount) && money(source.required_return_amount_pen)
      && (value.legacy_blocked === true
        ? source.registered_return_amount === null && source.remaining_return_amount === null
        : money(source.registered_return_amount) && money(source.remaining_return_amount)))) {
    throw new Error("GLOBAL_REFUND_READ_INCOMPLETE");
  }
  if (value.current_outcome !== undefined && value.current_outcome !== null
    && !["RETURN", "EXACT", "EXCESS"].includes(String(value.current_outcome))) throw new Error("GLOBAL_REFUND_READ_INCOMPLETE");
  const version = value.evidence_contract_version;
  const cap = value.evidence_capability;
  const versions = (items: unknown): items is number[] => Array.isArray(items) && items.every(item => item === 1 || item === 2) && new Set(items).size === items.length;
  if (version !== undefined && version !== 1 && version !== 2
    || cap !== undefined && (!record(cap) || !versions(cap.supported_versions) || !versions(cap.readable_versions)
      || !versions(cap.writable_versions) || !["ABSENT", "READY", "UNAVAILABLE"].includes(String(cap.storage_state))
      || typeof cap.rollout_ready !== "boolean"
      || cap.readable_versions.some(item => !(cap.supported_versions as number[]).includes(item))
      || cap.writable_versions.some(item => !(cap.supported_versions as number[]).includes(item)))) throw new Error("GLOBAL_REFUND_EVIDENCE_READ_INVALID");
  for (const row of value.movements) {
    if (!record(row) || typeof row.id !== "string" || !money(row.actual_amount) || typeof row.justification !== "string"
      || row.justification.length > 1000 || !nullableText(row.operation_reference)
      || typeof row.operation_reference === "string" && row.operation_reference.length > 200
      || !Array.isArray(row.document_ids) || row.document_ids.length > 5
      || !row.document_ids.every((id: unknown) => typeof id === "string") || !Array.isArray(row.splits)
      || row.splits.length > 250 || !row.splits.every((split: unknown) => record(split)
        && typeof split.source_allocation_id === "string" && typeof split.origin_execution_id === "string"
        && money(split.amount) && money(split.amount_pen))) throw new Error("GLOBAL_REFUND_READ_INCOMPLETE");
    const sourceIds = row.splits.map((split: Record<string, unknown>) => split.source_allocation_id);
    for (const split of row.splits) {
      if (split.justification !== undefined && !(split.justification === null || typeof split.justification === "string" && split.justification.trim().length > 0 && split.justification.length <= 1000)
        || split.justification_inherited !== undefined && (typeof split.justification_inherited !== "boolean" || split.justification_inherited !== (split.justification === null))
        || version === 2 && (split.justification === undefined || split.justification_inherited === undefined)) throw new Error("GLOBAL_REFUND_EVIDENCE_READ_INVALID");
    }
    if (version === 2 && !Array.isArray(row.document_coverage)) throw new Error("GLOBAL_REFUND_EVIDENCE_READ_INVALID");
    if (row.document_coverage !== undefined && (!Array.isArray(row.document_coverage)
      || row.document_coverage.length !== row.document_ids.length
      || new Set(row.document_coverage.map((entry: Record<string, unknown>) => entry?.document_id)).size !== row.document_ids.length
      || !row.document_coverage.every((entry: unknown) => record(entry) && (row.document_ids as unknown[]).includes(entry.document_id)
        && Array.isArray(entry.source_allocation_ids) && new Set(entry.source_allocation_ids).size === entry.source_allocation_ids.length
        && (entry.scope === "GLOBAL" ? entry.source_allocation_ids.length === 0 : entry.scope === "SPECIFIC" && entry.source_allocation_ids.length > 0
          && entry.source_allocation_ids.every(id => typeof id === "string" && sourceIds.includes(id))))
      || sourceIds.some((id: unknown) => !(row.document_coverage as Record<string, unknown>[]).some(entry => entry.scope === "GLOBAL" || (entry.source_allocation_ids as unknown[]).includes(id))))) throw new Error("GLOBAL_REFUND_EVIDENCE_READ_INVALID");
  }
  if (value.legacy_blocked === true) {
    if (!Array.isArray(value.legacy_references) || !value.legacy_references.every((row: unknown) => record(row) && typeof row.id === "string"
      && (row.amount === undefined || money(row.amount)) && (row.currency === undefined || row.currency === value.currency)
      && (row.justification === undefined || typeof row.justification === "string") && (row.status === undefined || typeof row.status === "string")
      && (row.document_id === undefined || nullableText(row.document_id))
      && (row.settlement_allocation_id === undefined || typeof row.settlement_allocation_id === "string")
      && (row.source_allocation_id === undefined || nullableText(row.source_allocation_id))
      && (row.origin_execution_id === undefined || typeof row.origin_execution_id === "string")))
      throw new Error("GLOBAL_REFUND_READ_INCOMPLETE");
  } else if (value.legacy_blocked !== false || !money(value.registered) || !money(value.pending)
    || typeof value.status !== "string" || !Array.isArray(value.blockers) || !value.blockers.every((code: unknown) => typeof code === "string")
    || typeof value.accepted_rows_coherent !== "boolean" || !record(value.coherence)
    || typeof value.coherence.state !== "string" || typeof value.coherence.accepted_rows_coherent !== "boolean"
    || !Array.isArray(value.coherence.rows) || !value.coherence.rows.every((row: unknown) => record(row)
      && (row.row_id === null || typeof row.row_id === "string") && typeof row.request_allocation_id === "string"
      && typeof row.state === "string" && typeof row.code === "string")
    || typeof value.can_generate_report !== "boolean" || typeof value.can_send !== "boolean"
    || !(value.export_blocker === null || typeof value.export_blocker === "string")) throw new Error("GLOBAL_REFUND_READ_INCOMPLETE");
  return { ...value, current_outcome: value.current_outcome ?? null } as unknown as GlobalRefundRead;
}

export async function readGlobalRefund(requestId: string, signal: AbortSignal): Promise<GlobalRefundRead> {
  return parseGlobalRefundRead(await api.get<unknown>(`/requests/${requestId}/rendition-report/refunds`, { signal, cache: "no-store" }));
}

/** Serializa el contrato completo; no reconstruye ni pierde confirmaciones v2. */
export function patchGlobalRefund(requestId: string, command: PatchGlobalRefundInput | PatchGlobalRefundEvidenceInput, signal: AbortSignal): Promise<unknown> {
  return api.patch(`/requests/${requestId}/rendition-report/refunds`, command, { signal, retryUnauthorized: false });
}

export function globalRefundReadError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    const code = error.body.code ?? (typeof error.body.message === "string" ? error.body.message : "");
    if (error.status === 503 && code === "GLOBAL_REFUND_NOT_READY") return "Configuración de devolución global pendiente. Los demás datos de la solicitud siguen disponibles.";
    if (error.status === 404) return "No se pudo leer la devolución: la solicitud o su anticipo relacionado no está disponible en este ámbito.";
    if (error.status === 403) return "No tienes permiso para consultar la devolución global.";
    if (error.status === 409) return "La fuente o el informe requiere revisión. Consulta el estado y revisa los cambios antes de continuar.";
  }
  return "No pudimos leer el estado de devolución global. Consulta el estado antes de continuar.";
}
