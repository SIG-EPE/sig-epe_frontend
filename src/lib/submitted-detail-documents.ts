import { isAcceptedFileManualRow } from "@/lib/file-manual-expense";
import { REQUEST_DOCUMENT_CATEGORY, REQUEST_DOCUMENT_UPLOAD_STATUS, REQUEST_RENDITION_ROW_REVIEW_STATUS,
  type RequestDocument, type RequestReceiptReview, type RequestRenditionReport, type RequestRenditionRow } from "@/types/requests";

/** Proyección de lectura: la asignación guardada en la fila prevalece sobre el ámbito histórico del archivo. */
export function getDetailManualRow(requestId: string, currency: string | null, document: RequestDocument,
  report: RequestRenditionReport | null | undefined, review?: RequestReceiptReview): RequestRenditionRow | undefined {
  if (report?.request_id !== requestId || document.payment_request_id !== requestId || report.currency !== currency
    || !Array.isArray(report.rows)) return undefined;
  const rows = report.rows.filter(row => row.request_document_id === document.id);
  if (rows.length !== 1) return undefined;
  const row = rows[0];
  if (row.report_id !== report.id || row.request_id !== requestId || ("deleted_at" in row && row.deleted_at)
    || ![REQUEST_RENDITION_ROW_REVIEW_STATUS.REVIEWED, REQUEST_RENDITION_ROW_REVIEW_STATUS.SUBMIT_READY].some(status => status === row.review_status)) return undefined;
  // No modifica el documento ni relaja la validación del editor. Un ámbito ALLOCATION
  // antiguo puede pertenecer al anticipo; el snapshot de la fila identifica el destino.
  return isAcceptedFileManualRow(row, { ...document, request_allocation_id: null }, currency, review, report.rows) ? row : undefined;
}

export function partitionDetailReports(requestId: string, documents: RequestDocument[], report: RequestRenditionReport | null | undefined) {
  const reports = documents.filter(document => document.payment_request_id === requestId && !document.deleted_at
    && document.document_category === REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT);
  const current = report?.request_id === requestId ? reports.find(document => document.id === report.settlement_report_document_id
    && document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT && document.metadata_json?.report_id === report.id) : undefined;
  return { current, historical: reports.filter(document => document.id !== report?.settlement_report_document_id) };
}
