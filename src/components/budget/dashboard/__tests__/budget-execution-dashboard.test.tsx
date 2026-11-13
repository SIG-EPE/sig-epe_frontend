import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BudgetExecutionDashboard, getTopBreakdownRows } from "../budget-execution-dashboard";
import { useBudgetExecutionDashboard } from "@/hooks/use-dashboard";
import type { BudgetDashboardBreakdownItem, BudgetDashboardExecution } from "@/types/dashboard";

vi.mock("@/hooks/use-dashboard", () => ({ useBudgetExecutionDashboard: vi.fn() }));
vi.mock("@/stores/budget-balance-store", () => ({
  useBudgetBalanceStore: (selector: (state: { fiscalYearId: string; filters: object }) => unknown) => selector({ fiscalYearId: "fy-test", filters: {} }),
}));
vi.mock("recharts", () => ({
  Bar: () => null,
  Line: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  BarChart: ({ data }: { data: unknown }) => <pre data-testid="bar-data">{JSON.stringify(data)}</pre>,
  LineChart: ({ data }: { data: unknown }) => <pre data-testid="line-data">{JSON.stringify(data)}</pre>,
}));
vi.mock("@/components/ui/chart", () => ({
  CHART_COLORS: {},
  ChartContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DashboardTooltip: () => null,
  DashboardLegend: () => null,
}));

// Datos sintéticos explícitamente valorados; la ausencia se prueba por separado.
function row(overrides: Partial<BudgetDashboardBreakdownItem> = {}): BudgetDashboardBreakdownItem {
  return { id: "row-test", label: "Territorio de prueba", planned: 1000, committed: 0, executed: 820, rendered: null, execution_rate: 0.82, totals_complete: true, unresolved_count: 0, ...overrides };
}

function response(): BudgetDashboardExecution {
  return {
    fiscal_year_id: "fy-test", generated_at: "2026-01-01T00:00:00Z",
    totals: { allocated: 1000, committed: 0, executed: 820, available: 180, rendered: null, execution_rate: 0.82, totals_complete: true, unresolved_count: 0 },
    series: [{ month: 1, planned: 1000, executed: 820, rendered: null, execution_provenance: { imported: "820", manual: "0", system_rendition: "0", system_paid_allocation: "0", system_paid_legacy: "0", total: "820", system_lineages: [], totals_complete: true, unresolved_count: 0 } }],
    breakdowns: { by_category: [row()], by_program: [row()], by_territory: [row()] },
    alerts: [{ code: "UNDER_EXECUTION", severity: "warning", value: 0 }],
  };
}

function show(data: BudgetDashboardExecution) {
  vi.mocked(useBudgetExecutionDashboard).mockReturnValue({ data, isLoading: false, isInitialLoading: false, isRefreshing: false, error: null, refetch: vi.fn() });
  return render(<BudgetExecutionDashboard />);
}

function card(title: string) {
  return within(screen.getByText(title, { selector: "div" }).closest(".bg-card")! as HTMLElement);
}

