import type { GlobalRefundCurrentRead, GlobalRefundReadBase, GlobalRefundMovementInput, GlobalRefundSourceRead } from "@/types/global-refund";
import type { RequestDocument } from "@/types/requests";
import type { RefundEvidenceDraft, GlobalRefundDocumentCoverage, GlobalRefundSourceRead as EvidenceSource, GlobalRefundEvidenceMovementInput } from "@/types/global-refund";
const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

export const REFUND_TOTAL_CAP_MESSAGE = "El monto registrado supera lo que tienes que devolver. Revisa los montos.";
export const REFUND_LINE_CAP_MESSAGE = "El monto de una línea supera lo que corresponde devolver en esa línea. Revisa los montos.";

export const refundEvidenceKey = (movementId: string, sourceId: string): string => JSON.stringify([movementId, sourceId]);
/** Motivo visible y derivado solo para transferencias nuevas; nunca sustituye historia. */
export function refundNewMovementReasons(rows: GlobalRefundMovementInput[], data: GlobalRefundCurrentRead, evidence?: RefundEvidenceDraft): GlobalRefundMovementInput[] {
  return rows.map(row => {
    if (data.movements.some(saved => saved.id === row.id)) return row;
    const noted = data.sources.filter(source => refundLineNote(evidence, row.id, source)?.trim());
    const justification = data.sources.length === 1
      ? refundLineNote(evidence, row.id, data.sources[0]) ?? row.justification
      : noted.length ? `Resumen derivado: devolución distribuida en ${noted.length} fuente(s) POA. Los motivos redactados se conservan íntegros en las justificaciones por línea.` : row.justification;
    return { ...row, justification };
  });
}
/** Solo notas redactadas: NULL sigue siendo procedencia del servidor, no texto inventado. */
export function refundEvidenceFromRead(data: GlobalRefundCurrentRead): RefundEvidenceDraft {
  const evidence: RefundEvidenceDraft = { notes: {}, coverage: {} };
  for (const row of data.movements) {
    for (const split of row.splits) if (typeof split.justification === "string")
      evidence.notes[refundEvidenceKey(row.id, split.source_allocation_id)] = { origin_execution_id: split.origin_execution_id, justification: split.justification };
    for (const coverage of row.document_coverage ?? []) evidence.coverage[refundEvidenceKey(row.id, coverage.document_id)] = { ...coverage, source_allocation_ids: [...coverage.source_allocation_ids] };
  }
  return evidence;
}
export function canWriteRefundEvidence(data: GlobalRefundReadBase | null | undefined): boolean {
  const cap = data?.evidence_capability;
  return Boolean(cap && cap.storage_state === "READY" && cap.rollout_ready && cap.supported_versions.includes(2)
    && cap.readable_versions.includes(2) && cap.writable_versions.includes(2));
}
export function refundEvidenceMovements(rows: GlobalRefundMovementInput[], evidence?: RefundEvidenceDraft): GlobalRefundEvidenceMovementInput[] {
  return canonicalRefundDraft(rows).map(row => ({ ...row,
    splits: row.splits.map(split => {
      const note = evidence?.notes[refundEvidenceKey(row.id, split.source_allocation_id)];
      return { ...split, justification: note?.origin_execution_id === split.origin_execution_id ? note.justification.trim() : null };
    }),
    document_coverage: row.document_ids.map(id => { const coverage = refundDocumentCoverage(evidence, row.id, id); return { ...coverage, source_allocation_ids: [...coverage.source_allocation_ids].sort() }; }),
  }));
}
export function refundLineNote(evidence: RefundEvidenceDraft | undefined, movementId: string, source: EvidenceSource): string | null {
  const note = evidence?.notes[refundEvidenceKey(movementId, source.source_allocation_id)];
  return note?.origin_execution_id === source.origin_execution_id ? note.justification : null;
}
export function refundDocumentCoverage(evidence: RefundEvidenceDraft | undefined, movementId: string, documentId: string): GlobalRefundDocumentCoverage {
  return evidence?.coverage[refundEvidenceKey(movementId, documentId)] ?? { document_id: documentId, scope: "GLOBAL", source_allocation_ids: [] };
}
export function refundPositiveSplits(row: GlobalRefundMovementInput): GlobalRefundMovementInput["splits"] {
  return row.splits.filter(split => (refundCents(split.amount) ?? ZERO) > ZERO);
}
/** La ausencia de capacidad v2 nunca permite degradar un cambio financiero a PATCH v1. */
export function refundRequiresEvidenceContract(rows: GlobalRefundMovementInput[], data: GlobalRefundCurrentRead, evidence?: RefundEvidenceDraft): boolean {
  if (data.evidence_contract_version === 2) return true;
  if (JSON.stringify(evidence ?? { notes: {}, coverage: {} }) !== JSON.stringify(refundEvidenceFromRead(data))) return true;
  const shape = (items: GlobalRefundMovementInput[]) => canonicalRefundDraft(items).map(({ id, actual_amount, document_ids, splits }) => ({ id, actual_amount, document_ids, splits }));
  if (rows.some(row => refundCents(row.actual_amount) === null || row.splits.some(split => refundCents(split.amount) === null))) return true;
  return JSON.stringify(shape(rows)) !== JSON.stringify(shape(refundDraftFromRead(data)));
}
export function refundEvidenceError(rows: GlobalRefundMovementInput[], data: GlobalRefundCurrentRead, evidence?: RefundEvidenceDraft): string | null {
  for (const row of rows) {
    const positive = refundPositiveSplits(row);
    const saved = data.movements.find(item => item.id === row.id);
    for (const split of positive) {
      const source = data.sources.find(item => item.source_allocation_id === split.source_allocation_id && item.origin_execution_id === split.origin_execution_id);
      if (!source) return "Revisa la identidad de la fuente original.";
      const note = refundLineNote(evidence, row.id, source);
      const unchanged = saved?.justification === row.justification && saved?.actual_amount === refundDecimal(refundCents(row.actual_amount) ?? ZERO)
        && saved.splits.some(item => item.source_allocation_id === split.source_allocation_id && item.origin_execution_id === split.origin_execution_id && refundCents(item.amount) === refundCents(split.amount));
      if (note !== null ? !note.trim() || note.trim().length > 1000 : !unchanged) return "Completa la justificación de cada línea positiva (máximo 1000 caracteres).";
      if (!row.document_ids.some(id => {
        const coverage = refundDocumentCoverage(evidence, row.id, id);
        return coverage.scope === "GLOBAL" || coverage.source_allocation_ids.includes(split.source_allocation_id);
      })) return "Cada línea positiva necesita una constancia aplicable.";
    }
    for (const id of row.document_ids) {
      const coverage = refundDocumentCoverage(evidence, row.id, id);
      if (coverage.scope === "SPECIFIC" && (!coverage.source_allocation_ids.length || coverage.source_allocation_ids.some(sourceId => !positive.some(split => split.source_allocation_id === sourceId))))
        return "Revisa las líneas seleccionadas de la constancia: una línea fue excluida. Ajusta el alcance explícitamente.";
    }
  }
  return null;
}

