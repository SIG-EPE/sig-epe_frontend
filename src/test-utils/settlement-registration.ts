import { SETTLEMENT_PREPARATION_STEP, type BuildSettlementPreparationVmInput } from "@/lib/settlement-preparation-vm";
import type { RequestAllocation, RequestDocument, RequestReceiptReview, RequestRenditionRow } from "@/types/requests";

// Seis archivos distintos en cuatro POA; solo los dos manuales están incluidos.
export function makeSettlementRegistrationInput(): BuildSettlementPreparationVmInput {
  const documents: RequestDocument[] = ["a", "b", "c", "d", "manual-a", "manual-c"].map((id, index) => ({
    id, payment_request_id: "registration-request", request_allocation_id: index < 4 ? id : id.slice(-1),
    document_category: index < 4 ? "INVOICE" : index === 4 ? "CASH_RECEIPT" : "PROFESSIONAL_FEE_RECEIPT",
    safe_filename: `${id}.pdf`, original_filename: `${id}.pdf`, mime_type: "application/pdf",
    size_bytes: 100, storage_provider: "DRIVE", upload_status: "PERMANENT", created_at: "2026-10-23T00:00:00Z",
  }));
  const receipts: RequestReceiptReview[] = documents.slice(0, 4).map(document => ({
    receipt: {
      id: `receipt-${document.id}`, request_id: document.payment_request_id,
      request_allocation_id: document.request_allocation_id ?? null, document_id: document.id, receipt_type: "INVOICE",
      issuer_document_type: "RUC", issuer_document_number: "20123456789", issuer_name: "Proveedor de prueba",
      series: "F001", number: document.id, issue_date: "2026-10-23", amount: 10, currency: "PEN",
      duplicate_status: "UNIQUE", ocr_status: "COMPLETED", corrected_fields: null,
      confirmed_by_id: "test-user", confirmed_at: "2026-10-23T00:00:00Z",
    }, latest_extraction: null, duplicate_candidates: [],
  }));
  const rows: RequestRenditionRow[] = documents.slice(4).map(document => ({
    id: `row-${document.id}`, report_id: "registration-report", request_id: document.payment_request_id,
    request_allocation_id: document.request_allocation_id!, request_document_id: document.id,
    request_receipt_id: null, request_ocr_extraction_id: null, row_type: "MANUAL_EXTRA",
    purchase_date: "2026-10-23", provider_name: "Proveedor de prueba", receipt_number: null,
    detail: "Gasto registrado", amount: 10, currency: "PEN", review_status: "CONFIRMED",
    source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: document.id,
      request_allocation_id: document.request_allocation_id!, currency: "PEN" },
    created_at: "2026-10-23T00:00:00Z", updated_at: "2026-10-23T00:00:00Z",
  }));
  return {
    request: { id: "registration-request", status: "DRAFT", currency: "PEN", allocations: ["a", "b", "c", "d"].map((id): RequestAllocation => ({
      id, budget_planning_line_id: `poa-${id}`, amount: 15, currency: "PEN", budget_month: 10,
      payment_request_id: "registration-request", fiscal_year: 2026, org_unit_id: "test-unit", sort_order: 1,
      budgetPlanningLine: null, planning_line: null, org_unit: null, documents: [], payment_execution: null,
    })) },
    activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, documents, receipts,
    report: {
      id: "registration-report", request_id: "registration-request", status: "DRAFT", total_amount: 20,
      currency: "PEN", settlement_report_document_id: null, drive_sync_status: "PENDING", drive_sync_error: null,
      submitted_at: null, exported_at: null, rows,
      totals: { total_amount: 20, by_allocation: [], missing_allocations: ["b", "d"] },
      allocation_coverage: [],
    },
    resourcesReady: true, requestDataComplete: true, documentChecklistComplete: true,
  };
}
