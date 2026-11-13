"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Banknote, CheckCircle2, Clock3, LineChart as LineChartIcon, Wallet } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";

import {
  CHART_COLORS,
  ChartContainer,
  DashboardLegend,
  DashboardTooltip,
} from "@/components/ui/chart";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BudgetExecutionDashboardSkeleton } from "@/components/performance/route-skeletons";
import { useBudgetExecutionDashboard } from "@/hooks/use-dashboard";
import {
  chartNumberOrNull,
  formatMoneyStrict,
  formatMonthLabel,
  formatNumberStrict,
  formatPercentStrict,
  getBudgetDashboardAlertMessage,
  truncateChartLabel,
} from "@/lib/dashboard-formatters";
import { getTerritoryBusinessBadge, getTerritoryDisplayLabel } from "@/lib/dashboard-territory";
import { useBudgetBalanceStore } from "@/stores/budget-balance-store";
import type { BudgetDashboardAlert, BudgetDashboardBreakdownItem, BudgetDashboardExecution } from "@/types/dashboard";
import { moneyDecimalToNumber, sumMoneyDecimals } from "@/lib/money-decimal";

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedValue(value), delayMs);
    return () => window.clearTimeout(timeoutId);
  }, [value, delayMs]);

  return debouncedValue;
}

function RefreshingNotice() {
  return (
    <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      Actualizando datos del dashboard sin ocultar la información visible...
    </div>
  );
}

function hasAnyBudgetData(data: BudgetDashboardExecution): boolean {
  return (
    data.totals.totals_complete !== true ||
    data.totals.allocated !== 0 ||
    data.totals.committed !== 0 ||
    data.totals.executed !== 0 ||
    data.totals.available !== 0 ||
    data.totals.rendered !== null ||
    data.series.some((item) => item.planned !== 0 || item.executed !== 0 || item.rendered !== null) ||
    data.breakdowns.by_category.length > 0 ||
    data.breakdowns.by_program.length > 0 ||
    data.breakdowns.by_territory.length > 0
  );
}

function KpiCard({
  title,
  value,
  description,
  Icon,
}: {
  title: string;
  value: string;
  description: string;
  Icon: typeof Banknote;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent className="space-y-1">
        <div className="truncate text-xl font-bold tabular-nums xl:text-2xl" title={value}>{value}</div>
        <p className="text-xs text-muted-foreground">{description}</p>
      </CardContent>
    </Card>
  );
}

function BudgetKpis({ data }: { data: BudgetDashboardExecution }) {
  const complete = data.totals.totals_complete === true;
  const executed = moneyDecimalToNumber(data.totals.executed_decimal, data.totals.executed);
  const metrics = [
    { title: "Asignado", value: formatMoneyStrict(data.totals.allocated), description: "Aportes y presupuesto disponible", Icon: Banknote },
    { title: "Costo generado", value: formatMoneyStrict(Number(data.totals.generated_cost_decimal ?? data.totals.committed)), description: "Precio unitario por cantidad; no es programación mensual", Icon: Clock3 },
    { title: complete ? "Pagado" : "Gasto conocido (parcial)", value: complete || executed !== 0 ? formatMoneyStrict(executed) : "Por verificar", description: complete ? "Ejecución pagada" : "Importes pendientes de valoración", Icon: complete ? CheckCircle2 : AlertCircle },
    { title: "Rendido", value: formatMoneyStrict(data.totals.rendered), description: data.totals.rendered === null ? "Sin dato estructurado" : "Gasto rendido", Icon: LineChartIcon },
    { title: "Disponible", value: complete ? formatMoneyStrict(data.totals.available) : "Por verificar", description: "Asignado menos compromiso y ejecución", Icon: Wallet },
    { title: "% ejecución", value: complete ? formatPercentStrict(data.totals.execution_rate) : "—", description: !complete ? "Por verificar" : data.totals.execution_rate === null ? "No aplica sin asignado" : "Pagado / asignado", Icon: AlertCircle },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-6">
      {metrics.map((metric) => (
        <KpiCard key={metric.title} {...metric} />
      ))}
    </div>
  );
}

/** Series omit provenance when canonical reporting is off; then the explicit totals flag certifies the month. */
function isMonthComplete(item: BudgetDashboardExecution["series"][number], data: BudgetDashboardExecution): boolean {
  return item.execution_provenance ? item.execution_provenance.totals_complete === true : data.totals.totals_complete === true;
}

