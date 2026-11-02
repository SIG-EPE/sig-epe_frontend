"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ApiRequestError } from "@/lib/api-client";
import { getRequestDocumentWorkbookPreview, getRequestDocumentBusinessWorkbookPreview, downloadRequestBusinessWorkbook } from "@/lib/requests";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import { CELL_WARNING, type BusinessWorkbookPreviewDto, type WorkbookMerge, type WorkbookPreviewDto, type WorkbookSheet } from "@/types/workbook-preview";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

interface Props {
  requestId: string;
  documentId: string;
  filename: string;
  generatedDate?: string;
  business?: boolean;
  artifactVersion?: string;
  expectedSourceRevision?: string | null;
}
interface PreviewError { message: string; retry: boolean; }
function previewError(error: unknown, business = false): PreviewError {
  if (error instanceof ApiRequestError) {
    if (error.status === 413 || error.body.code === "WORKBOOK_PREVIEW_TOO_LARGE") return { message: "El informe supera el límite del visor.", retry: false };
    if (error.status === 415) return { message: business ? "Se requiere actualizar el visor para mostrar este informe. No se abrirá el archivo técnico como alternativa." : "El formato de este informe no es compatible con el visor.", retry: false };
    if ([401, 403, 404].includes(error.status)) return { message: "El informe no está disponible para esta revisión.", retry: false };
    if (error.status === 409) return { message: "El informe cambió. Cierra el visor y vuelve a abrir el informe actual.", retry: false };
  }
  return { message: "No se pudo mostrar el informe. Puedes reintentar la lectura.", retry: true };
}

// El montaje por contexto retira también A→B→A; no hay credenciales en la clave.
export function GeneratedReportWorkbookPreview(props: Props) {
  const actorId = useAuthStore(s => s.user?.id);
  const role = useAuthStore(s => s.user?.role?.code);
  const loading = useAuthStore(s => s.isLoading);
  const session = useAuthStore(() => getQueryCacheAuthNamespace());
  if (!actorId || loading) return null;
  const frame = JSON.stringify([session, actorId, role, props.requestId, props.business, props.business ? props.documentId : null, props.artifactVersion, props.expectedSourceRevision, 1]);
  return props.business ? <BusinessPreviewAction key={frame} {...props} /> : <PreviewAction key={frame} {...props} />;
}

interface CachedBusinessWorkbook { data: BusinessWorkbookPreviewDto; completedAt: number; }
const CACHE_TTL = 5 * 60 * 1000;
const CACHE_LIMIT = 8 * 1024 * 1024;

// Una sola entrada privada por acción montada, por encima del cuerpo del diálogo.
function BusinessPreviewAction(props: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<BusinessWorkbookPreviewDto | null>(null);
  const [error, setError] = useState<PreviewError | null>(null);
  const [downloading, setDownloading] = useState(false);
  const cache = useRef<CachedBusinessWorkbook | null>(null);
  const epoch = useRef(0);
  const read = useRef<AbortController | null>(null);
  const download = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>());
  const namespace = getQueryCacheAuthNamespace();
  const actor = useAuthStore.getState().user;
  function active(version: number, controller: AbortController) {
    const auth = useAuthStore.getState();
    return version === epoch.current && !controller.signal.aborted && !auth.isLoading
      && namespace === getQueryCacheAuthNamespace() && auth.user?.id === actor?.id && auth.user?.role?.code === actor?.role?.code;
  }
  function revokeUrls() { for (const url of urls.current) URL.revokeObjectURL(url); urls.current.clear(); }
  useEffect(() => () => {
    ++epoch.current; read.current?.abort(); download.current?.abort(); cache.current = null; revokeUrls();
  }, []);
  function close() {
    ++epoch.current; read.current?.abort(); read.current = null; download.current?.abort(); download.current = null;
    revokeUrls(); setOpen(false); setData(null); setError(null); setDownloading(false);
  }
  async function load(force = false) {
    if (read.current && !read.current.signal.aborted) return;
    setOpen(true); setError(null);
    if (!force && cache.current && Date.now() - cache.current.completedAt < CACHE_TTL) { setData(cache.current.data); return; }
    cache.current = null; setData(null);
    const controller = new AbortController(); read.current = controller;
    const version = ++epoch.current;
    try {
      const result = await getRequestDocumentBusinessWorkbookPreview(props.requestId, props.documentId, controller.signal);
      if (!active(version, controller)) return;
      if (props.expectedSourceRevision && result.sourceRevision !== props.expectedSourceRevision) throw new ApiRequestError(409, { statusCode: 409, message: "El archivo cambió.", error: "Conflict", timestamp: "", path: "" });
      if (new TextEncoder().encode(JSON.stringify(result)).length <= CACHE_LIMIT) cache.current = { data: result, completedAt: Date.now() };
      setData(result);
    } catch (caught) {
      if (active(version, controller)) { cache.current = null; setError(previewError(caught, true)); }
    } finally { if (read.current === controller) read.current = null; }
  }
  async function saveCopy() {
    if (!data || download.current) return;
    const controller = new AbortController(); download.current = controller;
    const version = epoch.current;
    setDownloading(true);
    try {
      const result = await downloadRequestBusinessWorkbook(props.requestId, props.documentId, data.sourceRevision, controller.signal);
      if (!active(version, controller) || !result.filename) return;
      const url = URL.createObjectURL(result.blob); urls.current.add(url);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = result.filename;
      document.body.appendChild(anchor);
      try { anchor.click(); } finally { anchor.remove(); }
      setTimeout(() => { if (urls.current.delete(url)) URL.revokeObjectURL(url); }, 1000);
    } catch (caught) {
      if (active(version, controller)) {
        cache.current = null; setData(null); setError(previewError(caught, true));
      }
    } finally {
      if (active(version, controller)) setDownloading(false);
      if (download.current === controller) download.current = null;
    }
  }
  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => void load()}>Ver informe</Button>
    <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
      <DialogContent className="w-[95vw] max-w-6xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader className="min-w-0 pr-12">
          <DialogTitle>Informe de rendición</DialogTitle>
          <DialogDescription>Vista de lectura del informe generado</DialogDescription>
          {props.generatedDate ? <p className="text-sm text-muted-foreground">Generado: {props.generatedDate}</p> : null}
        </DialogHeader>
        {error ? <div role="alert" className="space-y-3 p-4 text-sm"><p>{error.message}</p>{error.retry ? <Button type="button" variant="outline" onClick={() => void load(true)}>Reintentar lectura</Button> : null}</div>
          : data ? <WorkbookContent data={data} business />
          : <div role="status" aria-label="Cargando informe" aria-busy="true" className="space-y-3"><Skeleton className="h-8 w-64" /><Skeleton className="h-64 w-full" /></div>}
        <div className="flex flex-wrap justify-end gap-2">
          {data && !error ? <Button type="button" variant="outline" disabled={downloading} aria-busy={downloading} onClick={() => void saveCopy()}>{downloading ? "Preparando copia…" : "Descargar copia de lectura"}</Button> : null}
          <Button type="button" variant="outline" onClick={close}>Cerrar</Button>
        </div>
        {data ? <p className="text-xs text-muted-foreground">La copia está protegida frente a cambios accidentales; no es el archivo original ni una protección contra modificaciones deliberadas.</p> : null}
      </DialogContent>
    </Dialog>
  </>;
}

