import type { GlobalRefundCurrentRead, GlobalRefundLegacyRead, GlobalRefundReadBase, GlobalRefundSourceRead } from "@/types/global-refund";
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

/** Lectura real del servidor: devolución de 100.00 todavía sin registro G2. */
export function emptyRefund(): GlobalRefundCurrentRead {
  return { ...refundReadFacts(), refund_id: null, revision: "0", report_revision: "a".repeat(64), currency: "PEN", required: "100.00",
    registered: "0.00", pending: "100.00", legacy_blocked: false, legacy_count: 0, movements: [], can_finalize: false,
    accepted_rows_coherent: true, coherence: { state: "COHERENT", accepted_rows_coherent: true, rows: [] },
    status: "PENDING", blockers: [], can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY" };
}

/**
 * Lectura real del servidor para EXACT o EXCESS sin registro de devolución:
 * puede finalizar y generar; solo puede enviar con el informe generado vigente.
 */
export function noRefundRead(outcome: "EXACT" | "EXCESS", generated = false): GlobalRefundCurrentRead {
  return { ...emptyRefund(), current_outcome: outcome, sources: [refundSource("A", "0.00"), refundSource("B", "0.00")],
    required: "0.00", registered: "0.00", pending: "0.00", status: "NOT_REQUIRED", can_finalize: true,
    can_generate_report: true, can_send: generated, export_blocker: null };
}

/**
 * Lectura real del servidor de una devolución G2 registrada con su constancia.
 * Completa solo cuando registrado = requerido; enviar exige además el informe
 * generado con esa misma devolución.
 */
export function registeredRefundRead({ required = "100.00", registered = "100.00", pending = "0.00", generated = true } = {}): GlobalRefundCurrentRead {
  const complete = pending === "0.00";
  return { ...emptyRefund(), current_outcome: "RETURN", refund_id: "refund-1", revision: "1", captured_plan_fingerprint: "b".repeat(64),
    required, registered, pending, status: complete ? "COMPLETE" : "PENDING", can_finalize: complete, can_generate_report: complete,
    can_send: complete && generated, export_blocker: complete ? null : "GLOBAL_REFUND_NOT_READY",
    movements: [{ id: "movement-1", actual_amount: registered, justification: "Transferencia del saldo no usado", operation_reference: null,
      document_ids: ["refund-proof-1"], splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: registered, amount_pen: registered }] }] };
}

/** Lectura real del servidor cuando solo existen devoluciones anteriores por línea (sin registro G2). */
export function legacyRefundRead(required = "100.00", legacyCount = 1): GlobalRefundLegacyRead {
  return { ...refundReadFacts(), current_outcome: "RETURN", refund_id: null, revision: "0", report_revision: "a".repeat(64), currency: "PEN",
    required, legacy_blocked: true, legacy_count: legacyCount, legacy_references: [], movements: [], can_finalize: false,
    reconciliation_required: true };
}

export function refundProof(id: string, overrides: Partial<RequestDocument> = {}): RequestDocument {
  return { id, payment_request_id: "request", scope_type: "REQUEST", request_allocation_id: null, document_category: "RETURN_PROOF",
    document_purpose: null, safe_filename: "Constancia.pdf", original_filename: "Constancia.pdf", mime_type: "application/pdf",
    size_bytes: 20, storage_provider: "LOCAL", upload_status: "SYNCED", created_at: "2026-10-21", ...overrides };
}
