import { toMoneyCents } from "@/lib/requests";
import {
  REQUEST_DOCUMENT_CATEGORY, REQUEST_DOCUMENT_PURPOSE, REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_RECEIPT_CLASSIFICATION_REASON, REQUEST_RECEIPT_TYPE, REQUEST_RENDITION_ROW_TYPE,
  type RequestDocument, type RequestReceiptReview, type RequestRenditionRow,
} from "@/types/requests";

export function isFileManualCategory(document: RequestDocument): boolean {
  const category = document.document_category_normalized && document.document_category_normalized !== REQUEST_DOCUMENT_CATEGORY.OTHER
    ? document.document_category_normalized : document.document_category;
  return category === REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT
    || category === REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT
    || category === REQUEST_DOCUMENT_CATEGORY.OTHER;
}

export function fileManualBlockReason(review?: RequestReceiptReview): string | null {
  if (!review) return null;
  if (review.receipt.confirmed_at) return "Este comprobante ya tiene una lectura confirmada. Conserva su revisión e inclusión en el informe.";
  if (review.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.FISCAL_MATCH
    || review.duplicate_candidates.length > 0 || review.receipt.duplicate_status === "DUPLICATE_CONFIRMED")
    return "Existe una coincidencia fiscal. Revisa el duplicado antes de registrar el gasto.";
  if (review.receipt.receipt_type === REQUEST_RECEIPT_TYPE.INVOICE
    || review.receipt.receipt_type === REQUEST_RECEIPT_TYPE.SALES_RECEIPT)
    return "El archivo tiene una clasificación fiscal. Revisa sus datos antes de continuar.";
  return null;
}

export function isFileManualEligible(document: RequestDocument, review?: RequestReceiptReview): boolean {
  return isFileManualCategory(document) && !document.deleted_at
    && document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT
    && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA && !fileManualBlockReason(review);
}

export function strictExpenseAmount(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const cents = toMoneyCents(value.trim());
  return cents !== null && Number.isSafeInteger(cents) && cents > 0 ? cents / 100 : null;
}

export function isStrictExpenseDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// El informe sólo expone filas activas; incluye también las filas fiscales.
export function hasUniqueFileRow(row: RequestRenditionRow, rows: RequestRenditionRow[]): boolean {
  const matches = rows.filter(item => item.request_document_id === row.request_document_id);
  return matches.length === 1 && matches[0].id === row.id;
}

// La fila aceptada conserva su sustento y moneda nativa; no implica confirmación OCR.
export function isAcceptedFileManualRow(row: RequestRenditionRow, document: RequestDocument, currency: string | null, review: RequestReceiptReview | undefined, rows: RequestRenditionRow[]): boolean {
  return hasUniqueFileRow(row, rows) && isFileManualEligible(document, review) && row.row_type === REQUEST_RENDITION_ROW_TYPE.MANUAL_EXTRA
    && row.source_snapshot?.provenance === "FILE_MANUAL_V1"
    && row.source_snapshot.source === "MANUAL_EXTRA"
    && row.request_document_id === document.id && row.request_id === document.payment_request_id
    && !row.request_receipt_id && !row.request_ocr_extraction_id
    && row.currency === currency && (currency === "PEN" || currency === "USD")
    && row.source_snapshot.document_id === document.id
    && row.source_snapshot.request_allocation_id === row.request_allocation_id
    && row.source_snapshot.currency === currency && Boolean(row.request_allocation_id)
    && (!document.request_allocation_id || document.request_allocation_id === row.request_allocation_id)
    && isStrictExpenseDay(row.purchase_date) && Boolean(row.provider_name.trim() && row.detail.trim())
    && strictExpenseAmount(String(row.amount)) !== null;
}
