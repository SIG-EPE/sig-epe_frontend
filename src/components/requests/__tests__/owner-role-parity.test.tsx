import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FileManualExpenseDialog } from "@/components/requests/file-manual-expense-dialog";
import { RequestDocumentsCard } from "@/components/requests/request-documents-card";
import type { useRequestRenditionReport } from "@/hooks/use-requests";
import { api, ApiRequestError } from "@/lib/api-client";
import { ROLE_CODE } from "@/lib/constants";
import { clearQueryCache, setQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestDocument,
  type RequestRenditionReport,
  type RequestRenditionRow,
  type RequestStatus,
} from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";

const actions = vi.hoisted(() => ({ updateRow: vi.fn(), createManualRow: vi.fn() }));

vi.mock("@/lib/api-client", () => ({
  api: { get: vi.fn(), post: vi.fn(), postForm: vi.fn(), patch: vi.fn(), delete: vi.fn(), documentBlob: vi.fn() },
  ApiRequestError: class ApiRequestError extends Error {
    constructor(public status: number, public body: { statusCode: number; code?: string; message: string }) {
      super(body.message);
      this.name = "ApiRequestError";
    }
  },
}));
vi.mock("@/hooks/use-requests", async importOriginal => ({
  ...(await importOriginal<typeof import("@/hooks/use-requests")>()),
  useRequestRenditionReportActions: () => actions,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

// En sus solicitudes propias, admin y auditor tienen los mismos permisos que un
// solicitante dueño, ni más ni menos; las ajenas solo las consultan.
const OWNER_ROLES = [ROLE_CODE.SOLICITANTE_EPE, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] as const;
const OVERSIGHT_ROLES = [ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] as const;
const GIOF_ROLES = [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER] as const;
const EDITABLE: readonly RequestStatus[] = [REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED];
const LOCKED: readonly RequestStatus[] = [REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID];
const OWNER = "owner";
const OWNER_LOCKED_MESSAGE = "Como solicitante titular, solo puedes modificar documentos en borrador u observación.";
const FOREIGN_READ_MESSAGE = "Tu rol solo permite consultar los documentos de solicitudes de otras personas.";
const statusCases = (statuses: readonly RequestStatus[]) =>
  OWNER_ROLES.flatMap(role => statuses.map(status => ({ role, status })));

function actAs(id: string, role: string) {
  useAuthStore.setState({
    user: { id, firstName: "Persona", lastName: "Prueba", email: null, documentNumber: "00000000",
      onboardingCompleted: true, authSource: "LOCAL", role: { code: role, name: role } } as AuthUser,
    accessToken: "synthetic", isLoading: false,
  });
}

function makeRequest(status: RequestStatus, requesterId = OWNER): PaymentRequest {
  return {
    id: "req-1", request_code: "SOL-1", sequential_number: null, request_type: REQUEST_TYPE.ADVANCE, status,
    fiscal_year: 2026, requested_amount: 100, currency: REQUEST_CURRENCY.PEN, concept: "Solicitud sintética",
    requester_id: requesterId, budget_planning_line_id: null, budget_month: 1, organizational_unit_id: null,
    scheduled_rendition_at: null, related_request_id: null, supplier_ruc: null, supplier_name: null, document_type: null,
    has_associated_contract: false, beneficiary_name: null, beneficiary_document_type: null, beneficiary_document_number: null,
    bank_code: null, bank_name: null, account_type: null, bank_account: null, bank_cci: null, submitted_at: null,
    observed_at: null, approved_at: null, rejected_at: null, paid_at: null, disbursed_at: null, amount_disbursed: null,
    notes: null, created_at: "2026-05-01T10:00:00.000Z", updated_at: "2026-05-01T10:00:00.000Z",
  } as PaymentRequest;
}

const supportDocument: RequestDocument = {
  id: "doc-1", payment_request_id: "req-1", document_category: REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
  safe_filename: "sustento.pdf", original_filename: "Sustento.pdf", mime_type: "application/pdf", size_bytes: 2048,
  sha256_hash: "hash", storage_provider: "DRIVE", upload_status: "PERMANENT", uploaded_by_id: OWNER,
  created_at: "2026-05-01T10:00:00.000Z",
};

let session = 0;
beforeEach(() => {
  vi.clearAllMocks();
  clearQueryCache();
  session += 1;
  setQueryCacheAuthNamespace(`owner-role-parity-${session}`);
  vi.mocked(api.get).mockResolvedValue([]);
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
});
afterEach(() => { cleanup(); clearQueryCache(); });

describe("request documents card for request owners", () => {
  it.each(statusCases(EDITABLE))("$role owner manages its documents in $status", async ({ role, status }) => {
    actAs(OWNER, role);
    render(<RequestDocumentsCard request={makeRequest(status)} documents={[supportDocument]} />);
    expect(await screen.findByRole("button", { name: "Eliminar Sustento.pdf" })).toBeInTheDocument();
    expect(screen.getByLabelText("Archivo")).toBeInTheDocument();
  });

  it.each(statusCases(LOCKED))("$role owner only reads its documents in $status", async ({ role, status }) => {
    actAs(OWNER, role);
    render(<RequestDocumentsCard request={makeRequest(status)} documents={[supportDocument]} />);
    expect((await screen.findAllByText(OWNER_LOCKED_MESSAGE)).length).toBeGreaterThan(0);
    expect(screen.getByText("Sustento.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Eliminar Sustento.pdf" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Archivo")).not.toBeInTheDocument();
  });

  it.each(OVERSIGHT_ROLES)("%s non-owner only reads documents of a submitted request", async role => {
    actAs("oversight-1", role);
    render(<RequestDocumentsCard request={makeRequest(REQUEST_STATUS.SUBMITTED)} documents={[supportDocument]} />);
    expect((await screen.findAllByText(FOREIGN_READ_MESSAGE)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Eliminar Sustento.pdf" })).not.toBeInTheDocument();
  });
});

describe("refund proof retirement for REXAN owners", () => {
  const base = makeEditor({ id: "request", requester_id: OWNER, request_type: "ADVANCE_SETTLEMENT", status: "OBSERVED", currency: "PEN" });
  const rexan = { ...base, allocations: base.allocations.map(item => ({ ...item, payment_request_id: "request", currency: "PEN" as const })) };
  const expenseDocument = { id: "expense", payment_request_id: "request", document_category: "CASH_RECEIPT", safe_filename: "gasto.pdf",
    original_filename: "gasto.pdf", upload_status: "PERMANENT" } as RequestDocument;
  const expenseRow = { id: "row", request_id: "request", request_document_id: "expense", request_allocation_id: rexan.allocations[0].id,
    row_type: "MANUAL_EXTRA", purchase_date: "2026-10-22", provider_name: "Beneficiario", detail: "Movilidad", receipt_number: null,
    amount: 258, currency: "PEN" } as RequestRenditionRow;

  async function saveExpenseThatNeedsRetirement() {
    const report = { id: "report", request_id: "request", currency: "PEN", status: "OBSERVED", rows: [expenseRow], allocation_coverage: [] } as unknown as RequestRenditionReport;
    const reportResource = { report, isLoading: false, isRefreshing: false, error: null, refetchOrThrow: vi.fn(async () => report) } as unknown as ReturnType<typeof useRequestRenditionReport>;
    actions.updateRow.mockRejectedValue(new ApiRequestError(409, { statusCode: 409, code: "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED",
      message: "Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar." } as never));
    render(<FileManualExpenseDialog request={rexan} document={expenseDocument} row={expenseRow} lockedAllocationId={expenseRow.request_allocation_id}
      reportResource={reportResource} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Monto *"), { target: { value: "300" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Guardar gasto" }));
    expect(await screen.findByText("Quedaría en EXACTO: no necesita constancias de devolución.")).toBeInTheDocument();
  }

  it.each(OWNER_ROLES)("%s owner is offered «Retirar constancias» on its own REXAN", async role => {
    actAs(OWNER, role);
    await saveExpenseThatNeedsRetirement();
    expect(screen.getByRole("button", { name: "Retirar constancias" })).toBeInTheDocument();
  });

  it.each(OVERSIGHT_ROLES)("%s non-owner is not offered «Retirar constancias»", async role => {
    actAs("oversight-1", role);
    await saveExpenseThatNeedsRetirement();
    expect(screen.queryByRole("button", { name: "Retirar constancias" })).not.toBeInTheDocument();
  });

  // El backend acepta al dueño de cualquier rol, también GIOF; los no dueños siguen fuera.
  it.each(GIOF_ROLES)("%s owner is offered «Retirar constancias» on its own REXAN", async role => {
    actAs(OWNER, role);
    await saveExpenseThatNeedsRetirement();
    expect(screen.getByRole("button", { name: "Retirar constancias" })).toBeInTheDocument();
  });

  it.each(GIOF_ROLES)("%s non-owner is not offered «Retirar constancias»", async role => {
    actAs("giof-1", role);
    await saveExpenseThatNeedsRetirement();
    expect(screen.queryByRole("button", { name: "Retirar constancias" })).not.toBeInTheDocument();
  });
});
