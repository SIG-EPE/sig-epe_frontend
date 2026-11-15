import { describe, expect, it, vi } from "vitest";

import { ROLE_CODE } from "@/lib/constants";
import {
  previewRefundRetirement,
  RetirementContextError,
  type RetirementContext,
  type RetirementIO,
  type RetirementSnapshot,
} from "@/lib/global-refund-retirement";
import { canManageRequestDocuments, getRequestDocumentPermissionMessage } from "@/lib/requests";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import {
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestRenditionReport,
  type RequestStatus,
  type SettlementContextResponse,
} from "@/types/requests";

// En sus solicitudes propias, admin y auditor tienen los mismos permisos que un
// solicitante dueño, ni más ni menos; las ajenas solo las consultan.
const OWNER_ROLES = [ROLE_CODE.SOLICITANTE_EPE, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] as const;
const OVERSIGHT_ROLES = [ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] as const;
const GIOF_ROLES = [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER] as const;
const EDITABLE: readonly RequestStatus[] = [REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED];
const LOCKED: readonly RequestStatus[] = [REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID];
const TERMINAL: readonly RequestStatus[] = [REQUEST_STATUS.REJECTED, REQUEST_STATUS.CLOSED, REQUEST_STATUS.VOIDED];
const REQUEST_TYPES = [REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT, REQUEST_TYPE.ADVANCE_SETTLEMENT] as const;
const OWNER = "owner-1";
const OWNER_LOCKED_MESSAGE = "Como solicitante titular, solo puedes modificar documentos en borrador u observación.";
const FOREIGN_READ_MESSAGE = "Tu rol solo permite consultar los documentos de solicitudes de otras personas.";
const TERMINAL_MESSAGE = "La solicitud está en un estado final y sus documentos ya no pueden modificarse.";

type DocumentRequest = Pick<PaymentRequest, "requester_id" | "request_type" | "giof_work">;
function makeRequest(requestType: (typeof REQUEST_TYPES)[number], requesterId = OWNER): DocumentRequest {
  return { requester_id: requesterId, request_type: requestType, giof_work: undefined };
}

describe("document management parity for request owners", () => {
  it.each(OWNER_ROLES)("%s owner manages documents only in borrador u observación", role => {
    for (const requestType of REQUEST_TYPES) {
      for (const status of EDITABLE)
        expect(canManageRequestDocuments(role, status, makeRequest(requestType), OWNER), `${requestType}/${status}`).toBe(true);
      for (const status of LOCKED)
        expect(canManageRequestDocuments(role, status, makeRequest(requestType), OWNER), `${requestType}/${status}`).toBe(false);
    }
  });

  it.each(OWNER_ROLES)("%s owner is told that only borrador u observación allow changes", role => {
    for (const requestType of REQUEST_TYPES) {
      for (const status of EDITABLE)
        expect(getRequestDocumentPermissionMessage(role, status, makeRequest(requestType), OWNER), `${requestType}/${status}`).toBeNull();
      for (const status of LOCKED)
        expect(getRequestDocumentPermissionMessage(role, status, makeRequest(requestType), OWNER), `${requestType}/${status}`)
          .toBe(OWNER_LOCKED_MESSAGE);
    }
  });

  it.each(OWNER_ROLES)("%s owner keeps final states closed", role => {
    for (const status of TERMINAL) {
      expect(canManageRequestDocuments(role, status, makeRequest(REQUEST_TYPE.ADVANCE), OWNER), status).toBe(false);
      expect(getRequestDocumentPermissionMessage(role, status, makeRequest(REQUEST_TYPE.ADVANCE), OWNER), status).toBe(TERMINAL_MESSAGE);
    }
  });

  it.each(OVERSIGHT_ROLES)("%s stays read-only on requests it does not own", role => {
    for (const status of [...EDITABLE, ...LOCKED]) {
      const request = { ...makeRequest(REQUEST_TYPE.ADVANCE, "someone-else"), giof_work: { canEdit: true } } as DocumentRequest;
      expect(canManageRequestDocuments(role, status, request, OWNER), status).toBe(false);
      expect(getRequestDocumentPermissionMessage(role, status, request, OWNER), status).toBe(FOREIGN_READ_MESSAGE);
    }
  });

  it("an assigned GIOF editor still manages documents of a submitted request it does not own", () => {
    const request = { ...makeRequest(REQUEST_TYPE.ADVANCE, "someone-else"), giof_work: { canEdit: true } } as DocumentRequest;
    expect(canManageRequestDocuments(ROLE_CODE.GIOF_GESTOR, REQUEST_STATUS.SUBMITTED, request, OWNER)).toBe(true);
  });
});