function PreviewAction(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Ver informe</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-[95vw] max-w-6xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader className="min-w-0 pr-12">
          <DialogTitle className="break-words">{props.filename}</DialogTitle>
          <DialogDescription>Último informe generado{props.generatedDate ? ` · Generado: ${props.generatedDate}` : ""}. Vista de solo lectura.</DialogDescription>
        </DialogHeader>
        {open ? <WorkbookRead key={props.documentId} {...props} /> : null}
      </DialogContent>
    </Dialog>
  </>;
}

function WorkbookRead({ requestId, documentId }: Props) {
  const [data, setData] = useState<WorkbookPreviewDto | null>(null);
  const [error, setError] = useState<PreviewError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const epoch = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const current = ++epoch.current;
    const namespace = getQueryCacheAuthNamespace();
    setData(null); setError(null);
    void getRequestDocumentWorkbookPreview(requestId, documentId, controller.signal).then(result => {
      if (!controller.signal.aborted && current === epoch.current && namespace === getQueryCacheAuthNamespace()) setData(result);
    }).catch(caught => {
      if (!controller.signal.aborted && current === epoch.current && namespace === getQueryCacheAuthNamespace()) setError(previewError(caught));
    });
    return () => { ++epoch.current; controller.abort(); };
  }, [requestId, documentId, attempt]);
  if (error) return <div role="alert" className="space-y-3 p-4 text-sm"><p>{error.message}</p>{error.retry ? <Button type="button" variant="outline" onClick={() => setAttempt(v => v + 1)}>Reintentar lectura</Button> : null}</div>;
  if (!data) return <div role="status" aria-label="Cargando informe" aria-busy="true" className="space-y-3"><Skeleton className="h-8 w-64" /><Skeleton className="h-64 w-full" /></div>;
  return <WorkbookContent data={data} />;
}