/** Importes de entrada en centavos: nunca redondear ni aceptar exponentes. */
export function refundCents(value: string): bigint | null {
  if (!/^(0|[1-9]\d{0,9})([.,]\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(/[.,]/);
  return BigInt(whole) * HUNDRED + BigInt(fraction.padEnd(2, "0"));
}

/** Permite estados de edición incompletos, sin eliminar ni convertir caracteres. */
export function isRefundAmountEntry(value: string): boolean {
  return value === "" || /^(0|[1-9]\d{0,9})([.,]\d{0,2})?$/.test(value);
}

export function refundDecimal(value: bigint): string {
  const sign = value < ZERO ? "-" : "";
  const absolute = value < ZERO ? -value : value;
  return `${sign}${absolute / HUNDRED}.${(absolute % HUNDRED).toString().padStart(2, "0")}`;
}

export function refundDraftFromRead(data: GlobalRefundCurrentRead): GlobalRefundMovementInput[] {
  return data.movements.map(row => ({ id: row.id, actual_amount: row.actual_amount, justification: row.justification,
    ...(row.operation_reference !== null ? { operation_reference: row.operation_reference } : {}),
    document_ids: [...row.document_ids], splits: row.splits.map(({ source_allocation_id, origin_execution_id, amount }) => ({ source_allocation_id, origin_execution_id, amount })) }));
}

export function refundSourceLabel(source: GlobalRefundSourceRead, index: number): string {
  return [source.line_code || `Fuente POA ${index + 1}`, source.resource_description].filter(Boolean).join(" · ");
}

/** Solo acoplar una fuente explícita y un reparto nuevo o ya coincidente. */
export function singleRefundSource(row: GlobalRefundMovementInput, data: GlobalRefundReadBase): GlobalRefundSourceRead | null {
  if (data.sources.length !== 1) return null;
  const source = data.sources[0];
  if (source.currency !== data.currency) return null;
  // Excluir temporalmente la única línea no rompe su acoplamiento al reañadirla.
  if (!row.splits.length && (refundCents(row.actual_amount) === ZERO
    || row.actual_amount === "" && !data.movements.some(saved => saved.id === row.id))) return source;
  const split = row.splits[0];
  if (row.splits.length !== 1 || split.source_allocation_id !== source.source_allocation_id || split.origin_execution_id !== source.origin_execution_id) return null;
  const amount = refundCents(row.actual_amount);
  return amount !== null && amount === refundCents(split.amount)
    || isRefundAmountEntry(row.actual_amount) && row.actual_amount === split.amount ? source : null;
}

/** El tope es TOTAL: descontar solo otras operaciones, nunca el saldo neto del GET. */
export function refundSourceAvailable(source: GlobalRefundSourceRead, row: GlobalRefundMovementInput, rows: GlobalRefundMovementInput[]): bigint | null {
  let available = refundCents(source.required_return_amount);
  if (available === null) return null;
  for (const split of rows.filter(other => other.id !== row.id).flatMap(other => other.splits)) {
    if (split.source_allocation_id !== source.source_allocation_id) continue;
    const amount = refundCents(split.amount);
    if (split.origin_execution_id !== source.origin_execution_id || amount === null) return null;
    available -= amount;
  }
  return available;
}

/** No deducir adopción de un ALLOCATION a partir de una línea destino. */
export function eligibleRefundProof(document: RequestDocument, requestId: string, movementId: string, baseline: GlobalRefundReadBase): boolean {
  if (document.payment_request_id !== requestId || document.document_category !== "RETURN_PROOF"
    || document.document_purpose != null || document.deleted_at || document.upload_status !== "PERMANENT") return false;
  if (document.scope_type === "REQUEST" && !document.request_allocation_id) return true;
  return document.scope_type === "ALLOCATION" && baseline.movements.some(row => row.id === movementId
    && row.document_ids.includes(document.id) && row.splits.some(split => baseline.sources.some(source =>
      source.source_allocation_id === split.source_allocation_id && source.origin_execution_id === split.origin_execution_id)));
}

export function refundDraftError(rows: GlobalRefundMovementInput[], data: GlobalRefundReadBase, documents: RequestDocument[], requestId: string,
  proofEligible = (document: RequestDocument, movementId: string) => eligibleRefundProof(document, requestId, movementId, data)): string | null {
  if (rows.length > 50) return "Máximo 50 operaciones por informe.";
  if (rows.reduce((count, row) => count + row.splits.length, 0) > 250) return "Máximo 250 distribuciones por informe.";
  if (!data.refund_id && !rows.length) return "Agrega una operación bancaria real.";
  const proofs = new Set<string>();
  const totals = new Map<string, bigint>();
  let registered = ZERO;
  for (const row of rows) {
    const amount = refundCents(row.actual_amount);
    if (amount === null || amount <= ZERO) return "Ingresa un importe positivo con hasta dos decimales.";
    if (!row.justification.trim() || row.justification.length > 1000) return "Completa la justificación (máximo 1000 caracteres).";
    if ((row.operation_reference?.length ?? 0) > 200) return "La referencia admite hasta 200 caracteres.";
    if (!row.document_ids.length || row.document_ids.length > 5) return "Selecciona entre 1 y 5 constancias por operación.";
    for (const id of row.document_ids) {
      if (proofs.has(id)) return "Una constancia no puede vincularse a dos operaciones.";
      const document = documents.find(doc => doc.id === id);
      if (!document || !proofEligible(document, row.id)) return "Revisa las constancias: alguna ya no es elegible.";
      proofs.add(id);
    }
    let distributed = ZERO;
    const sources = new Set<string>();
    for (const split of row.splits) {
      const source = data.sources.find(item => item.source_allocation_id === split.source_allocation_id && item.origin_execution_id === split.origin_execution_id);
      const assigned = refundCents(split.amount);
      if (!source || sources.has(split.source_allocation_id) || assigned === null || assigned <= ZERO) return "Revisa la distribución entre fuentes originales.";
      sources.add(split.source_allocation_id);
      distributed += assigned;
      totals.set(split.source_allocation_id, (totals.get(split.source_allocation_id) ?? ZERO) + assigned);
    }
    if (distributed !== amount) return "Distribuye exactamente el importe de cada operación entre las fuentes originales.";
    registered += amount;
  }
  if (registered > BigInt(data.required.replace(".", ""))) return REFUND_TOTAL_CAP_MESSAGE;
  if (data.sources.some(source => (totals.get(source.source_allocation_id) ?? ZERO) > BigInt(source.required_return_amount.replace(".", "")))) return REFUND_LINE_CAP_MESSAGE;
  return null;
}

/** Propuesta explícita de atribución, no cálculo de financiación ni de requerido. */
export function proposeRefundSplits(row: GlobalRefundMovementInput, rows: GlobalRefundMovementInput[], data: GlobalRefundReadBase): GlobalRefundMovementInput["splits"] {
  let unassigned = refundCents(row.actual_amount);
  if (unassigned === null || unassigned <= ZERO) return row.splits;
  const splits: GlobalRefundMovementInput["splits"] = [];
  for (const source of data.sources) {
    const used = rows.filter(other => other.id !== row.id).flatMap(other => other.splits)
      .filter(split => split.source_allocation_id === source.source_allocation_id)
      .reduce((sum, split) => sum + (refundCents(split.amount) ?? ZERO), ZERO);
    const available = BigInt(source.required_return_amount.replace(".", "")) - used;
    const amount = available < unassigned ? available : unassigned;
    if (amount > ZERO) {
      splits.push({ source_allocation_id: source.source_allocation_id, origin_execution_id: source.origin_execution_id, amount: refundDecimal(amount) });
      unassigned -= amount;
    }
  }
  return splits;
}

/** Identidad estable del comando sin depender del orden de selección de archivos. */
export function canonicalRefundDraft(rows: GlobalRefundMovementInput[]): GlobalRefundMovementInput[] {
  return rows.map(({ operation_reference, ...row }) => ({ ...row,
    ...(operation_reference?.trim() ? { operation_reference } : {}), actual_amount: refundDecimal(refundCents(row.actual_amount)!),
    document_ids: [...row.document_ids].sort(), splits: row.splits.map(split => ({ ...split, amount: refundDecimal(refundCents(split.amount)!) }))
      .sort((a, b) => a.source_allocation_id.localeCompare(b.source_allocation_id)) })).sort((a, b) => a.id.localeCompare(b.id));
}
