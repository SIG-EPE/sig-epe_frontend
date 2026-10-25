import type { PlanningLine, PlanningLinePoaHierarchy, PoaSourceAuthorityDetail, PoaExecutionProvenance, MonthlyMovement } from "./budget";
import type { ApprovedAmendmentWarning } from "@/hooks/use-approved-amendment";

export interface BaseLabel { id: string; code: string | null; name: string }
export interface BaseFiscalYear { id: string; year: number; status: string }
export interface BaseTerritory extends BaseLabel { level: string | null; ubigeo_code: string | null; parent_id: string | null }
export interface BaseTerritoryAxis { axis: string; territory_id: string | null; aggregate_option_id: string | null; resolution_status: string; territory: BaseTerritory | null; aggregate_option: BaseLabel | null }
export interface BaseTerritorySelection { axes: BaseTerritoryAxis[] }
export interface BasePlannedMonth { id: string | null; month: number; planned_amount_decimal: string | null }
export interface BaseFunding { id: string; funding_source_id: string; allocated_amount: string | null; percentage: string | null; fundingSource: BaseLabel }
export interface BaseSourceMeasure { unscaled: string | null; scale: number | null; display: string | null }
export interface BaseSourceAuthority extends PoaSourceAuthorityDetail { workbook_cost: BaseSourceMeasure; source_programmed: BaseSourceMeasure }
/** Proyección de lectura: nunca se utiliza como entidad FULL para mutaciones. */
export interface BasePlanningLine extends Pick<PlanningLine, "id" | "fiscal_year_id" | "organizational_unit_id" | "budget_category_id" | "planning_type" | "resource_description" | "status" | "created_by" | "created_at" | "updated_at"> {
  view: "detail"; base_ref: string; observed_at: string; amendment_revision: string | null;
  line_code: string; territory_id: string | null; program_id: string | null; operative_action_id: string | null; resource_id: string | null;
  importance: string | null; frequency: string | null; approved_by: string | null; rejection_reason: string | null;
  submitted_at: string | null; approved_at: string | null; currency: string | null;
  unit_price_decimal: string | null; quantity_decimal: string | null; total_cost_decimal: string | null;
  fiscalYear: BaseFiscalYear; organizationalUnit: BaseLabel; budgetCategory: BaseLabel; territory: BaseTerritory | null; program: BaseLabel | null;
  poaHierarchy?: PlanningLinePoaHierarchy; territory_selection?: BaseTerritorySelection;
  monthlyDistribution: BasePlannedMonth[]; fundingSources: BaseFunding[]; source_authority?: BaseSourceAuthority;
}
export interface FinancialSummaryMonth { month: number; executed_amount_decimal: string | null; execution_provenance: PoaExecutionProvenance; unresolved_count: number; totals_complete: boolean; movements_known_empty?: boolean }
export interface PlanningLineFinancialSummary {
  view: "summary"; id: string; line_id: string; fiscal_year_id: string; currency: string | null; accounting_currency: "PEN";
  base_ref: string; financial_ref: string; observed_at: string; as_of: string; months: FinancialSummaryMonth[];
  totals_complete: boolean; approved_amendment_warnings: ApprovedAmendmentWarning[];
}
export interface PlanningLineMonthMovements {
  line_id: string; fiscal_year_id: string; currency: string | null; accounting_currency: "PEN"; base_ref: string; financial_ref: string; as_of: string; month: number;
  movements: MonthlyMovement[]; resolvedAmountDecimal: string; unresolvedCount: number; totalsComplete: boolean; truncated: boolean;
}
