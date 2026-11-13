import type { GlobalRefundCurrentRead, GlobalRefundReadBase, GlobalRefundSourceRead } from "@/types/global-refund";
import type { RequestDocument } from "@/types/requests";

export function refundSource(code: string, cap = "50.00"): GlobalRefundSourceRead {
  return { source_allocation_id: `source-${code}`, origin_execution_id: `execution-${code}`, budget_planning_line_id: `poa-${code}`,
    line_code: code, resource_description: `Recurso ${code}`, org_unit_id: "unit", fiscal_year: 2026, currency: "PEN",
    original_amount: "200.00", original_amount_pen: "200.00", required_return_amount: cap, required_return_amount_pen: cap,
    registered_return_amount: "0.00", remaining_return_amount: cap };
}

export function refundReadFacts(): Pick<GlobalRefundReadBase, "plan_fingerprint" | "captured_plan_fingerprint" | "source_fingerprint" | "reconciliation_required" | "sources"> {
  return { plan_fingerprint: "b".repeat(64), captured_plan_fingerprint: null, source_fingerprint: "c".repeat(64), reconciliation_required: false,
    sources: [refundSource("A", "0.00"), refundSource("B", "0.00"), refundSource("C"), refundSource("D")] };
}

export function emptyRefund(): GlobalRefundCurrentRead {
  return { ...refundReadFacts(), refund_id: null, revision: "0", report_revision: "a".repeat(64), currency: "PEN", required: "100.00",
    registered: "0.00", pending: "100.00", legacy_blocked: false, legacy_count: 0, movements: [], can_finalize: false,
    accepted_rows_coherent: true, coherence: { state: "COHERENT", accepted_rows_coherent: true, rows: [] },
    status: "PENDING", blockers: [], can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY" };
}

export function refundProof(id: string, overrides: Partial<RequestDocument> = {}): RequestDocument {
  return { id, payment_request_id: "request", scope_type: "REQUEST", request_allocation_id: null, document_category: "RETURN_PROOF",
    document_purpose: null, safe_filename: "Constancia.pdf", original_filename: "Constancia.pdf", mime_type: "application/pdf",
    size_bytes: 20, storage_provider: "LOCAL", upload_status: "SYNCED", created_at: "2026-10-21", ...overrides };
}
