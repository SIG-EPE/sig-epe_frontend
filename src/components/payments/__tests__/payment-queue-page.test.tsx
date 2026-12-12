import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  GIOF_WORK_LEASE_STATE,
  GIOF_WORK_POOL,
} from "@/types/giof-work";
import {
  bulkAssignGiofWork,
  useGiofAssignees,
  useGiofBulkSelfAssignment,
} from "@/hooks/use-giof-work";
import {
  fireEvent,
  act,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createBulkMarkPaidRun } from "@/hooks/use-bulk-mark-paid-orchestrator";
import {
  loadBulkMarkPaidRun,
  saveBulkMarkPaidRun,
} from "@/lib/bulk-mark-paid-run-storage";

import { PaymentQueueTable } from "@/components/payments/payment-queue-table";
import {
  downloadPaymentQueueExport,
  savePaymentQueueExport,
} from "@/lib/payment-queue-export";
import { ApiRequestError } from "@/lib/api-client";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
import { makeDetail, makeDetailPayment } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import type { RequestDetail } from "@/types/requests";
import {
  getPaymentRegisteredToast,
  PaymentQueuePage,
} from "@/components/payments/payment-queue-page";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type BulkMarkPaidInput,
  type PaymentRequest,
} from "@/types/requests";

const mocks = vi.hoisted(() => ({
  bulkSelfAssign: vi.fn(),
  bulkMarkPaid: vi.fn(),
  completePaymentDetails: vi.fn(),
  uploadDocument: vi.fn(),
  acquireLease: vi.fn(),
  renewLease: vi.fn(),
  releaseLease: vi.fn(),
  captureCommittedCompletion: vi.fn(),
  captureAndFenceLease: vi.fn(),
  releaseCapturedLease: vi.fn(),
  clearLocalLeases: vi.fn(),
  usePaymentQueue: vi.fn(),
  useGiofClaimableWork: vi.fn(),
  useGiofSelfClaim: vi.fn(),
  apiGet: vi.fn(),
  rejectApprovedPayment: vi.fn(),
  invalidateRequestDomain: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}));
const exportGate = vi.hoisted(() => ({ paymentReady: false, renditionReady: false }));
let currentQuery = "";
let roleCode = "GIOF_GESTOR";
let authUserId = "user-1";
let authSessionExpiresAt: string | null = null;
const replaceMock = vi.fn((href: string) => {
  currentQuery = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
});

vi.mock("@/hooks/use-requests", () => ({
  usePaymentQueue: mocks.usePaymentQueue,
  useBulkMarkPaid: () => ({
    bulkMarkPaid: mocks.bulkMarkPaid,
    isLoading: false,
    error: null,
  }),
  useRegisterPayment: () => ({
    registerPayment: vi.fn(),
    isLoading: false,
    error: null,
  }),
  useCompletePaymentDetails: () => ({
    completePaymentDetails: mocks.completePaymentDetails,
    isLoading: false,
    error: null,
  }),
  useUploadRequestDocument: () => ({
    uploadDocument: mocks.uploadDocument,
    isLoading: false,
    error: null,
  }),
  useRetryRexanActivation: () => ({
    retryRexanActivation: vi.fn(),
    isLoading: false,
    error: null,
  }),
  useRejectApprovedPayment: () => ({
    rejectApprovedPayment: mocks.rejectApprovedPayment,
    isLoading: false,
    error: null,
  }),
}));

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (
    selector: (state: {
      user: { id: string; role: { code: string } };
      sessionExpiresAt: string | null;
    }) => unknown,
  ) =>
    selector({
      user: { id: authUserId, role: { code: roleCode } },
      sessionExpiresAt: authSessionExpiresAt,
    }),
}));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  api: { get: mocks.apiGet },
}));

vi.mock("@/lib/bulk-mark-paid-run-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bulk-mark-paid-run-storage")>();
  return { ...actual, saveBulkMarkPaidRun: vi.fn(actual.saveBulkMarkPaidRun) };
});

vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess, warning: mocks.toastWarning },
}));

vi.mock("@/lib/payment-queue-export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payment-queue-export")>()),
  downloadPaymentQueueExport: vi.fn(),
  savePaymentQueueExport: vi.fn(),
}));

vi.mock("@/lib/business-queue-export-readiness", () => ({
  isPaymentExportReady: () => exportGate.paymentReady,
  isRenditionExportReady: () => exportGate.renditionReady,
}));

vi.mock("@/lib/query-tags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/query-tags")>()),
  invalidateRequestDomain: mocks.invalidateRequestDomain,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => new URLSearchParams(currentQuery),
}));

vi.mock("@/hooks/use-giof-work", () => ({
  registerGiofClaimableRefetch: vi.fn(() => vi.fn()),
  useGiofOwnershipCommands: vi.fn(() => ({
    release: vi.fn(),
    take: vi.fn(),
    forceReassign: vi.fn(),
    isSubmitting: false,
    error: null,
    clearError: vi.fn(),
  })),
  useGiofWorkLeaseSet: () => ({
    leases: [],
    acquire: mocks.acquireLease,
    renew: mocks.renewLease,
    release: mocks.releaseLease,
    captureAndFence: mocks.captureAndFenceLease,
    captureCommittedActionCompletion: mocks.captureCommittedCompletion,
    releaseCaptured: mocks.releaseCapturedLease,
    releaseAll: vi.fn(),
    clearLocal: mocks.clearLocalLeases,
  }),
  fetchGiofAssignees: vi.fn().mockResolvedValue([]),
  useGiofAssignees: vi.fn(() => ({
    data: [],
    isLoading: false,
    isInitialLoading: false,
    isRefreshing: false,
    error: null,
    refetch: vi.fn(),
  })),
  fetchGiofHistory: vi.fn().mockResolvedValue([]),
  bulkAssignGiofWork: vi.fn(),
  getGiofConflictMessage: (error: unknown) =>
    error instanceof Error ? error.message : "Error",
  useGiofClaimableWork: mocks.useGiofClaimableWork,
  useGiofSelfClaim: mocks.useGiofSelfClaim,
  useGiofBulkSelfAssignment: vi.fn(() => ({
    assign: mocks.bulkSelfAssign,
    isSubmitting: false,
    error: null,
    result: null,
    clearError: vi.fn(),
    clearResult: vi.fn(),
  })),
}));

vi.mock("@/hooks/use-drive-projection-polling", () => ({
  useDriveProjectionPolling: vi.fn(),
}));

function pendingSourceRequest(): PaymentRequest {
  return {
    id: "request-1",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.REIMBURSEMENT,
    status: REQUEST_STATUS.PAID,
    fiscal_year: 2026,
    requested_amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Prueba",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budget_month: 1,
    organizational_unit_id: null,
    scheduled_rendition_at: null,
    related_request_id: null,
    supplier_ruc: null,
    supplier_name: null,
    document_type: null,
    has_associated_contract: false,
    beneficiary_name: "Persona",
    beneficiary_document_type: null,
    beneficiary_document_number: null,
    bank_code: null,
    bank_name: null,
    account_type: null,
    bank_account: null,
    bank_cci: null,
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: "2026-05-14T15:30:00.000Z",
    disbursed_at: null,
    amount_disbursed: 100,
    notes: null,
    created_at: "2026-05-01T10:00:00.000Z",
    updated_at: "2026-05-14T15:30:00.000Z",
    payment_id: "payment-1",
    payment: {
      id: "payment-1",
      payment_request_id: "request-1",
      paid_at: "2026-05-14T15:30:00.000Z",
      operation_reference: "OP-1",
      amount_paid: 100,
      bank_commission: null,
      notes: null,
      drive_projection_status: "SOURCE_REQUIRED",
      proof_document_id: "proof-1",
      proof_pending: false,
      details_pending: false,
      registered_by_id: "user-1",
      created_at: "2026-05-14T15:30:00.000Z",
      updated_at: "2026-05-14T15:30:00.000Z",
    },
    giof_work: {
      pool: "PAYMENT",
      assigneeId: "user-1",
      assignmentVersion: "1",
      lease: null,
      canAcquire: true,
      canEdit: true,
      readOnly: false,
    } as PaymentRequest["giof_work"],
  };
}

function failedRexanRequest(canAcquire: boolean): PaymentRequest {
  return {
    ...pendingSourceRequest(),
    rexan_activation: {
      status: "FAILED",
      attempt_count: 1,
      next_attempt_at: null,
      settlement_request_id: null,
    },
    giof_work: {
      assigneeId: "user-1",
      canAcquire,
    } as PaymentRequest["giof_work"],
  };
}

