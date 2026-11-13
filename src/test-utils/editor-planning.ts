import type { PlanningLine } from "@/types/budget";
import type { BasePlanningLine } from "@/types/poa-detail";

/** Adaptador de fixtures históricas FULL al contrato HTTP BASE, solo en pruebas. */
export function editorBaseFixture(line: PlanningLine, revision = "4"): BasePlanningLine {
  return {
    view: "detail", base_ref: "a".repeat(64), observed_at: "2026-10-25", amendment_revision: revision,
    id: line.id, status: line.status, line_code: line.line_code ?? "POA-TEST",
    fiscal_year_id: line.fiscal_year_id ?? "fy", fiscalYear: line.fiscalYear
      ? { ...line.fiscalYear, status: line.fiscalYear.status ?? "ACTIVE" }
      : { id: "fy", year: 2026, status: "ACTIVE" },
    organizational_unit_id: line.organizational_unit_id ?? "ou",
    organizationalUnit: { id: "ou", code: null, ...line.organizationalUnit, name: line.organizationalUnit?.name ?? "Unidad" },
    budget_category_id: line.budget_category_id ?? "cat",
    budgetCategory: { id: "cat", code: null, ...line.budgetCategory, name: line.budgetCategory?.name ?? "Categoría" },
    territory_id: null, territory: null, program_id: line.program_id ?? line.programId ?? line.program?.id ?? null,
    program: line.program ? { ...line.program, code: line.program.code ?? null } : null,
    operative_action_id: line.operative_action_id ?? null, resource_id: line.resource_id ?? null,
    planning_type: line.planning_type ?? "GESTION", poaHierarchy: line.poaHierarchy ?? undefined,
    resource_description: line.resource_description, importance: line.importance ?? null, frequency: line.frequency ?? null,
    currency: line.currency === undefined ? "PEN" : line.currency,
    unit_price_decimal: line.unit_price_decimal ?? null, quantity_decimal: line.quantity_decimal ?? null,
    total_cost_decimal: line.total_cost === null ? null : String(line.total_cost),
    monthlyDistribution: (line.monthlyDistribution ?? line.monthly_distribution ?? []).map((row) => ({
      id: row.id, month: row.month, planned_amount_decimal: row.monthly_programmed_decimal ?? null,
    })),
    fundingSources: (line.fundingSources ?? line.partners ?? []).map((row) => ({
      id: row.id, funding_source_id: row.funding_source_id, allocated_amount: null, percentage: null,
      fundingSource: { id: row.funding_source_id, code: row.fundingSource?.code ?? null, name: row.fundingSource?.name ?? row.funding_source_id },
    })),
    created_by: line.created_by, created_at: line.created_at, updated_at: line.updated_at,
    approved_by: line.approved_by ?? null, rejection_reason: line.rejection_reason ?? null,
    submitted_at: line.submitted_at ?? null, approved_at: line.approved_at ?? null,
  };
}
