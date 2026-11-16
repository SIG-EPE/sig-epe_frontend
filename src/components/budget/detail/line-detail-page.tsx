"use client";

import { useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/budget/planning/status-badge";
import { MonthlyTable } from "./monthly-table";
import { ManualExecutionModal } from "./manual-execution-modal";
import { DraftCostModal } from "./draft-cost-modal";
import { PlanningHierarchyEditor } from "./planning-hierarchy-editor";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApprovedAmendmentModal, ApprovedAmendmentWarnings } from "./approved-amendment-modal";
import type { ApprovedAmendmentWarning } from "@/hooks/use-approved-amendment";
import { SourceMonthGrid } from "./source-month-grid";
import { FundingSourceDistribution } from "./funding-source-distribution";
import { StatusTimeline } from "./status-timeline";
import { PlanningLineTerritoryCard } from "./planning-line-territory-card";
import { LineActions } from "./line-actions";
import { usePoaDetailResources } from "@/hooks/use-poa-detail-resources";
import { ProgressiveMonthlyTable, formatPlanDecimal } from "./progressive-monthly-table";
import { FreshPlanningLine } from "./fresh-planning-line";
import { formatBusinessDateTime } from "@/lib/business-timezone";
import { PLANNING_TYPE_LABELS, PLANNING_TYPES, type PlanningType } from "@/lib/planning-types";
import { useAuthStore } from "@/stores/auth-store";
import type { PlanningLine } from "@/types/budget";
import type { BaseFunding, BasePlanningLine } from "@/types/poa-detail";
import {
  getPoaTerritorySelectionFeatures,
} from "@/config/poa-territory-selection";
import { isUnclassifiedLabel } from "@/lib/poa-territory-selection";
import { ROLE_CAPABILITY, hasRoleCapability } from "@/lib/role-capabilities";
import { ROLE_CODE } from "@/lib/constants";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";

function isPlanningType(value: string | null | undefined): value is PlanningType {
  return PLANNING_TYPES.includes(value as PlanningType);
}

function getPlanningTypeLabel(value: string | null | undefined): string {
  if (!value) return "-";
  return isPlanningType(value) ? PLANNING_TYPE_LABELS[value] : value;
}

function formatCodeName(item: { code?: string | null; name?: string | null } | null | undefined): string {
  const code = item?.code?.trim();
  const name = item?.name?.trim();
  if (code && name) return `${code} · ${name}`;
  return name ?? code ?? "-";
}

function formatOptionalDate(value: string | null | undefined): string {
  return value ? formatBusinessDateTime(value) : "-";
}

function getFundingSourceLabel(source: BaseFunding, currency: string | null): string {
  const name = formatCodeName(source.fundingSource);
  const amount = source.allocated_amount == null ? null : formatPlanDecimal(source.allocated_amount, currency);
  const percentage = source.percentage == null ? null : `${Number(source.percentage).toFixed(2)}%`;
  return [name, amount, percentage].filter(Boolean).join(" · ");
}

