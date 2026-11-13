export const CELL_KIND = { EMPTY: 'empty', TEXT: 'text', NUMBER: 'number', BOOLEAN: 'boolean', DATE: 'date', ERROR: 'error' } as const;
export type CellKind = typeof CELL_KIND[keyof typeof CELL_KIND];
export const CELL_WARNING = { MISSING: 'FORMULA_RESULT_MISSING', ERROR: 'CELL_ERROR', FORMAT: 'FORMAT_UNSUPPORTED' } as const;
export type CellWarning = typeof CELL_WARNING[keyof typeof CELL_WARNING];
export const ALIGNMENT = { LEFT: 'left', CENTER: 'center', RIGHT: 'right' } as const;
export type Alignment = typeof ALIGNMENT[keyof typeof ALIGNMENT];
export interface WorkbookCellStyle {
  readonly bold: boolean; readonly italic: boolean; readonly alignment: Alignment;
  readonly color: string | null; readonly backgroundColor: string | null;
}
export interface WorkbookCell {
  readonly column: number; readonly kind: CellKind;
  readonly rawValue: string | number | boolean | null; readonly displayText: string;
  readonly numberFormat: string | null; readonly hasFormula: boolean;
  readonly warning: CellWarning | null; readonly style: WorkbookCellStyle;
}
export interface WorkbookRow { readonly index: number; readonly cells: readonly WorkbookCell[]; }
export interface WorkbookColumn { readonly index: number; readonly width: number; }
export interface WorkbookMerge { readonly top: number; readonly left: number; readonly bottom: number; readonly right: number; }
export interface WorkbookSheet {
  readonly id: string; readonly name: string; readonly rowCount: number;
  readonly columns: readonly WorkbookColumn[]; readonly rows: readonly WorkbookRow[];
  readonly merges: readonly WorkbookMerge[];
}
export interface WorkbookPreviewDto {
  readonly kind: 'workbook'; readonly version: 1; readonly documentId: string;
  readonly filename: string; readonly sheets: readonly WorkbookSheet[];
}

/** requester: owner preview; giof: operational Drive link; reader: read-only preview for oversight roles. */
export const REPORT_PRESENTATION_CONTEXT = { REQUESTER: 'requester', GIOF: 'giof', READER: 'reader' } as const;
export type ReportPresentationContext = typeof REPORT_PRESENTATION_CONTEXT[keyof typeof REPORT_PRESENTATION_CONTEXT];
export const BUSINESS_WARNING = { NO_ORIGIN_LABELS: 'NO_ORIGIN_LABELS', SOURCE_VALUE_UNAVAILABLE: 'SOURCE_VALUE_UNAVAILABLE' } as const;
export type BusinessWarning = typeof BUSINESS_WARNING[keyof typeof BUSINESS_WARNING];
export interface BusinessWorkbookPreviewDto extends Omit<WorkbookPreviewDto, 'kind' | 'version'> {
  readonly kind: 'business-workbook'; readonly version: 1; readonly projectionVersion: 1;
  readonly sourceRevision: string; readonly warnings: readonly BusinessWarning[];
}

export function parseBusinessWorkbookPreview(value: unknown, documentId: string): BusinessWorkbookPreviewDto {
  if (!record(value) || value.kind !== 'business-workbook' || value.version !== 1 || value.projectionVersion !== 1
    || typeof value.sourceRevision !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceRevision)
    || !Array.isArray(value.warnings) || value.warnings.length > 2
    || value.warnings.some(warning => !Object.values(BUSINESS_WARNING).includes(warning))
    || !Array.isArray(value.sheets) || value.sheets.length !== 4
    || value.sheets.some((sheet, index) => !record(sheet) || sheet.name !== ['Resumen', 'Filas', 'Totales POA', 'Devoluciones'][index])) {
    throw new Error('Se requiere actualizar el visor del informe.');
  }
  // Reutiliza todas las defensas de celdas/estilos/mezclas sin aceptar el formato técnico como alternativa.
  parseWorkbookPreview({ ...value, kind: 'workbook' }, documentId);
  return value as unknown as BusinessWorkbookPreviewDto;
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const integer = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const color = (v: unknown) => v === null || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v));
const nullableText = (v: unknown) => v === null || typeof v === 'string';