beforeAll(() => {
  if (!HTMLElement.prototype.hasPointerCapture)
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  if (!HTMLElement.prototype.releasePointerCapture)
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  if (!HTMLElement.prototype.scrollIntoView)
    HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe("payment pending queue action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentQuery = "";
    roleCode = "GIOF_GESTOR";
    authUserId = "user-1";
    authSessionExpiresAt = null;
    sessionStorage.clear();
    mocks.apiGet.mockReset();
    mocks.renewLease.mockReset();
    mocks.releaseLease.mockReset();
    mocks.releaseLease.mockResolvedValue(undefined);
    mocks.clearLocalLeases.mockReset();
    mocks.toastError.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.bulkSelfAssign.mockReset();
    mocks.bulkSelfAssign.mockResolvedValue({
      pool: "PAYMENT",
      total: 1,
      counts: { assigned: 1, unchangedSelf: 0, blocked: 0 },
      results: [{ requestId: "request-1", outcome: "ASSIGNED" }],
    });
    mocks.usePaymentQueue.mockReturnValue({
      requests: [],
      total: 0,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
      summary: {
        count: 0,
        payable_amount_by_currency: {},
        status_counts: {},
      },
    });
    mocks.useGiofClaimableWork.mockReturnValue({
      items: [],
      total: 0,
      page: 1,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined),
    });
    mocks.useGiofSelfClaim.mockReturnValue({
      claim: vi.fn(),
      pendingRequestId: null,
      isSubmitting: false,
      error: null,
      clearError: vi.fn(),
    });
  });

  it.each(["GIOF_GESTOR", "GIOF_MANAGER"])(
    "elimina PAYMENT claimable para %s sin confundirlo con marcar pagos",
    (role) => {
      roleCode = role;
      const refetch = vi.fn().mockResolvedValue(undefined);
      mocks.usePaymentQueue.mockReturnValue({
        requests: [],
        total: 0,
        page: 1,
        limit: 20,
        isLoading: false,
        isRefreshing: false,
        error: null,
        refetch,
        summary: {
          count: 0,
          payable_amount_by_currency: {},
          status_counts: {},
        },
      });

      render(<PaymentQueuePage />);

      expect(
        screen.queryByText("Trabajos que puedes tomar"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^Registrar el pago de/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^Tomar trabajo$/i }),
      ).not.toBeInTheDocument();
      expect(mocks.useGiofSelfClaim).not.toHaveBeenCalled();
      expect(mocks.acquireLease).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "GIOF_GESTOR",
      "Todos",
      ["Todos", "Mi trabajo", "Sin asignar", "Por responsable"],
    ],
    [
      "GIOF_MANAGER",
      "Todos",
      ["Todos", "Mi trabajo", "Sin asignar", "Por responsable"],
    ],
  ])(
    "muestra los alcances permitidos de Payment para %s",
    async (role, selected, expectedOptions) => {
      const user = userEvent.setup();
      roleCode = role;

      render(<PaymentQueuePage />);

      const scope = screen.getByRole("combobox", {
        name: "Alcance de trabajo GIOF",
      });
      expect(scope).toHaveTextContent(selected);
      await user.click(scope);
      expect(
        screen.getAllByRole("option").map((option) => option.textContent),
      ).toEqual(expectedOptions);
      expect(mocks.usePaymentQueue).toHaveBeenCalledWith(
        expect.objectContaining({
          work_scope: "all",
        }),
        expect.anything(),
      );
      expect(
        screen.queryByText("Trabajos que puedes tomar"),
      ).not.toBeInTheDocument();
    },
  );

  it("oculta PAYMENT claimable en historial y para roles no operativos", () => {
    currentQuery = "tab=paid";
    roleCode = "GIOF_GESTOR";
    const { rerender } = render(<PaymentQueuePage />);
    expect(
      screen.queryByTestId("giof-claimable-PAYMENT"),
    ).not.toBeInTheDocument();

    currentQuery = "";
    roleCode = "ADMIN_SISTEMA";
    rerender(<PaymentQueuePage />);
    expect(
      screen.queryByTestId("giof-claimable-PAYMENT"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Alcance de trabajo GIOF" }),
    ).not.toBeInTheDocument();
  });

  it("adquiere el lease PAYMENT solo cuando el usuario entra explícitamente a Procesar", async () => {
    const row = {
      ...pendingSourceRequest(),
      status: REQUEST_STATUS.APPROVED,
      paid_at: null,
      payment: undefined,
      payment_id: undefined,
    };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { APPROVED: 1 },
      },
    });
    mocks.acquireLease.mockResolvedValue({
      requestId: row.id,
      pool: "PAYMENT",
      assignmentVersion: "1",
      token: "lease-1",
      ownerId: "user-1",
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    const user = userEvent.setup();

    render(<PaymentQueuePage />);

    expect(
      screen.queryByText("Trabajos que puedes tomar"),
    ).not.toBeInTheDocument();
    expect(mocks.acquireLease).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Procesar" }));
    expect(mocks.acquireLease).toHaveBeenCalledWith(row.id, row.giof_work, [
      "",
    ]);
  });

  it("keeps the REXAN success title and explains asynchronous Drive organization", () => {
    expect(
      getPaymentRegisteredToast({
        request: pendingSourceRequest(),
        payment_id: "payment-1",
        rexan_activation: { status: "CREATED" },
      }),
    ).toEqual({
      title: "Pago registrado. Rendición: activada.",
      description:
        "La carpeta de la solicitud se organizará en Drive en segundo plano; puede tardar algunos minutos.",
    });
  });

  it("sorts from the results bar, not from the filters", async () => {
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    const filters = screen.getByRole("region", { name: "Filtros de la cola de pagos" });
    expect(within(filters).queryByLabelText("Ordenar por")).not.toBeInTheDocument();
    const results = screen.getByRole("region", { name: "Resultados de pagos" });
    // Inside the results landmark, the panel of the active view tab.
    expect(within(results).getByRole("tabpanel", { name: /^Pendientes/ })).toBeInTheDocument();
    await user.selectOptions(within(results).getByLabelText("Ordenar por"), "payable_amount_desc");

    expect(replaceMock).toHaveBeenLastCalledWith(
      "/payments?work_scope=all&sort=payable_amount_desc", { scroll: false });
  });

  it("muestra en cada pestaña cuántos pagos tiene, y en la activa los resultados visibles", () => {
    mocks.usePaymentQueue.mockReturnValue({
      requests: [],
      total: 4,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
      summary: {
        count: 4,
        payable_amount_by_currency: {},
        status_counts: {},
        tab_counts: { approved: 5, paid: 36, pending_data: 10, rejected: 6 },
      },
    });
    render(<PaymentQueuePage />);

    const views = screen.getByRole("tablist", { name: "Vista de pagos" });
    expect(within(views).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Pendientes 4",
      "Historial pagado 36",
      "Datos pendientes 10",
      "Pagos rechazados 6",
    ]);
  });

  it("no muestra las cifras de otra pestaña mientras carga la elegida", () => {
    mocks.usePaymentQueue.mockReturnValue({
      requests: [],
      total: 36,
      limit: 20,
      isLoading: false,
      isRefreshing: true,
      // Still the previous tab's response: its count is Historial pagado's 36.
      isPreviousData: true,
      error: null,
      refetch: vi.fn(),
      summary: {
        count: 36,
        payable_amount_by_currency: { PEN: "8229.99" },
        status_counts: {},
        tab_counts: { approved: 5, paid: 36, pending_data: 10, rejected: 6 },
      },
    });
    render(<PaymentQueuePage />);

    const views = screen.getByRole("tablist", { name: "Vista de pagos" });
    expect(within(views).getByRole("tab", { name: "Pendientes 5" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const summary = screen.getByRole("region", { name: "Resumen" });
    expect(within(summary).getByText("Por pagar").nextElementSibling).toHaveTextContent("—");
    expect(within(summary).queryByText(/8,229\.99/)).not.toBeInTheDocument();
  });

  it("conserva los tabs, consulta Pagos rechazados y traduce Datos pendientes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PaymentQueuePage />);

    const views = screen.getByRole("tablist", { name: "Vista de pagos" });
    expect(within(views).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Pendientes",
      "Historial pagado",
      "Datos pendientes",
      "Pagos rechazados",
    ]);
    expect(within(views).getByRole("tab", { name: "Pendientes" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(mocks.usePaymentQueue).toHaveBeenCalledWith(
      expect.objectContaining({ status: REQUEST_STATUS.APPROVED }),
      expect.anything(),
    );

    await user.click(screen.getByRole("tab", { name: "Datos pendientes" }));
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/payments?tab=pending-data&work_scope=all", { scroll: false });
    rerender(<PaymentQueuePage />);
    expect(mocks.usePaymentQueue).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: REQUEST_STATUS.PAID,
        completeness: "any_missing",
      }),
      expect.anything(),
    );

    await user.click(screen.getByRole("tab", { name: "Pagos rechazados" }));
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/payments?tab=rejected&work_scope=all", { scroll: false });
    rerender(<PaymentQueuePage />);
    expect(mocks.usePaymentQueue).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: REQUEST_STATUS.REJECTED }),
      expect.anything(),
    );
    expect(
      screen.queryByTestId("giof-claimable-PAYMENT"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Registrar el pago de/ }),
    ).not.toBeInTheDocument();
  });

  it("mantiene Pagos rechazados legible para un rol no operativo y sin controles de mutación", () => {
    currentQuery = "tab=rejected&page=2&sort=queue_date_asc";
    roleCode = "ADMIN_SISTEMA";

    render(<PaymentQueuePage />);

    expect(mocks.usePaymentQueue).toHaveBeenCalledWith(
      expect.objectContaining({
        status: REQUEST_STATUS.REJECTED,
        page: 2,
        sort: "queue_date_asc",
        work_scope: undefined,
      }),
      { enabled: true },
    );
    expect(
      within(screen.getByRole("region", { name: "Resumen" })).getByText("Pagos rechazados"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Completitud del pago")).toBeDisabled();
    expect(
      screen.queryByTestId("giof-claimable-PAYMENT"),
    ).not.toBeInTheDocument();
  });

  it("refresca la cola forzadamente después de completar una referencia", async () => {
    currentQuery = "tab=pending-data";
    const incomplete = pendingSourceRequest();
    incomplete.payment = {
      ...incomplete.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
      completeness: "REFERENCE_PENDING",
    };
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.usePaymentQueue.mockReturnValue({
      requests: [incomplete],
      total: 1,
      page: 1,
      limit: 20,
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { PAID: 1 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    const lease = {
      requestId: incomplete.id,
      pool: "PAYMENT",
      ownerId: "user-1",
      token: "lease-token",
      assignmentVersion: "1",
      heartbeatAt: "2026-09-18T10:00:00.000Z",
      expiresAt: "2099-09-18T10:05:00.000Z",
      ttlSeconds: 300,
      heartbeatIntervalSeconds: 60,
    };
    mocks.acquireLease.mockResolvedValue(lease);
    mocks.renewLease.mockResolvedValue(lease);
    mocks.releaseLease.mockResolvedValue(undefined);
    mocks.captureAndFenceLease.mockReturnValue(lease);
    mocks.releaseCapturedLease.mockResolvedValue(undefined);
    mocks.completePaymentDetails.mockResolvedValue({
      committed: true,
      request_id: incomplete.id,
      payment_id: "payment-1",
      proof_pending: false,
      details_pending: false,
      completeness: "COMPLETE",
      missing_fields: [],
      completed_at: "2026-09-20T12:00:00.000Z",
      proof_document_id: "proof-1",
    });
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Completar pago",
    });
    await user.type(
      within(dialog).getByLabelText(/Referencia de operación/),
      "OP-REFRESH",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Completar pago" }),
    );

    expect(mocks.completePaymentDetails).toHaveBeenCalledWith(
      "payment-1",
      expect.objectContaining({
        browser_hash_duration_ms: expect.any(Number),
        command_id: expect.any(String),
        operation_reference: "OP-REFRESH",
        proof: undefined,
      }),
    );
    expect(mocks.renewLease).toHaveBeenCalledWith("request-1");
    expect(mocks.apiGet).not.toHaveBeenCalled();
    expect(mocks.captureAndFenceLease).toHaveBeenCalledWith("request-1");
    expect(mocks.releaseCapturedLease).toHaveBeenCalledWith(lease);
    expect(refetch).toHaveBeenCalledWith({ force: true });
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Pago completado.");
    expect(mocks.toastSuccess.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.releaseCapturedLease.mock.invocationCallOrder[0],
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Completar pago" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("acepta detalle REXAN para un anticipo cuando el contexto operativo PAYMENT renovado sigue vigente", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.request_type = REQUEST_TYPE.ADVANCE_SETTLEMENT;
    row.payment = {
      ...row.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
      completeness: "REFERENCE_PENDING",
    };
    const detail = {
      ...row,
      giof_work: {
        ...row.giof_work!,
        pool: "REXAN" as const,
        assigneeId: "rexan-owner",
        assignmentVersion: "44",
      },
    };
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { PAID: 1 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    const lease = {
      requestId: row.id,
      pool: "PAYMENT" as const,
      ownerId: "user-1",
      token: "payment-lease",
      assignmentVersion: "1",
      heartbeatAt: "2026-09-19T10:00:00.000Z",
      expiresAt: "2099-09-19T10:05:00.000Z",
      ttlSeconds: 300,
      heartbeatIntervalSeconds: 60,
    };
    mocks.acquireLease.mockResolvedValue(lease);
    mocks.renewLease.mockResolvedValue({
      ...lease,
      token: "renewed-payment-lease",
    });
    mocks.apiGet.mockResolvedValue(detail);
    mocks.completePaymentDetails.mockResolvedValue(detail);
    mocks.releaseLease.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Completar pago",
    });
    await user.type(
      within(dialog).getByLabelText(/Referencia de operación/),
      "OP-ADVANCE",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Completar pago" }),
    );

    await waitFor(() =>
      expect(mocks.completePaymentDetails).toHaveBeenCalledOnce(),
    );
    expect(mocks.renewLease).toHaveBeenCalledWith(row.id);
    expect(mocks.completePaymentDetails).toHaveBeenCalledWith(
      "payment-1",
      expect.objectContaining({
        operation_reference: "OP-ADVANCE",
      }),
    );
    expect(mocks.uploadDocument).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("no consulta el detalle genérico y deja la deriva a los guards del PATCH", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.payment = {
      ...row.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
    };
    const refetch = vi.fn().mockRejectedValue(new Error("refresh failed"));
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      summary: { count: 1, payable_amount_by_currency: {}, status_counts: {} },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    const lease = {
      requestId: row.id,
      pool: "PAYMENT" as const,
      ownerId: "user-1",
      token: "lease",
      assignmentVersion: "1",
      expiresAt: "2099-01-01T00:00:00.000Z",
    };
    mocks.acquireLease.mockResolvedValue(lease);
    mocks.renewLease.mockResolvedValue(lease);
    mocks.completePaymentDetails.mockRejectedValueOnce(
      new Error("El contexto del pago cambió."),
    );
    mocks.releaseLease.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Completar pago",
    });
    await user.type(
      within(dialog).getByLabelText(/Referencia de operación/),
      "OP-DRIFT",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Completar pago" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "El contexto del pago cambió.",
    );
    expect(mocks.apiGet).not.toHaveBeenCalled();
    expect(mocks.completePaymentDetails).toHaveBeenCalledOnce();
    expect(mocks.captureAndFenceLease).not.toHaveBeenCalled();
  });

  it("hace visible un fallo de renovación y no envía PATCH", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.payment = {
      ...row.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
    };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      summary: { count: 1, payable_amount_by_currency: {}, status_counts: {} },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined),
    });
    mocks.acquireLease.mockResolvedValue({
      requestId: row.id,
      pool: "PAYMENT",
      ownerId: "user-1",
      token: "lease",
      assignmentVersion: "1",
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    mocks.renewLease.mockRejectedValue(
      new Error("La sesión operativa venció."),
    );
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Completar pago",
    });
    await user.type(
      within(dialog).getByLabelText(/Referencia de operación/),
      "OP-RENEW",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Completar pago" }),
    );

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "La sesión operativa venció.",
      ),
    );
    expect(mocks.completePaymentDetails).not.toHaveBeenCalled();
  });

  it("anuncia el commit aunque fallen liberación y refetch posteriores", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.payment = {
      ...row.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
    };
    const refetch = vi.fn().mockRejectedValue(new Error("refresh failed"));
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      summary: { count: 1, payable_amount_by_currency: {}, status_counts: {} },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    const lease = {
      requestId: row.id,
      pool: "PAYMENT" as const,
      ownerId: "user-1",
      token: "lease",
      assignmentVersion: "1",
      expiresAt: "2099-01-01T00:00:00.000Z",
    };
    mocks.acquireLease.mockResolvedValue(lease);
    mocks.renewLease.mockResolvedValue(lease);
    mocks.captureAndFenceLease.mockReturnValue(lease);
    mocks.releaseCapturedLease.mockRejectedValue(new Error("release failed"));
    mocks.completePaymentDetails.mockResolvedValue({
      committed: true,
      request_id: row.id,
      payment_id: "payment-1",
      proof_pending: false,
      details_pending: false,
      completeness: "COMPLETE",
      missing_fields: [],
      completed_at: "2026-09-20T12:00:00.000Z",
      proof_document_id: "proof-1",
    });
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Completar pago",
    });
    await user.type(
      within(dialog).getByLabelText(/Referencia de operación/),
      "OP-COMMIT",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Completar pago" }),
    );

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Pago completado."),
    );
    expect(mocks.completePaymentDetails).toHaveBeenCalledOnce();
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("dialog", { name: "Completar pago" }),
    ).not.toBeInTheDocument();
  });

  it("cierra la finalización cuando cambia la versión de la fila viva", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.payment = {
      ...row.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
      completeness: "REFERENCE_PENDING",
    };
    const refetch = vi.fn().mockResolvedValue(undefined);
    const queue = (requests: PaymentRequest[]) => ({
      requests,
      total: requests.length,
      page: 1,
      limit: 20,
      summary: {
        count: requests.length,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { PAID: requests.length },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    mocks.usePaymentQueue.mockReturnValue(queue([row]));
    mocks.acquireLease.mockResolvedValue({
      requestId: row.id,
      pool: "PAYMENT",
      ownerId: "user-1",
      token: "lease-token",
      assignmentVersion: "1",
      expiresAt: "2099-09-18T10:05:00.000Z",
    });
    const user = userEvent.setup();
    const view = render(<PaymentQueuePage />);
    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    expect(
      await screen.findByRole("dialog", { name: "Completar pago" }),
    ).toBeInTheDocument();

    const stale = {
      ...row,
      giof_work: { ...row.giof_work!, assignmentVersion: "2" },
    };
    mocks.usePaymentQueue.mockReturnValue(queue([stale]));
    view.rerender(<PaymentQueuePage />);

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Completar pago" }),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.clearLocalLeases).toHaveBeenCalled();
    expect(refetch).toHaveBeenCalledWith({ force: true });
    expect(mocks.completePaymentDetails).not.toHaveBeenCalled();
  });

  it("invalida la finalización y credenciales cuando cambia la identidad autenticada", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.payment = {
      ...row.payment!,
      operation_reference: null,
      details_pending: true,
      missing_fields: ["operation_reference"],
      completeness: "REFERENCE_PENDING",
    };
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { PAID: 1 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    mocks.acquireLease.mockResolvedValue({
      requestId: row.id,
      pool: "PAYMENT",
      ownerId: "user-1",
      token: "lease-token",
      assignmentVersion: "1",
      expiresAt: "2099-09-18T10:05:00.000Z",
    });
    const user = userEvent.setup();
    const view = render(<PaymentQueuePage />);
    await user.click(screen.getByRole("button", { name: "Completar pago" }));
    expect(
      await screen.findByRole("dialog", { name: "Completar pago" }),
    ).toBeInTheDocument();

    authUserId = "user-2";
    authSessionExpiresAt = "2026-09-19T00:00:00.000Z";
    view.rerender(<PaymentQueuePage />);

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Completar pago" }),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.clearLocalLeases).toHaveBeenCalled();
    expect(mocks.completePaymentDetails).not.toHaveBeenCalled();
  });

  it("no retiene selección de pago ni asignación al cambiar página o identidad de vista", async () => {
    roleCode = "GIOF_MANAGER";
    const request = pendingSourceRequest();
    request.status = REQUEST_STATUS.APPROVED;
    request.payment = undefined;
    request.payment_id = undefined;
    request.giof_work = {
      ...request.giof_work!,
      pool: "PAYMENT",
      canAssign: true,
      assigneeId: "user-1",
    } as PaymentRequest["giof_work"];
    mocks.usePaymentQueue.mockReturnValue({
      requests: [request],
      total: 1,
      page: 1,
      limit: 20,
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { APPROVED: 1 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });
    const user = userEvent.setup();
    const { rerender } = render(<PaymentQueuePage />);

    const selectPage = screen.getByRole("checkbox", {
      name: "Seleccionar las filas visibles",
    });
    await user.click(selectPage);
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }),
    ).toBeChecked();
    expect(screen.getByTestId("payment-row-checkbox")).toBeChecked();

    currentQuery = "page=2";
    rerender(<PaymentQueuePage />);
    expect(screen.getByTestId("payment-row-checkbox")).not.toBeChecked();

    await user.click(screen.getByRole("tab", { name: "Historial pagado" }));
    rerender(<PaymentQueuePage />);
    expect(
      screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/todos los filtrados/i)).not.toBeInTheDocument();
  });

  it("restaura URL avanzada y presenta summary server-side sin sumar la página", () => {
    currentQuery =
      "tab=paid&page=2&search=REXAN&approved_from=2026-08-01&approved_to=2026-08-28&source_account_key=BCP_PEN&completeness=complete&drive_status=SUCCEEDED&rexan_status=CREATED&currency=PEN&amount_min=10.00&amount_max=300.00&sort=payable_amount_desc";
    mocks.usePaymentQueue.mockReturnValue({
      requests: [],
      total: 2,
      page: 2,
      limit: 20,
      summary: {
        count: 2,
        payable_amount_by_currency: { PEN: "270.00" },
        status_counts: { PAID: 2 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PaymentQueuePage />);

    expect(mocks.usePaymentQueue).toHaveBeenCalledWith(
      expect.objectContaining({
        status: REQUEST_STATUS.PAID,
        page: 2,
        search: "REXAN",
        approved_from: "2026-08-01",
        source_account_key: "BCP_PEN",
        completeness: "complete",
        drive_status: "SUCCEEDED",
        rexan_status: "CREATED",
        amount_min: "10.00",
        amount_max: "300.00",
        sort: "payable_amount_desc",
      }),
      expect.anything(),
    );
    const summary = screen.getByRole("region", { name: "Resumen" });
    expect(within(summary).getByText("Pagos")).toBeInTheDocument();
    expect(within(summary).getByText("Pagado en soles")).toBeInTheDocument();
    expect(within(summary).getByText("PEN 270.00")).toBeInTheDocument();
    expect(screen.getByText("2 resultados filtrados")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Quitar filtro Búsqueda: REXAN" }),
    ).toBeInTheDocument();
  });

  it("says how many payments are missing an exchange rate when the soles total is partial", () => {
    mocks.usePaymentQueue.mockReturnValue({
      requests: [],
      total: 3,
      page: 1,
      limit: 20,
      summary: {
        count: 3,
        payable_amount_by_currency: { PEN: "270.00", USD: "10.00" },
        accounting_amount_pen: "270.00",
        totals_complete: false,
        unresolved_count: 1,
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PaymentQueuePage />);

    const summary = screen.getByRole("region", { name: "Resumen" });
    expect(
      within(summary).getByText(
        "1 pago sin tipo de cambio: el equivalente en soles es parcial.",
      ),
    ).toBeInTheDocument();
  });

  it("reinicia página al cambiar filtros, limpia chips y recupera una URL inválida", async () => {
    currentQuery = "tab=paid&page=4&search=REXAN";
    const user = userEvent.setup();
    const { rerender } = render(<PaymentQueuePage />);

    await user.click(
      screen.getByRole("button", { name: "Quitar filtro Búsqueda: REXAN" }),
    );
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/payments?tab=paid&work_scope=all", { scroll: false });

    currentQuery = "tab=paid&status=VOIDED";
    rerender(<PaymentQueuePage />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No se pudieron aplicar los filtros de la URL",
    );
    expect(mocks.usePaymentQueue).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: false }),
    );
    await user.click(
      screen.getByRole("button", { name: "Restablecer filtros" }),
    );
    expect(replaceMock).toHaveBeenLastCalledWith("/payments?work_scope=all", { scroll: false });
  });

  it("muestra USD original y PEN almacenado mensual, incluso cierre tardío y lista sin pago", () => {
    const row = pendingSourceRequest();
    row.currency = "USD";
    row.fx_policy_version = "MONTHLY_V1";
    row.requested_amount = 100;
    row.original = { amount: "100.00", currency: "USD" };
    row.valuation = { amount_pen: "375.00", accounting_currency: "PEN", state: "PROVISIONAL", reference: null, final_rate: null, final_confirmed_at: null, final_confirmed_by: null, origin_execution_id: null };
    row.payment!.valuation = row.valuation;
    row.payment!.monthly_fx_reference = { year: 2026, month: 9, reference_rate: "3.75" };
    const props = { isLoading: false, onRegisterPayment: vi.fn(), currentUserId: "user-1" };
    const { rerender } = render(<PaymentQueueTable {...props} requests={[row]} />);
    expect(screen.getByText("USD 100.00")).toBeInTheDocument();
    expect(screen.getByText(/PEN 375.00.*Provisional/)).toBeInTheDocument();
    expect(screen.getByText(/Referencia bancaria mensual: 3.75/)).toBeInTheDocument();
    row.monthly_fx_applied_close_month = "2026-09-01";
    row.monthly_fx_applied_close_rate = "3.78";
    row.valuation = { ...row.valuation, amount_pen: "378.00", state: "FINAL", final_rate: "3.78" };
    row.payment!.valuation = row.valuation;
    row.payment!.paid_at = "2026-10-02T12:00:00Z";
    rerender(<PaymentQueueTable {...props} requests={[row]} />);
    expect(screen.getByText("USD 100.00")).toBeInTheDocument();
    expect(screen.getByText(/PEN 378.00.*Cerrado/)).toBeInTheDocument();
    expect(screen.getByText(/TC de cierre mensual: 3.78.*2026-09/)).toBeInTheDocument();
    rerender(<PaymentQueueTable {...props} requests={[{ ...row, payment: null }]} />);
    expect(screen.getByText(/PEN 378.00.*Cerrado/)).toBeInTheDocument();
    expect(screen.queryByText(/Referencia bancaria/)).not.toBeInTheDocument();
  });

  it("muestra lifecycle Payment y completitud backend sin SOURCE_REQUIRED", () => {
    render(
      <PaymentQueueTable
        requests={[failedRexanRequest(true)]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="user-1"
      />,
    );

    expect(screen.getByText("Pago registrado")).toBeInTheDocument();
    expect(screen.getByText("Rendición: requiere atención")).toBeInTheDocument();
    expect(screen.getByText("Pago completo")).toBeInTheDocument();
  });

  it("no presenta completitud de pago antes de que el pago esté registrado", () => {
    const request = pendingSourceRequest();
    request.status = REQUEST_STATUS.APPROVED;
    request.paid_at = null;
    request.payment_id = undefined;
    request.payment = undefined;

    render(
      <PaymentQueueTable
        requests={[request]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="user-1"
      />,
    );

    expect(
      screen.getByRole("generic", {
        name: "Estado de pago: Pendiente de pago",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Pago completo")).not.toBeInTheDocument();
  });

  it.each(["GIOF_GESTOR", "GIOF_MANAGER"])(
    "muestra Rechazar pago solo para APPROVED PAYMENT operable a %s",
    (role) => {
      const request = pendingSourceRequest();
      request.status = REQUEST_STATUS.APPROVED;
      request.payment = undefined;
      request.payment_id = undefined;
      const onRejectPayment = vi.fn();
      const { rerender } = render(
        <PaymentQueueTable
          requests={[request]}
          isLoading={false}
          onRegisterPayment={vi.fn()}
          onRejectPayment={onRejectPayment}
          currentUserId="user-1"
          canManagePayments={role === "GIOF_GESTOR" || role === "GIOF_MANAGER"}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Rechazar pago" }),
      ).toBeInTheDocument();

      for (const status of [REQUEST_STATUS.PAID, REQUEST_STATUS.REJECTED]) {
        rerender(
          <PaymentQueueTable
            requests={[{ ...request, status }]}
            isLoading={false}
            onRegisterPayment={vi.fn()}
            onRejectPayment={onRejectPayment}
            currentUserId="user-1"
          />,
        );
        expect(
          screen.queryByRole("button", { name: "Rechazar pago" }),
        ).not.toBeInTheDocument();
      }

      rerender(
        <PaymentQueueTable
          requests={[
            {
              ...request,
              giof_work: { ...request.giof_work!, canAcquire: false },
            },
          ]}
          isLoading={false}
          onRegisterPayment={vi.fn()}
          onRejectPayment={onRejectPayment}
          currentUserId="user-1"
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Rechazar pago" }),
      ).not.toBeInTheDocument();

      rerender(
        <PaymentQueueTable
          requests={[request]}
          isLoading={false}
          onRegisterPayment={vi.fn()}
          onRejectPayment={onRejectPayment}
          currentUserId="user-1"
          canManagePayments={false}
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Rechazar pago" }),
      ).not.toBeInTheDocument();
    },
  );

  it("renderiza el rechazo de pago como historial seguro y sin mutaciones", () => {
    const request = {
      ...pendingSourceRequest(),
      status: REQUEST_STATUS.REJECTED,
      payment: undefined,
      payment_id: undefined,
      payment_rejection: {
        reason: "Cuenta <cerrada>",
        rejected_at: "2026-09-15T12:00:00.000Z",
        actor: {
          id: "actor-1",
          first_name: "María",
          last_name: "Gestora",
        },
      },
    };
    render(
      <PaymentQueueTable
        requests={[request]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        onRejectPayment={vi.fn()}
        currentUserId="user-1"
      />,
    );

    expect(screen.getByText("Pago rechazado")).toBeInTheDocument();
    expect(screen.getByText("Motivo: Cuenta <cerrada>")).toBeInTheDocument();
    expect(screen.getByText("Actor: María Gestora")).toBeInTheDocument();
    expect(screen.getByText(/Rechazado:/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
  });

  it.each([false, true])("adquiere lease al abrir rechazo, consume confirmado y limpia marcado masivo (refresh falla=%s)", async (refreshFails) => {
    const user = userEvent.setup();
    const consume = vi.fn(() => true);
    mocks.captureCommittedCompletion.mockReturnValue(consume);
    const request = {
      ...pendingSourceRequest(),
      status: REQUEST_STATUS.APPROVED,
      payment: undefined,
      payment_id: undefined,
    };
    const refetch = refreshFails ? vi.fn().mockRejectedValue(new Error("queue unavailable")) : vi.fn().mockResolvedValue(undefined);
    mocks.usePaymentQueue.mockReturnValue({
      requests: [request],
      total: 1,
      page: 1,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { APPROVED: 1 },
      },
    });
    mocks.acquireLease.mockResolvedValue({
      pool: "PAYMENT",
      requestId: request.id,
      ownerId: "user-1",
      token: "reject-token",
      assignmentVersion: "1",
      heartbeatAt: "2026-09-15T10:00:00.000Z",
      expiresAt: "2099-09-15T10:05:00.000Z",
      ttlSeconds: 300,
      heartbeatIntervalSeconds: 60,
    });
    mocks.rejectApprovedPayment.mockResolvedValue({
      id: request.id,
      status: REQUEST_STATUS.REJECTED,
      response: "receipt",
    });
    const view = render(<PaymentQueuePage />);

    const scope = {
      userId: "user-1",
      sessionId: "user-1:GIOF_GESTOR",
      pageIdentity: "work_scope=all",
    };
    const persistedRun = createBulkMarkPaidRun({
      scope,
      pageRequestIds: [request.id],
      selected: [
        {
          requestId: request.id,
          originalAmount: "100.00",
          originalCurrency: REQUEST_CURRENCY.PEN,
        },
      ],
      paidAt: "2026-09-15T11:00:00.000Z",
      createId: (() => {
        let id = 0;
        return () => `rejection-run-${++id}`;
      })(),
    });
    saveBulkMarkPaidRun(scope, persistedRun);

    await user.click(
      screen.getByRole("checkbox", { name: /^Seleccionar SOL-1$/ }),
    );
    expect(
      screen.getByRole("button", { name: /^Registrar el pago de/ }),
    ).toBeEnabled();
    await user.click(screen.getByTestId("reject-payment-button"));
    expect(mocks.acquireLease).toHaveBeenCalledWith(
      request.id,
      request.giof_work,
    );
    await user.type(
      await screen.findByRole("textbox", { name: /motivo/i }),
      "Cuenta cerrada",
    );
    await user.type(
      screen.getByRole("textbox", { name: /escribe rechazar/i }),
      "RECHAZAR",
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Rechazar pago",
      }),
    );

    await waitFor(() => expect(refetch).toHaveBeenCalledWith({ force: true }));
    expect(mocks.releaseLease).not.toHaveBeenCalled();
    expect(mocks.rejectApprovedPayment).toHaveBeenCalledTimes(1);
    expect(mocks.captureCommittedCompletion).toHaveBeenCalledWith(request.id);
    expect(consume).toHaveBeenCalledExactlyOnceWith({ id: request.id, status: REQUEST_STATUS.REJECTED, response: "receipt" });
    expect(mocks.invalidateRequestDomain).toHaveBeenCalledWith(request.id);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Registrar el pago de/ }),
      ).not.toBeInTheDocument(),
    );
    expect(loadBulkMarkPaidRun(scope, { recover: false })).toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(consume.mock.invocationCallOrder[0]).toBeLessThan(refetch.mock.invocationCallOrder[0]);
    if (refreshFails) {
      expect(mocks.toastWarning).toHaveBeenCalledExactlyOnceWith(
        "El rechazo se guardó, pero no pudimos actualizar la lista. Actualiza la bandeja.",
      );
      expect(mocks.toastSuccess).not.toHaveBeenCalled();
      const queue = mocks.usePaymentQueue.mock.results.at(-1)!.value;
      mocks.usePaymentQueue.mockReturnValue({ ...queue, error: new Error("queue unavailable") });
      refetch.mockResolvedValue(undefined);
      view.rerender(<PaymentQueuePage />);
      await user.click(screen.getByRole("button", { name: "Reintentar" }));
      expect(refetch).toHaveBeenCalledTimes(2);
      expect(mocks.rejectApprovedPayment).toHaveBeenCalledTimes(1);
      expect(mocks.releaseLease).not.toHaveBeenCalled();
    } else {
      expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith("Pago rechazado.");
      expect(mocks.toastWarning).not.toHaveBeenCalled();
    }
  });

  it("libera el lease al cerrar si el rechazo confirmado no coincide con el lease capturado", async () => {
    const user = userEvent.setup();
    const consume = vi.fn(() => false);
    mocks.captureCommittedCompletion.mockReturnValue(consume);
    const request = { ...pendingSourceRequest(), status: REQUEST_STATUS.APPROVED, payment: undefined, payment_id: undefined };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [request], total: 1, page: 1, limit: 20, isLoading: false, isRefreshing: false, error: null,
      refetch: vi.fn().mockResolvedValue(undefined),
      summary: { count: 1, payable_amount_by_currency: { PEN: "100.00" }, status_counts: { APPROVED: 1 } },
    });
    mocks.acquireLease.mockResolvedValue({
      pool: "PAYMENT", requestId: request.id, ownerId: "user-1", token: "reject-token", assignmentVersion: "1",
      heartbeatAt: "2026-09-15T10:00:00.000Z", expiresAt: "2099-09-15T10:05:00.000Z", ttlSeconds: 300, heartbeatIntervalSeconds: 60,
    });
    mocks.rejectApprovedPayment.mockResolvedValue({ id: request.id, status: REQUEST_STATUS.REJECTED, response: "receipt" });
    render(<PaymentQueuePage />);
    await user.click(screen.getByTestId("reject-payment-button"));
    await user.type(await screen.findByRole("textbox", { name: /motivo/i }), "Cuenta cerrada");
    await user.type(screen.getByRole("textbox", { name: /escribe rechazar/i }), "RECHAZAR");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Rechazar pago" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(consume).toHaveBeenCalledTimes(1);
    expect(mocks.releaseLease).toHaveBeenCalledWith(request.id);
  });

  it("muestra la completitud de pago cuando no hay datos pendientes", () => {
    const request = pendingSourceRequest();
    request.payment = {
      ...request.payment!,
      drive_projection_status: "SUCCEEDED",
    };

    render(
      <PaymentQueueTable
        requests={[request]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="user-1"
      />,
    );

    expect(screen.getByText("Pago registrado")).toBeInTheDocument();
    expect(screen.getByText("Pago completo")).toBeInTheDocument();
  });

  it("shows canonical missing badges and exactly one Completar pago action", () => {
    const incomplete = pendingSourceRequest();
    incomplete.payment = {
      ...incomplete.payment!,
      operation_reference: null,
      proof_document_id: null,
      proof_pending: true,
      details_pending: true,
      missing_fields: ["operation_reference", "proof"],
      completeness: "BOTH_PENDING",
    };
    render(
      <PaymentQueueTable
        requests={[incomplete]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        onCompletePaymentDetails={vi.fn()}
        onAttachPaymentProof={vi.fn()}
        currentUserId="user-1"
      />,
    );

    expect(screen.getByText("Falta referencia")).toBeInTheDocument();
    expect(screen.getByText("Falta constancia")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Completar pago" }),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Agregar constancia de pago" }),
    ).not.toBeInTheDocument();
  });

  it.each(["GIOF_GESTOR", "GIOF_MANAGER"])(
    "permite completar a %s y deja otros roles en lectura",
    (role) => {
      const incomplete = pendingSourceRequest();
      incomplete.payment = {
        ...incomplete.payment!,
        operation_reference: null,
        details_pending: true,
        missing_fields: ["operation_reference"],
        completeness: "REFERENCE_PENDING",
      };
      const { rerender } = render(
        <PaymentQueueTable
          requests={[incomplete]}
          isLoading={false}
          onRegisterPayment={vi.fn()}
          onCompletePaymentDetails={vi.fn()}
          currentUserId="user-1"
          canManagePayments={role === "GIOF_GESTOR" || role === "GIOF_MANAGER"}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Completar pago" }),
      ).toBeInTheDocument();

      rerender(
        <PaymentQueueTable
          requests={[incomplete]}
          isLoading={false}
          onRegisterPayment={vi.fn()}
          onCompletePaymentDetails={vi.fn()}
          currentUserId="user-1"
          canManagePayments={false}
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Completar pago" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Ver solicitud" }),
      ).toBeInTheDocument();
    },
  );

  it.each(["GIOF_GESTOR", "GIOF_MANAGER"])(
    "expone marcado independiente sin mutar para %s",
    (role) => {
      roleCode = role;
      mocks.usePaymentQueue.mockReturnValue({
        requests: [
          {
            ...pendingSourceRequest(),
            status: REQUEST_STATUS.APPROVED,
            paid_at: null,
            payment_id: undefined,
            payment: undefined,
          },
        ],
        total: 1,
        limit: 20,
        isLoading: false,
        isRefreshing: false,
        error: null,
        refetch: vi.fn(),
      });

      render(<PaymentQueuePage />);

      expect(screen.getAllByTestId("payment-row-checkbox")).toHaveLength(1);
      expect(
        screen.queryByRole("button", { name: /^Registrar el pago de/ }),
      ).not.toBeInTheDocument();
      expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
    },
  );

  it("no ofrece marcado masivo a un rol de consulta", () => {
    roleCode = "ADMIN";
    render(<PaymentQueuePage />);
    expect(
      screen.queryByRole("button", { name: /^Registrar el pago de/ }),
    ).not.toBeInTheDocument();
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
  });

  it("adquiere contexto PAYMENT solo tras confirmación y manda la versión por ítem", async () => {
    const row = {
      ...pendingSourceRequest(),
      status: REQUEST_STATUS.APPROVED,
      payment: undefined,
      payment_id: undefined,
    };
    const refetch = vi.fn();
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
    });
    mocks.acquireLease.mockResolvedValueOnce({
      requestId: row.id,
      pool: "PAYMENT",
      assignmentVersion: "1",
      token: "lease-1",
      ownerId: "user-1",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    mocks.bulkMarkPaid.mockResolvedValueOnce({
      items: [
        { request_id: row.id, outcome: "SUCCESS", missing_fields: ["proof"] },
      ],
      amounts_by_currency: { PEN: "100.00" },
      totals_complete: true,
      unresolved_count: 0,
    });
    const user = userEvent.setup();
    render(<PaymentQueuePage />);
    await user.click(screen.getByTestId("payment-row-checkbox"));
    await user.click(
      screen.getByRole("button", { name: /^Registrar el pago de/ }),
    );
    expect(mocks.acquireLease).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Fecha efectiva/), {
      target: { value: "2026-09-09T10:30" },
    });
    await user.click(screen.getByLabelText(/Confirmo que las transferencias/));
    await user.click(screen.getByRole("button", { name: "Marcar 1 pagos" }));
    await waitFor(() => expect(mocks.bulkMarkPaid).toHaveBeenCalledOnce());
    expect(mocks.bulkMarkPaid.mock.calls[0][0].items[0]).toMatchObject({
      request_id: row.id,
      assignment_version: 1,
      lease_token: "lease-1",
      expected_original_amount: "100.00",
      expected_original_currency: "PEN",
    });
    expect(refetch).toHaveBeenCalledWith({ force: true });
  });

  it("recupera desde sessionStorage, reconcilia el pago confirmado y reanuda solo el pendiente con su command_id estable", async () => {
    const paid = pendingSourceRequest();
    const pending = {
      ...pendingSourceRequest(),
      id: "request-2",
      request_code: "SOL-2",
      status: REQUEST_STATUS.APPROVED,
      paid_at: null,
      payment: undefined,
      payment_id: undefined,
    };
    const scope = {
      userId: "user-1",
      sessionId: "user-1:GIOF_GESTOR",
      pageIdentity: "work_scope=all",
    };
    const recovered = createBulkMarkPaidRun({
      scope,
      pageRequestIds: [paid.id, pending.id],
      selected: [
        {
          requestId: paid.id,
          originalAmount: "100.00",
          originalCurrency: REQUEST_CURRENCY.PEN,
        },
        {
          requestId: pending.id,
          originalAmount: "100.00",
          originalCurrency: REQUEST_CURRENCY.PEN,
        },
      ],
      paidAt: "2026-09-10T15:30:00.000Z",
      createId: (() => {
        let id = 0;
        return () => `recovery-id-${++id}`;
      })(),
    });
    saveBulkMarkPaidRun(scope, recovered);
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.usePaymentQueue.mockReturnValue({
      requests: [pending],
      total: 1,
      page: 1,
      limit: 50,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch,
      summary: {
        count: 1,
        payable_amount_by_currency: { PEN: "100.00" },
        status_counts: { APPROVED: 1 },
      },
    });
    mocks.apiGet.mockImplementation(async (path: string) =>
      path === `/requests/${paid.id}?view=detail`
        ? makeDetail({ id: paid.id, status: "PAID", requested_amount: "100.00", payment: makeDetailPayment({ missing_fields: ["proof"] }) })
        : makeDetail({ id: pending.id, status: "APPROVED", requested_amount: "100.00" }),
    );
    mocks.acquireLease.mockResolvedValue({
      requestId: pending.id,
      pool: "PAYMENT",
      assignmentVersion: "1",
      token: "recovery-lease",
      ownerId: "user-1",
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    mocks.bulkMarkPaid.mockImplementation(async (input: BulkMarkPaidInput) => ({
      items: input.items.map((item) => ({
        request_id: item.request_id,
        command_id: item.command_id,
        outcome: "SUCCESS",
        payment_id: "payment-2",
        code: "PAID",
        message: "Pago registrado",
        original: { amount: "100.00", currency: "PEN" },
        actual_disbursement: null,
        valuation: null,
        missing_fields: ["proof"],
        rexan_activation: null,
      })),
      amounts_by_currency: { PEN: "100.00" },
      totals_complete: true,
      unresolved_count: 0,
    }));
    const user = userEvent.setup();

    render(<PaymentQueuePage />);

    const recover = await screen.findByRole("button", {
      name: "Reconciliar y reanudar",
    });
    expect(
      screen.queryByRole("button", { name: /^Registrar el pago de/ }),
    ).not.toBeInTheDocument();
    await user.click(recover);

    await waitFor(() => expect(mocks.bulkMarkPaid).toHaveBeenCalledOnce());
    expect(mocks.apiGet).toHaveBeenCalledTimes(2);
    expect(mocks.apiGet).toHaveBeenCalledWith(`/requests/${paid.id}?view=detail`, { signal: expect.any(AbortSignal) });
    expect(mocks.apiGet).toHaveBeenCalledWith(`/requests/${pending.id}?view=detail`, { signal: expect.any(AbortSignal) });
    expect(refetch.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.bulkMarkPaid.mock.invocationCallOrder[0],
    );
    expect(mocks.acquireLease).toHaveBeenCalledOnce();
    expect(mocks.acquireLease).toHaveBeenCalledWith(
      pending.id,
      pending.giof_work,
    );
    expect(mocks.bulkMarkPaid.mock.calls[0][0].items).toEqual([
      expect.objectContaining({
        request_id: pending.id,
        command_id: recovered.commands[1].commandId,
      }),
    ]);
    expect(
      mocks.bulkMarkPaid.mock.calls[0][0].items.find(
        (item: BulkMarkPaidInput["items"][number]) =>
          item.request_id === paid.id,
      ),
    ).toBeUndefined();
  });

  it.each(['complete', 'unmount', 'role', 'session'] as const)('bounds wired50 recovery GETs to5 and preserves no-POST recovery on %s', async (mode) => {
    mocks.usePaymentQueue.mockReturnValue({
      requests: [], total: 0, page: 1, limit: 50, isLoading: false, isRefreshing: false, error: null,
      refetch: vi.fn().mockResolvedValue(undefined),
      summary: { count: 0, payable_amount_by_currency: {}, status_counts: {} },
    });
    const scope = { userId: 'user-1', sessionId: 'user-1:GIOF_GESTOR', pageIdentity: 'work_scope=all' };
    const rows = Array.from({ length: 50 }, (_, index) => makeDetail({ id: `recover-${index}`, status: "PAID", requested_amount: "100.00", payment: makeDetailPayment() }));
    let id = 0;
    saveBulkMarkPaidRun(scope, createBulkMarkPaidRun({
      scope, pageRequestIds: rows.map(row => row.id),
      selected: rows.map(row => ({ requestId: row.id, originalAmount: '100.00', originalCurrency: REQUEST_CURRENCY.PEN })),
      paidAt: '2026-09-10T15:30:00Z', createId: () => `bounded-${++id}`,
    }));
    const finishes: Array<() => void> = [];
    let active = 0;
    let peak = 0;
    mocks.apiGet.mockImplementation((path: string) => {
      peak = Math.max(peak, ++active);
      return new Promise<RequestDetail>(resolve => {
        finishes.push(() => { active--; resolve(rows.find(row => path === `/requests/${row.id}?view=detail`)!); });
      });
    });
    const user = userEvent.setup();
    const { unmount, rerender } = render(<PaymentQueuePage />);
    await user.click(await screen.findByRole('button', { name: 'Reconciliar y reanudar' }));
    expect(mocks.apiGet).toHaveBeenCalledTimes(5);
    if (mode !== 'complete') {
      if (mode === 'unmount') unmount();
      else {
        if (mode === 'role') roleCode = 'ADMIN_SISTEMA';
        // Una sesión nueva (re-login) cambia la generación de la caché, no el vencimiento.
        else bumpQueryCacheSessionGeneration();
        rerender(<PaymentQueuePage />);
      }
      await act(async () => finishes.splice(0).reverse().forEach(finish => finish()));
      expect(mocks.apiGet).toHaveBeenCalledTimes(5);
    } else {
      for (let batch = 0; batch < 10; batch++) {
        await act(async () => finishes.splice(0).reverse().forEach(finish => finish()));
      }
      expect(mocks.apiGet).toHaveBeenCalledTimes(50);
    }
    expect(peak).toBe(5);
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
    expect(mocks.acquireLease).not.toHaveBeenCalled();
  });

  it.each(['foreign', 'full'] as const)("recupera importes DETAIL exactos PEN/USD/REXAN y rechaza respuesta %s", async (invalidResponse) => {
    const scope = { userId: 'user-1', sessionId: 'user-1:GIOF_GESTOR', pageIdentity: 'work_scope=all' };
    const rows = [
      makeDetail({ id: 'pen', status: 'PAID', requested_amount: '123.45', payment: null,
        valuation: { amount_pen: '123.45', accounting_currency: 'PEN', state: 'FINAL', reference: null, final_rate: null, final_confirmed_at: null, final_confirmed_by: null, origin_execution_id: null } }),
      makeDetail({ id: 'usd', status: 'PAID', currency: 'USD', requested_amount: '999.00', original: { amount: '87.65', currency: 'USD' }, payment: makeDetailPayment({ status: 'REGISTERED' }) }),
      makeDetail({ id: 'rexan', status: 'PAID', request_type: 'ADVANCE_SETTLEMENT', requested_amount: '1000.00', rexan_outcome: 'EXCESS', rexan_balance_amount: 25.5, payment: makeDetailPayment() }),
    ];
    mocks.usePaymentQueue.mockReturnValue({ requests: [], total: 0, page: 1, limit: 50, isLoading: false, isRefreshing: false, error: null, refetch: vi.fn().mockResolvedValue(undefined) });
    let id = 0;
    const run = createBulkMarkPaidRun({ scope, pageRequestIds: rows.map(row => row.id),
      selected: rows.map(row => ({ requestId: row.id, originalAmount: '100.00', originalCurrency: REQUEST_CURRENCY.PEN })),
      paidAt: '2026-09-10T15:30:00Z', createId: () => `financial-${++id}` });
    saveBulkMarkPaidRun(scope, run);
    mocks.apiGet.mockImplementation(async (path: string) => rows.find(row => path === `/requests/${row.id}?view=detail`));
    const user = userEvent.setup();
    const { unmount } = render(<PaymentQueuePage />);
    await user.click(await screen.findByRole('button', { name: 'Reconciliar y reanudar' }));
    await screen.findByText('PEN 123.45');
    expect(screen.getAllByText('USD 87.65').length).toBeGreaterThan(0);
    expect(screen.getAllByText('PEN 25.50').length).toBeGreaterThan(0);
    const reconciled = vi.mocked(saveBulkMarkPaidRun).mock.calls
      .map(([, saved]) => saved).reverse().find(saved => saved.results.pen);
    expect(reconciled?.results.pen).toEqual(expect.objectContaining({
      payment_id: null,
      valuation: rows[0].valuation,
      original: { amount: '123.45', currency: 'PEN' },
    }));
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
    expect(mocks.acquireLease).not.toHaveBeenCalled();
    unmount();
    saveBulkMarkPaidRun(scope, run);
    mocks.apiGet.mockImplementation(async (path: string) => invalidResponse === 'foreign'
      ? makeDetail({ id: 'foreign', status: 'PAID' })
      : { ...rows.find(row => path === `/requests/${row.id}?view=detail`), view: 'full' });
    render(<PaymentQueuePage />);
    await user.click(await screen.findByRole('button', { name: 'Reconciliar y reanudar' }));
    await screen.findByText('Respuesta de recuperación inválida');
    expect(loadBulkMarkPaidRun(scope, { recover: false })?.results).toEqual({});
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
    expect(mocks.acquireLease).not.toHaveBeenCalled();
  });

  it("select-all selects every action each row allows", () => {
    roleCode = "GIOF_MANAGER";
    const row = {
      ...pendingSourceRequest(),
      status: REQUEST_STATUS.APPROVED,
      payment: undefined,
      payment_id: undefined,
      giof_work: { ...pendingSourceRequest().giof_work!, canAssign: true },
    };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 50,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PaymentQueuePage />);
    fireEvent.click(screen.getByTestId("payment-select-all-checkbox"));

    expect(
      screen.getByRole("checkbox", {
        name: "Seleccionar SOL-1",
      }),
    ).toBeChecked();
    expect(screen.getByRole("button", { name: "Registrar el pago de 1 solicitud" })).toBeEnabled();
  });

  it("integra asignación dirigida Gestor en Datos pendientes sin habilitar marcado de pagos", async () => {
    currentQuery = "tab=pending-data";
    const row = pendingSourceRequest();
    row.giof_work = {
      ...row.giof_work!,
      assignmentState: GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED,
      assignmentVersion: "11",
      leaseState: GIOF_WORK_LEASE_STATE.NONE,
      canAssign: true,
    };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [row],
      total: 1,
      page: 1,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined),
      summary: { count: 1, payable_amount_by_currency: {}, status_counts: {} },
    });
    const user = userEvent.setup();
    render(<PaymentQueuePage />);

    expect(
      screen.queryByRole("button", { name: /^Registrar el pago de/ }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", {
        name: "Seleccionar SOL-1",
      }),
    );
    await user.click(
      screen.getByRole("button", { name: "Asignar / reasignar" }),
    );
    expect(screen.getByText("Responsable")).toBeInTheDocument();
    expect(mocks.bulkSelfAssign).not.toHaveBeenCalled();
    expect(mocks.acquireLease).not.toHaveBeenCalled();
  });

  describe("Asignarme in the payment queue", () => {
    function queueWith(rows: PaymentRequest[], refetch = vi.fn().mockResolvedValue(undefined)) {
      mocks.usePaymentQueue.mockReturnValue({
        requests: rows,
        total: rows.length,
        page: 1,
        limit: 20,
        isLoading: false,
        isRefreshing: false,
        error: null,
        refetch,
        summary: { count: rows.length, payable_amount_by_currency: {}, status_counts: {} },
      });
      return refetch;
    }
    function unassignedRow(): PaymentRequest {
      const row = pendingSourceRequest();
      row.status = REQUEST_STATUS.APPROVED;
      row.payment = undefined;
      row.payment_id = undefined;
      row.giof_work = {
        ...row.giof_work!,
        assigneeId: null,
        assignmentState: GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED,
        assignmentVersion: "11",
        leaseState: GIOF_WORK_LEASE_STATE.NONE,
        canAssign: true,
        canAcquire: false,
        canEdit: false,
        readOnly: true,
      };
      return row;
    }

    function payableRow(): PaymentRequest {
      return {
        ...pendingSourceRequest(),
        id: "request-2",
        request_code: "SOL-2",
        status: REQUEST_STATUS.APPROVED,
        payment: undefined,
        payment_id: undefined,
      };
    }

    it("explains how to start and offers no action before anything is marked", () => {
      queueWith([unassignedRow(), payableRow()]);
      render(<PaymentQueuePage />);

      const bar = screen.getByRole("region", { name: "Selección" });
      expect(
        within(bar).getByText(
          "Marca la casilla de las solicitudes con las que quieres trabajar. Después elige qué hacer con ellas: asignártelas o registrar su pago.",
        ),
      ).toBeInTheDocument();
      expect(within(bar).queryByRole("button", { name: /^Registrar el pago/ })).not.toBeInTheDocument();
      expect(within(bar).queryByRole("button", { name: /^Asignarme/ })).not.toBeInTheDocument();
      expect(within(bar).getByRole("combobox", { name: "Ordenar por" })).toBeInTheDocument();
    });

    it("says in words what each action does with a mixed selection", async () => {
      queueWith([unassignedRow(), payableRow()]);
      const user = userEvent.setup();
      render(<PaymentQueuePage />);

      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }));
      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-2" }));

      const bar = screen.getByRole("region", { name: "Selección" });
      expect(within(bar).getByText("2 solicitudes marcadas")).toBeInTheDocument();
      expect(bar).toHaveTextContent(
        "De las 2 solicitudes marcadas: 1 se puede asignar a ti y 1 está lista para registrar su pago. Cada botón actúa solo sobre las solicitudes que le corresponden.",
      );
      expect(within(bar).getByRole("button", { name: "Asignarme 1 solicitud" })).toBeEnabled();
      expect(within(bar).getByRole("button", { name: "Registrar el pago de 1 solicitud" })).toBeEnabled();
    });

    it("clears the selection when a refresh changes the rows, so no stale row stays marked", async () => {
      queueWith([unassignedRow(), payableRow()]);
      const user = userEvent.setup();
      const { rerender } = render(<PaymentQueuePage />);

      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }));
      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-2" }));
      expect(screen.getByText("2 solicitudes marcadas")).toBeInTheDocument();

      // SOL-2 was paid by someone else and no longer comes back in the queue.
      queueWith([unassignedRow()]);
      rerender(<PaymentQueuePage />);

      const bar = screen.getByRole("region", { name: "Selección" });
      expect(within(bar).queryByText(/marcada/)).not.toBeInTheDocument();
      expect(within(bar).queryByRole("button", { name: /^Registrar el pago/ })).not.toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" })).not.toBeChecked();
    });

    it("offers only the action that applies when every marked row allows the same one", async () => {
      queueWith([unassignedRow(), payableRow()]);
      const user = userEvent.setup();
      render(<PaymentQueuePage />);

      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-2" }));

      const bar = screen.getByRole("region", { name: "Selección" });
      expect(bar).toHaveTextContent("La solicitud marcada está lista para registrar su pago.");
      expect(within(bar).getByRole("button", { name: "Registrar el pago de 1 solicitud" })).toBeEnabled();
      expect(within(bar).queryByRole("button", { name: /^Asignarme/ })).not.toBeInTheDocument();
    });

    it("lets a Gestor assign the selected unassigned payments to themselves", async () => {
      const refetch = queueWith([unassignedRow()]);
      const user = userEvent.setup();
      render(<PaymentQueuePage />);

      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }));
      expect(screen.getByRole("button", { name: "Asignar / reasignar" })).toBeEnabled();
      // The selection bar offers one clear action for every button it holds.
      expect(screen.queryByRole("button", { name: "Limpiar" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Quitar selección" })).toHaveLength(1);
      await user.click(screen.getByRole("button", { name: "Asignarme 1 solicitud" }));
      await user.click(screen.getByRole("button", { name: "Confirmar asignación" }));

      expect(mocks.bulkSelfAssign).toHaveBeenCalledExactlyOnceWith([
        { requestId: "request-1", expectedAssignmentVersion: 11 },
      ]);
      expect(mocks.acquireLease).not.toHaveBeenCalled();
      const options = vi.mocked(useGiofBulkSelfAssignment).mock.calls.at(-1)![0];
      expect(options.pool).toBe(GIOF_WORK_POOL.PAYMENT);
      await act(async () => {
        await options.refetchPoolQueue({ force: true });
        options.onClearSelection();
      });
      expect(refetch).toHaveBeenCalledWith({ force: true });
      expect(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" })).not.toBeChecked();
    });

    it("does not offer Asignarme for work already assigned to the Gestor", async () => {
      const row = unassignedRow();
      row.giof_work = {
        ...row.giof_work!,
        assigneeId: "user-1",
        assignmentState: GIOF_WORK_ASSIGNMENT_STATE.SELF,
        canAcquire: true,
      };
      queueWith([row]);
      const user = userEvent.setup();
      render(<PaymentQueuePage />);

      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }));
      expect(screen.getByRole("button", { name: "Asignar / reasignar" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Asignarme \d/ })).not.toBeInTheDocument();
    });

    it("keeps Manager on the targeted assignment, as the self-assignment route is Gestor only", async () => {
      roleCode = "GIOF_MANAGER";
      queueWith([unassignedRow()]);
      const user = userEvent.setup();
      render(<PaymentQueuePage />);

      await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }));
      expect(screen.getByRole("button", { name: "Asignar / reasignar" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Asignarme \d/ })).not.toBeInTheDocument();
      expect(mocks.bulkSelfAssign).not.toHaveBeenCalled();
    });

    it("lets a Manager assign the selected payments to herself in one click", async () => {
      roleCode = "GIOF_MANAGER";
      authUserId = "manager-1";
      const original = vi.mocked(useGiofAssignees).getMockImplementation();
      vi.mocked(useGiofAssignees).mockImplementation(() => ({
        data: [{ id: "manager-1", firstName: "Maria", lastName: "Manager", role: "GIOF_MANAGER" }],
        isLoading: false,
        isInitialLoading: false,
        isRefreshing: false,
        error: null,
        refetch: vi.fn(),
      }));
      vi.mocked(bulkAssignGiofWork).mockResolvedValueOnce({ batchId: "batch-1", changed: 1, unchanged: 0 });
      const refetch = queueWith([unassignedRow()]);
      const user = userEvent.setup();
      try {
        render(<PaymentQueuePage />);

        await user.click(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }));
        // «Asignarme» de la Manager asigna en un clic, sin ventana de confirmación.
        await user.click(screen.getByRole("button", { name: "Asignarme" }));

        await waitFor(() =>
          expect(bulkAssignGiofWork).toHaveBeenCalledExactlyOnceWith({
            pool: GIOF_WORK_POOL.PAYMENT,
            targetAssigneeId: "manager-1",
            items: [{ requestId: "request-1", expectedAssigneeId: null, expectedVersion: 11 }],
          }),
        );
        await waitFor(() => expect(refetch).toHaveBeenCalled());
        expect(mocks.bulkSelfAssign).not.toHaveBeenCalled();
        expect(screen.getByRole("checkbox", { name: "Seleccionar SOL-1" })).not.toBeChecked();
      } finally {
        vi.mocked(useGiofAssignees).mockImplementation(original!);
      }
    });
  });

  it("habilita Historial pagado solo por canAssign y mantiene Pagos rechazados sin superficie", () => {
    currentQuery = "tab=paid";
    const eligible = pendingSourceRequest();
    eligible.id = "paid-pending";
    eligible.request_code = "PAY-PAID-PENDING";
    eligible.giof_work = { ...eligible.giof_work!, canAssign: true };
    const complete = pendingSourceRequest();
    complete.id = "paid-complete";
    complete.request_code = "PAY-PAID-COMPLETE";
    complete.giof_work = { ...complete.giof_work!, canAssign: false };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [eligible, complete],
      total: 2,
      page: 1,
      limit: 20,
      summary: {
        count: 2,
        payable_amount_by_currency: {},
        status_counts: { PAID: 2 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });
    const view = render(<PaymentQueuePage />);

    expect(
      screen.getByRole("checkbox", {
        name: "Seleccionar PAY-PAID-PENDING",
      }),
    ).toBeEnabled();
    const completeBox = screen.getByRole("checkbox", { name: "Seleccionar PAY-PAID-COMPLETE" });
    expect(completeBox).toBeDisabled();
    expect(completeBox).toHaveAccessibleDescription(/Trabajo de pago completo/);

    currentQuery = "tab=rejected";
    const rejected = { ...eligible, status: REQUEST_STATUS.REJECTED };
    mocks.usePaymentQueue.mockReturnValue({
      requests: [rejected],
      total: 1,
      page: 1,
      limit: 20,
      summary: {
        count: 1,
        payable_amount_by_currency: {},
        status_counts: { REJECTED: 1 },
      },
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });
    view.rerender(<PaymentQueuePage />);
    expect(
      screen.queryByRole("checkbox", { name: /para asignar/i }),
    ).not.toBeInTheDocument();
  });

  it("usa selección PAYMENT dirigida y excluye solo trabajo ineligible", () => {
    const base = {
      ...pendingSourceRequest(),
      status: REQUEST_STATUS.APPROVED,
      payment: undefined,
      payment_id: undefined,
      giof_work: {
        ...pendingSourceRequest().giof_work!,
        pool: "PAYMENT" as const,
        assignmentState: GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED,
        assignmentVersion: "9",
        leaseState: GIOF_WORK_LEASE_STATE.NONE,
        canAssign: true,
      },
    };
    const onToggleAssignment = vi.fn();
    render(
      <PaymentQueueTable
        requests={[
          { ...base, id: "eligible", request_code: "PAY-ELIGIBLE" },
          {
            ...base,
            id: "own",
            request_code: "PAY-OWN",
            giof_work: {
              ...base.giof_work,
              assignmentState: GIOF_WORK_ASSIGNMENT_STATE.SELF,
            },
          },
          {
            ...base,
            id: "leased",
            request_code: "PAY-LEASED",
            giof_work: {
              ...base.giof_work,
              assignmentState: GIOF_WORK_ASSIGNMENT_STATE.OTHER,
              leaseState: GIOF_WORK_LEASE_STATE.ACTIVE_OTHER,
            },
          },
          {
            ...base,
            id: "ineligible",
            request_code: "PAY-INELIGIBLE",
            giof_work: { ...base.giof_work, canAssign: false },
          },
        ]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="user-1"
        bulkAssignmentMode={GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET}
        selectedRequestIds={[]}
        onToggleRequest={vi.fn()}
        onToggleAll={vi.fn()}
        onToggleAssignment={onToggleAssignment}
        onToggleAllAssignments={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Seleccionar PAY-ELIGIBLE",
      }),
    );
    expect(onToggleAssignment).toHaveBeenCalledWith("eligible", true);
    expect(screen.getByRole("checkbox", { name: "Seleccionar PAY-OWN" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Seleccionar PAY-LEASED" })).toBeEnabled();
    const ineligible = screen.getByRole("checkbox", { name: "Seleccionar PAY-INELIGIBLE" });
    expect(ineligible).toBeDisabled();
    expect(ineligible).toHaveAccessibleDescription();
  });

  it("seleccionar todos admite como máximo cincuenta pagos", () => {
    roleCode = "GIOF_MANAGER";
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...pendingSourceRequest(),
      id: `r${index}`,
      request_code: `SOL-${index}`,
      status: REQUEST_STATUS.APPROVED,
      payment: undefined,
      payment_id: undefined,
      giof_work: { ...pendingSourceRequest().giof_work!, canAssign: true },
    }));
    mocks.usePaymentQueue.mockReturnValue({
      requests: rows,
      total: 51,
      page: 1,
      limit: 20,
      isLoading: false,
      isRefreshing: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PaymentQueuePage />);
    fireEvent.click(screen.getByTestId("payment-select-all-checkbox"));

    expect(screen.getByRole("button", { name: "Registrar el pago de 50 solicitudes" })).toBeEnabled();
    const selectedPaymentCheckboxes = screen
      .getAllByTestId("payment-row-checkbox")
      .filter((checkbox) => checkbox instanceof HTMLInputElement && checkbox.checked);
    // Selection for assignment and for payment both stop at 50 rows.
    expect(selectedPaymentCheckboxes).toHaveLength(50);
    expect(
      screen
        .getAllByRole("status")
        .some((status) =>
          status.textContent?.includes(
            "Llegaste al máximo de 50 solicitudes marcadas. Para marcar otra, primero desmarca alguna.",
          ),
        ),
    ).toBe(true);
    const overCap = screen.getByRole("checkbox", { name: "Seleccionar SOL-50" });
    expect(overCap).toBeDisabled();
    expect(overCap).toHaveAccessibleDescription(
      "Llegaste al máximo de 50 solicitudes marcadas.",
    );
    expect(mocks.acquireLease).not.toHaveBeenCalled();
    expect(mocks.bulkMarkPaid).not.toHaveBeenCalled();
  });

  it("limita a cincuenta visibles elegibles y excluye asignación o lease ajenos", () => {
    const ownRequests = Array.from({ length: 51 }, (_, index) => ({
      ...pendingSourceRequest(),
      id: `request-${index + 1}`,
      request_code: `SOL-${index + 1}`,
      status: REQUEST_STATUS.APPROVED,
      payment: undefined,
      payment_id: undefined,
    }));
    const foreignAssignee = {
      ...ownRequests[0],
      id: "request-foreign-assignee",
      request_code: "SOL-FOREIGN-ASSIGNEE",
      giof_work: { ...ownRequests[0].giof_work!, assigneeId: "user-2" },
    };
    const foreignLease = {
      ...ownRequests[0],
      id: "request-foreign-lease",
      request_code: "SOL-FOREIGN-LEASE",
      giof_work: {
        ...ownRequests[0].giof_work!,
        assigneeId: null,
        lease: {
          ownerId: "user-2",
          heartbeatAt: null,
          expiresAt: "2099-01-01T00:00:00.000Z",
        },
      },
    };

    render(
      <PaymentQueueTable
        requests={[...ownRequests, foreignAssignee, foreignLease]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="user-1"
        selectedRequestIds={ownRequests
          .slice(0, 50)
          .map((request) => request.id)}
        onToggleRequest={vi.fn()}
        onToggleAll={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("checkbox", {
        name: "Seleccionar SOL-51",
      }),
    ).toBeDisabled();
    // Foreign rows stay excluded from selection; the box is shown disabled
    // with the reason instead of being hidden.
    for (const code of ["SOL-FOREIGN-ASSIGNEE", "SOL-FOREIGN-LEASE"]) {
      const checkbox = screen.getByRole("checkbox", {
        name: `Seleccionar ${code}`,
      });
      expect(checkbox).toBeDisabled();
      expect(checkbox).toHaveAccessibleDescription(
        /Asígnate esta solicitud/,
      );
    }
    // 50 selected rows stay selectable; the 51st and the foreign rows show their reason.
    expect(screen.getAllByTestId("payment-row-checkbox")).toHaveLength(50);
    expect(screen.getAllByTestId("payment-row-checkbox-unavailable")).toHaveLength(3);
  });

  it.each([
    { canAcquire: true, hasRetryCapability: true, visible: true },
    { canAcquire: false, hasRetryCapability: true, visible: false },
    { canAcquire: true, hasRetryCapability: false, visible: false },
  ])(
    "gates REXAN retry by capability and server work state: $canAcquire/$hasRetryCapability",
    ({ canAcquire, hasRetryCapability, visible }) => {
      render(
        <PaymentQueueTable
          requests={[failedRexanRequest(canAcquire)]}
          isLoading={false}
          onRegisterPayment={vi.fn()}
          onRetryRexanActivation={hasRetryCapability ? vi.fn() : undefined}
          currentUserId="user-1"
        />,
      );

      const retry = screen.queryByRole("button", { name: "Reintentar rendición" });
      expect(Boolean(retry)).toBe(visible);
    },
  );
});

describe("payment-only Excel action", () => {
  beforeEach(() => {
    exportGate.paymentReady = true;
    vi.clearAllMocks();
    currentQuery = "";
    roleCode = "GIOF_GESTOR";
    authUserId = "user-1";
    mocks.usePaymentQueue.mockReturnValue({
      requests: [],
      total: 0,
      page: 1,
      limit: 50,
      isLoading: false,
      isRefreshing: false,
      error: null,
      summary: { count: 0, payable_amount_by_currency: {}, status_counts: {} },
      refetch: vi.fn(),
    });
  });

  it.each(["GIOF_GESTOR", "GIOF_MANAGER", "AUDITOR_DIRECCION", "ADMIN_SISTEMA"])(
    "offers export to authorized queue role %s without mutating or refreshing", async (role) => {
      roleCode = role;
      currentQuery = "tab=paid&page=3&sort=queue_date_asc&search=SOL";
      const result = {
        blob: new Blob(["xlsx"]),
        filename: "bandeja-pagos.xlsx",
      };
      vi.mocked(downloadPaymentQueueExport).mockResolvedValue(result);
      const user = userEvent.setup();
      render(<PaymentQueuePage />);
      const pageHeader = screen.getByRole("heading", { level: 1, name: "Cola de Pagos" }).closest("header");
      expect(pageHeader).toContainElement(screen.getByRole("button", { name: "Exportar Excel" }));
      expect(pageHeader).toHaveTextContent("Las cuatro vistas, con los filtros aplicados");
      expect(pageHeader).not.toContainElement(screen.getByRole("tablist", { name: "Vista de pagos" }));
      await user.click(screen.getByRole("button", { name: "Exportar Excel" }));
      expect(downloadPaymentQueueExport).toHaveBeenCalledOnce();
      expect(downloadPaymentQueueExport).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "PAID",
          page: 3,
          sort: "queue_date_asc",
          search: "SOL",
          work_scope: role.startsWith("GIOF_") ? "all" : undefined,
        }),
        expect.any(AbortSignal),
      );
      expect(savePaymentQueueExport).toHaveBeenCalledWith(result);
      expect(
        mocks.usePaymentQueue.mock.results.at(-1)?.value.refetch,
      ).not.toHaveBeenCalled();
    },
  );

  it("hides export for unauthorized role or invalid URL", () => {
    roleCode = "SOLICITANTE_EPE";
    const view = render(<PaymentQueuePage />);
    expect(
      screen.queryByRole("button", { name: "Exportar Excel" }),
    ).not.toBeInTheDocument();
    roleCode = "GIOF_GESTOR";
    currentQuery = "tab=paid&status=PAID";
    view.rerender(<PaymentQueuePage />);
    expect(
      screen.queryByRole("button", { name: "Exportar Excel" }),
    ).not.toBeInTheDocument();
    expect(downloadPaymentQueueExport).not.toHaveBeenCalled();
  });

  it("explains the complete workbook scope when the payment export is ready", () => {
    render(<PaymentQueuePage />);
    expect(screen.getByText("Las cuatro vistas, con los filtros aplicados")).toBeInTheDocument();
  });

  it("exports applied pending-data and manager assignee filters, not draft controls", async () => {
    roleCode = "GIOF_MANAGER";
    const assignee = "11111111-1111-4111-8111-111111111111";
    currentQuery = `tab=pending-data&work_scope=assignee&assignee_id=${assignee}&page=5&sort=payable_amount_desc`;
    vi.mocked(downloadPaymentQueueExport).mockResolvedValue({
      blob: new Blob(["xlsx"]),
      filename: "bandeja-pagos.xlsx",
    });
    render(<PaymentQueuePage />);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Exportar Excel" }));
    expect(downloadPaymentQueueExport).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "PAID",
        completeness: "any_missing",
        page: 5,
        work_scope: "assignee",
        assignee_id: assignee,
        sort: "payable_amount_desc",
      }),
      expect.any(AbortSignal),
    );
  });

  it("guards double-click and cancel, never saves late response", async () => {
    let finish!: (value: { blob: Blob; filename: string }) => void;
    vi.mocked(downloadPaymentQueueExport).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const user = userEvent.setup();
    render(<PaymentQueuePage />);
    await user.click(screen.getByRole("button", { name: "Exportar Excel" }));
    expect(
      screen.getByRole("button", { name: "Exportando Excel..." }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancelar descarga" }));
    finish({ blob: new Blob(["late"]), filename: "bandeja-pagos.xlsx" });
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "La descarga del Excel fue cancelada.",
      ),
    );
    expect(downloadPaymentQueueExport).toHaveBeenCalledTimes(1);
    expect(savePaymentQueueExport).not.toHaveBeenCalled();
  });

  it.each([
    [403, "No tienes permisos para exportar la Cola de Pagos."],
    [422, "El Excel supera el máximo de 10,000 pagos. Ajusta los filtros activos."],
  ])("handles %i without fallback or second GET", async (status, message) => {
    vi.mocked(downloadPaymentQueueExport).mockRejectedValue(
      new ApiRequestError(status, {
        statusCode: status,
        code:
          status === 422 ? "PAYMENT_EXPORT_ROW_LIMIT_EXCEEDED" : undefined,
        message: "backend details",
        error: "error",
        timestamp: "2026-09-30",
        path: "/request-payments/export-business.xlsx",
      }),
    );
    render(<PaymentQueuePage />);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Exportar Excel" }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(message));
    expect(downloadPaymentQueueExport).toHaveBeenCalledTimes(1);
    expect(savePaymentQueueExport).not.toHaveBeenCalled();
  });
});

describe("payment Excel demo visibility", () => {
  it.each([
    "GIOF_GESTOR",
    "GIOF_MANAGER",
    "AUDITOR_DIRECCION",
    "ADMIN_SISTEMA",
    "SOLICITANTE_EPE",
  ])(
    "keeps the new payment export hidden until accepted for %s",
    (role) => {
      exportGate.paymentReady = false;
      exportGate.renditionReady = true;
      roleCode = role;
      currentQuery = "tab=paid";
      mocks.usePaymentQueue.mockReturnValue({
        requests: [],
        total: 0,
        page: 1,
        limit: 50,
        isLoading: false,
        isRefreshing: false,
        error: null,
        summary: null,
        refetch: vi.fn(),
      });
      render(<PaymentQueuePage />);
      expect(screen.getByRole("heading", { level: 1, name: "Cola de Pagos" })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Exportar Excel" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Las cuatro vistas, con los filtros aplicados")).not.toBeInTheDocument();
      expect(downloadPaymentQueueExport).not.toHaveBeenCalled();
    },
  );
});