const signal = () => new AbortController().signal;
function retirementHarness(context: Partial<RetirementContext>): RetirementIO {
  const current: RetirementContext = { requestId: "request", actorId: OWNER, ownerId: OWNER, role: ROLE_CODE.SOLICITANTE_EPE,
    epoch: "session-1", status: REQUEST_STATUS.OBSERVED, canWrite: true, ...context };
  const report = { id: "report", request_id: "request", currency: "PEN", status: "OBSERVED", rows: [], allocation_coverage: [],
    settlement_report_document_id: null, exported_at: null } as unknown as RequestRenditionReport;
  const settlement = { settlement: { id: "request", request_type: "ADVANCE_SETTLEMENT", currency: "PEN", status: "OBSERVED" },
    original_advance: { id: "advance" }, rexan: { outcome: "DEVOLUCION" } } as unknown as SettlementContextResponse;
  const snapshot: RetirementSnapshot = { report, settlement, documents: [refundProof("proof", { upload_status: "PERMANENT" })],
    refund: { ...emptyRefund(), current_outcome: "RETURN", sources: [refundSource("A", "42.00")], refund_id: "root", revision: "1",
      required: "42.00", registered: "42.00", pending: "0.00", evidence_contract_version: 2,
      evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true },
      movements: [{ id: "op42", actual_amount: "42.00", justification: "Devolución sintética", operation_reference: null, document_ids: ["proof"],
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00",
          justification: "Nota sintética", justification_inherited: false }],
        document_coverage: [{ document_id: "proof", scope: "SPECIFIC", source_allocation_ids: ["source-A"] }] }] } };
  return {
    currentContext: () => current,
    read: vi.fn(async () => structuredClone(snapshot)),
    patch: vi.fn(async () => ({ revision: "2" })),
    deleteDocument: vi.fn(async () => undefined),
    newKey: vi.fn(() => "stable-key"),
  };
}

describe("refund proof retirement parity for REXAN owners", () => {
  it.each(OWNER_ROLES)("%s owner can retire the refund proofs of its own REXAN", async role => {
    const io = retirementHarness({ role });
    await expect(previewRefundRetirement(io, signal())).resolves.toMatchObject({ documents: [expect.objectContaining({ id: "proof" })] });
  });

  it.each(OVERSIGHT_ROLES)("%s cannot retire refund proofs on a REXAN it does not own", async role => {
    const io = retirementHarness({ role, actorId: "oversight-1" });
    await expect(previewRefundRetirement(io, signal())).rejects.toThrow(RetirementContextError);
    expect(io.patch).not.toHaveBeenCalled();
    expect(io.deleteDocument).not.toHaveBeenCalled();
  });

  // El backend acepta al dueño de cualquier rol (global-refund.service.ts), también GIOF.
  it.each(GIOF_ROLES)("%s owner can retire the refund proofs of its own REXAN", async role => {
    const io = retirementHarness({ role });
    await expect(previewRefundRetirement(io, signal())).resolves.toMatchObject({ documents: [expect.objectContaining({ id: "proof" })] });
  });

  it.each(GIOF_ROLES)("%s cannot retire refund proofs on a REXAN it does not own", async role => {
    const io = retirementHarness({ role, actorId: "giof-1" });
    await expect(previewRefundRetirement(io, signal())).rejects.toThrow(RetirementContextError);
    expect(io.patch).not.toHaveBeenCalled();
    expect(io.deleteDocument).not.toHaveBeenCalled();
  });
});
