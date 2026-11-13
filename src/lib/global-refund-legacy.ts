import { eligibleRefundProof, refundCents, refundDecimal, refundDraftError } from "./global-refund-draft";
import type { GlobalRefundLegacyConversion, GlobalRefundLegacyRead, GlobalRefundLegacyReference, GlobalRefundMovementInput } from "@/types/global-refund";
import type { RequestDocument, RequestRenditionAllocationCoverage } from "@/types/requests";

export const LEGACY_SNAPSHOT_BLOCKER = "Activación bloqueada: falta el snapshot autorizado o el detalle de los registros anteriores. Consulta el estado vigente antes de conciliar.";

export function legacyRefundDetails(data: GlobalRefundLegacyRead): Required<GlobalRefundLegacyReference>[] | null {
  if (!data.legacy_snapshot_fingerprint || !/^[a-f0-9]{64}$/.test(data.legacy_snapshot_fingerprint)
    || data.legacy_references.length !== data.legacy_count || !data.legacy_count) return null;
  if (!data.legacy_references.every(row => typeof row.amount === "string" && refundCents(row.amount) !== null
    && row.currency === data.currency && typeof row.justification === "string" && typeof row.status === "string"
    && typeof row.document_id === "string" && typeof row.settlement_allocation_id === "string"
    && typeof row.source_allocation_id === "string" && typeof row.origin_execution_id === "string"
    && data.sources.filter(source => source.source_allocation_id === row.source_allocation_id
      && source.origin_execution_id === row.origin_execution_id).length === 1)) return null;
  return data.legacy_references as Required<GlobalRefundLegacyReference>[];
}

/** Atribución exacta por FK del servidor; no propone fuentes por saldo ni etiqueta. */
export function legacyRefundSplits(data: GlobalRefundLegacyRead, ids: string[]): GlobalRefundMovementInput["splits"] {
  const records = legacyRefundDetails(data);
  if (!records) return [];
  const splits: GlobalRefundMovementInput["splits"] = [];
  for (const id of ids) {
    const record = records.find(row => row.id === id);
    if (!record?.source_allocation_id) return [];
    const previous = splits.find(split => split.source_allocation_id === record.source_allocation_id);
    const amount = refundCents(record.amount)!;
    if (previous) previous.amount = refundDecimal(refundCents(previous.amount)! + amount);
    else splits.push({ source_allocation_id: record.source_allocation_id, origin_execution_id: record.origin_execution_id, amount: refundDecimal(amount) });
  }
  return splits.sort((a, b) => a.source_allocation_id.localeCompare(b.source_allocation_id));
}

/** Preparación local exclusivamente. Nunca convierte importes por línea en dinero bancario. */
export function legacyRefundPreparationError(data: GlobalRefundLegacyRead, coverage: RequestRenditionAllocationCoverage[],
  rows: GlobalRefundMovementInput[], conversion: GlobalRefundLegacyConversion, documents: RequestDocument[], requestId: string): string | null {
  const records = legacyRefundDetails(data);
  if (!records || conversion.expected_snapshot_fingerprint !== data.legacy_snapshot_fingerprint) return LEGACY_SNAPSHOT_BLOCKER;
  const ids = records.map(item => item.id);
  const references = data.legacy_references.map(item => item.id);
  if (data.refund_id !== null || data.revision !== "0" || !data.legacy_count || ids.length !== data.legacy_count
    || references.length !== data.legacy_count || new Set(ids).size !== ids.length || new Set(references).size !== references.length
    || references.some(id => !ids.includes(id))) return "Los registros anteriores no coinciden con la lectura global vigente. Actualiza el informe y la devolución.";
  if (!data.source_fingerprint || !data.reconciliation_required || data.captured_plan_fingerprint !== null)
    return "La fuente vigente no permite preparar esta conciliación.";
  if (!conversion.justification.trim() || conversion.justification.length > 1000) return "Explica la conciliación de los registros anteriores (máximo 1000 caracteres).";
  const assigned = conversion.groups.flatMap(group => group.legacy_record_ids);
  if (new Set(conversion.groups.map(group => group.movement_id)).size !== conversion.groups.length
    || conversion.groups.some(group => !group.legacy_record_ids.length || group.legacy_record_ids.length > 250 || !rows.some(row => row.id === group.movement_id))
    || assigned.length !== ids.length || new Set(assigned).size !== ids.length || assigned.some(id => !ids.includes(id)))
    return "Asigna cada registro anterior exactamente una vez a una operación bancaria real.";
  for (const group of conversion.groups) {
    const row = rows.find(row => row.id === group.movement_id)!;
    if (group.legacy_record_ids.some(id => !row.document_ids.includes(records.find(item => item.id === id)!.document_id!)))
      return "Conserva las constancias de todos los registros asignados a su operación.";
    const selected = records.filter(record => group.legacy_record_ids.includes(record.id));
    if (selected.some(record => (refundCents(record.amount) ?? BigInt(0)) <= BigInt(0))
      || refundCents(row.actual_amount) !== selected.reduce((sum, record) => sum + refundCents(record.amount)!, BigInt(0)))
      return "Los registros seleccionados deben reconciliarse; diferencia requiere revisión. No reduzcas importes anteriores para ajustarlos a una transferencia.";
    const expected = legacyRefundSplits(data, group.legacy_record_ids);
    if (row.splits.length !== expected.length || expected.some(split => !row.splits.some(actual => actual.source_allocation_id === split.source_allocation_id
      && actual.origin_execution_id === split.origin_execution_id && refundCents(actual.amount) === refundCents(split.amount))))
      return "Conserva la distribución exacta de los registros seleccionados entre sus fuentes originales; diferencia requiere revisión.";
  }
  return refundDraftError(rows, data, documents, requestId, (document, movementId) => {
    if (eligibleRefundProof(document, requestId, movementId, data)) return true;
    return document.payment_request_id === requestId && document.scope_type === "ALLOCATION"
      && document.document_category === "RETURN_PROOF" && document.document_purpose == null && !document.deleted_at && document.upload_status !== "FAILED"
      && records.some(item => item.document_id === document.id && item.settlement_allocation_id === document.request_allocation_id)
      && records.some(item => item.document_id === document.id
        && conversion.groups.some(group => group.movement_id === movementId && group.legacy_record_ids.includes(item.id)));
  });
}