describe("BudgetExecutionDashboard financial completeness", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not certify an unknown zero, availability or rate from numeric compatibility fields", () => {
    const data = response();
    data.totals = { ...data.totals, totals_complete: false, unresolved_count: 2, executed: 0, available: 60, execution_rate: 0 };
    data.breakdowns.by_territory = [row({ totals_complete: false, unresolved_count: 2, executed: 0, execution_rate: 0 })];
    data.breakdowns.by_category = [row({ totals_complete: false, unresolved_count: 2, executed: 0, execution_rate: 0 })];
    data.alerts.push({ code: "OVER_EXECUTION", severity: "critical", value: 2 });
    show(data);
    expect(card("Gasto conocido (parcial)").getByText("Por verificar")).toBeInTheDocument();
    expect(card("Disponible").getByText("Por verificar")).toBeInTheDocument();
    expect(card("% ejecución").getByText("—")).toBeInTheDocument();
    expect(card("Asignado").getByText("S/ 1,000.00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("los totales financieros no están completos");
    expect(screen.getByText("Por verificar · 2 pendientes")).toBeInTheDocument();
    expect(screen.queryByText(/Subejecución/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sobreejecución/)).not.toBeInTheDocument();
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("bar-data")[0]).toHaveTextContent('"Ejecutado":null,"Gasto conocido (parcial)":null');
  });

  it("shows nonzero known subtotals explicitly as partial in cards, rows and charts", () => {
    const data = response();
    data.totals = { ...data.totals, totals_complete: false, unresolved_count: 2 };
    data.breakdowns.by_territory = [row({ totals_complete: false, unresolved_count: 2 })];
    data.breakdowns.by_category = [row({ totals_complete: false, unresolved_count: 2 })];
    data.series[0].execution_provenance!.totals_complete = false;
    show(data);
    expect(screen.getAllByText("Gasto conocido (parcial)")).toHaveLength(2);
    expect(screen.getAllByText("S/ 820.00")).toHaveLength(2);
    expect(screen.getByTestId("line-data")).toHaveTextContent('"Pagado":null,"Gasto conocido (parcial)":820');
    expect(screen.getAllByTestId("bar-data")[0]).toHaveTextContent('"Ejecutado":null,"Gasto conocido (parcial)":820');
  });

  it("requires explicit verification from legacy responses with missing flags", () => {
    const data = response();
    delete data.totals.totals_complete;
    delete data.totals.unresolved_count;
    data.breakdowns.by_territory = [row({ totals_complete: undefined, unresolved_count: undefined, executed: 0 })];
    show(data);
    expect(card("Disponible").getByText("Por verificar")).toBeInTheDocument();
    expect(screen.getAllByText("Por verificar").length).toBeGreaterThan(1);
    expect(screen.queryByText(/Subejecución/)).not.toBeInTheDocument();
  });

  it("preserves qualified amounts, rates and alerts when explicitly complete", () => {
    show(response());
    expect(card("Pagado").getByText("S/ 820.00")).toBeInTheDocument();
    expect(card("Disponible").getByText("S/ 180.00")).toBeInTheDocument();
    expect(card("% ejecución").getByText("82%")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText(/Subejecución/)).toBeInTheDocument();
  });

  it("keeps verified zero distinct from an unvalued zero", () => {
    const data = response();
    data.totals = { ...data.totals, executed: 0, execution_rate: 0 };
    show(data);
    expect(card("Pagado").getByText("S/ 0.00")).toBeInTheDocument();
    expect(card("% ejecución").getByText("0%")).toBeInTheDocument();
  });

  it("does not plot an unknown monthly zero when the totals are incomplete", () => {
    const data = response();
    data.totals = { ...data.totals, totals_complete: false, unresolved_count: 1 };
    data.series[0] = { month: 1, planned: 1000, executed: 0, rendered: null };
    show(data);
    expect(screen.getByTestId("line-data")).toHaveTextContent('"Pagado":null,"Gasto conocido (parcial)":null');
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("treats series without provenance as covered by complete totals and keeps the empty state", () => {
    // Series omit execution_provenance when canonical reporting is off; the totals still certify them.
    show({
      fiscal_year_id: "fy-test", generated_at: "2026-01-01T00:00:00Z",
      totals: { allocated: 0, committed: 0, executed: 0, available: 0, rendered: null, execution_rate: null, totals_complete: true, unresolved_count: 0 },
      series: [{ month: 1, planned: 0, executed: 0, rendered: null }, { month: 2, planned: 0, executed: 0, rendered: null }],
      breakdowns: { by_category: [], by_program: [], by_territory: [] },
      alerts: [],
    });
    // The dashboard-level empty state (a direct child of the root), not only the empty breakdown cards.
    expect(screen.getAllByText("Sin datos para los filtros seleccionados").some(element => element.parentElement?.classList.contains("space-y-6"))).toBe(true);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByTestId("line-data")).toHaveTextContent('"Pagado":0,"Gasto conocido (parcial)":null');
    expect(screen.getByTestId("line-data")).not.toHaveTextContent('"Pagado":null');
  });

  it("propagates false or missing completeness and sums disjoint unresolved counts into Otros without ranking", () => {
    const rows = Array.from({ length: 8 }, (_, index) => row({ id: String(index), executed: index }));
    rows[6] = row({ id: "6", executed: 820, totals_complete: false, unresolved_count: 2 });
    rows[7] = row({ id: "7", executed: 0, unresolved_count: 3 });
    const grouped = getTopBreakdownRows(rows);
    expect(grouped[0].id).toBe("0");
    expect(grouped[6]).toMatchObject({ id: "__otros__", executed: 820, totals_complete: false, unresolved_count: 5, execution_rate: null });
    rows[6].totals_complete = undefined;
    rows[6].unresolved_count = undefined;
    expect(getTopBreakdownRows(rows)[6]).toMatchObject({ totals_complete: false, unresolved_count: undefined, execution_rate: null });
  });

  it("keeps qualified Otros ranking and rate for complete inputs", () => {
    const grouped = getTopBreakdownRows([row({ id: "a", executed: 10 }), row({ id: "b", executed: 20 }), row({ id: "c", executed: 30 })], 1);
    expect(grouped[0].id).toBe("c");
    expect(grouped[1]).toMatchObject({ totals_complete: true, unresolved_count: 0, executed: 30, execution_rate: 0.015 });
  });
});