function WorkbookContent({ data, business = false }: { data: WorkbookPreviewDto | BusinessWorkbookPreviewDto; business?: boolean }) {
  const [selected, setSelected] = useState(data.sheets[0].id);
  const tabsId = useId();
  const sheet = data.sheets.find(s => s.id === selected) ?? data.sheets[0];
  return <div className="min-w-0 space-y-3">
    <Badge variant="outline">{business ? "Copia de lectura" : "Solo lectura"}</Badge>
    {data.kind === "business-workbook" && data.warnings.includes("NO_ORIGIN_LABELS") ? <p className="text-sm text-muted-foreground">POA no consignado en el archivo. Se conservan los datos de los orígenes disponibles.</p> : null}
    {data.kind === "business-workbook" && data.warnings.includes("SOURCE_VALUE_UNAVAILABLE") ? <p className="text-sm text-muted-foreground">Algunos datos no están disponibles en el archivo generado.</p> : null}
    <div role="tablist" aria-label="Hojas del informe" className="flex gap-2 overflow-x-auto pb-2">
      {data.sheets.map((item, index) => <Button key={item.id} id={`${tabsId}-tab-${index}`} role="tab" type="button"
        variant={sheet.id === item.id ? "secondary" : "ghost"} aria-selected={sheet.id === item.id}
        aria-controls={`${tabsId}-panel`} tabIndex={sheet.id === item.id ? 0 : -1}
        onClick={() => setSelected(item.id)} onKeyDown={event => {
          const next = event.key === "ArrowRight" ? (index + 1) % data.sheets.length : event.key === "ArrowLeft" ? (index + data.sheets.length - 1) % data.sheets.length : event.key === "Home" ? 0 : event.key === "End" ? data.sheets.length - 1 : null;
          if (next === null) return;
          event.preventDefault(); setSelected(data.sheets[next].id);
          document.getElementById(`${tabsId}-tab-${next}`)?.focus();
        }}>{item.name}</Button>)}
    </div>
    <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-tab-${data.sheets.indexOf(sheet)}`}>
      <SheetContent key={sheet.id} sheet={sheet} business={business} />
    </div>
  </div>;
}

function columnLetter(index: number): string {
  return index > 26 ? `${String.fromCharCode(64 + Math.floor((index - 1) / 26))}${String.fromCharCode(65 + (index - 1) % 26)}` : String.fromCharCode(64 + index);
}

function SheetContent({ sheet, business = false }: { sheet: WorkbookSheet; business?: boolean }) {
  const [page, setPage] = useState(0);
  const start = page * 100 + 1;
  const end = Math.min(start + 99, sheet.rowCount);
  const pages = Math.max(1, Math.ceil(sheet.rowCount / 100));
  const merges = sheet.merges.filter(m => m.top <= end && m.bottom >= start);
  const mergedCells = new Map<number, WorkbookMerge>();
  for (const merge of merges) {
    for (let r = Math.max(start, merge.top); r <= Math.min(end, merge.bottom); r++) {
      for (let c = merge.left; c <= merge.right; c++) mergedCells.set(r * 65 + c, merge);
    }
  }
  const hasContinuation = merges.some(m => m.top < start || m.bottom > end);
  const rows = sheet.rows.slice(start - 1, end);
  const hasWarnings = rows.some(r => r.cells.some(c => c.warning !== null));
  return <div className="space-y-3">
    {hasWarnings ? <p role="status" className="text-sm text-amber-700">Algunas celdas contienen errores o formatos no compatibles. Las fórmulas muestran únicamente su resultado guardado.</p> : null}
    {hasContinuation ? <p role="status" className="text-sm text-muted-foreground">Celda combinada continua entre páginas; el valor se muestra solo en su fila de origen.</p> : null}
    <div role="region" aria-label={`Contenido de ${sheet.name}`} tabIndex={0} className="max-h-[55dvh] overflow-auto rounded-md border">
      <Table style={{ minWidth: `${sheet.columns.reduce((sum, col) => sum + Math.min(80, Math.max(8, col.width)), 5)}ch`, tableLayout: "fixed" }}>
        <caption className="sr-only">{sheet.name}: {sheet.rowCount} filas, {sheet.columns.length} columnas</caption>
        {!business ? <TableHeader><TableRow><TableHead className="w-12">Fila</TableHead>{sheet.columns.map(col => <TableHead key={col.index} style={{ width: `${col.width}ch` }}>{columnLetter(col.index)}</TableHead>)}</TableRow></TableHeader> : <colgroup>{sheet.columns.map(col => <col key={col.index} style={{ width: `${col.width}ch` }} />)}</colgroup>}
        <TableBody>{rows.map(row => <TableRow key={row.index}>{!business ? <TableHead scope="row">{row.index}</TableHead> : null}{row.cells.map(cell => {
          const merge = mergedCells.get(row.index * 65 + cell.column);
          if (merge && (cell.column !== merge.left || row.index !== Math.max(merge.top, start))) return null;
          const continuation = merge && merge.top < start;
          return <TableCell key={cell.column} colSpan={merge ? merge.right - merge.left + 1 : 1}
            rowSpan={merge ? Math.min(merge.bottom, end) - Math.max(merge.top, start) + 1 : 1}
            className="whitespace-pre-wrap break-words align-top"
            style={{ fontWeight: cell.style.bold ? 700 : 400, fontStyle: cell.style.italic ? "italic" : "normal", textAlign: cell.style.alignment,
              color: cell.style.color ?? undefined, backgroundColor: cell.style.backgroundColor ?? undefined }}>
            {continuation ? <span className="text-muted-foreground">Celda combinada continua</span> : cell.warning === CELL_WARNING.MISSING ? "No se pudo calcular" : cell.displayText}
          </TableCell>;
        })}</TableRow>)}</TableBody>
      </Table>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p>{sheet.rowCount ? `Filas ${start}–${end} de ${sheet.rowCount}` : "Hoja sin filas"} · Página {page + 1} de {pages}</p>
      <div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Anterior</Button><Button type="button" variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)}>Siguiente</Button></div>
    </div>
  </div>;
}