function DetailItem({ label, value }: { label: string; value: string | number | null | undefined }) {
  const displayValue = value === null || value === undefined || value === "" ? "-" : value;

  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium text-foreground">{displayValue}</p>
    </div>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{title}</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

function getLineFundingSources(line: BasePlanningLine): BaseFunding[] {
  return line.fundingSources;
}

function CompactFinancialWarnings({ warnings }: { warnings: ApprovedAmendmentWarning[] }) {
  if (!warnings.length) return null;
  const groups = new Map<string, ApprovedAmendmentWarning[]>();
  const other: ApprovedAmendmentWarning[] = [];
  for (const warning of warnings) {
    const isUnknown = warning.code === "UNKNOWN_VALUATION";
    const isCeiling = warning.scope === "UNIT_YEAR" &&
      (warning.code === "CEILING_EXCEEDED" || warning.code === "HISTORICAL_OVERRUN");
    if (!isUnknown && !isCeiling) {
      other.push(warning);
      continue;
    }
    // Solo esta línea/UO: no mezclar años, estados ni causas del techo con meses.
    const scope = isUnknown && (warning.scope === "MONTH" || warning.scope === "TOTAL")
      ? "LINE_VALUATION" : warning.scope;
    const key = `${isUnknown ? "UNKNOWN" : "CEILING"}-${scope}-${warning.fiscalYear ?? "unspecified"}-${warning.status}`;
    const group = groups.get(key) ?? [];
    group.push(warning);
    groups.set(key, group);
  }
  return (
    <Alert role="region" aria-label="Avisos financieros (informativos)">
      <AlertDescription>
        <strong>Avisos financieros (informativos)</strong>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {Array.from(groups, ([key, group]) => {
            const warning = group[0];
            const year = warning.fiscalYear === undefined ? "" : ` para ${warning.fiscalYear}`;
            const hasMonths = group.some((item) => item.scope === "MONTH");
            const hasTotal = group.some((item) => item.scope === "TOTAL");
            const valuationScope = [hasMonths ? "programación mensual" : "", hasTotal ? "total" : ""].filter(Boolean).join(" y ");
            return (
              <li key={key}>
                {warning.code === "UNKNOWN_VALUATION" ? (
                  <><strong>Valoración incompleta</strong>: {warning.scope === "UNIT_YEAR"
                    ? `Faltan datos para comprobar el techo anual de la unidad${year}.`
                    : `Hay datos pendientes de valoración en PEN${year}${valuationScope ? ` (${valuationScope})` : ""}.`} No equivale a un importe cero.</>
                ) : (
                  <><strong>Techo UO excedido</strong>: Techo presupuestario de la unidad superado{year}.</>
                )}
              </li>
            );
          })}
          {other.length > 0 && <li>Hay otras advertencias financieras</li>}
        </ul>
        <details className="mt-3">
          <summary className="cursor-pointer rounded-sm text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Ver detalle</summary>
          <div className="mt-2">
            <ApprovedAmendmentWarnings warnings={warnings} />
            <p className="mt-2 break-words text-xs">Códigos del servidor: {Array.from(new Set(warnings.map((warning) => warning.code))).join(", ")}</p>
          </div>
        </details>
      </AlertDescription>
    </Alert>
  );
}

export function LineDetailPage() {
  const params = useParams();
  const user = useAuthStore((s) => s.user);
  const authenticated = useAuthStore((s) => Boolean(s.accessToken));
  // El namespace ya cambia con un login, un logout u otro usuario o rol; una
  // renovación del token no debe remontar el detalle ni cerrar sus paneles.
  return <LineDetailSession key={`${getQueryCacheAuthNamespace()}:${params.id}:${user?.id}:${user?.role?.code}:${authenticated}`} id={params.id as string} />;
}

function LineDetailSession({ id }: { id: string }) {
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualMonth, setManualMonth] = useState<number | null>(null);
  const [executionRefresh, setExecutionRefresh] = useState(0);
  const [amendmentOpen, setAmendmentOpen] = useState(false);
  const router = useRouter();

  const sourceMonthsEnabled =
    process.env.NEXT_PUBLIC_POA_SOURCE_MONTHS_ENABLED === "true";
  const resources = usePoaDetailResources(id, sourceMonthsEnabled);
  const { data: line, error } = resources.base;
  const refetch = resources.refetch;
  const applyApprovedLine = (_full: PlanningLine) => { void refetch(); };
  const [editor, setEditor] = useState<string | null>(null);
  const [editorDenied, setEditorDenied] = useState(false);
  const { user } = useAuthStore();
  const isGiof = hasRoleCapability(user?.role?.code, ROLE_CAPABILITY.BUDGET_ADMIN);
  const canRecordExecution =
    user?.role?.code === ROLE_CODE.GIOF_MANAGER && line?.status === "APPROVED";
  const canAmendApproved = canRecordExecution;
  const canEditDraftCost = line?.status === "DRAFT" && (
    user?.role?.code === ROLE_CODE.GIOF_GESTOR ||
    user?.role?.code === ROLE_CODE.GIOF_MANAGER ||
    user?.role?.code === ROLE_CODE.ADMIN_SISTEMA ||
    (user?.role?.code === ROLE_CODE.SOLICITANTE_EPE && line.created_by === user.id)
  );

  function openManualExecution(month: number | null) {
    setManualMonth(month);
    setManualModalOpen(true);
  }

  if (!resources.denied && !editorDenied && !error && !line) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-12 w-2/3" />
        <div className="grid grid-cols-2 gap-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-48" />
      </div>
    );
  }

  if (resources.denied || editorDenied || error || !line) {
    return (
      <div className="flex flex-col items-center gap-4 py-12">
        <p className="text-muted-foreground">
          {resources.denied || editorDenied ? "No tienes acceso a esta línea POA." : error ?? "Linea no encontrada"}
        </p>
        <Button variant="outline" onClick={() => router.back()}>
          Volver
        </Button>
      </div>
    );
  }

  const territoryFeatures = getPoaTerritorySelectionFeatures();
  // Solo el resumen vigente confirma los avisos: ausencia no significa resolución.
  const amendmentWarnings = resources.summary.data?.approved_amendment_warnings;
  const legacyTerritoryLabel = formatCodeName(line.territory);
  const categoryLabel = formatCodeName(line.budgetCategory);
  const isUnclassified = territoryFeatures.readEnabled && (
    isUnclassifiedLabel(categoryLabel)
      || getLineFundingSources(line).some((source) => isUnclassifiedLabel(formatCodeName(source.fundingSource)))
  );

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Header */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted-foreground">
              {line.line_code ?? "Código POA pendiente"}
              {line.fiscalYear?.year ? ` · POA ${line.fiscalYear.year}` : ""}
            </p>
            <h1 className="text-2xl font-semibold">
              {line.resource_description}
            </h1>
            <div className="flex items-center gap-2">
              <StatusBadge status={line.status} />
            </div>
          </div>
          <LineActions
            line={line}
            roleCode={user?.role?.code}
            actorId={user?.id}
            disabled={!resources.financialReady}
            onRefetch={refetch}
            onApproved={applyApprovedLine}
          />
        </div>
        {canAmendApproved && <Button type="button" disabled={!resources.financialReady} className="w-full sm:w-auto sm:self-start" variant="outline" onClick={() => setAmendmentOpen(true)}>Editar presupuesto aprobado</Button>}
        {amendmentWarnings ? <CompactFinancialWarnings warnings={amendmentWarnings} /> : resources.summary.error ? <Alert><AlertDescription>{resources.summary.error}<Button variant="outline" onClick={() => resources.retrySummary()}>Reintentar resumen</Button></AlertDescription></Alert> : <p role="status">Revisando avisos financieros…</p>}
        {canRecordExecution && (
          <div className="flex flex-col items-start gap-2">
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={() => openManualExecution(null)}
              disabled={!resources.financialReady}
            >
              Registrar ejecución directa del POA
            </Button>
            <p className="text-sm text-muted-foreground">
              Ejecución presupuestal sin solicitud; no genera pago bancario ni
              constancia
            </p>
          </div>
        )}
      </div>

      <DetailSection title="Pertenencia POA">
        <DetailItem label="Código de línea" value={line.line_code} />
        <DetailItem label="Año fiscal" value={line.fiscalYear?.year} />
        <DetailItem label="Unidad orgánica" value={formatCodeName(line.organizationalUnit)} />
        <DetailItem label="Tipo de planificación" value={getPlanningTypeLabel(line.planning_type)} />
        <DetailItem label="Programa / proyecto / gestión" value={formatCodeName(line.program)} />
        <DetailItem label="Componente estratégico" value={line.poaHierarchy?.component?.name} />
        <DetailItem label="Acción operativa" value={line.poaHierarchy?.action?.name} />
      </DetailSection>
      {canEditDraftCost && <Button type="button" variant="outline" className="w-full sm:w-auto sm:self-start" onClick={() => setEditor("hierarchy")}>Editar jerarquía</Button>}

      <DetailSection title="Clasificación y alcance">
        <DetailItem label="Recurso" value={line.resource_description} />
        <DetailItem label="Categoría / tipo de recurso" value={categoryLabel} />
        {!line.territory_selection && (
          <DetailItem label="Territorio" value={legacyTerritoryLabel} />
        )}
        <DetailItem label="Importancia" value={line.importance} />
        <DetailItem label="Frecuencia" value={line.frequency} />
        <DetailItem label="Estado actual" value={line.status} />
      </DetailSection>

      {line.territory_selection && <section><h2 className="text-lg font-medium">Territorio</h2>{line.territory_selection.axes.map((axis) => <DetailItem key={axis.axis} label={axis.axis} value={axis.territory?.name ?? axis.aggregate_option?.name ?? "Por verificar"} />)}{territoryFeatures.writeEnabled && canEditDraftCost && <Button variant="outline" onClick={() => setEditor("territory")}>Editar territorio</Button>}</section>}

      {isUnclassified && (
        <Alert>
          <AlertDescription>
            <strong>POR CLASIFICAR:</strong> esta línea conserva una clasificación temporal. Revisa la categoría y las fuentes de financiamiento antes de enviarla.
          </AlertDescription>
        </Alert>
      )}

      {/* 3. Cost */}
      <div className="flex flex-col gap-2 rounded-lg border bg-card p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-medium">Costo</h2>
          {canEditDraftCost && <Button type="button" variant="outline" size="sm" onClick={() => setEditor("cost")}>Editar costo</Button>}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-muted-foreground">
            {formatPlanDecimal(line.unit_price_decimal, line.currency)} x {line.quantity_decimal ?? "Sin dato"}
          </span>
          <span className="text-xl font-semibold">
            = {formatPlanDecimal(line.total_cost_decimal, line.currency)}
          </span>
        </div>
      </div>

      <DetailSection title="Financiamiento y registro">
        <DetailItem
          label="Fuentes de financiamiento"
          value={getLineFundingSources(line).length > 0 ? getLineFundingSources(line).map((source) => getFundingSourceLabel(source, line.currency)).join(" | ") : "Sin fuentes asignadas"}
        />
        <DetailItem label="Creada" value={formatOptionalDate(line.created_at)} />
        <DetailItem label="Enviada" value={formatOptionalDate(line.submitted_at)} />
        <DetailItem label="Aprobada" value={formatOptionalDate(line.approved_at)} />
      </DetailSection>

      {/* 4. Monthly table */}
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">Programación mensual</h2>
        <ProgressiveMonthlyTable resources={resources} onManual={canRecordExecution ? openManualExecution : undefined} />
        {isGiof && line.status === "DRAFT" && <Button variant="outline" disabled={!resources.financialReady} onClick={() => setEditor("monthly")}>Editar programación mensual</Button>}
      </div>

      {editor && <Dialog open onOpenChange={(open) => { if (!open) setEditor(null); }}><DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>Editar línea POA</DialogTitle><DialogDescription>Se requiere el detalle completo vigente antes de habilitar cambios.</DialogDescription></DialogHeader><FreshPlanningLine id={line.id} status={line.status} onDenied={() => setEditorDenied(true)}>{(full) => <>
        {editor === "cost" && <DraftCostModal embedded currency={full.currency ?? null} line={full} onClose={() => setEditor(null)} onSuccess={async () => { setEditor(null); await refetch(); }} />}
        {editor === "hierarchy" && <PlanningHierarchyEditor line={full} onCatalogRenamed={async () => { await refetch(); }} onSaved={async () => { setEditor(null); await refetch(); }} />}
        {editor === "territory" && <PlanningLineTerritoryCard lineId={full.id} selection={full.territory_selection} legacyLabel={legacyTerritoryLabel} canEdit onUpdated={async () => { setEditor(null); await refetch(); }} />}
        {editor === "monthly" && <MonthlyTable readContextUnavailable={!resources.financialReady} lineId={full.id} fiscalYearId={full.fiscal_year_id} totalCost={full.total_cost} entries={full.monthlyDistribution ?? full.monthly_distribution} editable lineStatus={full.status} onConflictRefetch={() => { setEditor(null); void refetch(); }} onSaved={async () => { setEditor(null); if (!await refetch()) throw new Error("Detail refresh unavailable"); }} />}
        {editor === "funding" && <FundingSourceDistribution readContextUnavailable={!resources.financialReady} lineId={full.id} totalCost={full.total_cost} fiscalYearId={full.fiscal_year_id} status={full.status} onConflictRefetch={() => { void refetch(); }} />}
      </>}</FreshPlanningLine></DialogContent></Dialog>}

      {canRecordExecution && manualModalOpen && (
        <ManualExecutionModal
          lineId={line.id}
          initialMonth={manualMonth}
          open={manualModalOpen}
          readContextUnavailable={!resources.financialReady}
          onClose={() => setManualModalOpen(false)}
          onSuccess={() => {
            setManualModalOpen(false);
            setExecutionRefresh((previous) => previous + 1);
            void refetch();
          }}
        />
      )}
      {canAmendApproved && amendmentOpen && <ApprovedAmendmentModal sourceAuthority={sourceMonthsEnabled} readContextUnavailable={!resources.financialReady} line={line} onCatalogRenamed={() => { void refetch(); }} onClose={() => setAmendmentOpen(false)} onSuccess={(_warnings) => {
        setAmendmentOpen(false);
        void refetch();
      }} />}

      {line.source_authority && (
        <SourceMonthGrid sourceAuthority={line.source_authority} />
      )}

      {/* 5. Funding source distribution */}
      <div className="flex flex-col gap-2">
        {canEditDraftCost && <Button variant="outline" disabled={!resources.financialReady} onClick={() => setEditor("funding")}>Gestionar fuentes de financiamiento</Button>}
      </div>

      {/* 6. Status timeline */}
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">Estado</h2>
        <StatusTimeline
          status={line.status}
          submittedAt={line.submitted_at ?? undefined}
          approvedAt={line.approved_at ?? undefined}
          approvedBy={line.approved_by ?? undefined}
          rejectionReason={line.rejection_reason ?? undefined}
        />
      </div>

      {/* Rejection alert */}
      {line.status === "REJECTED" && line.rejection_reason && (
        <Alert variant="destructive">
          <AlertDescription>
            <strong>Rechazada:</strong> {line.rejection_reason}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