function MonthlyChart({ data }: { data: BudgetDashboardExecution }) {
  const chartData = data.series.map((item) => {
    const monthComplete = isMonthComplete(item, data);
    return {
      month: formatMonthLabel(item.month),
      "Programado mensual": Number(item.monthly_programmed_decimal ?? item.planned),
      Pagado: monthComplete ? moneyDecimalToNumber(item.executed_decimal, item.executed) : null,
      "Gasto conocido (parcial)": !monthComplete && moneyDecimalToNumber(item.executed_decimal, item.executed) !== 0 ? moneyDecimalToNumber(item.executed_decimal, item.executed) : null,
      Rendido: chartNumberOrNull(item.rendered),
    };
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Evolución mensual</CardTitle>
      </CardHeader>
      <CardContent>
        <ChartContainer empty={chartData.length === 0} height={340}>
          <LineChart data={chartData} margin={{ left: 12, right: 24, top: 12, bottom: 24 }}>
            <CartesianGrid stroke={CHART_COLORS.grid} strokeDasharray="3 3" />
            <XAxis dataKey="month" tick={{ fill: CHART_COLORS.text, fontSize: 12 }} interval={0} height={36} />
            <YAxis tick={{ fill: CHART_COLORS.text, fontSize: 12 }} tickFormatter={(value) => formatMoneyStrict(Number(value))} width={104} />
            <DashboardTooltip valueFormat="money" />
            <DashboardLegend />
            <Line type="monotone" dataKey="Programado mensual" stroke={CHART_COLORS.redSoft} strokeWidth={2} dot={false} connectNulls={false} />
            <Line type="monotone" dataKey="Pagado" stroke={CHART_COLORS.primary} strokeWidth={2} dot={false} connectNulls={false} />
            <Line type="monotone" dataKey="Gasto conocido (parcial)" stroke={CHART_COLORS.primary} strokeWidth={2} strokeDasharray="4 4" connectNulls={false} />
            <Line type="monotone" dataKey="Rendido" stroke={CHART_COLORS.green} strokeWidth={2} dot={false} connectNulls={false} />
          </LineChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

export function getTopBreakdownRows(rows: BudgetDashboardBreakdownItem[], limit = 6): BudgetDashboardBreakdownItem[] {
  // Sin valoración completa no existe un ranking financiero comparable.
  const sortedRows = rows.every((row) => row.totals_complete === true)
    ? [...rows].sort((first, second) => Number(second.executed_decimal ?? second.executed) - Number(first.executed_decimal ?? first.executed))
    : [...rows];
  const topRows = sortedRows.slice(0, limit);
  const remainingRows = sortedRows.slice(limit);

  if (remainingRows.length === 0) return topRows;

  const planned = remainingRows.reduce((total, row) => total + row.planned, 0);
  const committed = remainingRows.reduce((total, row) => total + row.committed, 0);
  const executed = remainingRows.reduce((total, row) => total + row.executed, 0);
  const monthlyProgrammedDecimal = sumMoneyDecimals(remainingRows.map((row) => row.monthly_programmed_decimal ?? String(row.planned)));
  const generatedCostDecimal = sumMoneyDecimals(remainingRows.map((row) => row.generated_cost_decimal ?? String(row.committed)));
  const executedDecimal = sumMoneyDecimals(remainingRows.map((row) => row.executed_decimal ?? String(row.executed)));
  const renderedValues = remainingRows.map((row) => row.rendered).filter((value): value is number => value !== null);
  const rendered = renderedValues.length === 0 ? null : renderedValues.reduce((total, value) => total + value, 0);
  const totalsComplete = remainingRows.every((row) => row.totals_complete === true);
  // Cada fila pertenece a una categoría disjunta de este mismo desglose.
  const unresolvedCount = remainingRows.every((row) => row.unresolved_count !== undefined)
    ? remainingRows.reduce((total, row) => total + row.unresolved_count!, 0)
    : undefined;

  return [
    ...topRows,
    {
      id: "__otros__",
      label: `Otros (${formatNumberStrict(remainingRows.length)})`,
      planned,
      monthly_programmed_decimal: monthlyProgrammedDecimal,
      committed,
      generated_cost_decimal: generatedCostDecimal,
      executed,
      executed_decimal: executedDecimal,
      rendered,
      totals_complete: totalsComplete,
      unresolved_count: unresolvedCount,
      execution_rate: !totalsComplete || planned === 0 ? null : executed / planned,
    },
  ];
}

function BreakdownBars({ title, rows }: { title: string; rows: BudgetDashboardBreakdownItem[] }) {
  const complete = rows.every((row) => row.totals_complete === true);
  const displayRows = getTopBreakdownRows(rows);
  const chartData = displayRows.map((row) => ({
    name: `${truncateChartLabel(getTerritoryDisplayLabel(row), 28)}${row.totals_complete === true ? "" : " · Por verificar"}`,
    fullName: getTerritoryDisplayLabel(row),
    "Programado mensual": moneyDecimalToNumber(row.monthly_programmed_decimal, row.planned),
    Ejecutado: row.totals_complete === true ? moneyDecimalToNumber(row.executed_decimal, row.executed) : null,
    "Gasto conocido (parcial)": row.totals_complete !== true && moneyDecimalToNumber(row.executed_decimal, row.executed) !== 0 ? moneyDecimalToNumber(row.executed_decimal, row.executed) : null,
  }));
  const chartHeight = Math.max(320, chartData.length * 52 + 96);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {rows.length > 6 && (
          <p className="text-sm text-muted-foreground">{complete ? "Se muestran los principales por ejecución; el resto se agrupa en Otros." : "Sin ranking por ejecución: hay importes por verificar. El resto se agrupa en Otros."}</p>
        )}
      </CardHeader>
      <CardContent>
        <ChartContainer empty={chartData.length === 0} emptyMessage="Sin datos para los filtros seleccionados" height={chartHeight}>
          <BarChart data={chartData} layout="vertical" margin={{ left: 12, right: 24, top: 12, bottom: 24 }}>
            <CartesianGrid stroke={CHART_COLORS.grid} strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" tick={{ fill: CHART_COLORS.text, fontSize: 12 }} tickFormatter={(value) => formatMoneyStrict(Number(value))} height={44} />
            <YAxis type="category" dataKey="name" tick={{ fill: CHART_COLORS.text, fontSize: 12 }} width={190} />
            <DashboardTooltip valueFormat="money" />
            <DashboardLegend />
            <Bar dataKey="Programado mensual" fill={CHART_COLORS.redSoft} radius={[0, 4, 4, 0]} />
            <Bar dataKey="Ejecutado" fill={CHART_COLORS.primary} radius={[0, 4, 4, 0]} />
            <Bar dataKey="Gasto conocido (parcial)" fill={CHART_COLORS.primary} fillOpacity={0.55} radius={[0, 4, 4, 0]} />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

function TerritoryTable({ rows }: { rows: BudgetDashboardBreakdownItem[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ejecución por territorio</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Sin datos para los filtros seleccionados
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3 font-medium">Región</th>
                  <th className="py-2 pr-3 font-medium">Provincia</th>
                  <th className="py-2 pr-3 font-medium">Distrito</th>
                  <th className="py-2 pr-3 text-right font-medium">Programado mensual</th>
                  <th className="py-2 pr-3 text-right font-medium">Ejecutado</th>
                  <th className="py-2 pr-3 text-right font-medium">Rendido</th>
                  <th className="py-2 text-right font-medium">% ejecución</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 10).map((row) => {
                  const displayLabel = getTerritoryDisplayLabel(row);
                  const badgeLabel = getTerritoryBusinessBadge(row);
                  return (
                    <tr key={row.id ?? row.label} className="border-b border-border/60 last:border-0">
                      <td className="max-w-56 py-2 pr-3 font-medium">
                        <div className="flex min-w-0 flex-col gap-1">
                          <span className="block truncate" title={row.territory_region ?? displayLabel}>{row.territory_region ?? displayLabel}</span>
                          <span className="flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted-foreground">
                            {badgeLabel && (
                              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                                {badgeLabel}
                              </span>
                            )}
                            {row.totals_complete !== true && (
                              <span className="rounded-full border border-border px-2 py-0.5">
                                Por verificar{row.unresolved_count === undefined ? "" : ` · ${formatNumberStrict(row.unresolved_count)} pendientes`}
                              </span>
                            )}
                            {row.territory_ubigeo_code && <span>UBIGEO {row.territory_ubigeo_code}</span>}
                            {row.territory_code && !row.territory_ubigeo_code && <span>{row.territory_code}</span>}
                          </span>
                        </div>
                      </td>
                      <td className="max-w-48 py-2 pr-3">{row.territory_province ?? "—"}</td>
                      <td className="max-w-48 py-2 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{row.territory_district ?? "—"}</span>
                          {row.territory_chain_mismatch && (
                            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium">
                              Desajuste aprobado
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatMoneyStrict(moneyDecimalToNumber(row.monthly_programmed_decimal, row.planned))}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{row.totals_complete === true
                        ? formatMoneyStrict(moneyDecimalToNumber(row.executed_decimal, row.executed))
                        : moneyDecimalToNumber(row.executed_decimal, row.executed) !== 0
                          ? <>{formatMoneyStrict(moneyDecimalToNumber(row.executed_decimal, row.executed))}<span className="block text-xs text-muted-foreground">Gasto conocido (parcial)</span></>
                          : "Por verificar"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatMoneyStrict(row.rendered)}</td>
                      <td className="py-2 text-right tabular-nums">{row.totals_complete === true ? formatPercentStrict(row.execution_rate) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function BudgetExecutionDashboard() {
  const fiscalYearId = useBudgetBalanceStore((state) => state.fiscalYearId);
  const filters = useBudgetBalanceStore((state) => state.filters);
  const dashboardFilters = fiscalYearId
    ? {
        fiscal_year_id: fiscalYearId,
        org_unit_id: filters.org_unit_id,
        territory_id: filters.territory_id,
        measure_authority:
          process.env.NEXT_PUBLIC_POA_SOURCE_MONTHS_ENABLED === "true"
            ? ("source" as const)
            : ("operational" as const),
      }
    : null;
  const debouncedFilters = useDebouncedValue(dashboardFilters, 250);
  const { data, isLoading, isRefreshing, error } = useBudgetExecutionDashboard(debouncedFilters);

  if (!fiscalYearId || (isLoading && !data)) {
    return <BudgetExecutionDashboardSkeleton />;
  }

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>Error al cargar el dashboard de ejecución: {error.message}</AlertDescription>
      </Alert>
    );
  }

  if (!data) {
    return (
      <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Sin datos para los filtros seleccionados
      </div>
    );
  }

  const hasData = hasAnyBudgetData(data);
  const incomplete = data.totals.totals_complete !== true ||
    [data.breakdowns.by_category, data.breakdowns.by_program, data.breakdowns.by_territory]
      .some((rows) => rows.some((row) => row.totals_complete !== true)) ||
    data.series.some((item) => item.execution_provenance !== undefined && item.execution_provenance.totals_complete !== true);
  const displayAlerts = data.alerts
    .filter((alert) => !incomplete || (alert.code !== "UNDER_EXECUTION" && alert.code !== "OVER_EXECUTION"))
    .filter((alert) => alert.severity !== "info")
    .map((alert) => ({ alert, message: getBudgetDashboardAlertMessage(alert) }))
    .filter((item): item is { alert: BudgetDashboardAlert; message: string } => item.message !== null);

  return (
    <div className="space-y-6">
      {isRefreshing && <RefreshingNotice />}
      {incomplete && (
        <Alert role="status">
          <AlertDescription>Hay importes pendientes de valoración; los totales financieros no están completos.</AlertDescription>
        </Alert>
      )}
      {!hasData && !incomplete && (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Sin datos para los filtros seleccionados
        </div>
      )}
      {displayAlerts.map(({ alert, message }) => (
        <Alert key={`${alert.code}-${message}`} variant={alert.severity === "critical" ? "destructive" : "default"}>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ))}
      {data.source_statistics && (
        <Alert>
          <AlertDescription>
            Cobertura de programación fuente:{" "}
            {data.source_statistics.coverage === null
              ? "Sin selección"
              : `${(Number(data.source_statistics.coverage) * 100).toFixed(2)}%`}
            {" · "}{data.source_statistics.blank_count} sin dato
            {" · "}{data.source_statistics.explicit_zero_count} ceros explícitos
          </AlertDescription>
        </Alert>
      )}
      <BudgetKpis data={data} />
      <MonthlyChart data={data} />
      <BreakdownBars title="Ejecución por categoría" rows={data.breakdowns.by_category} />
      <div className="grid gap-4 xl:grid-cols-2">
        <BreakdownBars title="Ejecución por programa" rows={data.breakdowns.by_program} />
        <TerritoryTable rows={data.breakdowns.by_territory} />
      </div>
    </div>
  );
}
