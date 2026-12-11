"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableCaption } from "@/components/ui/table";
import { eligibleRefundProof, refundCents, refundDecimal, refundDocumentCoverage, refundEvidenceKey, refundLineNote, refundSourceLabel } from "@/lib/global-refund-draft";
import { getRequestDocumentBusinessDisplayName } from "@/lib/requests";
import type { GlobalRefundCurrentRead, GlobalRefundMovementInput, GlobalRefundSourceRead, RefundEvidenceDraft } from "@/types/global-refund";
import type { RequestDocument } from "@/types/requests";

interface Props {
  rows: GlobalRefundMovementInput[];
  baseline: GlobalRefundCurrentRead;
  disabled: boolean;
  moneyDisabled: boolean;
  documentsKnown: boolean;
  requestId: string;
  sourceUnitLabels?: Record<string, string>;
  evidence?: RefundEvidenceDraft;
  entries?: Record<string, string>;
  documents: RequestDocument[];
  errors: Record<string, string | undefined>;
  onSplit: (row: GlobalRefundMovementInput, source: GlobalRefundSourceRead, value: string) => void;
  onChange: (rows: GlobalRefundMovementInput[], evidence: RefundEvidenceDraft) => void;
  onManageDocuments?: () => void;
  displayOrdinal: (id: string) => number;
}

