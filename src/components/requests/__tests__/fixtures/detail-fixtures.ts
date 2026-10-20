import type { RequestDetail, RequestDetailPayment } from "@/types/requests";
import { makeEditor } from "./editor-fixtures";

/** DTO DETAIL sin colecciones FULL ni conversiones a PaymentRequest. */
export function makeDetail(overrides: Partial<RequestDetail> = {}): RequestDetail {
  return {
    ...makeEditor(), view: "detail", allocations: [], observations: [], statusHistory: [], payment: null,
    submitted_at: null, observed_at: null, approved_at: null, rejected_at: null, paid_at: null,
    disbursed_at: null, amount_disbursed: null,
    request_assignee_id: null, request_assigned_at: null, request_assignment_version: "0",
    payment_assignee_id: null, payment_assigned_at: null, payment_assignment_version: "0",
    rexan_assignee_id: null, rexan_assigned_at: null, rexan_assignment_version: "0",
    requestAssignee: null, paymentAssignee: null, rexanAssignee: null, rexanClassifiedBy: null,
    ...overrides,
  };
}

export function makeDetailPayment(overrides: Partial<RequestDetailPayment> = {}): RequestDetailPayment {
  return {
    id: "payment-1", payment_request_id: "request-secret", paid_at: "2026-09-15T10:00:00Z",
    operation_reference: null, amount_paid: 100, proof_document_id: null, proofDocument: null,
    amount_pen: null, final_fx_rate: null, final_fx_confirmed_at: null, final_fx_confirmed_by_id: null,
    ...overrides,
  };
}
