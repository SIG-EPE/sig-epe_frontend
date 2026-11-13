import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OrgUnitExecutionDashboard } from "../org-unit-execution-dashboard";
import { useOrgUnitExecutionDashboard, useOrgUnitExecutionDashboardOptions } from "@/hooks/use-dashboard";
import type { OrgUnitExecutionDashboard as Dashboard } from "@/types/dashboard";

vi.mock("@/hooks/use-dashboard", () => ({ useOrgUnitExecutionDashboard: vi.fn(), useOrgUnitExecutionDashboardOptions: vi.fn() }));
vi.mock("recharts", () => ({
  Bar: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null,
  BarChart: ({ data }: { data: unknown }) => <pre data-testid="chart-data">{JSON.stringify(data)}</pre>,
}));
vi.mock("@/components/ui/chart", () => ({
  CHART_COLORS: {}, ChartContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DashboardTooltip: () => null, DashboardLegend: () => null,
}));

// JSON sintético con el contrato público del servicio UO (sin datos personales).
// Mismos casos de valoración de las pruebas backend: 90 completo, 0/820 con 2 pendientes.
function response(executed = 90, complete: boolean | null = true): Dashboard {
  const flags = complete === null ? {} : { totals_complete: complete, unresolved_count: complete ? 0 : 2 };
  return JSON.parse(JSON.stringify({
    fiscal_year_id: "11111111-1111-4111-8111-111111111111", generated_at: "2026-01-01T00:00:00Z", execution_semantics: "poa_spent_v1",
    applied_filters: { fiscal_year_id: "11111111-1111-4111-8111-111111111111", month_from: 1, month_to: 1, selected_month: 1, level: "area", parent_id: null },
    totals: { programmed: 80, monthly_programmed_decimal: "80", generated_cost_decimal: "100", executed, executed_decimal: String(executed), variance: 80 - executed, execution_rate: complete ? 1.125 : null, currency: "PEN", accounting_currency: "PEN", ...flags },
    kpis: { annual_programmed: 100, period_programmed: 80, period_executed: executed, period_variance: 80 - executed, not_executed: 0, excedente: Math.max(executed - 80, 0), remaining_programmed: 20, execution_rate: complete ? 1.125 : null, currency: "PEN", ...flags },
    rows: [{ id: "22222222-2222-4222-8222-222222222222", code: "UO", name: "Unidad sintética", level: "area", parent_id: null, has_children: true, programmed: 80, monthly_programmed_decimal: "80", executed, executed_decimal: String(executed), variance: 80 - executed, execution_rate: complete ? 1.125 : null, currency: "PEN", accounting_currency: "PEN", ...flags }],
    monthly: [{ month: 1, programmed: 80, monthly_programmed_decimal: "80", executed, executed_decimal: String(executed), accounting_currency: "PEN", ...flags, execution_provenance: { imported: String(executed), manual: "0", system_rendition: "0", system_paid_allocation: "0", system_paid_legacy: "0", total: String(executed), system_lineages: [], ...flags } }],
    warnings: [{ code: "SOURCE_WARNING", message: "Aviso existente de programación" }],
  })) as Dashboard;
}

function show(data: Dashboard, error: Error | null = null) {
  vi.mocked(useOrgUnitExecutionDashboard).mockReturnValue({ data, isLoading: false, isInitialLoading: false, isRefreshing: false, error, refetch: vi.fn() });
  vi.mocked(useOrgUnitExecutionDashboardOptions).mockReturnValue({ data: null, isLoading: false, isInitialLoading: false, isRefreshing: false, error: null, refetch: vi.fn() });
  render(<OrgUnitExecutionDashboard />);
}

function card(title: string) {
  return within(screen.getByText(title, { selector: "div" }).closest(".bg-card")! as HTMLElement);
}
function detail() { return within(screen.getAllByRole("row")[1]); }
function charts() { return screen.getAllByTestId("chart-data").map((chart) => JSON.parse(chart.textContent!)); }

