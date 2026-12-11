import { Alert, AlertDescription } from "@/components/ui/alert";
import type { RequestRenditionAllocationCoverage, RequestRenditionReport } from "@/types/requests";

interface ClassificationItem {
  label: string;
  value: string;
}

interface SettlementBudgetClassificationProps {
  report: RequestRenditionReport | null;
  allocationLabels?: Readonly<Record<string, string>>;
  loadError?: unknown;
}

function cleanText(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function joinMetadataParts(parts: Array<string | null | undefined>, separator = " / "): string | null {
  const visibleParts = parts.map(cleanText).filter((part): part is string => Boolean(part));
  return visibleParts.length > 0 ? visibleParts.join(separator) : null;
}

function formatBudgetMonth(month?: number | null): string | null {
  if (!month || month < 1 || month > 12) return null;
  return new Intl.DateTimeFormat("es-PE", { month: "long" }).format(new Date(2026, month - 1, 1));
}

function formatMetadataPair(firstLabel: string, first?: string | null, secondLabel?: string, second?: string | null): string | null {
  const firstValue = cleanText(first);
  const secondValue = cleanText(second);
  if (!firstValue) return secondValue;
  if (!secondValue || firstValue === secondValue) return firstValue;
  return `${firstLabel}: ${firstValue} / ${secondLabel}: ${secondValue}`;
}

export function getCoverageClassificationItems(coverage: RequestRenditionAllocationCoverage): ClassificationItem[] {
  const lineLabel = joinMetadataParts([coverage.line_code, coverage.line_name ?? coverage.resource_description], " · ");
  const periodLabel = joinMetadataParts([formatBudgetMonth(coverage.budget_month), coverage.fiscal_year ? String(coverage.fiscal_year) : null]);
  const items = [
    { label: "Clasificación / categoría", value: formatMetadataPair("Clasificación", coverage.classification_label, "Categoría", coverage.budget_category_label) },
    { label: "Área / unidad", value: formatMetadataPair("Área", coverage.area_label, "Unidad", coverage.org_unit_label) },
    { label: "Centro de costos", value: cleanText(coverage.cost_center_label) },
    { label: "Línea / recurso", value: lineLabel },
    { label: "Programa / acción", value: formatMetadataPair("Programa", coverage.program_label, "Acción", coverage.operative_action_label) },
    { label: "Importancia / frecuencia", value: formatMetadataPair("Importancia", coverage.importance_label, "Frecuencia", coverage.frequency_label) },
    { label: "Periodo", value: periodLabel },
  ];

  return items.filter((item): item is ClassificationItem => Boolean(item.value));
}

export function hasBudgetClassification(report: RequestRenditionReport | null): boolean {
  return Boolean(report?.allocation_coverage.some((coverage) => getCoverageClassificationItems(coverage).length > 0));
}

export function SettlementBudgetClassification({ report, allocationLabels = {}, loadError }: SettlementBudgetClassificationProps) {
  const hasClassification = hasBudgetClassification(report);
  if (!hasClassification && !loadError) return null;
  const columns = [...new Set(report?.allocation_coverage.flatMap((coverage) => getCoverageClassificationItems(coverage).map((item) => item.label)))];

  return (
    <section className="min-w-0 space-y-3 rounded-md border p-4" data-testid="settlement-budget-classification">
      <div>
        <h3 className="text-sm font-semibold">Clasificación presupuestal</h3>
        <p className="text-xs text-muted-foreground">Información complementaria por línea POA, de solo lectura.</p>
      </div>
      {loadError ? (
        <Alert variant="destructive">
          <AlertDescription>No se pudo cargar la clasificación presupuestal. Intenta nuevamente.</AlertDescription>
        </Alert>
      ) : null}
      {hasClassification && report ? (
        <div className="max-w-full overflow-x-auto rounded-md border" role="region" aria-label="Clasificación por línea POA" tabIndex={0}>
          {/* 8rem per column: it fits the rendition card and only scrolls when a line has many classifications. */}
          <table className="w-full table-fixed text-left text-xs" style={{ minWidth: `${(columns.length + 1) * 8}rem` }}>
            <caption className="sr-only">Detalle presupuestal por línea POA. Los datos no informados se muestran con un guion.</caption>
            <thead className="bg-muted/30">
              <tr>
                <th scope="col" className="p-3 font-medium">Línea POA</th>
                {columns.map((label) => <th key={label} scope="col" className="p-3 font-medium">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {report.allocation_coverage.map((coverage, index) => {
                const metadataItems = getCoverageClassificationItems(coverage);
                const allocationLabel = allocationLabels[coverage.request_allocation_id]
                  ?? coverage.request_allocation_label
                  ?? `Línea POA ${index + 1}`;
                return (
                  <tr key={coverage.request_allocation_id} className="border-t align-top">
                    <th scope="row" className="p-3 font-medium break-words">{allocationLabel}</th>
                    {columns.map((label) => (
                      <td key={label} className="p-3 break-words">{metadataItems.find((item) => item.label === label)?.value ?? "—"}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
