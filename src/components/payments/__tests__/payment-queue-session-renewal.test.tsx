import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PaymentQueuePage } from "@/components/payments/payment-queue-page";
import { makeDetail, makeDetailPayment } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import { createBulkMarkPaidRun } from "@/hooks/use-bulk-mark-paid-orchestrator";
import { loadBulkMarkPaidRun, saveBulkMarkPaidRun } from "@/lib/bulk-mark-paid-run-storage";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestDetail,
} from "@/types/requests";

const mocks = vi.hoisted(() => ({
  usePaymentQueue: vi.fn(),
  apiGet: vi.fn(),
  acquireLease: vi.fn(),
  releaseLease: vi.fn(),
  clearLocalLeases: vi.fn(),
  bulkMarkPaid: vi.fn(),
  completePaymentDetails: vi.fn(),
  toastError: vi.fn(),
}));
let currentQuery = "";

vi.mock("@/hooks/use-requests", () => ({
  usePaymentQueue: mocks.usePaymentQueue,
  useBulkMarkPaid: () => ({ bulkMarkPaid: mocks.bulkMarkPaid, isLoading: false, error: null }),
  useRegisterPayment: () => ({ registerPayment: vi.fn(), isLoading: false, error: null }),
  useCompletePaymentDetails: () => ({ completePaymentDetails: mocks.completePaymentDetails, isLoading: false, error: null }),
  useUploadRequestDocument: () => ({ uploadDocument: vi.fn(), isLoading: false, error: null }),
  useRetryRexanActivation: () => ({ retryRexanActivation: vi.fn(), isLoading: false, error: null }),
  useRejectApprovedPayment: () => ({ rejectApprovedPayment: vi.fn(), isLoading: false, error: null }),
}));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  api: { get: mocks.apiGet },
}));

vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: vi.fn(), warning: vi.fn() } }));

vi.mock("@/lib/business-queue-export-readiness", () => ({
  isPaymentExportReady: () => false,
  isRenditionExportReady: () => false,
}));

vi.mock("@/lib/query-tags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/query-tags")>()),
  invalidateRequestDomain: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(currentQuery),
}));

vi.mock("@/hooks/use-giof-work", () => ({
  registerGiofClaimableRefetch: vi.fn(() => vi.fn()),
  useGiofOwnershipCommands: vi.fn(() => ({
    release: vi.fn(), take: vi.fn(), forceReassign: vi.fn(), isSubmitting: false, error: null, clearError: vi.fn(),
  })),
  useGiofWorkLeaseSet: () => ({
    leases: [],
    acquire: mocks.acquireLease,
    renew: vi.fn(),
    release: mocks.releaseLease,
    captureAndFence: vi.fn(),
    captureCommittedActionCompletion: vi.fn(),
    releaseCaptured: vi.fn(),
    releaseAll: vi.fn(),
    clearLocal: mocks.clearLocalLeases,
  }),
  fetchGiofAssignees: vi.fn().mockResolvedValue([]),
  useGiofAssignees: vi.fn(() => ({
    data: [], isLoading: false, isInitialLoading: false, isRefreshing: false, error: null, refetch: vi.fn(),
  })),
  fetchGiofHistory: vi.fn().mockResolvedValue([]),
  bulkAssignGiofWork: vi.fn(),
  getGiofConflictMessage: (error: unknown) => (error instanceof Error ? error.message : "Error"),
  useGiofClaimableWork: vi.fn(() => ({
    items: [], total: 0, page: 1, limit: 20, isLoading: false, isRefreshing: false, error: null,
    refetch: vi.fn().mockResolvedValue(undefined),
  })),
  useGiofSelfClaim: vi.fn(() => ({ claim: vi.fn(), pendingRequestId: null, isSubmitting: false, error: null, clearError: vi.fn() })),
  useGiofBulkSelfAssignment: vi.fn(() => ({
    assign: vi.fn(), isSubmitting: false, error: null, result: null, clearError: vi.fn(), clearResult: vi.fn(),
  })),
}));

vi.mock("@/hooks/use-drive-projection-polling", () => ({ useDriveProjectionPolling: vi.fn() }));