describe("OrgUnitExecutionDashboard completeness", () => {
  beforeEach(() => vi.clearAllMocks());

  it("preserves complete 90, negative difference and valid excess with existing rate formatting", () => {
    show(response());
    expect(detail().getByText("S/ 90.00")).toBeInTheDocument();
    expect(detail().getByText("-S/ 10.00")).toBeInTheDocument();
    expect(detail().getByText("Excedente S/ 10.00")).toBeInTheDocument();
    expect(card("% ejecutado").getByText("112.5%")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(charts()[1][0].Excedente).toBe(10);
  });

  it("qualifies unknown zero with unresolved2 instead of certifying execution, balance or rate", () => {
    show(response(0, false));
    expect(card("Gasto conocido (parcial)").getByText("Por verificar")).toBeInTheDocument();
    expect(card("No ejecutado").getByText("Por verificar")).toBeInTheDocument();
    expect(card("Excedente").getByText("Por verificar")).toBeInTheDocument();
    expect(card("% ejecutado").getByText("—")).toBeInTheDocument();
    expect(detail().getByText("Por verificar · 2 pendientes")).toBeInTheDocument();
    expect(detail().getAllByText("Por verificar")).toHaveLength(3);
    expect(detail().queryByText("S/ 0.00")).not.toBeInTheDocument();
    expect(charts()[0][0]).toMatchObject({ Ejecutado: null, "Gasto conocido (parcial)": null, Programado: 80 });
    expect(charts()[1][0]).toMatchObject({ "No ejecutado": null, Excedente: null });
    expect(card("Presupuesto anual").getByText("S/ 100.00")).toBeInTheDocument();
    expect(screen.getByText("Aviso existente de programación")).toBeInTheDocument();
  });

  it("labels known 820 as partial in KPI, detail and chart", () => {
    show(response(820, false));
    expect(card("Gasto conocido (parcial)").getByText("S/ 820.00")).toBeInTheDocument();
    expect(detail().getByText(/Gasto conocido \(parcial\)/)).toHaveTextContent("S/ 820.00");
    expect(detail().queryByText("-S/ 740.00")).not.toBeInTheDocument();
    expect(charts()[0][0]).toMatchObject({ Ejecutado: null, "Gasto conocido (parcial)": 820 });
  });

  it("treats missing metadata as unverified without inventing unresolved counts", () => {
    show(response(0, null));
    expect(card("Gasto conocido (parcial)").getByText("Por verificar")).toBeInTheDocument();
    expect(detail().getAllByText("Por verificar")).toHaveLength(4);
    expect(screen.queryByText(/2 pendientes/)).not.toBeInTheDocument();
    expect(charts()[1][0].Excedente).toBeNull();
  });

  it("retains explicitly verified zero", () => {
    const data = response(0);
    data.kpis!.execution_rate = 0;
    data.rows[0].execution_rate = 0;
    show(data);
    expect(detail().getByText("S/ 0.00")).toBeInTheDocument();
    expect(card("% ejecutado").getByText("0%")).toBeInTheDocument();
  });

  it("keeps a complete row local while global totals remain incomplete", () => {
    const data = response(0, false);
    data.rows = response().rows;
    show(data);
    expect(card("No ejecutado").getByText("Por verificar")).toBeInTheDocument();
    expect(detail().getByText("S/ 90.00")).toBeInTheDocument();
    expect(detail().getByText("-S/ 10.00")).toBeInTheDocument();
  });

  it("does not inherit complete globals for a row with missing flags", () => {
    const data = response();
    data.rows = response(0, null).rows;
    show(data);
    expect(detail().getAllByText("Por verificar")).toHaveLength(4);
    expect(card("% ejecutado").getByText("112.5%")).toBeInTheDocument();
  });

  it("retains month-local incomplete metadata and warns without invalidating complete rows", () => {
    const data = response();
    data.monthly = response(0, false).monthly;
    show(data);
    expect(screen.getByRole("status")).toHaveTextContent("Por verificar");
    expect(detail().getByText("S/ 90.00")).toBeInTheDocument();
  });

  it("does not certify legacy cached finance alongside a friendly service error", () => {
    show(response(0, null), new Error("Análisis temporalmente no disponible"));
    expect(screen.getByText("Análisis temporalmente no disponible")).toBeInTheDocument();
    expect(card("No ejecutado").getByText("Por verificar")).toBeInTheDocument();
  });
});