// Validación defensiva del contrato; nunca reconstruye importes ni ejecuta fórmulas.
export function parseWorkbookPreview(value: unknown, documentId: string): WorkbookPreviewDto {
  const invalid = () => { throw new Error('Respuesta del visor no válida.'); };
  if (!record(value) || value.kind !== 'workbook' || value.version !== 1 || value.documentId !== documentId
    || typeof value.filename !== 'string' || !Array.isArray(value.sheets) || value.sheets.length > 32 || !value.sheets.length) return invalid();
  let cells = 0;
  let textBytes = 0;
  const encoder = new TextEncoder();
  const ids = new Set<string>();
  for (const sheet of value.sheets) {
    if (!record(sheet) || typeof sheet.id !== 'string' || !sheet.id || ids.has(sheet.id) || typeof sheet.name !== 'string'
      || !integer(sheet.rowCount, 0, 25000) || !Array.isArray(sheet.columns) || sheet.columns.length > 64
      || !Array.isArray(sheet.rows) || sheet.rows.length !== sheet.rowCount || !Array.isArray(sheet.merges)) return invalid();
    ids.add(sheet.id);
    cells += sheet.rowCount * sheet.columns.length;
    if (cells > 150000 || sheet.merges.length > 150000) return invalid();
    for (const [i, col] of sheet.columns.entries()) {
      if (!record(col) || col.index !== i + 1 || typeof col.width !== 'number' || !Number.isFinite(col.width) || col.width < 8 || col.width > 80) return invalid();
    }
    for (const [i, row] of sheet.rows.entries()) {
      if (!record(row) || row.index !== i + 1 || !Array.isArray(row.cells) || row.cells.length !== sheet.columns.length) return invalid();
      for (const [j, cell] of row.cells.entries()) {
        if (!record(cell) || cell.column !== j + 1 || !Object.values(CELL_KIND).includes(cell.kind as CellKind)
          || typeof cell.displayText !== 'string' || !nullableText(cell.numberFormat) || typeof cell.hasFormula !== 'boolean'
          || !(cell.rawValue === null || typeof cell.rawValue === 'string' || typeof cell.rawValue === 'boolean' || (typeof cell.rawValue === 'number' && Number.isFinite(cell.rawValue)))
          || !(cell.warning === null || Object.values(CELL_WARNING).includes(cell.warning as CellWarning)) || !record(cell.style)
          || typeof cell.style.bold !== 'boolean' || typeof cell.style.italic !== 'boolean'
          || !Object.values(ALIGNMENT).includes(cell.style.alignment as Alignment) || !color(cell.style.color) || !color(cell.style.backgroundColor)) return invalid();
        textBytes += encoder.encode(cell.displayText).length + (typeof cell.rawValue === 'string' ? encoder.encode(cell.rawValue).length : 0);
        if (textBytes > 2 * 1024 * 1024) return invalid();
      }
    }
    const occupied = new Set<number>();
    for (const merge of sheet.merges) {
      if (!record(merge) || !integer(merge.top, 1, sheet.rowCount) || !integer(merge.bottom, merge.top, Math.min(sheet.rowCount, merge.top + 99))
        || !integer(merge.left, 1, sheet.columns.length) || !integer(merge.right, merge.left, sheet.columns.length)) return invalid();
      for (let r = merge.top; r <= merge.bottom; r++) for (let c = merge.left; c <= merge.right; c++) {
        const key = r * 65 + c;
        if (occupied.has(key)) return invalid();
        occupied.add(key);
      }
    }
  }
  return value as unknown as WorkbookPreviewDto;
}