const GESTOR: AuthUser = {
  id: "user-1",
  firstName: "Gestora",
  lastName: "Prueba",
  email: "gestora@example.test",
  documentNumber: "10000001",
  onboardingCompleted: true,
  authSource: "LOCAL",
  role: { code: "GIOF_GESTOR", name: "GIOF Gestor" },
};
const LOGIN_EXPIRY = "2026-11-23T10:00:00.000Z";
const SLID_EXPIRY = "2026-11-23T10:15:00.000Z";
const CONTEXT_CHANGED = "El contexto del pago cambió. Actualiza la bandeja y vuelve a abrir este trabajo.";

function renew(): void {
  // Mismo usuario y rol, token nuevo y vencimiento de sesión deslizado, como responde /auth/refresh.
  useAuthStore.getState().setAuth({ ...GESTOR }, "token-renovado", { sessionExpiresAt: SLID_EXPIRY });
}

function emptyQueue(limit = 20) {
  return {
    requests: [], total: 0, page: 1, limit, isLoading: false, isRefreshing: false, error: null,
    refetch: vi.fn().mockResolvedValue(undefined),
    summary: { count: 0, payable_amount_by_currency: {}, status_counts: {} },
  };
}

function referencePendingRow(): PaymentRequest {
  return {
    id: "request-1", request_code: "SOL-1", sequential_number: null,
    request_type: REQUEST_TYPE.REIMBURSEMENT, status: REQUEST_STATUS.PAID, fiscal_year: 2026,
    requested_amount: 100, currency: REQUEST_CURRENCY.PEN, concept: "Prueba", requester_id: "requester-1",
    budget_planning_line_id: null, budget_month: 1, organizational_unit_id: null, scheduled_rendition_at: null,
    related_request_id: null, supplier_ruc: null, supplier_name: null, document_type: null,
    has_associated_contract: false, beneficiary_name: "Persona", beneficiary_document_type: null,
    beneficiary_document_number: null, bank_code: null, bank_name: null, account_type: null, bank_account: null,
    bank_cci: null, submitted_at: null, observed_at: null, approved_at: null, rejected_at: null,
    paid_at: "2026-05-14T15:30:00.000Z", disbursed_at: null, amount_disbursed: 100, notes: null,
    created_at: "2026-05-01T10:00:00.000Z", updated_at: "2026-05-14T15:30:00.000Z",
    payment_id: "payment-1",
    payment: {
      id: "payment-1", payment_request_id: "request-1", paid_at: "2026-05-14T15:30:00.000Z",
      operation_reference: null, amount_paid: 100, bank_commission: null, notes: null,
      drive_projection_status: "SOURCE_REQUIRED", proof_document_id: "proof-1", proof_pending: false,
      details_pending: true, missing_fields: ["operation_reference"], completeness: "REFERENCE_PENDING",
      registered_by_id: "user-1", created_at: "2026-05-14T15:30:00.000Z", updated_at: "2026-05-14T15:30:00.000Z",
    },
    giof_work: {
      pool: "PAYMENT", assigneeId: "user-1", assignmentVersion: "1", lease: null,
      canAcquire: true, canEdit: true, readOnly: false,
    } as PaymentRequest["giof_work"],
  } as PaymentRequest;
}

beforeAll(() => {
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = vi.fn();
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  clearQueryCache();
  currentQuery = "";
  mocks.releaseLease.mockResolvedValue(undefined);
  mocks.usePaymentQueue.mockReturnValue(emptyQueue());
  useAuthStore.getState().clearAuth();
});

