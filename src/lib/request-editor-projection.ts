import type { RequestDetail, RequestEditor, RequestEditorAllocation, RequestEditorPlanningLine,
  RequestEditorObservation, RequestEditorRelatedRequest, RequestEditorRequester, GiofExtraDocumentContext } from "@/types/requests";
import type { GiofWorkMetadata, GiofWorkLeaseSummary } from "@/types/giof-work";

// La lista sigue RequestEditorResponseDto; nunca propagar el grafo FULL con spread.
const ROOT_FIELDS = ["id", "request_code", "sequential_number", "request_type", "status", "fiscal_year",
  "currency", "budget_month", "budget_planning_line_id", "organizational_unit_id", "concept",
  "scheduled_rendition_at", "related_request_id", "supplier_ruc", "supplier_name", "supplier_document_type",
  "supplier_document_number", "declares_rus", "declares_casa_de_retiro", "uit_year_applied", "uit_amount_applied",
  "document_type", "has_associated_contract", "beneficiary_name", "beneficiary_document_type",
  "beneficiary_document_number", "bank_code", "bank_name", "account_type", "bank_account", "bank_cci", "notes",
  "requester_id", "created_at", "updated_at", "fx_policy_version"] as const satisfies readonly (keyof RequestEditor)[];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Resumen incompleto");
  return value as Record<string, unknown>;
}

/** undefined implica dato ausente; null explícito no se sustituye por un valor inventado. */
function scalars<T>(value: unknown, required: readonly (keyof T)[], optional: readonly (keyof T)[] = []): T {
  const source = record(value);
  const result: Record<string, unknown> = {};
  for (const key of [...required, ...optional]) {
    const field = source[String(key)];
    if (field === undefined && optional.includes(key)) continue;
    if (field === undefined || (field !== null && !["string", "number", "boolean"].includes(typeof field))) throw new Error("Campo incompleto");
    result[String(key)] = field;
  }
  return result as T;
}

function money(value: unknown): string {
  if ((typeof value !== "string" && typeof value !== "number") || !/^[-+]?\d+(\.\d+)?$/.test(String(value)) || !Number.isFinite(Number(value))) throw new Error("Importe incompleto");
  return String(value);
}

function nullableSummary<T>(value: unknown, keys: readonly (keyof T)[], optional: readonly (keyof T)[] = []): T | null {
  return value === null ? null : scalars<T>(value, keys, optional);
}

function planningLine(value: unknown): RequestEditorPlanningLine | null {
  if (value === null) return null;
  const source = record(value);
  const base = scalars<RequestEditorPlanningLine>(source,
    ["id", "line_code", "currency", "resource_description", "planning_type", "unit_price", "quantity", "total_cost", "status"], ["type_resource"]);
  const fiscal = source.fiscal_year;
  const unit = source.org_unit;
  const category = source.category;
  const action = source.action;
  base.fiscal_year = nullableSummary(fiscal, ["id", "year"], ["status"]);
  base.org_unit = nullableSummary(unit, ["id", "name"], ["code"]);
  base.category = nullableSummary(category, ["id", "name"]);
  base.program = nullableSummary(source.program, ["id", "code", "name"]);
  base.territory = nullableSummary(source.territory, ["id", "name"]);
  base.action = nullableSummary(action, ["id", "name"]);
  if (base.action) base.action.component = nullableSummary<NonNullable<NonNullable<RequestEditorPlanningLine["action"]>["component"]>>(record(action).component, ["id", "name"]);
  const funding = source.funding_sources;
  if (!Array.isArray(funding)) throw new Error("Financiadores incompletos");
  base.funding_sources = funding.map((item) => {
    const row = record(item);
    return scalars<NonNullable<RequestEditorPlanningLine["funding_sources"]>[number]>(row,
      ["id", "funding_source_id", "code", "name", "allocated_amount", "percentage"]);
  });
  for (const field of ["unit_price", "quantity", "total_cost"] as const) {
    if (base[field] !== null) base[field] = Number(money(base[field]));
  }
  return base;
}

function allocation(value: unknown): RequestEditorAllocation {
  const source = record(value);
  const row = scalars<RequestEditorAllocation>(source, ["id", "payment_request_id", "budget_planning_line_id", "currency",
    "budget_month", "fiscal_year", "org_unit_id", "sort_order"]);
  row.amount = money(source.amount);
  // El mapper FULL publica ambos aliases. Preferir el resumen canónico completo.
  try { row.planning_line = planningLine(source.planning_line); }
  catch { row.planning_line = planningLine(source.budgetPlanningLine); }
  return row;
}

