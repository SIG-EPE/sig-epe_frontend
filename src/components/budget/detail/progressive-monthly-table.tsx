"use client";
import { Fragment, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell, TableFooter } from "@/components/ui/table";
import { ExecutionProvenancePanel, formatExecutedDecimal, formatExecutionDate, getMovementConceptLabel, getMovementSourceLabel } from "./monthly-table";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { usePoaDetailResources } from "@/hooks/use-poa-detail-resources";

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"];
export function formatPlanDecimal(value: string | null, currency: string | null): string {
  if (value === null) return "Sin dato";
  if (currency === "PEN") return formatExecutedDecimal(value);
  return `${currency ?? "Moneda por verificar"} ${value}`;
}
export function ProgressiveMonthlyTable({ resources, onManual }: { resources: ReturnType<typeof usePoaDetailResources>; onManual?: (month: number) => void }) {
  const [open, setOpen] = useState(new Set<number>());
  const base = resources.base.data;
  if (!base) return null;
  const totalPlanned = base.monthlyDistribution.length === 12 && base.monthlyDistribution.every((m) => m.planned_amount_decimal !== null)
    ? base.monthlyDistribution.reduce((sum, m) => subtractDecimals(sum, negate(m.planned_amount_decimal!)), "0") : null;
  const totalExecuted = resources.summary.data?.totals_complete && resources.summary.data.months.every((m) => m.totals_complete && m.executed_amount_decimal !== null)
    ? resources.summary.data.months.reduce((sum, m) => subtractDecimals(sum, negate(m.executed_amount_decimal!)), "0") : null;
  return <div className="flex flex-col gap-3"><Table aria-label="Programación mensual y ejecución">
    <TableHeader><TableRow><TableHead className="w-8" /><TableHead>Mes</TableHead><TableHead className="text-right">Programado mensual</TableHead><TableHead className="text-right">Ejecutado</TableHead><TableHead className="text-right">Saldo</TableHead></TableRow></TableHeader>
    <TableBody>{MONTHS.map((name, i) => {
      const month = i + 1, expanded = open.has(month);
      const planned = base.monthlyDistribution.find((m) => m.month === month)?.planned_amount_decimal ?? null;
      const finance = resources.summary.data?.months.find((m) => m.month === month);
      const knownEmpty = !resources.summary.loading && !resources.summary.error && finance?.movements_known_empty === true && finance.totals_complete && finance.unresolved_count === 0;
      const executed = finance?.totals_complete ? finance.executed_amount_decimal : null;
      const movements = resources.months.get(month);
      const balance = base.currency === "PEN" && planned !== null && executed !== null && !resources.summary.error ? subtractDecimals(planned, executed) : null;
      function toggleExpand() {
        const next = new Set(open);
        if (expanded) next.delete(month); else next.add(month);
        setOpen(next);
        resources.toggleMonth(month, !expanded);
      }
      return <Fragment key={month}><TableRow className="cursor-pointer hover:bg-muted/50" onClick={toggleExpand}>
        <TableCell className="w-8 pr-0"><button type="button" aria-label={`${expanded ? "Cerrar" : "Abrir"} movimientos de ${name}`} title={`${expanded ? "Cerrar" : "Abrir"} movimientos de ${name}`} aria-expanded={expanded} className="cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => { event.stopPropagation(); toggleExpand(); }}>{expanded ? <ChevronDown aria-hidden="true" className="h-4 w-4 text-muted-foreground" /> : <ChevronRight aria-hidden="true" className="h-4 w-4 text-muted-foreground" />}</button></TableCell>
        <TableCell>{name}</TableCell>
        <TableCell className="text-right"><span className="font-mono">{formatPlanDecimal(planned, base.currency)}</span></TableCell>
        <TableCell className="text-right font-mono text-muted-foreground">{resources.summary.error ? "Por verificar" : !resources.summary.data ? <Skeleton aria-label="Cargando ejecución" className="ml-auto h-4 w-24 motion-reduce:animate-none" /> : executed === null ? "Valoración incompleta; no equivale a cero" : formatExecutedDecimal(executed)}</TableCell>
        <TableCell className={cn("text-right font-mono", balance !== null && isNegativeDecimal(balance) ? "text-destructive" : undefined)}>{base.currency !== "PEN" ? "No comparable en moneda de origen" : balance === null ? "Por verificar" : formatExecutedDecimal(balance)}</TableCell>
      </TableRow>{expanded && <TableRow className="bg-muted/20"><TableCell /><TableCell colSpan={4} className="py-3"><div className="flex flex-col gap-2 pl-2">
        {finance && <ExecutionProvenancePanel provenance={finance.execution_provenance} complete={finance.totals_complete} />}
        {!finance && !resources.summary.error && <Skeleton aria-label="Cargando ejecución reconciliada" className="h-28 w-full rounded-md motion-reduce:animate-none" />}
        <div className="space-y-2 text-sm text-muted-foreground">
        {knownEmpty ? <p className="text-xs italic">Sin movimientos registrados en este mes</p> : movements?.error ? <div role="alert" className="text-xs text-destructive">{movements.error}<Button size="sm" variant="outline" onClick={() => resources.retryMonth(month)}>Actualizar movimientos</Button></div> : !movements?.data ? <div role="status" className="space-y-2 text-xs"><p>{resources.summary.error ? "Actualiza el resumen para consultar movimientos." : "Cargando movimientos…"}</p>{!resources.summary.error && <Skeleton aria-label={`Cargando movimientos de ${name}`} className="h-20 w-full motion-reduce:animate-none" />}</div> : <>
          <p className="font-medium">Movimientos efectivos:</p>
          {(movements.data.truncated || !movements.data.totalsComplete || movements.data.unresolvedCount > 0) && <p role="status" aria-label={`Estado de movimientos de ${name}`} aria-live="polite" className="rounded-md border p-2 text-xs">{movements.data.truncated ? "Movimientos truncados. " : ""}Detalle incompleto; la lista no determina el total mensual.</p>}
          {movements.data.movements.length === 0 ? <p className="text-xs italic">Sin movimientos en este mes</p> : <div className="w-full overflow-x-auto"><table aria-label={`Movimientos de ${name}`} className="w-full min-w-[480px] text-left text-xs"><thead><tr className="border-b"><th scope="col" className="p-2">Fecha</th><th scope="col" className="p-2">Origen</th><th scope="col" className="p-2">Concepto / solicitud</th><th scope="col" className="p-2 text-right">Monto</th></tr></thead><tbody>{movements.data.movements.map((m) => <tr key={m.id} className="border-b align-top"><td className="p-2 whitespace-nowrap">{formatExecutionDate(m.eventAt)}</td><td className="p-2">{getMovementSourceLabel(m)}</td><td className="p-2 break-words">{m.requestId && m.requestCode && m.source === "REQUEST" && <Link className="font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Ver Solicitud ${m.requestCode}`} href={`${ROUTES.REQUESTS}/${m.requestId}` as Route}>Solicitud {m.requestCode}</Link>}<span className="block">{getMovementConceptLabel(m)}</span></td><td className="p-2 text-right font-mono whitespace-nowrap">{m.amountDecimal === null || m.amountDecimal === undefined ? "Monto sin resolver" : formatExecutedDecimal(m.amountDecimal)}</td></tr>)}</tbody></table></div>}
        </>}
        </div>
        {onManual && <Button size="sm" variant="outline" className="w-fit text-xs" disabled={!resources.financialReady} onClick={(event) => { event.stopPropagation(); onManual(month); }}><Plus className="mr-1 h-3 w-3" />Registrar ejecución manual</Button>}
      </div></TableCell></TableRow>}</Fragment>;
    })}</TableBody><TableFooter><TableRow className="font-semibold"><TableCell /><TableCell>Total</TableCell><TableCell className="text-right font-mono">{formatPlanDecimal(totalPlanned, base.currency)}</TableCell><TableCell className="text-right font-mono">{resources.summary.error ? "Por verificar" : !resources.summary.data ? <Skeleton aria-label="Cargando total ejecutado" className="ml-auto h-4 w-24 motion-reduce:animate-none" /> : totalExecuted === null ? "Valoración incompleta" : formatExecutedDecimal(totalExecuted)}</TableCell><TableCell className={cn("text-right font-mono", !resources.summary.error && base.currency === "PEN" && totalPlanned !== null && totalExecuted !== null && isNegativeDecimal(subtractDecimals(totalPlanned, totalExecuted)) ? "text-destructive" : undefined)}>{base.currency !== "PEN" ? "No comparable en moneda de origen" : resources.summary.error || totalPlanned === null || totalExecuted === null ? "Por verificar" : formatExecutedDecimal(subtractDecimals(totalPlanned, totalExecuted))}</TableCell></TableRow></TableFooter>
  </Table></div>;
}
function isNegativeDecimal(value: string): boolean { return value.startsWith("-") && /[1-9]/.test(value); }
function negate(value: string) { return value.startsWith("-") ? value.slice(1) : `-${value}`; }
function subtractDecimals(a: string, b: string): string {
  const scale = Math.max(2, a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const scaled = (v: string) => { const [integer, fraction = ""] = v.replace("-", "").split("."); return BigInt(`${integer}${fraction.padEnd(scale, "0")}`) * BigInt(v.startsWith("-") ? -1 : 1); };
  const value = scaled(a) - scaled(b); const digits = (value < BigInt(0) ? -value : value).toString().padStart(scale + 1, "0");
  return `${value < BigInt(0) ? "-" : ""}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}
