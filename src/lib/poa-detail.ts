import { api } from "./api-client";
import type { BasePlanningLine, PlanningLineFinancialSummary, PlanningLineMonthMovements } from "@/types/poa-detail";

export const poaDetailApi = {
  base(id: string, source: boolean, signal: AbortSignal) {
    const query = new URLSearchParams({ view: "detail" });
    if (source) query.set("measure_authority", "source");
    return api.get<BasePlanningLine>(`/budget/planning-lines/${encodeURIComponent(id)}?${query}`, { signal });
  },
  summary(base: BasePlanningLine, source: boolean, signal: AbortSignal) {
    const query = new URLSearchParams({ view: "summary", base_ref: base.base_ref });
    if (source) query.set("measure_authority", "source");
    return api.get<PlanningLineFinancialSummary>(`/budget/planning-lines/${encodeURIComponent(base.id)}/monthly?${query}`, { signal });
  },
  month(base: BasePlanningLine, summary: PlanningLineFinancialSummary, month: number, source: boolean, signal: AbortSignal) {
    const query = new URLSearchParams({ base_ref: base.base_ref, financial_ref: summary.financial_ref });
    if (source) query.set("measure_authority", "source");
    return api.get<PlanningLineMonthMovements>(`/budget/planning-lines/${encodeURIComponent(base.id)}/monthly/${month}/movements?${query}`, { signal });
  },
};
export function matchesBase(base: BasePlanningLine, resource: PlanningLineFinancialSummary | PlanningLineMonthMovements) {
  return resource.line_id === base.id && resource.fiscal_year_id === base.fiscal_year_id && resource.currency === base.currency && resource.base_ref === base.base_ref && resource.accounting_currency === "PEN";
}
