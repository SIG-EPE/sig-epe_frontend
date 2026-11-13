import type { RequestReceiptReview, RequestRenditionRow, ReceiptSourceConfirmation } from "@/types/requests";

// La clasificación del servidor es evidencia de lectura, nunca permiso de escritura.
export function coherentReceiptSource(review: RequestReceiptReview, requestId: string): ReceiptSourceConfirmation | null {
  const source = review.source_confirmation;
  return source?.classification === "COHERENT_INCLUDED" && source.request_id === requestId
    && review.receipt.request_id === requestId && source.receipt_id === review.receipt.id
    && Boolean(source.document_id) && source.document_id === review.receipt.document_id
    && Boolean(source.report_id && source.row_id) ? source : null;
}

export function coherentRowSource(row: RequestRenditionRow, receipts: RequestReceiptReview[], requestId: string, reportId?: string): ReceiptSourceConfirmation | null {
  const matches = receipts.filter(review => review.receipt.id === row.request_receipt_id);
  if (matches.length !== 1 || row.request_id !== requestId) return null;
  const source = coherentReceiptSource(matches[0], requestId);
  return source && source.row_id === row.id && source.report_id === reportId
    && source.document_id === row.request_document_id ? source : null;
}