describe("Completar pago ante cambios de sesión", () => {
  async function openCompletionDialog(): Promise<void> {
    useAuthStore.getState().setAuth(GESTOR, "token-login", { sessionExpiresAt: LOGIN_EXPIRY });
    currentQuery = "tab=pending-data";
    mocks.usePaymentQueue.mockReturnValue({
      ...emptyQueue(), requests: [referencePendingRow()], total: 1,
      summary: { count: 1, payable_amount_by_currency: { PEN: "100.00" }, status_counts: { PAID: 1 } },
    });
    mocks.acquireLease.mockResolvedValue({
      requestId: "request-1", pool: "PAYMENT", ownerId: "user-1", token: "lease-token",
      assignmentVersion: "1", expiresAt: "2099-09-18T10:05:00.000Z",
    });
    render(<PaymentQueuePage />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Completar pago" }));
    expect(await screen.findByRole("dialog", { name: "Completar pago" })).toBeInTheDocument();
  }

  it("una renovación del token con vencimiento deslizado mantiene abierto el pago y su lease", async () => {
    await openCompletionDialog();

    act(() => renew());

    expect(screen.getByRole("dialog", { name: "Completar pago" })).toBeInTheDocument();
    expect(mocks.toastError).not.toHaveBeenCalledWith(CONTEXT_CHANGED);
    expect(mocks.releaseLease).not.toHaveBeenCalled();
    expect(mocks.clearLocalLeases).not.toHaveBeenCalled();
  });

  it.each([
    ["un nuevo login del mismo usuario", () => {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(GESTOR, "token-nuevo-login", { sessionExpiresAt: "2026-11-23T11:00:00.000Z" });
    }],
    ["otro usuario", () => {
      useAuthStore.getState().setAuth({ ...GESTOR, id: "user-2" }, "token-otro", { sessionExpiresAt: LOGIN_EXPIRY });
    }],
    ["el logout", () => {
      useAuthStore.getState().clearAuth();
    }],
  ])("%s cierra el pago abierto y suelta el lease local", async (_label, change) => {
    await openCompletionDialog();

    act(() => change());

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Completar pago" })).not.toBeInTheDocument());
    expect(mocks.clearLocalLeases).toHaveBeenCalled();
    expect(mocks.completePaymentDetails).not.toHaveBeenCalled();
  });
});

describe("recuperación del pago masivo ante cambios de sesión", () => {
  const scope = { userId: "user-1", sessionId: "user-1:GIOF_GESTOR", pageIdentity: "work_scope=all" };
  const rows = Array.from({ length: 10 }, (_, index) => makeDetail({
    id: `recover-${index}`, status: "PAID", requested_amount: "100.00", payment: makeDetailPayment(),
  }));
  let finishes: Array<() => void> = [];

  async function startRecovery(): Promise<void> {
    // Tras recargar la pestaña la sesión se hidrata con /auth/me, todavía sin vencimiento de sesión.
    useAuthStore.getState().setAuth(GESTOR, "token-hidratado");
    mocks.usePaymentQueue.mockReturnValue(emptyQueue(50));
    let id = 0;
    saveBulkMarkPaidRun(scope, createBulkMarkPaidRun({
      scope, pageRequestIds: rows.map((row) => row.id),
      selected: rows.map((row) => ({ requestId: row.id, originalAmount: "100.00", originalCurrency: REQUEST_CURRENCY.PEN })),
      paidAt: "2026-09-10T15:30:00Z", createId: () => `sesion-${++id}`,
    }));
    finishes = [];
    mocks.apiGet.mockImplementation((path: string) => new Promise<RequestDetail>((resolve) => {
      finishes.push(() => resolve(rows.find((row) => path === `/requests/${row.id}?view=detail`)!));
    }));
    render(<PaymentQueuePage />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Reconciliar y reanudar" }));
    expect(mocks.apiGet).toHaveBeenCalledTimes(5);
  }

  async function finishPendingReads(): Promise<void> {
    for (let batch = 0; batch < 3; batch++) {
      await act(async () => finishes.splice(0).reverse().forEach((finish) => finish()));
    }
  }

  it("una renovación del token no corta la recuperación ni pierde la corrida guardada", async () => {
    await startRecovery();

    act(() => renew());
    expect(loadBulkMarkPaidRun(scope, { recover: false })).not.toBeNull();
    await finishPendingReads();

    expect(mocks.apiGet).toHaveBeenCalledTimes(10);
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
  });

  it.each([
    ["un cambio de rol", () => {
      useAuthStore.getState().setAuth({ ...GESTOR, role: { code: "ADMIN_SISTEMA", name: "Admin" } }, "token-rol", { sessionExpiresAt: SLID_EXPIRY });
    }],
    ["el logout", () => {
      useAuthStore.getState().clearAuth();
    }],
    ["un nuevo login del mismo usuario", () => {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(GESTOR, "token-nuevo-login", { sessionExpiresAt: "2026-11-23T11:00:00.000Z" });
    }],
  ])("%s corta la recuperación y borra la corrida guardada", async (_label, change) => {
    await startRecovery();

    act(() => change());
    await finishPendingReads();

    expect(mocks.apiGet).toHaveBeenCalledTimes(5);
    expect(loadBulkMarkPaidRun(scope, { recover: false })).toBeNull();
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
  });
});