function workMetadata(value: unknown): GiofWorkMetadata {
  const source = record(value);
  const work = scalars<GiofWorkMetadata>(source, ["pool", "assignmentVersion", "canAcquire", "canEdit", "readOnly"],
    ["requestId", "assignmentState", "assigneeId", "assigneeName", "leaseState", "canAssign"]);
  if (typeof work.canAcquire !== "boolean" || typeof work.canEdit !== "boolean" || typeof work.readOnly !== "boolean") throw new Error("Capacidades incompletas");
  if (source.lease !== undefined) work.lease = nullableSummary<GiofWorkLeaseSummary>(source.lease, ["ownerId", "heartbeatAt", "expiresAt"], ["pool"]);
  if (work.leaseState === "EXPIRED" || work.leaseState === "STALE" ||
    (work.lease?.expiresAt !== undefined && work.lease.expiresAt !== null &&
      (!Number.isFinite(Date.parse(work.lease.expiresAt)) || Date.parse(work.lease.expiresAt) <= Date.now()))) throw new Error("Lease vencido");
  if (work.leaseState === "ACTIVE_SELF" && !work.lease?.expiresAt) throw new Error("Lease incompleto");
  return work;
}

/** Misma allowlist compacta; DETAIL ya contiene la raíz canónica. */
export function projectDetailRequestToEditor(detail: RequestDetail): RequestEditor | null {
  try {
    const source = record(detail);
    const base = scalars<Pick<RequestEditor, typeof ROOT_FIELDS[number]>>(source, ROOT_FIELDS);
    if (!base.id || !base.requester_id || !base.request_type || !base.status || typeof base.concept !== "string" ||
      typeof base.fiscal_year !== "number" || typeof base.has_associated_contract !== "boolean" ||
      !Number.isFinite(Date.parse(base.created_at)) || !Number.isFinite(Date.parse(base.updated_at))) return null;
    if (!Array.isArray(source.allocations) || !Array.isArray(source.observations)) return null;
    const allocations = source.allocations.map(allocation).sort((a, b) => a.sort_order - b.sort_order);
    let line: RequestEditorPlanningLine | null;
    try { line = planningLine(source.planning_line); }
    catch {
      const canonical = allocations.find((row) => row.budget_planning_line_id === base.budget_planning_line_id)?.planning_line;
      if (!canonical) return null;
      line = canonical;
    }
    const requested_amount = money(source.requested_amount);
    if (!allocations.length && base.budget_planning_line_id && line) allocations.push({
      id: null, payment_request_id: base.id, budget_planning_line_id: base.budget_planning_line_id,
      amount: requested_amount, currency: base.currency, budget_month: base.budget_month,
      fiscal_year: base.fiscal_year, org_unit_id: base.organizational_unit_id, sort_order: 0, planning_line: line,
    });
    const related = nullableSummary<RequestEditorRelatedRequest>(source.relatedRequest,
      ["id", "request_code", "sequential_number", "request_type", "status", "currency", "concept", "requester_id", "created_at"]);
    if (related) related.requested_amount = money(record(source.relatedRequest).requested_amount);
    const editor: RequestEditor = { ...base, view: "editor", requested_amount,
      requester: nullableSummary<RequestEditorRequester>(source.requester, ["id", "first_name", "last_name"]),
      allocations, planning_line: line, relatedRequest: related,
      observations: source.observations.map((row) => scalars<RequestEditorObservation>(row,
        ["id", "payment_request_id", "observer_id", "field_reference", "comment", "is_resolved", "resolved_at", "created_at", "updated_at"])),
    };
    if (source.giof_work !== undefined) editor.giof_work = workMetadata(source.giof_work);
    if (source.extra_document_context !== undefined) {
      editor.extra_document_context = scalars<GiofExtraDocumentContext>(source.extra_document_context,
        ["requestId", "pool", "assigneeId", "assignmentState", "assignmentVersion", "leaseState", "leaseRequired", "canMutate", "readOnly"]);
      const context = editor.extra_document_context;
      if (typeof context.leaseRequired !== "boolean" || typeof context.canMutate !== "boolean" || typeof context.readOnly !== "boolean" ||
        context.leaseState === "EXPIRED" || context.leaseState === "STALE") return null;
    }
    return editor;
  } catch {
    // Listas, APIs antiguas o relaciones incompletas deben usar el GET EDITOR normal.
    return null;
  }
}