/** Agrega fuentes solo en la vista, nunca fusiona transferencias ni sus constancias. */
export function GlobalRefundSourceTable({ rows, baseline, disabled, moneyDisabled, documentsKnown, requestId, sourceUnitLabels, evidence, entries, documents, errors, onSplit, onChange, onManageDocuments, displayOrdinal }: Props) {
  const errorPrefix = useId();
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<GlobalRefundSourceRead | null>(null);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [editingInherited, setEditingInherited] = useState<Record<string, boolean>>({});
  const [proofSource, setProofSource] = useState<GlobalRefundSourceRead | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [movementId, setMovementId] = useState("");
  const currency = baseline.currency === "USD" ? "USD" : "S/";
  const selectedRow = rows.find(row => row.id === movementId) ?? rows[0];
  // La herencia solo es válida para la misma fuente, origen, importe y motivo guardados.
  function inheritsNote(row: GlobalRefundMovementInput, source: GlobalRefundSourceRead) {
    const saved = baseline.movements.find(item => item.id === row.id);
    const split = row.splits.find(item => item.source_allocation_id === source.source_allocation_id && item.origin_execution_id === source.origin_execution_id);
    return refundLineNote(evidence, row.id, source) === null && Boolean(saved?.justification.trim())
      && saved?.justification === row.justification && refundCents(saved.actual_amount) === refundCents(row.actual_amount)
      && Boolean(split && saved.splits.some(item => item.source_allocation_id === split.source_allocation_id
        && item.origin_execution_id === split.origin_execution_id && item.justification == null && refundCents(item.amount) === refundCents(split.amount)));
  }
  const editableRows = editing ? rows.filter(row => !inheritsNote(row, editing) || editingInherited[row.id]) : [];
  const notesChanged = Boolean(editing && editableRows.some(row => (texts[row.id] ?? "").trim() !== (refundLineNote(evidence, row.id, editing) ?? "")));
  const notesComplete = editableRows.every(row => !editing || refundLineNote(evidence, row.id, editing) === null && !editingInherited[row.id] || Boolean(texts[row.id]?.trim()));
  function openProofs(source: GlobalRefundSourceRead | null) {
    setProofSource(source); setMovementId(rows[0]?.id ?? ""); setSelecting(true);
  }
  function toggleProof(documentId: string, checked: boolean) {
    if (!selectedRow || disabled) return;
    const selected = selectedRow.document_ids.includes(documentId);
    const coverage = refundDocumentCoverage(evidence, selectedRow.id, documentId);
    // Abrir una línea nunca degrada una constancia general ni reemplaza otras fuentes.
    if (proofSource && selected && coverage.scope === "GLOBAL") return;
    if (!proofSource && selected && coverage.scope === "SPECIFIC") return;
    if (checked && !selected && (selectedRow.document_ids.length >= 5 || rows.some(row => row.id !== selectedRow.id && row.document_ids.includes(documentId)))) return;
    const sourceIds = proofSource ? checked
      ? [...new Set([...(selected && coverage.scope === "SPECIFIC" ? coverage.source_allocation_ids : []), proofSource.source_allocation_id])]
      : coverage.source_allocation_ids.filter(id => id !== proofSource.source_allocation_id) : [];
    const retain = checked || Boolean(proofSource && sourceIds.length);
    if (!proofSource && !checked && coverage.scope !== "GLOBAL") return;
    const nextEvidence = { notes: evidence?.notes ?? {}, coverage: { ...evidence?.coverage } };
    const key = refundEvidenceKey(selectedRow.id, documentId);
    if (retain) nextEvidence.coverage[key] = { document_id: documentId, scope: proofSource ? "SPECIFIC" : "GLOBAL", source_allocation_ids: sourceIds };
    else delete nextEvidence.coverage[key];
    const documentIds = retain ? [...new Set([...selectedRow.document_ids, documentId])] : selectedRow.document_ids.filter(id => id !== documentId);
    onChange(rows.map(row => row.id === selectedRow.id ? { ...row, document_ids: documentIds } : row), nextEvidence);
  }
  return <div id="global-refund-distribution" tabIndex={-1} className="space-y-3">
    <Table className="min-w-[850px] text-left">
      <TableCaption className="text-left">Distribución de la devolución por fuente original</TableCaption>
      <TableHeader><TableRow>{["POA / UO original", "Disponible", "Importe asignado", "Justificación", "Constancias"].map(label => <TableHead key={label} className="px-3 py-2 text-left align-top whitespace-nowrap">{label}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{baseline.sources.map((source, index) => {
        const splitFor = (row: Pick<GlobalRefundMovementInput, "splits">) => row.splits.find(split => split.source_allocation_id === source.source_allocation_id && split.origin_execution_id === source.origin_execution_id);
        const sum = rows.reduce((total, row) => total + (refundCents(splitFor(row)?.amount ?? "") ?? BigInt(0)), BigInt(0));
        const first = rows[0];
        const key = first ? `${first.id}:${source.source_allocation_id}` : "";
        const hasEntry = rows.some(row => splitFor(row) || entries?.[`${row.id}:${source.source_allocation_id}`] !== undefined && entries[`${row.id}:${source.source_allocation_id}`] !== "");
        const value = rows.length === 1 ? entries?.[key] ?? splitFor(first)?.amount ?? "" : hasEntry ? refundDecimal(sum) : "";
        const cap = refundCents(source.required_return_amount);
        // What the saved operations still in the draft already had on this line. A later receipt can lower
        // the cap below it; keeping that saved amount is not new money, so only an increase beyond both is flagged.
        const savedOnLine = baseline.movements.filter(movement => rows.some(row => row.id === movement.id))
          .reduce((total, movement) => total + (refundCents(splitFor(movement)?.amount ?? "") ?? BigInt(0)), BigInt(0));
        const touchKey = `${requestId}:${key}`;
        const amount = refundCents(value);
        const otherPositive = rows.some(row => row.splits.some(split => split.source_allocation_id !== source.source_allocation_id && (refundCents(split.amount) ?? BigInt(0)) > BigInt(0)));
        const localError = rows.length === 1 && touched[touchKey]
          ? value === "" ? "Ingresa el monto"
            : amount === null ? "Completa el importe con hasta dos decimales"
              : amount === BigInt(0) && !otherPositive ? "El importe debe ser mayor que cero" : null
          : null;
        const error = errors[key] ?? localError ?? (cap !== null && sum > cap && sum > savedOnLine ? "El importe supera el disponible de esta fuente." : null);
        const errorId = `${errorPrefix}-source-${source.source_allocation_id}`;
        const notes = rows.map(row => refundLineNote(evidence, row.id, source)).filter(note => note !== null);
        const inherited = rows.filter(row => inheritsNote(row, source));
        const generalCount = rows.reduce((total, row) => total + row.document_ids.filter(id => refundDocumentCoverage(evidence, row.id, id).scope === "GLOBAL").length, 0);
        const specificCount = rows.reduce((total, row) => total + row.document_ids.filter(id => { const coverage = refundDocumentCoverage(evidence, row.id, id); return coverage.scope === "SPECIFIC" && coverage.source_allocation_ids.includes(source.source_allocation_id); }).length, 0);
        return <TableRow key={source.source_allocation_id} className="align-top">
          <TableCell className="px-3 py-2 align-top min-w-48 max-w-72 whitespace-normal"><p className="break-words text-sm font-medium">{refundSourceLabel(source, index)}</p><p className="text-xs text-muted-foreground">{sourceUnitLabels?.[source.org_unit_id] || "Unidad de origen"}</p>
            <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">Ver origen</summary>Pagado {currency} {source.original_amount}{source.original_amount_pen !== null ? `; valoración original PEN ${source.original_amount_pen}` : ""}</details></TableCell>
          <TableCell className="px-3 py-2 align-top min-w-32 tabular-nums">{cap === null ? "Por verificar" : `${currency} ${refundDecimal(cap)}`}</TableCell>
          <TableCell className="px-3 py-2 align-top min-w-40"><div className="flex flex-col items-start gap-1">{rows.length > 1 ? <p className="tabular-nums">{value === "" ? "Pendiente" : `${currency} ${value}`}</p> : <Input id={index === 0 ? "global-refund-first-amount" : undefined} aria-label={`Importe asignado ${source.line_code || index + 1}`} inputMode="decimal" value={value} disabled={moneyDisabled || !first || cap === BigInt(0) && !splitFor(first)} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} onBlur={() => setTouched(previous => ({ ...previous, [touchKey]: true }))} onChange={event => first && onSplit(first, source, event.target.value)} />}
            <p className="text-xs text-muted-foreground">{value === "" ? "Pendiente de importe" : amount === BigInt(0) && otherPositive ? "No participa en reparto" : ""}</p>{error ? <p id={errorId} role="alert" aria-live="polite" className="text-xs text-destructive">{error}</p> : null}</div></TableCell>
          <TableCell className="px-3 py-2 align-top min-w-44 max-w-64 whitespace-normal"><div className="flex flex-col items-start gap-1"><Button id={index === 0 ? "global-refund-first-justification" : undefined} type="button" variant="outline" disabled={disabled || !first} aria-label={`Justificación línea ${source.line_code || index + 1}`} onClick={() => { setEditing(source); setEditingInherited({}); setTexts(Object.fromEntries(rows.map(row => [row.id, refundLineNote(evidence, row.id, source) ?? ""]))); }}>{notes.length ? "Editar justificación" : inherited.length ? "Revisar justificación" : "Añadir justificación"}</Button>
            {rows.length > 1 && notes.length ? <p>{notes.length} justificaciones por transferencia</p> : notes.map((note, noteIndex) => <p key={noteIndex} className="whitespace-pre-wrap break-words">{note}</p>)}{inherited.map(row => <p key={row.id} className="whitespace-pre-wrap break-words">Motivo transferencia {displayOrdinal(row.id)} ({currency} {row.actual_amount}): {row.justification}</p>)}</div></TableCell>
          <TableCell className="px-3 py-2 align-top min-w-44 whitespace-normal"><div className="flex flex-col items-start gap-1"><Button type="button" variant="outline" disabled={disabled || !first} onClick={() => openProofs(source)}>Seleccionar constancias</Button><p>{generalCount || specificCount ? rows.length > 1 && !specificCount && rows.every(row => row.document_ids.some(id => refundDocumentCoverage(evidence, row.id, id).scope === "GLOBAL")) ? `${generalCount} constancias en ${rows.length} transferencias` : `${generalCount} general(es) · ${specificCount} específica(s)` : "Selecciona archivos del Paso 2"}</p></div></TableCell>
        </TableRow>;
      })}</TableBody>
    </Table>
    <Button id="global-refund-proofs" type="button" variant="outline" disabled={disabled || !rows.length} onClick={() => openProofs(null)}>Seleccionar constancias generales</Button>
    <Dialog open={editing !== null} onOpenChange={open => { if (!open) setEditing(null); }}><DialogContent className="max-h-[85vh] overflow-hidden"><DialogHeader className="min-w-0 break-words pr-12"><DialogTitle>Justificación de la línea</DialogTitle><DialogDescription>Revisar no modifica el registro. Aplicar cambia solo el borrador local.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-3">
      {rows.map(row => {
        const inherited = Boolean(editing && inheritsNote(row, editing));
        return <div key={row.id} className="space-y-2"><p className="font-medium">Transferencia {displayOrdinal(row.id)} · {currency} {row.actual_amount || "pendiente"}</p>
          {inherited ? <><p className="whitespace-pre-wrap break-words">Motivo registrado: {row.justification}</p><span className="inline-block rounded bg-muted px-2 py-1 text-xs">Se usa también para esta línea</span></> : null}
          {inherited && !editingInherited[row.id] ? <Button type="button" variant="link" disabled={disabled} onClick={() => { setEditingInherited({ ...editingInherited, [row.id]: true }); setTexts({ ...texts, [row.id]: row.justification }); }}>Cambiar justificación</Button>
            : <label className="block">{inherited ? "Justificación específica (opcional)" : "Justificación por fuente *"}<Textarea aria-label={rows.length > 1 ? `Justificación por fuente transferencia ${displayOrdinal(row.id)}` : "Justificación por fuente"} disabled={disabled} maxLength={1000} value={texts[row.id] ?? ""} onChange={event => setTexts({ ...texts, [row.id]: event.target.value })} /></label>}
        </div>;
      })}
      {rows.length === 1 && !baseline.movements.some(row => row.id === rows[0].id) && baseline.sources.length === 1 ? <p>Se usa también como motivo de la transferencia.</p> : null}
      </DialogBody>
      <DialogFooter>{editableRows.length ? <><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button><Button type="button" disabled={disabled || !notesChanged || !notesComplete} onClick={() => {
        if (!editing) return;
        const notes = { ...evidence?.notes };
        for (const row of editableRows) if (texts[row.id]?.trim() && texts[row.id].trim() !== refundLineNote(evidence, row.id, editing)) notes[refundEvidenceKey(row.id, editing.source_allocation_id)] = { origin_execution_id: editing.origin_execution_id, justification: texts[row.id].trim() };
        onChange(rows, { coverage: evidence?.coverage ?? {}, notes }); setEditing(null);
      }}>Aplicar al borrador</Button></> : <Button type="button" onClick={() => setEditing(null)}>Volver a la tabla</Button>}</DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={selecting} onOpenChange={setSelecting}><DialogContent className="max-h-[85vh] overflow-hidden text-sm"><DialogHeader className="min-w-0 break-words pr-12"><DialogTitle className="min-w-0 break-words">{proofSource ? "Constancias por línea" : "Constancias generales"}</DialogTitle><DialogDescription className="min-w-0 break-words">{proofSource ? `${refundSourceLabel(proofSource, baseline.sources.indexOf(proofSource))}. ` : ""}Constancias de la transferencia seleccionada. Una constancia puede cubrir todas sus líneas o solo una; no registra dinero nuevo.</DialogDescription></DialogHeader>
      <DialogBody className="space-y-3">
      {rows.length > 1 ? <div className="space-y-2"><Label htmlFor="refund-proof-transfer">Transferencia</Label><Select disabled={disabled} value={selectedRow?.id ?? ""} onValueChange={setMovementId}><SelectTrigger id="refund-proof-transfer" aria-label="Transferencia de las constancias"><SelectValue /></SelectTrigger><SelectContent>{rows.map(row => <SelectItem key={row.id} value={row.id}>Transferencia {displayOrdinal(row.id)} · {currency} {row.actual_amount || "pendiente"} · {row.operation_reference || "Sin referencia"}</SelectItem>)}</SelectContent></Select></div> : <p>Una transferencia · máximo 5 constancias, generales y específicas combinadas.</p>}
      {!documentsKnown ? <p>Constancias por verificar; no se asume que no existen.</p> : null}
      {selectedRow && documentsKnown ? documents.filter(doc => eligibleRefundProof(doc, requestId, selectedRow.id, baseline)).map(doc => {
        const selected = selectedRow.document_ids.includes(doc.id);
        const otherTransfer = rows.find(row => row.id !== selectedRow.id && row.document_ids.includes(doc.id));
        const usedElsewhere = Boolean(otherTransfer);
        const coverage = refundDocumentCoverage(evidence, selectedRow.id, doc.id);
        const generalCoversLine = Boolean(proofSource && selected && coverage.scope === "GLOBAL");
        const specificInGeneral = !proofSource && selected && coverage.scope === "SPECIFIC";
        const checked = selected && (proofSource ? coverage.scope === "GLOBAL" || coverage.source_allocation_ids.includes(proofSource.source_allocation_id) : true);
        const controlId = `refund-proof-${selectedRow.id}-${doc.id}`;
        return <div key={doc.id} className={`space-y-2 rounded-md border p-3 text-sm text-foreground ${checked ? "border-primary/40 bg-primary/5" : "bg-background"}`}><div className="flex items-start gap-2"><Checkbox id={controlId} className="cursor-pointer" aria-label={`Seleccionar ${getRequestDocumentBusinessDisplayName(doc)}`} checked={checked} disabled={disabled || generalCoversLine || specificInGeneral || !selected && (usedElsewhere || selectedRow.document_ids.length >= 5)} onCheckedChange={value => toggleProof(doc.id, value === true)} /><Label htmlFor={controlId} className="cursor-pointer break-words text-sm font-medium leading-5">{getRequestDocumentBusinessDisplayName(doc)}</Label></div>
          {otherTransfer ? <div><p>Pertenece a transferencia {displayOrdinal(otherTransfer.id)} · {currency} {otherTransfer.actual_amount}.</p><p>Para verla, selecciona esa transferencia arriba.</p></div> : null}
          {generalCoversLine ? <><p className="text-sm font-medium">General · ya cubre esta línea</p><Button type="button" variant="link" className="h-auto p-0 text-sm" onClick={() => setProofSource(null)}>Gestionar constancias generales</Button></> : specificInGeneral ? <><p className="text-sm font-medium">Asignada por línea</p><p className="break-words text-sm">{baseline.sources.filter(source => coverage.source_allocation_ids.includes(source.source_allocation_id)).map(source => refundSourceLabel(source, baseline.sources.indexOf(source))).join("; ")}</p><p className="text-sm text-muted-foreground">Retira su asignación por línea antes de usarla como general.</p></> : checked ? <p className="text-sm text-muted-foreground">{proofSource ? "Específica de esta línea" : "General · cubre todas las líneas positivas de esta transferencia"}</p> : null}
        </div>;
      }) : null}
      {documentsKnown && selectedRow && !documents.some(doc => eligibleRefundProof(doc, requestId, selectedRow.id, baseline)) ? <p>No hay constancias permanentes elegibles. Adjunta archivos en el Paso 2.</p> : null}
      {onManageDocuments ? <Button type="button" variant="outline" disabled={disabled} onClick={() => { setSelecting(false); onManageDocuments(); }}>Ir al Paso 2 para adjuntar constancias</Button> : null}
      </DialogBody>
      <DialogFooter><Button type="button" onClick={() => setSelecting(false)}>Cerrar selector</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
