import { useEffect } from "react";
import type { RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";
import { emptyRefund } from "@/test-utils/global-refund";
import type { GlobalRefundRead } from "@/types/global-refund";
import { zodResolver } from "@hookform/resolvers/zod";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BeneficiaryFields } from "@/components/requests/beneficiary-fields";
import { Form } from "@/components/ui/form";
import { ApiRequestError } from "@/lib/api-client";
import {
  getRequestSaveSuccessToast,
  getRequestSubmitFailureToast,
  getRequestSubmitSavingToast,
  getRequestSubmitSuccessToast,
  getScheduledRenditionMinDate,
  normalizeRequestAmountInput,
  REQUEST_BUDGET_CEILING_BLOCK_MESSAGE,
  RequestForm,
  requestFormSchema,
  toCreateRequestDto,
  toUpdateRequestDto,
  type RequestFormValues,
} from "@/components/requests/request-form";
import { BANK_OPTIONS, REQUEST_EDIT_STEP } from "@/lib/requests";
import { makeEditor } from "./fixtures/editor-fixtures";
import {
  ACCOUNT_TYPE,
  BANK_CODE,
  BENEFICIARY_DOCUMENT_TYPE,
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_SCOPE_TYPE,
  REQUEST_RENDITION_REPORT_STATUS,
  REQUEST_STATUS,
  REQUEST_TYPE,
  SUPPLIER_DOCUMENT_PROJECTION_REASON,
  SUPPLIER_DOCUMENT_PROJECTION_STATE,
  type BeneficiaryDocumentType,
  type PaymentRequest,
  type RequestBudgetPreview,
  type RequestDocument,
  type RequestRenditionReport,
  type RequestReceiptReview,
} from "@/types/requests";
import {
  makeSettlementAllocation,
  makeSettlementContext,
} from "./fixtures/rexan-fixtures";

const mocks = vi.hoisted(() => ({
  createRequest: vi.fn(),
  push: vi.fn(),
  refetchDocuments: vi.fn(),
  refetchReport: vi.fn(),
  requestDocuments: [] as RequestDocument[],
  receiptReviews: [] as RequestReceiptReview[],
  renditionReport: null as RequestRenditionReport | null,
  renditionReportError: null as Error | null,
  structuredReportReady: true,
  guidedSnapshot: undefined as RenditionGuidedSnapshot | undefined,
  guidedResourcesFetched: false,
  globalRefund: null as GlobalRefundRead | null,
  guidedCallback: undefined as ((ready: boolean, messages: string[], snapshot?: RenditionGuidedSnapshot) => void) | undefined,
  sourceEdit: undefined as ((target: import("@/types/requests").ReceiptSourceTarget) => void) | undefined,
  submitRequest: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  updateRequest: vi.fn(),
  budgetPreview: null as RequestBudgetPreview | null,
  useRequestPlanningLines: vi.fn(),
  hydrateItems:
    [] as import("@/types/requests").RequestPlanningLineLookupItem[],
  unavailableIds: [] as string[],
  requestStateConflict: vi.fn(),
  uploadNavigationBlocked: false,
  annualUit: "5500.00" as string | null | undefined,
  annualUitLoading: false,
  annualUitError: null as Error | null,
  supplierEvidence: null as
    import("@/types/requests").SupplierDocumentEvidenceProjection | null,
  supplierEvidenceLoading: false,
  supplierEvidenceRefreshing: false,
  supplierEvidenceError: null as Error | null,
  retrySupplierEvidence: vi.fn(),
  commitSupplierEvidence: vi.fn(),
  uploadQueueOptions: null as {
    commitSupplierEvidence?: (
      evidence: import("@/types/requests").SupplierDocumentEvidenceProjection,
    ) => void;
    refreshSupplierEvidence?: () => Promise<void> | void;
  } | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}));

vi.mock("@/hooks/use-request-editor", () => ({
  useEditorDraftMutations: () => ({
    createRequest: mocks.createRequest,
    updateRequest: mocks.updateRequest,
    isLoading: false,
  }),
}));

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (selector: (state: { user: null }) => unknown) =>
    selector({ user: null }),
}));

vi.mock("@/hooks/use-global-refund", () => ({
  useGlobalRefund: () => ({ data: mocks.globalRefund, loading: false, error: null,
    hasGlobalHistory: false, context: "guided-parent-offline", refetch: vi.fn(), refetchAfterWrite: vi.fn() }),
}));

vi.mock("@/hooks/use-requests", () => ({
  useBudgetPreview: () => ({
    canPreview: Boolean(mocks.budgetPreview),
    data: mocks.budgetPreview,
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useRequestPlanningLines: mocks.useRequestPlanningLines,
  useHydrateRequestPlanningLines: () => ({
    items: mocks.hydrateItems,
    unavailableIds: mocks.unavailableIds,
    isLoading: false,
    error: null,
    retry: vi.fn(),
  }),
  useRequestDocuments: () => ({
    documents: mocks.requestDocuments,
    hasFetched: mocks.guidedResourcesFetched,
    error: null,
    isLoading: false,
    refetch: mocks.refetchDocuments,
  }),
  useRequestReceiptReviews: () => ({
    receipts: mocks.receiptReviews,
    hasFetched: mocks.guidedResourcesFetched,
    error: null,
    isLoading: false,
    isRefreshing: false,
    refetch: vi.fn(),
    upsertReceipt: vi.fn(),
  }),
  useSupplierDocumentEvidence: () => ({
    evidence: mocks.supplierEvidence,
    data: mocks.supplierEvidence,
    isInitialLoading: mocks.supplierEvidenceLoading,
    isRefreshing: mocks.supplierEvidenceRefreshing,
    isLoading: mocks.supplierEvidenceLoading,
    isBlocking:
      mocks.supplierEvidenceLoading ||
      mocks.supplierEvidenceRefreshing ||
      mocks.supplierEvidenceError !== null ||
      mocks.supplierEvidence === null ||
      mocks.supplierEvidence.primary_satisfied !== true,
    error: mocks.supplierEvidenceError,
    retry: mocks.retrySupplierEvidence,
    refetch: mocks.retrySupplierEvidence,
    commitEvidence: mocks.commitSupplierEvidence,
  }),
  useRequestRenditionReport: () => ({
    report: mocks.renditionReport,
    error: mocks.renditionReportError,
    isLoading: false,
    isRefreshing: false,
    refetch: mocks.refetchReport,
    refetchOrThrow: mocks.refetchReport,
    replaceReport: vi.fn(),
    upsertReportRow: vi.fn(),
    removeReportRow: vi.fn(),
  }),
  useSubmitRequest: () => ({
    submitRequest: mocks.submitRequest,
    isLoading: false,
  }),
}));

vi.mock("@/hooks/use-request-currency", () => ({
  useRequestAnnualUit: () => ({
    annualUit: mocks.annualUit,
    isLoading: mocks.annualUitLoading,
    error: mocks.annualUitError,
    isResolved:
      !mocks.annualUitLoading &&
      mocks.annualUitError === null &&
      mocks.annualUit !== undefined,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-request-document-upload-queue", () => ({
  useRequestDocumentUploadQueue: (
    options: NonNullable<typeof mocks.uploadQueueOptions>,
  ) => {
    mocks.uploadQueueOptions = options;
    return {
      state: {
        items: [],
        batchState: "idle",
        minimized: false,
        omittedCount: 0,
      },
      items: [],
      summary: {
        total: 0,
        processed: 0,
        saved: 0,
        queued: 0,
        uploading: 0,
        processing: 0,
        needsReview: 0,
        errors: 0,
        retryableErrors: 0,
        persistentWarnings: 0,
        progressPercent: 0,
      },
      isRunning: false,
      isNavigationBlocked: mocks.uploadNavigationBlocked,
      enqueue: vi.fn(),
      start: vi.fn(),
      pauseAfterCurrent: vi.fn(),
      resume: vi.fn(),
      retry: vi.fn(),
      retryFailed: vi.fn(),
      remove: vi.fn(),
      minimize: vi.fn(),
      restore: vi.fn(),
      reset: vi.fn(),
    };
  },
}));

vi.mock("@/components/requests/planning-line-selector", () => ({
  PlanningLineSelector: (props: { lines?: unknown[] }) => (
    <div
      data-testid="planning-line-selector"
      data-lines-count={props.lines?.length ?? 0}
    />
  ),
}));

vi.mock("@/components/requests/budget-preview-card", () => ({
  BudgetPreviewCard: () => <div data-testid="budget-preview-card" />,
}));

vi.mock("@/components/requests/request-documents-card", () => ({
  RequestDocumentsCard: (props: {
    request?: PaymentRequest;
    receiptSourceTarget?: import("@/types/requests").ReceiptSourceTarget | null;
    onReceiptSourceTargetConsumed?: () => void;
    documents?: RequestDocument[];
    structuredReportLocked?: boolean;
    readOnly?: boolean;
    hideOptionalUploader?: boolean;
    uploadQueue?: unknown;
    supplierEvidenceResource?: {
      evidence:
        import("@/types/requests").SupplierDocumentEvidenceProjection | null;
      error: Error | null;
      retry: () => Promise<void> | void;
    };
    hideUploadQueueMonitor?: boolean;
    onDocumentsChanged?: () => Promise<void> | void;
  }) => (
    <div
      data-testid="request-documents-card"
      data-receipt-source-target={JSON.stringify(props.receiptSourceTarget ?? null)}
      data-documents-count={props.documents?.length ?? 0}
      data-structured-report-locked={
        props.structuredReportLocked ? "true" : "false"
      }
      data-read-only={props.readOnly ? "true" : "false"}
      data-hide-optional-uploader={
        props.hideOptionalUploader ? "true" : "false"
      }
      data-has-upload-queue={props.uploadQueue ? "true" : "false"}
      data-has-supplier-evidence={
        props.supplierEvidenceResource ? "true" : "false"
      }
      data-hide-upload-queue-monitor={
        props.hideUploadQueueMonitor ? "true" : "false"
      }
      data-request-type={props.request?.request_type}
    >
      <div id="settlement-documents-alloc-1" tabIndex={-1}>Documentos de la línea POA</div>
      {props.receiptSourceTarget && <button type="button" onClick={props.onReceiptSourceTargetConsumed}>Consumir destino OCR</button>}
      {props.onDocumentsChanged ? (
        <button type="button" onClick={() => void props.onDocumentsChanged?.()}>
          Simular cambio de documentos
        </button>
      ) : null}
      {props.supplierEvidenceResource &&
      (props.supplierEvidenceResource.error ||
        props.supplierEvidenceResource.evidence === null) ? (
        <button
          type="button"
          onClick={() => void props.supplierEvidenceResource?.retry()}
        >
          Reintentar
        </button>
      ) : null}
    </div>
  ),
}));

vi.mock("@/components/requests/structured-rendition-report-card", () => ({
  StructuredRenditionReportCard: (props: {
    request?: { id: string };
    onEditReceiptSource?: (target: import("@/types/requests").ReceiptSourceTarget) => void;
    refreshSignal?: number;
    presentationContext?: string;
    hideBudgetClassification?: boolean;
    onReadinessChange?: (ready: boolean, messages: string[], snapshot?: RenditionGuidedSnapshot) => void;
    onLockChange?: (locked: boolean) => void;
  }) => {
    mocks.guidedCallback = props.onReadinessChange;
    mocks.sourceEdit = props.onEditReceiptSource;
    useEffect(() => {
      props.onReadinessChange?.(
        mocks.structuredReportReady,
        mocks.structuredReportReady
          ? []
          : [
              "Informe pendiente de generación: genera el Excel validado antes de enviar a revisión.",
             ],
        mocks.guidedSnapshot,
      );
      props.onLockChange?.(mocks.structuredReportReady);
    }, [props.request?.id]);
    return (
      <div
        id="structured-rendition-report-card"
        tabIndex={-1}
        data-testid="structured-rendition-report-card"
        data-presentation-context={props.presentationContext}
        data-hide-budget-classification={
          props.hideBudgetClassification ? "true" : "false"
        }
        data-refresh-signal={props.refreshSignal ?? 0}
      >
        Informe de rendición estructurado
      </div>
    );
  },
}));

Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: vi.fn(),
});

Object.defineProperty(window.HTMLElement.prototype, "hasPointerCapture", {
  configurable: true,
  value: vi.fn(() => false),
});

function makeValues(
  overrides: Partial<RequestFormValues> = {},
): RequestFormValues {
  return {
    currency: REQUEST_CURRENCY.PEN,
    request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    budget_planning_line_id: "line-1",
    requested_amount: "250.5",
    allocations: [
      {
        client_key: "allocation-1",
        budget_planning_line_id: "line-1",
        amount: "250.5",
      },
    ],
    concept: "Rendición del anticipo pagado",
    scheduled_rendition_at: getScheduledRenditionMinDate(),
    beneficiary_name: "Ana Solicitante",
    beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
    beneficiary_document_number: "12345678",
    bank_code: BANK_CODE.BCP,
    bank_name: "Banco de Crédito del Perú",
    bank_account: "1234567890",
    bank_cci: "12345678901234567890",
    account_type: ACCOUNT_TYPE.SAVINGS,
    supplier_ruc: "",
    supplier_name: "",
    ...overrides,
  };
}

function makePaymentRequest(
  overrides: Partial<PaymentRequest> = {},
): PaymentRequest {
  return {
    id: "request-1",
    request_code: "SOL-001",
    sequential_number: "1",
    request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 250.5,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Rendición del anticipo pagado",
    requester_id: "user-1",
    budget_planning_line_id: "line-1",
    budgetPlanningLine: null,
    budget_month: null,
    organizational_unit_id: null,
    organizationalUnit: null,
    scheduled_rendition_at: null,
    related_request_id: null,
    supplier_ruc: null,
    supplier_name: null,
    document_type: null,
    has_associated_contract: false,
    beneficiary_name: "Ana Solicitante",
    beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
    beneficiary_document_number: "12345678",
    bank_code: BANK_CODE.BCP,
    bank_name: "Banco de Crédito del Perú",
    account_type: ACCOUNT_TYPE.SAVINGS,
    bank_account: "1234567890",
    bank_cci: null,
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-05-27T00:00:00.000Z",
    updated_at: "2026-05-27T00:00:00.000Z",
    ...overrides,
  };
}

function makeDocument(
  overrides: Partial<RequestDocument> = {},
): RequestDocument {
  return {
    id: "doc-1",
    payment_request_id: "request-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
    safe_filename: "sustento.pdf",
    original_filename: "Sustento.pdf",
    mime_type: "application/pdf",
    size_bytes: 2048,
    sha256_hash: "hash",
    storage_provider: "DRIVE",
    upload_status: "PERMANENT",
    uploaded_by_id: "user-1",
    created_at: "2026-05-27T00:00:00.000Z",
    ...overrides,
  };
}

function makeSupplierEvidence(primarySatisfied: boolean) {
  return {
    state: primarySatisfied
      ? SUPPLIER_DOCUMENT_PROJECTION_STATE.READY
      : SUPPLIER_DOCUMENT_PROJECTION_STATE.BLOCKED,
    eligible: primarySatisfied,
    primary_satisfied: primarySatisfied,
    reason_code: primarySatisfied
      ? null
      : SUPPLIER_DOCUMENT_PROJECTION_REASON.PRIMARY_DOCUMENT_REQUIRED,
    allowed_categories: [REQUEST_DOCUMENT_CATEGORY.INVOICE],
    documents: [],
  } as import("@/types/requests").SupplierDocumentEvidenceProjection;
}

function makeRenditionReport(
  overrides: Partial<RequestRenditionReport> = {},
): RequestRenditionReport {
  return {
    id: "report-1",
    request_id: "request-1",
    status: REQUEST_RENDITION_REPORT_STATUS.DRAFT,
    total_amount: 0,
    currency: REQUEST_CURRENCY.PEN,
    settlement_report_document_id: null,
    drive_sync_status: "PENDING",
    drive_sync_error: null,
    submitted_at: null,
    exported_at: null,
    rows: [],
    totals: {
      total_amount: 0,
      by_allocation: [],
      missing_allocations: ["alloc-1"],
    },
    allocation_coverage: [
      {
        request_allocation_id: "alloc-1",
        request_allocation_label: "Línea 1: POA-001 — Materiales operativos",
        planned_amount: 250.5,
        row_total_amount: 0,
        row_count: 0,
        has_rows: false,
        classification_label: "Operativo",
        budget_category_label: "Bienes y servicios",
        area_label: "Área de Operaciones",
        org_unit_label: "Unidad Logística",
        cost_center_label: "CC-090 Operaciones",
        line_code: "POA-001",
        resource_description: "Materiales operativos",
        program_label: "Programa institucional",
        operative_action_label: "Acción formativa",
        importance_label: "Alta",
        frequency_label: "Mensual",
        budget_month: 6,
        fiscal_year: 2026,
      },
    ],
    ...overrides,
  };
}

function makeBudgetPreview(
  overrides: Partial<RequestBudgetPreview> = {},
): RequestBudgetPreview {
  return {
    planning_line: {
      id: "line-1",
      line_code: "POA-001",
      resource_description: "Materiales operativos",
      planning_type: "POA",
      type_resource: "Bienes",
      unit_price: 100,
      quantity: 3,
      total_cost: 300,
      status: "APPROVED",
      fiscal_year: { id: "fy-2026", year: 2026, status: "OPEN" },
      org_unit: { id: "ou-1", code: "UO-01", name: "Unidad de Operaciones" },
      category: { id: "cat-1", code: "CAT", name: "Categoría operativa" },
      program: { id: "prog-1", code: "PROG", name: "Programa institucional" },
      action: { id: "act-1", name: "Acción de control" },
      territory: null,
      monthly_summary: [],
    },
    month: null,
    amount: 100,
    org_unit: { id: "ou-1", code: "UO-01", name: "Unidad de Operaciones" },
    org_unit_ceiling: 80,
    current_consumed_amount: 0,
    submitted_pending_amount: 0,
    remaining_ceiling: 80,
    willExceedOrgUnitCeiling: false,
    orgUnitBlockingErrors: [],
    planned_line_month_amount: null,
    planned_line_month_executed_amount: null,
    line_consumed_amount: 0,
    line_planned_remaining: null,
    lineWarning: false,
    lineWarningMessage: null,
    warnings: [],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.createRequest.mockReset();
  mocks.push.mockReset();
  mocks.refetchDocuments.mockReset();
  mocks.requestDocuments = [];
  mocks.renditionReport = null;
  mocks.renditionReportError = null;
  mocks.structuredReportReady = true;
  mocks.guidedSnapshot = undefined;
  mocks.guidedResourcesFetched = false;
  mocks.globalRefund = null;
  mocks.guidedCallback = undefined;
  mocks.submitRequest.mockReset();
  mocks.toastError.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.updateRequest.mockReset();
  mocks.budgetPreview = null;
  mocks.useRequestPlanningLines.mockReturnValue({
    lines: [],
    total: 0,
    isLoading: false,
    isInitialLoading: false,
    isRefreshing: false,
    error: null,
    refetch: vi.fn(),
  });
  mocks.hydrateItems = [
    {
      id: "line-1",
      currency: "PEN",
      resource_description: "POA validada",
      total_cost: 1000,
      status: "APPROVED",
      fiscal_year: null,
      org_unit: null,
      category: null,
      program: null,
      action: null,
      monthly_summary: [],
    },
  ];
  mocks.unavailableIds = [];
  mocks.requestStateConflict.mockReset();
  mocks.uploadNavigationBlocked = false;
  mocks.annualUit = "5500.00";
  mocks.annualUitLoading = false;
  mocks.annualUitError = null;
  mocks.supplierEvidence = makeSupplierEvidence(true);
  mocks.supplierEvidenceLoading = false;
  mocks.supplierEvidenceRefreshing = false;
  mocks.supplierEvidenceError = null;
  mocks.retrySupplierEvidence.mockReset();
  mocks.commitSupplierEvidence.mockReset();
  mocks.uploadQueueOptions = null;
});

function makeRequestStateConflict(): ApiRequestError {
  return new ApiRequestError(409, {
    statusCode: 409,
    code: "REQUEST_STATE_CONFLICT",
    message: "La solicitud cambió de estado",
    error: "Conflict",
    timestamp: "2026-07-26T00:00:00.000Z",
    path: "/requests/request-1",
  });
}

describe("supplier is the bank beneficiary", () => {
  const supplierIdentityError =
    "Completa el nombre y documento válido del proveedor (RUC, DNI o CE).";
  const supplierDraft = (overrides: Partial<PaymentRequest> = {}) =>
    makePaymentRequest({
      request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
      currency: "USD",
      supplier_document_type: "DNI",
      supplier_document_number: "87654321",
      supplier_name: "Provider",
      ...overrides,
    });

  it("shows one identity and no same-provider question for a new supplier payment", async () => {
    const user = userEvent.setup();
    render(<RequestForm mode="create" />);
    await user.click(screen.getByTestId("request-type-select"));
    await user.click(screen.getByRole("option", { name: "Pago a Proveedor" }));
    expect(
      screen.getByTestId("request-supplier-document-number-input"),
    ).toHaveValue("");
    expect(
      screen.queryByTestId("request-beneficiary-document-number-input"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("request-use-my-data-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("supplier-payee-mismatch"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Confirmar proveedor como beneficiario",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Proveedor acogido al RUS"),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Casa de Retiro")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("request-bank-account-input"),
    ).toBeInTheDocument();
  });

  it("renders identity once and blocks a mismatched draft until explicit consent without changing bank", async () => {
    const draft = supplierDraft();
    mocks.updateRequest.mockResolvedValue(draft);
    render(<RequestForm mode="edit" initialRequest={draft} />);
    expect(
      screen.getByTestId("request-supplier-document-number-input"),
    ).toHaveValue("87654321");
    expect(
      screen.queryByTestId("request-beneficiary-document-number-input"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("request-use-my-data-button"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("supplier-payee-mismatch")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("request-save-draft-button"));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(mocks.updateRequest).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirmar proveedor como beneficiario",
      }),
    );
    fireEvent.change(screen.getByLabelText("Nombre del proveedor *"), {
      target: { value: "Updated provider" },
    });
    fireEvent.click(screen.getByTestId("request-save-draft-button"));
    await waitFor(() =>
      expect(mocks.updateRequest).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          supplier_name: "Updated provider",
          beneficiary_name: "Updated provider",
          beneficiary_document_type: "DNI",
          beneficiary_document_number: "87654321",
          bank_account: draft.bank_account,
        }),
      ),
    );
    expect(draft.beneficiary_name).toBe("Ana Solicitante");
  });

  it("allows cancel without mutation and preserves mismatch on currency change", () => {
    render(<RequestForm mode="edit" initialRequest={supplierDraft()} />);
    fireEvent.change(screen.getByLabelText("Moneda de la solicitud"), {
      target: { value: "PEN" },
    });
    expect(screen.getByTestId("supplier-payee-mismatch")).toBeInTheDocument();
    expect(
      screen.getByTestId("request-supplier-document-number-input"),
    ).toHaveValue("87654321");
    expect(screen.getByTestId("request-bank-account-input")).toHaveValue(
      "1234567890",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(mocks.updateRequest).not.toHaveBeenCalled();
    expect(mocks.createRequest).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalled();
  });

  it("does not require confirmation for equal normalized identities", () => {
    render(
      <RequestForm
        mode="edit"
        initialRequest={supplierDraft({
          supplier_document_type: "CE",
          supplier_document_number: "ab1234",
          supplier_name: " Provider ",
          beneficiary_document_type: "CE",
          beneficiary_document_number: "AB1234",
          beneficiary_name: "Provider",
        })}
      />,
    );
    expect(
      screen.queryByTestId("supplier-payee-mismatch"),
    ).not.toBeInTheDocument();
  });

  it("preserves edits during delayed same-draft hydration and requires new consent for changed saved identity", () => {
    const draft = supplierDraft();
    const view = render(<RequestForm mode="edit" />);
    view.rerender(<RequestForm mode="edit" initialRequest={draft} />);
    fireEvent.change(screen.getByLabelText("Nombre del proveedor *"), {
      target: { value: "My edit" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirmar proveedor como beneficiario",
      }),
    );
    view.rerender(
      <RequestForm
        mode="edit"
        initialRequest={{ ...draft, currency: "USD" }}
      />,
    );
    expect(screen.getByLabelText("Nombre del proveedor *")).toHaveValue(
      "My edit",
    );
    expect(
      screen.queryByTestId("supplier-payee-mismatch"),
    ).not.toBeInTheDocument();
    view.rerender(
      <RequestForm
        mode="edit"
        initialRequest={{ ...draft, beneficiary_name: "Other saved payee" }}
      />,
    );
    expect(screen.getByTestId("supplier-payee-mismatch")).toBeInTheDocument();
    expect(screen.getByLabelText("Nombre del proveedor *")).toHaveValue(
      "My edit",
    );
  });

  it("leaves missing legacy supplier unresolved rather than copying beneficiary", () => {
    render(
      <RequestForm
        mode="edit"
        initialRequest={supplierDraft({
          supplier_document_type: null,
          supplier_document_number: null,
          supplier_name: null,
          supplier_ruc: null,
        })}
      />,
    );
    expect(
      screen.getByTestId("request-supplier-document-number-input"),
    ).toHaveValue("");
    expect(screen.getByLabelText("Nombre del proveedor *")).toHaveValue("");
    expect(
      screen.getByText(/Completa la identidad del proveedor/),
    ).toBeInTheDocument();
  });

  it("allows explicit repair of missing legacy supplier despite invalid hidden old payee", async () => {
    const user = userEvent.setup();
    const draft = supplierDraft({
      supplier_document_type: null,
      supplier_document_number: null,
      supplier_name: null,
      supplier_ruc: null,
      beneficiary_document_number: "invalid",
    });
    mocks.updateRequest.mockResolvedValue(draft);
    render(<RequestForm mode="edit" initialRequest={draft} />);
    await user.click(
      screen.getByTestId("request-supplier-document-type-select"),
    );
    await user.click(screen.getByRole("option", { name: "DNI" }));
    fireEvent.change(
      screen.getByTestId("request-supplier-document-number-input"),
      { target: { value: "87654321" } },
    );
    fireEvent.change(screen.getByLabelText("Nombre del proveedor *"), {
      target: { value: "Provider" },
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: "Confirmar proveedor como beneficiario",
        }),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("request-save-draft-button"));
    await waitFor(() =>
      expect(mocks.updateRequest).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          supplier_document_type: "DNI",
          supplier_document_number: "87654321",
          supplier_name: "Provider",
          beneficiary_document_type: "DNI",
          beneficiary_document_number: "87654321",
          beneficiary_name: "Provider",
          bank_account: draft.bank_account,
        }),
      ),
    );
  });

  it("clears stale supplier identity errors when DNI is selected last and preserves unrelated errors", async () => {
    const user = userEvent.setup();
    const draft = supplierDraft({
      supplier_document_type: null,
      supplier_document_number: null,
      supplier_name: null,
      supplier_ruc: null,
      concept: "",
    });

    render(<RequestForm mode="edit" initialRequest={draft} />);
    fireEvent.click(screen.getByTestId("request-save-draft-button"));

    expect(await screen.findAllByText(supplierIdentityError)).not.toHaveLength(
      0,
    );
    expect(
      screen.getByText("Describe el concepto o justificación."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Completa la identidad del proveedor/),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Nombre del proveedor *"), {
      target: { value: "Provider" },
    });
    fireEvent.change(
      screen.getByTestId("request-supplier-document-number-input"),
      { target: { value: "87654321" } },
    );
    await user.click(
      screen.getByTestId("request-supplier-document-type-select"),
    );
    await user.click(screen.getByRole("option", { name: "DNI" }));

    await waitFor(() =>
      expect(screen.queryAllByText(supplierIdentityError)).toHaveLength(0),
    );
    expect(
      screen.queryByText(/Completa la identidad del proveedor/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Describe el concepto o justificación."),
    ).toBeInTheDocument();
  });

  it("keeps the supplier identity error while the live DNI remains invalid", async () => {
    const user = userEvent.setup();
    const draft = supplierDraft({
      beneficiary_document_type: "DNI",
      beneficiary_document_number: "87654321",
      beneficiary_name: "Provider",
    });

    render(<RequestForm mode="edit" initialRequest={draft} />);
    fireEvent.change(
      screen.getByTestId("request-supplier-document-number-input"),
      { target: { value: "1234567" } },
    );
    await user.click(
      screen.getByTestId("request-supplier-document-type-select"),
    );
    await user.click(screen.getByRole("option", { name: "DNI" }));

    expect(await screen.findAllByText(supplierIdentityError)).not.toHaveLength(
      0,
    );
  });

  it("removes supplier identity validation away from supplier payment and restores it on return", async () => {
    const user = userEvent.setup();
    render(<RequestForm mode="create" />);

    await user.click(screen.getByTestId("request-type-select"));
    await user.click(screen.getByRole("option", { name: "Pago a Proveedor" }));
    fireEvent.change(screen.getByLabelText("Nombre del proveedor *"), {
      target: { value: "Provider" },
    });
    expect(await screen.findAllByText(supplierIdentityError)).not.toHaveLength(
      0,
    );

    await user.click(screen.getByTestId("request-type-select"));
    await user.click(screen.getByRole("option", { name: "Anticipo" }));
    await waitFor(() =>
      expect(screen.queryAllByText(supplierIdentityError)).toHaveLength(0),
    );

    await user.click(screen.getByTestId("request-type-select"));
    await user.click(screen.getByRole("option", { name: "Pago a Proveedor" }));
    expect(await screen.findAllByText(supplierIdentityError)).not.toHaveLength(
      0,
    );
  });

  it("resets identity and consent for a different draft without leaking previous edits", () => {
    const draft = supplierDraft();
    const view = render(<RequestForm mode="edit" initialRequest={draft} />);
    fireEvent.change(screen.getByLabelText("Nombre del proveedor *"), {
      target: { value: "My edit" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirmar proveedor como beneficiario",
      }),
    );
    view.rerender(
      <RequestForm
        mode="edit"
        initialRequest={supplierDraft({
          id: "second",
          supplier_name: "Second provider",
        })}
      />,
    );
    expect(screen.getByLabelText("Nombre del proveedor *")).toHaveValue(
      "Second provider",
    );
    expect(screen.getByTestId("supplier-payee-mismatch")).toBeInTheDocument();
  });

  it.each([REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT])(
    "retains the beneficiary editor and shortcut for %s",
    (request_type) => {
      render(
        <RequestForm
          mode="edit"
          initialRequest={makePaymentRequest({ request_type })}
        />,
      );
      expect(
        screen.getByTestId("request-beneficiary-document-number-input"),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("request-use-my-data-button"),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("request-supplier-document-number-input"),
      ).not.toBeInTheDocument();
    },
  );
});

describe("request currency selector", () => {
  // Key fragment: why it is locked and what to do instead.
  const immutableCurrencyHelp = /moneda no se puede cambiar.*nueva solicitud/;
  const conversionHelp = /Cambiar la moneda conserva los montos ingresados/;

  it("keeps the selector enabled with the conversion help while creating", () => {
    render(<RequestForm mode="create" />);

    const select = screen.getByLabelText("Moneda de la solicitud");
    expect(select).toBeEnabled();
    expect(select).toHaveAccessibleDescription(conversionHelp);
  });

  it.each([REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED])(
    "locks the saved currency of an existing %s request and explains what to do",
    (status) => {
      render(
        <RequestForm
          mode="edit"
          initialRequest={makePaymentRequest({
            request_type: REQUEST_TYPE.ADVANCE,
            status,
            currency: REQUEST_CURRENCY.USD,
          })}
        />,
      );

      const select = screen.getByLabelText("Moneda de la solicitud");
      expect(select).toBeDisabled();
      expect(select).toHaveValue("USD");
      expect(select).toHaveAccessibleDescription(immutableCurrencyHelp);
      expect(select).not.toHaveAccessibleDescription(conversionHelp);
    },
  );

  it("keeps an unresolved legacy currency selectable so it can be resolved", () => {
    render(
      <RequestForm
        mode="edit"
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
          currency: null,
        })}
      />,
    );

    const select = screen.getByLabelText("Moneda de la solicitud");
    expect(select).toBeEnabled();
    expect(select).not.toHaveAccessibleDescription(immutableCurrencyHelp);
  });
});

describe("saved request type", () => {
  it("keeps the selector enabled for a new unsaved request", () => {
    render(<RequestForm mode="create" />);

    expect(screen.getByTestId("request-type-select")).toBeEnabled();
  });

  it("shows a saved advance as immutable and keeps advance fields", () => {
    render(
      <RequestForm
        mode="edit"
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
      />,
    );

    expect(screen.getByTestId("request-type-select")).toBeDisabled();
    expect(screen.getByTestId("request-type-select")).toHaveTextContent(
      "Anticipo",
    );
    expect(
      screen.getByTestId("request-scheduled-rendition-input"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("request-supplier-document-number-input"),
    ).not.toBeInTheDocument();
  });

  it("replaces an unsaved watched selection with the persisted discriminator after delayed hydration", async () => {
    const user = userEvent.setup();
    const view = render(<RequestForm mode="edit" />);
    await user.click(screen.getByTestId("request-type-select"));
    await user.click(screen.getByRole("option", { name: "Pago a Proveedor" }));
    expect(
      screen.getByTestId("request-supplier-document-number-input"),
    ).toBeInTheDocument();

    view.rerender(
      <RequestForm
        mode="edit"
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
      />,
    );

    expect(screen.getByTestId("request-type-select")).toBeDisabled();
    expect(screen.getByTestId("request-type-select")).toHaveTextContent(
      "Anticipo",
    );
    expect(
      screen.getByTestId("request-scheduled-rendition-input"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("request-supplier-document-number-input"),
    ).not.toBeInTheDocument();
  });

  it("passes the persisted request type to the document stage card", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        })}
        mode="edit"
      />,
    );

    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-request-type",
      REQUEST_TYPE.SUPPLIER_PAYMENT,
    );
  });
});

function BeneficiaryFieldsErrorHarness() {
  const form = useForm<RequestFormValues>({
    defaultValues: makeValues({
      bank_code: BANK_CODE.BBVA,
      bank_account: "",
      bank_cci: "",
      account_type: "",
    }),
  });

  useEffect(() => {
    form.setError("bank_code", {
      type: "manual",
      message: "Selecciona el banco del beneficiario.",
    });
    form.setError("account_type", {
      type: "manual",
      message: "Selecciona el tipo de cuenta bancaria.",
    });
    form.setError("bank_account", {
      type: "manual",
      message: "Ingresa una cuenta bancaria de 6 a 30 dígitos.",
    });
    form.setError("bank_cci", {
      type: "manual",
      message: "Ingresa el CCI de 20 dígitos.",
    });
  }, [form]);

  return (
    <Form {...form}>
      <BeneficiaryFields
        control={form.control}
        user={null}
        setValue={form.setValue}
        watch={form.watch}
      />
    </Form>
  );
}

function BeneficiaryFieldsOtherBankHarness() {
  const form = useForm<RequestFormValues>({
    defaultValues: makeValues({
      bank_code: BANK_CODE.OTROS_BANCOS,
      bank_name: "",
      bank_account: "1234567890",
      bank_cci: "",
    }),
  });

  return (
    <Form {...form}>
      <BeneficiaryFields
        control={form.control}
        user={null}
        setValue={form.setValue}
        watch={form.watch}
      />
    </Form>
  );
}

interface BeneficiaryFieldsDocumentErrorHarnessProps {
  documentType: BeneficiaryDocumentType;
  documentNumber: string;
  message: string;
}

function BeneficiaryFieldsDocumentErrorHarness({
  documentType,
  documentNumber,
  message,
}: BeneficiaryFieldsDocumentErrorHarnessProps) {
  const form = useForm<RequestFormValues>({
    resolver: zodResolver(requestFormSchema),
    defaultValues: makeValues({
      beneficiary_document_type: documentType,
      beneficiary_document_number: documentNumber,
    }),
  });

  useEffect(() => {
    form.setError("beneficiary_document_number", { type: "manual", message });
  }, [form, message]);

  return (
    <Form {...form}>
      <BeneficiaryFields
        control={form.control}
        user={null}
        setValue={form.setValue}
        watch={form.watch}
      />
    </Form>
  );
}

describe("RequestForm payload helpers", () => {
  it("usa copy contextual para guardado y envío de borradores versus correcciones", () => {
    const draftRequest = makePaymentRequest({ status: REQUEST_STATUS.DRAFT });
    const observedRequest = makePaymentRequest({
      status: REQUEST_STATUS.OBSERVED,
    });

    expect(getRequestSaveSuccessToast(draftRequest)).toBe(
      "Borrador guardado: SOL-001",
    );
    expect(getRequestSaveSuccessToast(observedRequest)).toBe(
      "Corrección guardada: SOL-001",
    );
    expect(getRequestSubmitSavingToast(REQUEST_STATUS.DRAFT)).toBe(
      "Borrador guardado. Enviando solicitud...",
    );
    expect(getRequestSubmitSavingToast(REQUEST_STATUS.OBSERVED)).toBe(
      "Corrección guardada. Enviando corrección...",
    );
    expect(getRequestSubmitSuccessToast(REQUEST_STATUS.DRAFT)).toBe(
      "Solicitud enviada a revisión",
    );
    expect(getRequestSubmitSuccessToast(REQUEST_STATUS.OBSERVED)).toBe(
      "Corrección enviada a revisión",
    );
    expect(getRequestSubmitFailureToast("Error", REQUEST_STATUS.DRAFT)).toBe(
      "El borrador fue guardado, pero el envío falló: Error",
    );
    expect(getRequestSubmitFailureToast("Error", REQUEST_STATUS.OBSERVED)).toBe(
      "La corrección fue guardada, pero el envío falló: Error",
    );
  });

  it("rechaza fechas límite de rendición anteriores a hoy", () => {
    const [year, month, day] = getScheduledRenditionMinDate()
      .split("-")
      .map(Number);
    const yesterday = new Date(Date.UTC(year, month - 1, day - 1))
      .toISOString()
      .slice(0, 10);

    const result = requestFormSchema.safeParse(
      makeValues({
        request_type: REQUEST_TYPE.ADVANCE,
        scheduled_rendition_at: yesterday,
      }),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ["scheduled_rendition_at"],
            message: "La fecha límite de rendición no puede ser anterior a hoy",
          }),
        ]),
      );
    }
  });

  it("acepta la fecha límite de rendición de hoy", () => {
    expect(
      requestFormSchema.safeParse(
        makeValues({
          request_type: REQUEST_TYPE.ADVANCE,
          scheduled_rendition_at: getScheduledRenditionMinDate(),
        }),
      ).success,
    ).toBe(true);
  });

  it("preserva el texto decimal para que la validación detecte precisión y formato", () => {
    expect(normalizeRequestAmountInput("0123")).toBe("0123");
    expect(normalizeRequestAmountInput("01.50")).toBe("01.50");
    expect(normalizeRequestAmountInput("")).toBe("");
  });

  it("normaliza visualmente el monto al salir del campo", async () => {
    const user = userEvent.setup();

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
      />,
    );
    const amountInput = screen.getByTestId("request-amount-input");

    await user.clear(amountInput);
    expect(amountInput).toHaveValue(null);

    await user.type(amountInput, "01.50");
    await user.tab();

    expect(amountInput).toHaveValue(1.5);
  });

  it("permite agregar y quitar bloques de línea POA", async () => {
    const user = userEvent.setup();

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
      />,
    );

    expect(screen.getAllByTestId("request-allocation-block")).toHaveLength(1);

    await user.click(screen.getByTestId("request-add-allocation-button"));

    expect(screen.getAllByTestId("request-allocation-block")).toHaveLength(2);

    await user.click(
      screen.getAllByRole("button", { name: "Quitar bloque" })[0],
    );

    expect(screen.getAllByTestId("request-allocation-block")).toHaveLength(1);
  });

  it("no precarga el catálogo POA al montar ni al agregar bloques", async () => {
    const user = userEvent.setup();

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
      />,
    );

    await user.click(screen.getByTestId("request-add-allocation-button"));
    await user.click(screen.getByTestId("request-add-allocation-button"));

    expect(screen.getAllByTestId("request-allocation-block")).toHaveLength(3);
    expect(mocks.useRequestPlanningLines).not.toHaveBeenCalled();
    expect(
      screen
        .getAllByTestId("planning-line-selector")
        .map((selector) => selector.getAttribute("data-lines-count")),
    ).toEqual(["0", "0", "0"]);
  });

  it("limita el concepto a 120 caracteres y muestra contador visible", () => {
    render(<RequestForm />);
    const conceptInput = screen.getByTestId("request-concept-input");

    expect(conceptInput).toHaveAttribute("maxLength", "120");
    expect(screen.getByTestId("request-concept-counter")).toHaveTextContent(
      "0/120",
    );

    fireEvent.change(conceptInput, {
      target: { value: "Justificación operativa" },
    });

    expect(screen.getByTestId("request-concept-counter")).toHaveTextContent(
      "23/120",
    );
  });

  it("valida que el concepto no supere 120 caracteres", () => {
    const validConcept = "a".repeat(120);
    const invalidConcept = "a".repeat(121);

    expect(
      requestFormSchema.safeParse(makeValues({ concept: validConcept }))
        .success,
    ).toBe(true);

    const result = requestFormSchema.safeParse(
      makeValues({ concept: invalidConcept }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ["concept"],
            message:
              "El concepto o justificación debe tener máximo 120 caracteres.",
          }),
        ]),
      );
    }
  });

  it("muestra ayuda de fecha límite para rendición de anticipos", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
      />,
    );

    expect(
      screen.getByText(
        "Fecha límite para presentar la rendición una vez pagado el anticipo.",
      ),
    ).toBeInTheDocument();
  });

  it("preserva ADVANCE_SETTLEMENT en creación cuando el backend inicia una REXAN", () => {
    const dto = toCreateRequestDto(makeValues());

    expect(dto).toMatchObject({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      budget_planning_line_id: "line-1",
      requested_amount: "250.50",
      allocations: [
        {
          client_key: "allocation-1",
          budget_planning_line_id: "line-1",
          amount: "250.5",
        },
      ],
      currency: REQUEST_CURRENCY.PEN,
    });
    expect(dto).not.toHaveProperty("budget_month");
  });

  it("no envía request_type ni la convierte a ADVANCE al editar una REXAN existente", () => {
    const dto = toUpdateRequestDto(
      makeValues({
        request_type: REQUEST_TYPE.ADVANCE,
        scheduled_rendition_at: "2026-06-15",
      }),
      REQUEST_TYPE.ADVANCE_SETTLEMENT,
    );

    expect(dto).toEqual({});
  });

  it("mantiene la fecha límite solo para edición de anticipos", () => {
    const dto = toUpdateRequestDto(
      makeValues({
        request_type: REQUEST_TYPE.ADVANCE,
        scheduled_rendition_at: "2026-06-15",
      }),
      REQUEST_TYPE.ADVANCE,
    );

    expect(dto).not.toHaveProperty("request_type");
    expect(dto.scheduled_rendition_at).toBe("2026-06-15");
  });

  it("omite el CCI para BCP y lo conserva para otros bancos", () => {
    expect(
      toCreateRequestDto(makeValues({ bank_code: BANK_CODE.BCP })),
    ).not.toHaveProperty("bank_cci");
    expect(
      toCreateRequestDto(
        makeValues({
          bank_code: BANK_CODE.BCP,
          bank_name: "Banco personalizado",
        }),
      ),
    ).not.toHaveProperty("bank_name");
    expect(
      toUpdateRequestDto(makeValues({ bank_code: BANK_CODE.BCP })),
    ).not.toHaveProperty("bank_cci");
    expect(
      toCreateRequestDto(
        makeValues({ bank_code: "", bank_cci: "stale-invalid-cci" }),
      ),
    ).not.toHaveProperty("bank_cci");
    expect(
      toUpdateRequestDto(
        makeValues({ bank_code: "", bank_cci: "stale-invalid-cci" }),
      ),
    ).not.toHaveProperty("bank_cci");

    expect(
      toCreateRequestDto(
        makeValues({
          bank_code: BANK_CODE.BBVA,
          bank_name: "BBVA Perú",
          bank_cci: "12345678901234567890",
        }),
      ).bank_cci,
    ).toBe("12345678901234567890");
    expect(
      toUpdateRequestDto(
        makeValues({
          request_type: REQUEST_TYPE.REIMBURSEMENT,
          bank_code: BANK_CODE.PICHINCHA,
          bank_name: "Banco Pichincha",
          bank_cci: "12345678901234567890",
        }),
      ).bank_cci,
    ).toBe("12345678901234567890");
  });

  it("mapea varias líneas POA al arreglo allocations y deriva el monto total", () => {
    const values = makeValues({
      request_type: REQUEST_TYPE.ADVANCE,
      allocations: [
        {
          client_key: "allocation-1",
          budget_planning_line_id: "line-1",
          amount: "100.25",
        },
        {
          client_key: "allocation-2",
          budget_planning_line_id: "line-2",
          amount: "200.75",
        },
      ],
    });

    expect(toCreateRequestDto(values)).toMatchObject({
      budget_planning_line_id: "line-1",
      requested_amount: "301.00",
      allocations: [
        {
          client_key: "allocation-1",
          budget_planning_line_id: "line-1",
          amount: "100.25",
        },
        {
          client_key: "allocation-2",
          budget_planning_line_id: "line-2",
          amount: "200.75",
        },
      ],
    });
    expect(toUpdateRequestDto(values)).toMatchObject({
      budget_planning_line_id: "line-1",
      requested_amount: "301.00",
      allocations: [
        {
          client_key: "allocation-1",
          budget_planning_line_id: "line-1",
          amount: "100.25",
        },
        {
          client_key: "allocation-2",
          budget_planning_line_id: "line-2",
          amount: "200.75",
        },
      ],
    });
  });

  it("rechaza líneas POA duplicadas en el formulario", () => {
    const result = requestFormSchema.safeParse(
      makeValues({
        allocations: [
          {
            client_key: "allocation-1",
            budget_planning_line_id: "line-1",
            amount: "100",
          },
          {
            client_key: "allocation-2",
            budget_planning_line_id: "line-1",
            amount: "50",
          },
        ],
      }),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message:
              "Esta línea POA ya fue agregada; edite el monto del bloque existente.",
          }),
        ]),
      );
    }
  });

  it("envía nombre personalizado y CCI para Otros Bancos", () => {
    const values = makeValues({
      request_type: REQUEST_TYPE.REIMBURSEMENT,
      bank_code: BANK_CODE.OTROS_BANCOS,
      bank_name: "Caja Rural Regional",
      bank_cci: "12345678901234567890",
    });

    expect(BANK_OPTIONS).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          value: BANK_CODE.OTROS_BANCOS,
          label: "Otros Bancos",
        }),
      ]),
    );
    expect(toCreateRequestDto(values)).toMatchObject({
      bank_code: BANK_CODE.OTROS_BANCOS,
      bank_name: "Caja Rural Regional",
      bank_cci: "12345678901234567890",
    });
    expect(toUpdateRequestDto(values)).toMatchObject({
      bank_code: BANK_CODE.OTROS_BANCOS,
      bank_name: "Caja Rural Regional",
      bank_cci: "12345678901234567890",
    });
  });

  it("ignora CCI oculto inválido para BCP o sin banco en la validación del formulario", () => {
    expect(
      requestFormSchema.safeParse(
        makeValues({
          bank_code: BANK_CODE.BCP,
          bank_cci: "stale-invalid-cci",
        }),
      ).success,
    ).toBe(true);

    expect(
      requestFormSchema.safeParse(
        makeValues({
          bank_code: "",
          bank_cci: "stale-invalid-cci",
        }),
      ).success,
    ).toBe(true);
  });

  it("requiere CCI válido en el formulario para bancos distintos a BCP", () => {
    const invalidResult = requestFormSchema.safeParse(
      makeValues({
        bank_code: BANK_CODE.BBVA,
        bank_cci: "123",
      }),
    );
    const missingResult = requestFormSchema.safeParse(
      makeValues({
        bank_code: BANK_CODE.BBVA,
        bank_cci: "",
      }),
    );

    expect(invalidResult.success).toBe(false);
    expect(missingResult.success).toBe(false);
    if (!invalidResult.success) {
      expect(invalidResult.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ["bank_cci"],
            message: "El CCI debe tener exactamente 20 dígitos",
          }),
        ]),
      );
    }
    if (!missingResult.success) {
      expect(missingResult.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ["bank_cci"],
            message: "Ingresa el CCI de 20 dígitos.",
          }),
        ]),
      );
    }
  });

  it("muestra estado visual de error en banco, tipo de cuenta, cuenta y CCI", async () => {
    render(<BeneficiaryFieldsErrorHarness />);

    expect(
      screen.getAllByText("Selecciona el banco del beneficiario.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Selecciona el tipo de cuenta bancaria.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Ingresa una cuenta bancaria de 6 a 30 dígitos.")
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText("Ingresa el CCI de 20 dígitos."),
    ).toBeInTheDocument();

    expect(screen.getByTestId("request-bank-select")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-bank-select")).toHaveClass(
      "aria-invalid:border-destructive",
    );
    expect(screen.getByTestId("request-account-type-select")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-account-type-select")).toHaveClass(
      "aria-invalid:border-destructive",
    );
    expect(screen.getByTestId("request-bank-account-input")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-bank-account-input")).toHaveClass(
      "aria-invalid:border-destructive",
    );
    expect(screen.getByTestId("request-bank-cci-input")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-bank-cci-input")).toHaveClass(
      "aria-invalid:border-destructive",
    );
  });

  it("bloquea Datos -> Documentos y marca en rojo los campos bancarios requeridos", async () => {
    const user = userEvent.setup();
    const invalidRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      account_type: null,
      bank_account: null,
      bank_code: null,
      bank_name: null,
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={invalidRequest}
        mode="edit"
      />,
    );
    await user.click(screen.getByTestId("request-save-draft-button"));

    expect(mocks.updateRequest).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Completa los datos obligatorios antes de continuar a documentos.",
    );

    expect(
      screen.getAllByText("Selecciona el banco del beneficiario.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Selecciona el tipo de cuenta bancaria.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Ingresa una cuenta bancaria de 6 a 30 dígitos.")
        .length,
    ).toBeGreaterThan(0);
    expect(screen.getByTestId("request-bank-select")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-account-type-select")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-bank-account-input")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("requiere nombre de banco y CCI válido para Otros Bancos", () => {
    const missingResult = requestFormSchema.safeParse(
      makeValues({
        bank_code: BANK_CODE.OTROS_BANCOS,
        bank_name: "",
        bank_cci: "",
      }),
    );
    const longNameResult = requestFormSchema.safeParse(
      makeValues({
        bank_code: BANK_CODE.OTROS_BANCOS,
        bank_name: "a".repeat(101),
        bank_cci: "12345678901234567890",
      }),
    );
    const validResult = requestFormSchema.safeParse(
      makeValues({
        bank_code: BANK_CODE.OTROS_BANCOS,
        bank_name: "Caja Rural Regional",
        bank_cci: "12345678901234567890",
      }),
    );

    expect(missingResult.success).toBe(false);
    expect(longNameResult.success).toBe(false);
    expect(validResult.success).toBe(true);
    if (!missingResult.success) {
      expect(missingResult.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ["bank_name"],
            message: "Ingresa el nombre del banco.",
          }),
          expect.objectContaining({
            path: ["bank_cci"],
            message: "Ingresa el CCI de 20 dígitos.",
          }),
        ]),
      );
    }
    if (!longNameResult.success) {
      expect(longNameResult.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ["bank_name"],
            message: "El nombre del banco debe tener máximo 100 caracteres.",
          }),
        ]),
      );
    }
  });

  it("muestra campo de nombre de banco y CCI para Otros Bancos", () => {
    render(<BeneficiaryFieldsOtherBankHarness />);

    expect(screen.getByText("Nombre del banco *")).toBeInTheDocument();
    expect(screen.getByTestId("request-bank-name-input")).toHaveAttribute(
      "maxLength",
      "100",
    );
    expect(screen.getByTestId("request-bank-cci-input")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Requerido cuando seleccionas Otros Bancos. Máximo 100 caracteres.",
      ),
    ).toBeInTheDocument();
  });

  it("limpia el error manual obsoleto de RUC cuando se corrige a 11 dígitos", async () => {
    const user = userEvent.setup();
    render(
      <BeneficiaryFieldsDocumentErrorHarness
        documentType={BENEFICIARY_DOCUMENT_TYPE.RUC}
        documentNumber="2036653262"
        message="El RUC debe tener 11 dígitos"
      />,
    );

    expect(
      await screen.findByText("El RUC debe tener 11 dígitos"),
    ).toBeInTheDocument();

    const documentInput = screen.getByTestId(
      "request-beneficiary-document-number-input",
    );
    await user.clear(documentInput);
    await user.type(documentInput, "20366532626");

    await waitFor(() =>
      expect(
        screen.queryByText("El RUC debe tener 11 dígitos"),
      ).not.toBeInTheDocument(),
    );
    expect(documentInput).toHaveValue("20366532626");
  });

  it("limpia el error manual obsoleto de DNI cuando se corrige a 8 dígitos", async () => {
    const user = userEvent.setup();
    render(
      <BeneficiaryFieldsDocumentErrorHarness
        documentType={BENEFICIARY_DOCUMENT_TYPE.DNI}
        documentNumber="1234567"
        message="El DNI debe tener 8 dígitos"
      />,
    );

    expect(
      await screen.findByText("El DNI debe tener 8 dígitos"),
    ).toBeInTheDocument();

    const documentInput = screen.getByTestId(
      "request-beneficiary-document-number-input",
    );
    await user.clear(documentInput);
    await user.type(documentInput, "12345678");

    await waitFor(() =>
      expect(
        screen.queryByText("El DNI debe tener 8 dígitos"),
      ).not.toBeInTheDocument(),
    );
    expect(documentInput).toHaveValue("12345678");
  });

  it("al cambiar tipo de documento limpia error de longitud obsoleto y aplica nuevo máximo", async () => {
    const user = userEvent.setup();
    render(
      <BeneficiaryFieldsDocumentErrorHarness
        documentType={BENEFICIARY_DOCUMENT_TYPE.RUC}
        documentNumber="2036653262"
        message="El RUC debe tener 11 dígitos"
      />,
    );

    expect(
      await screen.findByText("El RUC debe tener 11 dígitos"),
    ).toBeInTheDocument();

    const documentTypeSelect = screen.getByTestId(
      "request-beneficiary-document-type-select",
    );
    documentTypeSelect.focus();
    fireEvent.keyDown(documentTypeSelect, { key: "ArrowDown" });
    fireEvent.keyDown(await screen.findByRole("option", { name: "DNI" }), {
      key: "Enter",
    });

    const documentInput = screen.getByTestId(
      "request-beneficiary-document-number-input",
    );
    await waitFor(() =>
      expect(
        screen.queryByText("El RUC debe tener 11 dígitos"),
      ).not.toBeInTheDocument(),
    );
    expect(documentInput).toHaveAttribute("maxLength", "8");
    expect(documentInput).toHaveValue("20366532");
  });

  it("bloquea Datos -> Documentos cuando el monto supera el techo presupuestal", async () => {
    const user = userEvent.setup();
    mocks.budgetPreview = makeBudgetPreview({
      willExceedOrgUnitCeiling: true,
      orgUnitBlockingErrors: ["Techo presupuestal excedido"],
    });
    const request = makePaymentRequest({ request_type: REQUEST_TYPE.ADVANCE });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={request}
        mode="edit"
      />,
    );
    await user.click(screen.getByTestId("request-save-draft-button"));

    expect(mocks.updateRequest).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(
      REQUEST_BUDGET_CEILING_BLOCK_MESSAGE,
    );
    expect(
      screen.getByText("No se puede continuar a documentos"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(REQUEST_BUDGET_CEILING_BLOCK_MESSAGE),
    ).toBeInTheDocument();
  });

  it("vuelve desde Documentos a Datos con Corregir datos y muestra errores en los campos", async () => {
    const user = userEvent.setup();
    const invalidRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      account_type: null,
      bank_account: null,
      bank_code: BANK_CODE.BBVA,
      bank_name: "BBVA Perú",
      bank_cci: "",
    });
    const { rerender } = render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={invalidRequest}
        mode="edit"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Corregir datos" }));

    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=data",
    );
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Completa los datos obligatorios antes de pasar a revisión.",
    );

    rerender(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={invalidRequest}
        mode="edit"
      />,
    );

    expect(
      screen.getAllByText("Selecciona el tipo de cuenta bancaria.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Ingresa una cuenta bancaria de 6 a 30 dígitos.")
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Ingresa el CCI de 20 dígitos.").length,
    ).toBeGreaterThan(0);
    expect(screen.getByTestId("request-account-type-select")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-bank-account-input")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByTestId("request-bank-cci-input")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("usa los documentos adjuntos como fuente única para no mostrar PxQ faltante", () => {
    mocks.requestDocuments = [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "POA_ALL_CONTROL INTERNO.xlsx",
        safe_filename: "poa_all_control_interno.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    const advanceRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={advanceRequest}
        mode="edit"
      />,
    );

    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-documents-count",
      "1",
    );
    expect(
      screen.queryByText("Falta adjuntar Excel PxQ."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continuar a revisión" }),
    ).toBeEnabled();
  });

  it("muestra resumen completo y CTA claro al revisar un borrador", () => {
    mocks.requestDocuments = [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "POA.xlsx",
        safe_filename: "poa.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    const draftRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      concept: "Compra de materiales para actividad institucional",
      scheduled_rendition_at: "2026-06-15",
      budget_month: 6,
      budgetPlanningLine: {
        id: "line-1",
        line_code: "POA-001",
        resource_description: "Materiales operativos",
        planning_type: "POA",
        type_resource: "Bienes",
        unit_price: 100,
        quantity: 3,
        total_cost: 300,
        fiscalYear: { id: "fy-2026", year: 2026, status: "OPEN" },
        organizationalUnit: {
          id: "ou-1",
          code: "UO-01",
          name: "Unidad de Operaciones",
        },
        budgetCategory: {
          id: "cat-1",
          code: "CAT",
          name: "Categoría operativa",
        },
        territory: { id: "ter-1", name: "Territorio Norte" },
        program: { id: "prog-1", code: "PROG", name: "Programa institucional" },
        operativeAction: { id: "act-1", name: "Acción de control" },
      },
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={draftRequest}
        mode="edit"
      />,
    );

    expect(screen.getByText("Resumen para revisión")).toBeInTheDocument();
    expect(screen.getByText("Datos de la solicitud")).toBeInTheDocument();
    expect(screen.getByText("Planificación y POA")).toBeInTheDocument();
    expect(screen.getByText("Beneficiario y pago")).toBeInTheDocument();
    expect(
      screen.getByText("POA-001 — Materiales operativos"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Compra de materiales para actividad institucional"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-documents-count",
      "1",
    );
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-read-only",
      "true",
    );
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-hide-optional-uploader",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Enviar a revisión" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Reenviar solicitud" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      state: "loading",
      annualUit: undefined,
      loading: true,
      error: null,
      message: /Consultando el Valor UIT/,
    },
    {
      state: "error",
      annualUit: undefined,
      loading: false,
      error: new Error("403"),
      message: /No se pudo consultar el Valor UIT/,
    },
  ])(
    "allows supplier submit while the advisory UIT lookup is $state",
    async ({ annualUit, loading, error }) => {
      const user = userEvent.setup();
      mocks.annualUit = annualUit;
      mocks.annualUitLoading = loading;
      mocks.annualUitError = error;
      mocks.requestDocuments = [
        makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE }),
      ];
      const supplier = makePaymentRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        supplier_document_type: "DNI",
        supplier_document_number: "87654321",
        supplier_name: "Provider",
        beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
        beneficiary_document_number: "87654321",
        beneficiary_name: "Provider",
        declares_rus: false,
        declares_casa_de_retiro: false,
        uit_year_applied: null,
        uit_amount_applied: null,
      });
      mocks.updateRequest.mockResolvedValue(supplier);
      mocks.submitRequest.mockResolvedValue({
        ...supplier,
        status: REQUEST_STATUS.SUBMITTED,
      });

      render(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.REVIEW}
          initialRequest={supplier}
          mode="edit"
        />,
      );

      const submit = screen.getByRole("button", { name: "Enviar a revisión" });
      expect(submit).toBeEnabled();
      expect(
        screen.queryByText(/UIT no configurada para el año de la solicitud/),
      ).not.toBeInTheDocument();
      await user.click(submit);
      await waitFor(() =>
        expect(mocks.submitRequest).toHaveBeenCalledWith("request-1"),
      );
    },
  );

  it.each([
    {
      state: "loading",
      evidence: makeSupplierEvidence(true),
      loading: true,
      refreshing: false,
      error: null,
    },
    { state: "refreshing confirmed", evidence: makeSupplierEvidence(true), loading: false, refreshing: true, error: null },
    { state: "failed refresh confirmed", evidence: makeSupplierEvidence(true), loading: false, refreshing: false, error: new Error("offline") },
    { state: "unknown", evidence: null, loading: false, refreshing: false, error: null },
    {
      state: "error",
      evidence: null,
      loading: false,
      refreshing: false,
      error: new Error("network unavailable"),
    },
  ])(
    "blocks supplier Continue and Submit while evidence is $state",
    ({ evidence, loading, refreshing, error }) => {
      mocks.supplierEvidence = evidence;
      mocks.supplierEvidenceLoading = loading;
      mocks.supplierEvidenceRefreshing = refreshing;
      mocks.supplierEvidenceError = error;
      const supplier = makePaymentRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        supplier_document_type: "DNI",
        supplier_document_number: "87654321",
        supplier_name: "Provider",
        beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
        beneficiary_document_number: "87654321",
        beneficiary_name: "Provider",
      });

      const { unmount } = render(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
          initialRequest={supplier}
          mode="edit"
        />,
      );
      expect(
        screen.getByRole("button", { name: /Validando|Continuar a revisión/ }),
      ).toBeDisabled();
      expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
        "data-has-supplier-evidence",
        "true",
      );

      unmount();
      render(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.REVIEW}
          initialRequest={supplier}
          mode="edit"
        />,
      );
      expect(
        screen.getByRole("button", { name: "Enviar a revisión" }),
      ).toBeDisabled();
    },
  );

  it("passes the parent queue the exact authoritative evidence commit and refresh callbacks", () => {
    const authoritativeEvidence = makeSupplierEvidence(false);
    const supplier = makePaymentRequest({
      request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
      supplier_document_type: "DNI",
      supplier_document_number: "87654321",
      supplier_name: "Provider",
      beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
      beneficiary_document_number: "87654321",
      beneficiary_name: "Provider",
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={supplier}
        mode="edit"
      />,
    );

    expect(mocks.uploadQueueOptions?.commitSupplierEvidence).toBe(
      mocks.commitSupplierEvidence,
    );
    expect(mocks.uploadQueueOptions?.refreshSupplierEvidence).toBe(
      mocks.retrySupplierEvidence,
    );

    mocks.uploadQueueOptions?.commitSupplierEvidence?.(authoritativeEvidence);
    expect(mocks.commitSupplierEvidence).toHaveBeenCalledTimes(1);
    expect(mocks.commitSupplierEvidence).toHaveBeenCalledWith(
      authoritativeEvidence,
    );
  });

  it.each([
    { state: "unknown", evidence: null, error: null },
    {
      state: "error",
      evidence: null,
      error: new Error("network unavailable"),
    },
  ])(
    "keeps the supplier forward action blocked from $state until Retry returns primary_satisfied=true",
    async ({ evidence, error }) => {
      const user = userEvent.setup();
      mocks.supplierEvidence = evidence;
      mocks.supplierEvidenceError = error;
      mocks.retrySupplierEvidence.mockResolvedValue(undefined);
      const supplier = makePaymentRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        supplier_document_type: "DNI",
        supplier_document_number: "87654321",
        supplier_name: "Provider",
        beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
        beneficiary_document_number: "87654321",
        beneficiary_name: "Provider",
      });
      const view = render(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
          initialRequest={supplier}
          mode="edit"
        />,
      );

      expect(
        screen.getByRole("button", {
          name: /Validando|Continuar a revisión/,
        }),
      ).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Reintentar" }));
      expect(mocks.retrySupplierEvidence).toHaveBeenCalledTimes(1);

      mocks.supplierEvidenceError = null;
      mocks.supplierEvidence = makeSupplierEvidence(false);
      view.rerender(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
          initialRequest={supplier}
          mode="edit"
        />,
      );
      expect(
        screen.getByRole("button", {
          name: "Adjuntar documentos para continuar",
        }),
      ).toBeDisabled();

      mocks.supplierEvidence = makeSupplierEvidence(true);
      view.rerender(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
          initialRequest={supplier}
          mode="edit"
        />,
      );
      expect(
        screen.getByRole("button", { name: "Continuar a revisión" }),
      ).toBeEnabled();
    },
  );

  it("uses only authoritative primary_satisfied for supplier readiness", () => {
    mocks.requestDocuments = [
      makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE }),
    ];
    mocks.supplierEvidence = makeSupplierEvidence(false);
    const supplier = makePaymentRequest({
      request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
      supplier_document_type: "DNI",
      supplier_document_number: "87654321",
      supplier_name: "Provider",
      beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
      beneficiary_document_number: "87654321",
      beneficiary_name: "Provider",
    });

    const { rerender } = render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={supplier}
        mode="edit"
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "Adjuntar documentos para continuar",
      }),
    ).toBeDisabled();

    mocks.requestDocuments = [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
      }),
    ];
    rerender(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={supplier}
        mode="edit"
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "Adjuntar documentos para continuar",
      }),
    ).toBeDisabled();

    mocks.requestDocuments = [];
    mocks.supplierEvidence = makeSupplierEvidence(true);
    rerender(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={supplier}
        mode="edit"
      />,
    );
    expect(
      screen.getByRole("button", { name: "Continuar a revisión" }),
    ).toBeEnabled();
  });

  it("does not apply supplier evidence blocking to another request type", () => {
    mocks.supplierEvidence = null;
    mocks.supplierEvidenceError = new Error("supplier evidence unavailable");
    mocks.requestDocuments = [
      makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.PXQ }),
    ];

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
      />,
    );

    expect(
      screen.getByRole("button", { name: "Continuar a revisión" }),
    ).toBeEnabled();
  });

  it("allows Documents to Review at exact half UIT without a contract", async () => {
    const user = userEvent.setup();
    mocks.annualUit = "5000.01";
    mocks.requestDocuments = [
      makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE }),
    ];
    const supplier = makePaymentRequest({
      request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
      requested_amount: 2500.01,
      supplier_document_type: "DNI",
      supplier_document_number: "87654321",
      supplier_name: "Provider",
      beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
      beneficiary_document_number: "87654321",
      beneficiary_name: "Provider",
      declares_rus: false,
      declares_casa_de_retiro: false,
      uit_year_applied: null,
      uit_amount_applied: null,
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={supplier}
        mode="edit"
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Continuar a revisión" }),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=review",
    );
    expect(mocks.toastError).not.toHaveBeenCalledWith(
      "Adjunta los documentos requeridos antes de pasar a revisión.",
    );
  });

  it("usa CTA de corrección para solicitudes observadas", () => {
    mocks.requestDocuments = [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "POA.xlsx",
        safe_filename: "poa.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    const observedRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      status: REQUEST_STATUS.OBSERVED,
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={observedRequest}
        mode="edit"
      />,
    );

    expect(
      screen.getByRole("button", { name: "Enviar corrección" }),
    ).toBeEnabled();
  });

  it("guarda una corrección EDITOR sin colecciones FULL una sola vez y conserva navegación", async () => {
    const editor = makeEditor({ status: "OBSERVED", beneficiary_name: "Persona", beneficiary_document_type: "DNI",
      beneficiary_document_number: "12345678", bank_code: "BCP", bank_name: "BCP", account_type: "SAVINGS",
      bank_account: "12345678901234", scheduled_rendition_at: "2030-12-31" });
    mocks.updateRequest.mockResolvedValue({ ...editor, updated_at: "2026-10-19T12:00:00Z" });
    render(<RequestForm initialRequest={editor} mode="edit" />);
    fireEvent.click(screen.getByTestId("request-save-draft-button"));
    await waitFor(() => expect(mocks.updateRequest).toHaveBeenCalledTimes(1));
    expect(mocks.updateRequest).toHaveBeenCalledWith("editor-1", expect.objectContaining({ allocations: [{ client_key: "allocation-1", budget_planning_line_id: "poa-1", amount: "120.00" }] }));
    expect(mocks.createRequest).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/requests/editor-1/edit?step=documents"));
    expect(editor).not.toHaveProperty("documents");
  });

  it("muestra toast de corrección guardada al guardar una solicitud observada sin enviarla", async () => {
    const user = userEvent.setup();
    const observedRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      status: REQUEST_STATUS.OBSERVED,
    });
    mocks.updateRequest.mockResolvedValue(observedRequest);

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={observedRequest}
        mode="edit"
      />,
    );
    await user.click(screen.getByTestId("request-save-draft-button"));

    await waitFor(() =>
      expect(mocks.updateRequest).toHaveBeenCalledWith(
        "request-1",
        expect.any(Object),
      ),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Corrección guardada: SOL-001",
    );
    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=documents",
    );
  });

  it("muestra feedback de corrección enviada al enviar una solicitud observada", async () => {
    const user = userEvent.setup();
    mocks.requestDocuments = [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "POA.xlsx",
        safe_filename: "poa.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    const observedRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      status: REQUEST_STATUS.OBSERVED,
    });
    const submittedRequest = { id: "receipt-request-1", status: REQUEST_STATUS.SUBMITTED, response: "receipt" };
    mocks.updateRequest.mockResolvedValue(observedRequest);
    mocks.submitRequest.mockResolvedValue(submittedRequest);

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={observedRequest}
        mode="edit"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Enviar corrección" }));

    await waitFor(() =>
      expect(mocks.submitRequest).toHaveBeenCalledWith("request-1"),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Corrección guardada. Enviando corrección...",
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Corrección enviada a revisión",
    );
    expect(mocks.push).toHaveBeenCalledWith("/requests/receipt-request-1");
  });

  it("bloquea continuar a revisión sin el PxQ obligatorio a nivel de solicitud", async () => {
    const user = userEvent.setup();
    mocks.requestDocuments = [];
    const advanceRequest = makePaymentRequest({
      request_type: REQUEST_TYPE.ADVANCE,
      requested_amount: 250.5,
      allocations: [
        {
          id: "allocation-1",
          payment_request_id: "request-1",
          budget_planning_line_id: "line-1",
          amount: 250.5,
          currency: REQUEST_CURRENCY.PEN,
          budget_month: 1,
          fiscal_year: 2026,
          org_unit_id: null,
          sort_order: 0,
          budgetPlanningLine: null,
          planning_line: null,
          org_unit: null,
          documents: [],
          payment_execution: null,
        },
      ],
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={advanceRequest}
        mode="edit"
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Adjuntar documentos para continuar",
      }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Continuar a revisión" }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Adjuntar documentos para continuar",
      }),
    );

    expect(screen.getByText("Falta adjuntar Excel PxQ.")).toBeInTheDocument();
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Adjunta los documentos requeridos antes de pasar a revisión.",
    );
    expect(mocks.push).not.toHaveBeenCalledWith(
      expect.stringContaining("?step=review"),
    );
  });

  it("recupera una edición en conflicto al guardar sin reintentar", async () => {
    const user = userEvent.setup();
    mocks.updateRequest.mockRejectedValue(makeRequestStateConflict());

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
        onRequestStateConflict={mocks.requestStateConflict}
      />,
    );
    await user.click(screen.getByTestId("request-save-draft-button"));

    await waitFor(() =>
      expect(mocks.requestStateConflict).toHaveBeenCalledTimes(1),
    );
    expect(mocks.updateRequest).toHaveBeenCalledTimes(1);
    expect(mocks.submitRequest).not.toHaveBeenCalled();
  });

  it("recupera un conflicto al enviar sin reenviar", async () => {
    const user = userEvent.setup();
    mocks.requestDocuments = [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "POA.xlsx",
        safe_filename: "poa.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ];
    const draft = makePaymentRequest({ request_type: REQUEST_TYPE.ADVANCE });
    mocks.updateRequest.mockResolvedValue(draft);
    mocks.submitRequest.mockRejectedValue(makeRequestStateConflict());

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={draft}
        mode="edit"
        onRequestStateConflict={mocks.requestStateConflict}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Enviar a revisión" }));

    await waitFor(() =>
      expect(mocks.requestStateConflict).toHaveBeenCalledTimes(1),
    );
    expect(mocks.submitRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["SUPPLIER_IDENTITY_REQUIRED", REQUEST_EDIT_STEP.DATA, true],
    ["POA_CURRENCY_MISMATCH", REQUEST_EDIT_STEP.DATA, true],
    ["UIT_NOT_CONFIGURED", REQUEST_EDIT_STEP.REVIEW, false],
    ["CONTRACT_REQUIRED_BY_UIT", REQUEST_EDIT_STEP.REVIEW, false],
  ])(
    "maneja el rechazo API %s sin reenviar",
    async (code, step, shouldNavigate) => {
      const user = userEvent.setup();
      mocks.requestDocuments = [
        makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.PXQ }),
      ];
      const draft = makePaymentRequest({ request_type: REQUEST_TYPE.ADVANCE });
      mocks.updateRequest.mockResolvedValue(draft);
      mocks.submitRequest.mockRejectedValue(
        new ApiRequestError(400, {
          statusCode: 400,
          code,
          message: "Validation failed",
          error: "Bad Request",
          timestamp: "2026-09-11T00:00:00.000Z",
          path: "/requests/request-1/submit",
        }),
      );
      render(
        <RequestForm
          activeStep={REQUEST_EDIT_STEP.REVIEW}
          initialRequest={draft}
          mode="edit"
        />,
      );
      await user.click(
        screen.getByRole("button", { name: "Enviar a revisión" }),
      );
      await waitFor(() => expect(mocks.submitRequest).toHaveBeenCalledTimes(1));
      if (shouldNavigate)
        expect(mocks.push).toHaveBeenCalledWith(
          `/requests/request-1/edit?step=${step}`,
        );
      else {
        expect(mocks.push).not.toHaveBeenCalled();
        expect(screen.getByText(/validación anterior/)).toBeInTheDocument();
      }
      expect(mocks.updateRequest).toHaveBeenCalledTimes(1);
    },
  );

  it("muestra stepper y contexto original diferenciados para REXAN", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(
      screen.getByRole("button", { name: /Revisa el anticipo/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Registra comprobantes/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Genera y envía/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Resumen del anticipo original"),
    ).toBeInTheDocument();
    expect(screen.getByText("ANT-2026-001")).toBeInTheDocument();
    expect(
      screen.getByText("Anticipo para taller regional"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Líneas del anticipo original"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/El anticipo puede incluir una o más líneas POA/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Cantidad de líneas POA")).toBeInTheDocument();
    expect(screen.queryByText("Beneficiario")).not.toBeInTheDocument();
    expect(screen.queryByText("Unidad organizacional")).not.toBeInTheDocument();
    expect(
      screen.getByText("Documentos del anticipo original"),
    ).toBeInTheDocument();
    expect(screen.getByText("POA original.xlsx")).toBeInTheDocument();
    expect(screen.getByText("Solo lectura")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Adjuntar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Eliminar/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Datos del anticipo" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/no se editan desde este formulario/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("request-amount-input"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("planning-line-selector"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("budget-preview-card")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("request-use-my-data-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Nombre del beneficiario *"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Número de documento *")).not.toBeInTheDocument();
    expect(screen.queryByText("Banco *")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("request-bank-account-input"),
    ).not.toBeInTheDocument();
  });

  it("activa el shell REXAN por elegibilidad sin depender de configuración", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(screen.getByRole("form")).toHaveAttribute(
      "data-settlement-preparation-experience",
      "v2-foundation",
    );
    expect(
      screen.getByRole("navigation", { name: "Preparación de rendición" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Sustentos de rendición"),
    ).not.toBeInTheDocument();
  });

  it("guided parent carries the card snapshot through the existing VM without losing semantic state", () => {
    const request = makePaymentRequest();
    mocks.guidedResourcesFetched = true;
    mocks.renditionReport = makeRenditionReport();
    mocks.globalRefund = { ...emptyRefund(), required: "42.00", pending: "42.00" };
    mocks.guidedSnapshot = { requestId: request.id, context: {}, frame: "1", items: [],
      proof: { loading: false, persistedEligibleCount: 0 },
      canEdit: true, canWriteRefund: true, canGenerate: false, generated: false, generatedAligned: false,
      finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false,
        reconciliationRequired: false, noRefundRequired: false, required: "42.00", pending: "42.00",
        currency: "PEN", eligibleProofCount: 0, canFinalize: false, canSend: null } };
    render(<RequestForm initialRequest={request} mode="edit" settlementContext={makeSettlementContext()} />);
    expect(screen.getByText("Adjuntar constancia de devolución")).toBeInTheDocument();
    expect(screen.getByText("Envío: Se comprobará al enviar")).toBeInTheDocument();
    mocks.guidedSnapshot = undefined;
  });

  it("guided parent rejects late request A callbacks after A→B→A and ignores duplicate or older semantic frames", () => {
    const request = makePaymentRequest();
    mocks.guidedResourcesFetched = true;
    mocks.renditionReport = makeRenditionReport();
    mocks.globalRefund = { ...emptyRefund(), required: "42.00", pending: "42.00" };
    const snapshot: RenditionGuidedSnapshot = { requestId: request.id, context: {}, frame: "2", items: [],
      proof: { loading: false, persistedEligibleCount: 1 },
      canEdit: true, canWriteRefund: true, canGenerate: false, generated: false, generatedAligned: false,
      finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false,
        reconciliationRequired: false, noRefundRequired: false, required: "42.00", pending: "42.00",
        currency: "PEN", eligibleProofCount: 1, canFinalize: false, canSend: null } };
    const view = render(<RequestForm initialRequest={request} mode="edit" />);
    const oldCallback = mocks.guidedCallback!;
    act(() => oldCallback(false, [], snapshot));
    expect(screen.getByText(/^Distribuir devolución:.*42/)).toBeVisible();
    expect(screen.getByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).toBeVisible();
    for (let i = 0; i < 5; i++) act(() => mocks.guidedCallback!(false, [], { ...snapshot }));
    act(() => mocks.guidedCallback!(false, [], { ...snapshot, frame: "1", proof: { loading: false, persistedEligibleCount: 0 }, finance: { ...snapshot.finance, eligibleProofCount: 0 } }));
    expect(screen.getByText(/^Distribuir devolución:.*42/)).toBeVisible();
    expect(screen.getByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).toBeVisible();
    view.rerender(<RequestForm initialRequest={{ ...request, id: "request-B" }} mode="edit" />);
    act(() => oldCallback(false, [], snapshot));
    expect(screen.queryByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).not.toBeInTheDocument();
    view.rerender(<RequestForm initialRequest={request} mode="edit" />);
    act(() => oldCallback(false, [], snapshot));
    expect(screen.queryByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).not.toBeInTheDocument();
    act(() => mocks.guidedCallback!(false, [], { ...snapshot, context: {} }));
    expect(screen.getByText(/^Distribuir devolución:.*42/)).toBeVisible();
    expect(screen.getByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).toBeVisible();
  });

  it("habilita el shell REXAN de tres pasos solo para una solicitud elegible", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(screen.getByRole("form")).toHaveAttribute(
      "data-settlement-preparation-experience",
      "v2-foundation",
    );
    expect(
      screen.getByRole("navigation", { name: "Preparación de rendición" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Revisa el anticipo/ }),
    ).toHaveAttribute("aria-current", "step");
    expect(
      screen.getByRole("button", { name: /Registra comprobantes/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Genera y envía/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Sustentos de rendición"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Revisión de rendición")).not.toBeInTheDocument();
  });

  it("advierte al salir con cola pendiente, pero cambia pasos internos sin falsa cancelación backend", async () => {
    mocks.uploadNavigationBlocked = true;
    const user = userEvent.setup();
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", {
        name: "¿Salir mientras hay archivos pendientes?",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /puede terminar en el servidor aunque esta ventana deje de mostrarlo/i,
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Seguir aquí" }));
    expect(
      screen.queryByRole("dialog", {
        name: "¿Salir mientras hay archivos pendientes?",
      }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Registra comprobantes/ }),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      expect.stringContaining("step=documents"),
    );
    expect(
      screen.queryByRole("dialog", {
        name: "¿Salir mientras hay archivos pendientes?",
      }),
    ).not.toBeInTheDocument();
  });

  it.each([false, true])("detalle es informativo sin navegación ni acciones por línea: informe=%s", async (toReport) => {
    const user = userEvent.setup();
    const request = makePaymentRequest();
    const contextData = makeSettlementContext({ original_advance: {
      ...makeSettlementContext().original_advance, allocations: [makeSettlementAllocation()],
    } });
    if (toReport) {
      mocks.requestDocuments = [makeDocument({ id: "document-1", request_allocation_id: "alloc-1", document_category: "RECEIPT", upload_status: "PERMANENT" })];
      mocks.receiptReviews = [{ receipt: {
        id: "receipt-1", request_id: request.id, document_id: "document-1", request_allocation_id: "alloc-1",
        receipt_type: "INVOICE", issuer_document_type: null, issuer_document_number: null, issuer_name: "Proveedor",
        series: "F001", number: "1", issue_date: "2026-07-31", amount: 100, currency: "PEN",
        duplicate_status: "CLEAR", ocr_status: "COMPLETED", corrected_fields: null, confirmed_by_id: "user-1", confirmed_at: "2026-07-31T00:00:00Z",
      }, latest_extraction: null, duplicate_candidates: [] }];
    }
    const source = toReport ? REQUEST_EDIT_STEP.DOCUMENTS : REQUEST_EDIT_STEP.REVIEW;
    const targetId = toReport ? "structured-rendition-report-card" : "settlement-documents-alloc-1";
    const props = { initialRequest: request, mode: "edit" as const, settlementContext: contextData };
    render(<RequestForm {...props} activeStep={source} />);
    const trigger = screen.getByRole("button", { name: "Ver detalle" });
    await user.click(trigger);
    const detail = within(screen.getByRole("region", { name: "Detalle de líneas POA" }));
    expect(detail.getAllByRole("listitem")).toHaveLength(1);
    expect(detail.queryByRole("button")).not.toBeInTheDocument();
    expect(detail.queryByRole("link")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(document.getElementById(targetId)).not.toHaveFocus();
    expect(document.getElementById(targetId)?.closest("[hidden]")).not.toBeNull();
    mocks.receiptReviews = [];
  });

  it("mantiene montadas las vistas REXAN e integra pendientes, líneas y Extras", async () => {
    const user = userEvent.setup();
    const request = makePaymentRequest();
    const contextData = makeSettlementContext({
      original_advance: {
        ...makeSettlementContext().original_advance,
        allocations: [makeSettlementAllocation()],
      },
    });
    const { rerender } = render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={request}
        mode="edit"
        settlementContext={contextData}
      />,
    );

    const context = screen.getByText("Resumen del anticipo original");
    // Fuera del paso 2 el progreso lo muestra el panel flotante, no el cargador.
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-hide-upload-queue-monitor",
      "true",
    );
    rerender(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={request}
        mode="edit"
        settlementContext={contextData}
      />,
    );

    expect(
      screen.getByText("Resumen del anticipo original", { exact: true }),
    ).toBe(context);
    expect(
      screen.getByTestId("settlement-preparation-view-review-advance"),
    ).toHaveAttribute("hidden");
    expect(
      screen.getByTestId("settlement-preparation-view-register-receipts"),
    ).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("settlement-pending-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("settlement-line-task-alloc-1")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Ver detalle" }),
    );
    expect(screen.getByRole("dialog", { name: "Tu avance" })).toBeVisible();
    expect(within(screen.getByRole("region", { name: "Detalle de líneas POA" })).queryByRole("button")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Detalle presupuestal/ }));
    expect(screen.getByText("OP-001")).toBeVisible();
    expect(screen.getByTestId("request-documents-card")).toBeVisible();
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-has-upload-queue",
      "true",
    );
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-hide-upload-queue-monitor",
      "false",
    );
    expect(
      screen.getByTestId("structured-rendition-report-card"),
    ).not.toBeVisible();
  });

  it("mueve una sola clasificación presupuestal a Extras V2 sin autoabrir por bloqueos principales", async () => {
    mocks.renditionReport = makeRenditionReport();
    const user = userEvent.setup();
    const contextData = makeSettlementContext({
      original_advance: {
        ...makeSettlementContext().original_advance,
        allocations: [makeSettlementAllocation()],
      },
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={contextData}
      />,
    );

    const extras = screen.getByRole("button", { name: /Detalle presupuestal/ });
    expect(screen.getByTestId("settlement-pending-panel")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "líneas POA con sustento asignado" })).toBeVisible();
    expect(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ver detalle" }));
    expect(within(screen.getByRole("region", { name: "Detalle de líneas POA" })).getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(extras).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Clasificación presupuestal")).not.toBeVisible();

    await user.click(extras);
    expect(screen.getAllByText("Clasificación presupuestal")).toHaveLength(1);
    expect(screen.getByRole("cell", { name: "Clasificación: Operativo / Categoría: Bienes y servicios" })).toBeVisible();
    expect(screen.getByText("OP-001")).toBeVisible();
    expect(
      screen.getByTestId("structured-rendition-report-card"),
    ).toHaveAttribute("data-hide-budget-classification", "true");
  });

  it("autoabre Extras V2 solo por un bloqueo contenido y mantiene visibles los bloqueos principales", () => {
    mocks.renditionReportError = new Error(
      "No se pudo cargar la clasificación",
    );
    const contextData = makeSettlementContext({
      original_advance: {
        ...makeSettlementContext().original_advance,
        allocations: [makeSettlementAllocation()],
      },
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={contextData}
      />,
    );

    expect(screen.getByRole("button", { name: /Detalle presupuestal/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      screen.getByText(
        "No se pudo cargar la clasificación presupuestal. Intenta nuevamente.",
      ),
    ).toBeVisible();
    expect(screen.getByTestId("settlement-pending-panel")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "líneas POA con sustento asignado" })).toBeVisible();
    expect(screen.getByRole("status", { name: "líneas POA incluidas en el informe" })).toBeVisible();
  });

  it("conserva la clasificación dentro del informe legacy y no monta Extras", () => {
    mocks.renditionReport = makeRenditionReport();

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={makePaymentRequest({
          status: REQUEST_STATUS.SUBMITTED,
        })}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(screen.getByRole("form")).toHaveAttribute(
      "data-settlement-preparation-experience",
      "legacy",
    );
    expect(screen.queryByTestId("settlement-extras")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("structured-rendition-report-card"),
    ).toHaveAttribute("data-hide-budget-classification", "false");
  });

  it.each([
    [
      "un tipo distinto",
      makePaymentRequest({ request_type: REQUEST_TYPE.ADVANCE }),
    ],
    [
      "una REXAN no editable",
      makePaymentRequest({ status: REQUEST_STATUS.SUBMITTED }),
    ],
  ])("conserva fallback legacy para %s", (_caseName, request) => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={request}
        mode="edit"
        settlementContext={
          request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
            ? makeSettlementContext()
            : null
        }
      />,
    );

    expect(screen.getByRole("form")).toHaveAttribute(
      "data-settlement-preparation-experience",
      "legacy",
    );
  });

  it("agrupa documentos del anticipo original por línea POA cuando tienen alcance", () => {
    const allocationOne = makeSettlementAllocation({ id: "alloc-1" });
    const allocationTwo = makeSettlementAllocation({
      id: "alloc-2",
      budget_planning_line_id: "line-2",
      amount: 300,
      sort_order: 2,
      planning_line: {
        ...makeSettlementAllocation().planning_line!,
        id: "line-2",
        line_code: "POA-002",
        resource_description: "Pasajes regionales",
      },
    });
    const context = makeSettlementContext({
      original_advance: {
        ...makeSettlementContext().original_advance,
        allocations: [allocationOne, allocationTwo],
      },
      original_advance_documents: [
        {
          ...makeDocument({
            id: "pxq-1",
            payment_request_id: "advance-1",
            document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
            original_filename: "POA equipos.xlsx",
            safe_filename: "poa-equipos.xlsx",
            mime_type:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
            request_allocation_id: "alloc-1",
          }),
          read_only: true,
        },
        {
          ...makeDocument({
            id: "pxq-2",
            payment_request_id: "advance-1",
            document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
            original_filename: "POA pasajes.xlsx",
            safe_filename: "poa-pasajes.xlsx",
            mime_type:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
            request_allocation_id: "alloc-2",
          }),
          read_only: true,
        },
        {
          ...makeDocument({
            id: "general-doc",
            payment_request_id: "advance-1",
            original_filename: "Sustento general.pdf",
          }),
          read_only: true,
        },
      ],
    });

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={context}
      />,
    );

    const groups = screen.getAllByTestId(
      "original-advance-allocation-documents",
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]).toHaveTextContent("POA-001");
    expect(groups[0]).toHaveTextContent("POA equipos.xlsx");
    expect(groups[1]).toHaveTextContent("POA-002");
    expect(groups[1]).toHaveTextContent("POA pasajes.xlsx");
    expect(
      screen.getByTestId("original-advance-general-documents"),
    ).toHaveTextContent("Sustento general.pdf");
  });

  it("mantiene campos editables normales en borradores no REXAN", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          request_type: REQUEST_TYPE.ADVANCE,
        })}
        mode="edit"
      />,
    );

    expect(screen.getByText("Datos")).toBeInTheDocument();
    expect(screen.getByText("Documentos")).toBeInTheDocument();
    expect(screen.getByText("Revisión/Envío")).toBeInTheDocument();
    expect(screen.queryByText("Datos del anticipo")).not.toBeInTheDocument();
    expect(screen.getByTestId("request-amount-input")).toBeInTheDocument();
    expect(screen.getByTestId("planning-line-selector")).toBeInTheDocument();
    expect(screen.getByTestId("budget-preview-card")).toBeInTheDocument();
    expect(
      screen.getByTestId("request-use-my-data-button"),
    ).toBeInTheDocument();
    expect(screen.getByText("Nombre del beneficiario *")).toBeInTheDocument();
    expect(screen.getByText("Banco *")).toBeInTheDocument();
  });

  it("continúa a documentos en REXAN sin enviar campos heredados al update", async () => {
    const user = userEvent.setup();
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest({
          beneficiary_name: null,
          bank_code: null,
          bank_account: null,
        })}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    await user.click(screen.getByTestId("request-save-draft-button"));

    expect(mocks.updateRequest).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=documents",
    );
  });

  it("no anuncia un guardado al continuar desde los datos de solo lectura de la REXAN", async () => {
    const user = userEvent.setup();
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DATA}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    await user.click(screen.getByTestId("request-save-draft-button"));

    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=documents",
    );
    expect(mocks.updateRequest).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it("mantiene la etapa de documentos REXAN editable para adjuntar sustentos", () => {
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(
      screen.getByText("Resumen del anticipo original"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("request-documents-card")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continuar a revisión" }),
    ).toBeEnabled();
  });

  it("refresca documentos una vez y deja el informe a su recurso sin emitir una segunda señal REXAN", async () => {
    const user = userEvent.setup();
    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(
      screen.getByTestId("structured-rendition-report-card"),
    ).toHaveAttribute("data-refresh-signal", "0");
    mocks.refetchDocuments.mockClear();
    mocks.refetchReport.mockClear();

    await user.click(
      screen.getByRole("button", { name: "Simular cambio de documentos" }),
    );

    await waitFor(() =>
      expect(mocks.refetchDocuments).toHaveBeenCalledTimes(1),
    );
    expect(screen.getByTestId("structured-rendition-report-card")).toHaveAttribute("data-refresh-signal", "0");
    expect(mocks.refetchReport).not.toHaveBeenCalled();
  });

  it("lleva la generación al paso 3 del shell V2 aunque el informe aún esté pendiente", async () => {
    mocks.structuredReportReady = false;
    const user = userEvent.setup();

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Ir a generar informe" }),
    );

    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=review",
    );
    expect(mocks.toastError).not.toHaveBeenCalledWith(
      "Informe pendiente de generación: genera el Excel validado antes de enviar a revisión.",
    );
  });

  it("source navigation forwards exact one-use target to step2 and discards old request ABA callbacks", async () => {
    const request = makePaymentRequest({ status: REQUEST_STATUS.OBSERVED });
    const props = { initialRequest: request, mode: "edit" as const, settlementContext: makeSettlementContext() };
    const view = render(<RequestForm {...props} activeStep={REQUEST_EDIT_STEP.REVIEW} />);
    const oldEdit = mocks.sourceEdit!;
    const target = { requestId: request.id, documentId: "exact-document", receiptId: "exact-receipt", intent: "EDIT_FISCAL" as const };
    act(() => oldEdit(target));
    expect(mocks.push).toHaveBeenCalledWith(`/requests/${request.id}/edit?step=documents`);
    view.rerender(<RequestForm {...props} activeStep={REQUEST_EDIT_STEP.DOCUMENTS} />);
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute("data-receipt-source-target", JSON.stringify(target));
    fireEvent.click(screen.getByRole("button", { name: "Consumir destino OCR" }));
    view.rerender(<RequestForm {...props} initialRequest={{ ...request, id: "request-B" }} activeStep={REQUEST_EDIT_STEP.DOCUMENTS} />);
    view.rerender(<RequestForm {...props} activeStep={REQUEST_EDIT_STEP.DOCUMENTS} />);
    act(() => oldEdit(target));
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute("data-receipt-source-target", "null");
  });

  it.each(["requester", "giof"] as const)("muestra informe y propaga contexto %s en paso 3 V2", presentationContext => {
    const observedRequest = makePaymentRequest({
      status: REQUEST_STATUS.OBSERVED,
    });

    render(
      <RequestForm
        presentationContext={presentationContext}
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={observedRequest}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    const reportCard = screen.getByTestId("structured-rendition-report-card");
    expect(reportCard).toHaveAttribute("data-presentation-context", presentationContext);
    const submitButton = screen.getByRole("button", {
      name: "Enviar corrección",
    });
    expect(reportCard).toBeVisible();
    expect(submitButton).toBeVisible();
    expect(
      reportCard.compareDocumentPosition(submitButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getAllByTestId("structured-rendition-report-card"),
    ).toHaveLength(1);
  });

  it("permite continuar a revisión REXAN cuando el informe ya fue generado", async () => {
    mocks.structuredReportReady = true;
    const user = userEvent.setup();

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.DOCUMENTS}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Continuar a revisión" }),
    );

    expect(mocks.push).toHaveBeenCalledWith(
      "/requests/request-1/edit?step=review",
    );
  });

  it("incluye contexto original en revisión REXAN sin mezclar documentos propios", () => {
    mocks.requestDocuments = [
      makeDocument({
        id: "settlement-report",
        document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
        original_filename: "Informe REXAN.xlsx",
        safe_filename: "informe-rexan.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      makeDocument({
        id: "receipt",
        document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
        original_filename: "Comprobante.pdf",
        safe_filename: "comprobante.pdf",
        mime_type: "application/pdf",
      }),
    ];

    render(
      <RequestForm
        activeStep={REQUEST_EDIT_STEP.REVIEW}
        initialRequest={makePaymentRequest()}
        mode="edit"
        settlementContext={makeSettlementContext()}
      />,
    );

    expect(
      screen.getByText("Resumen del anticipo original"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Documentos del anticipo original"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("En preparación", { exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Rendición en preparación"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("request-documents-card")).toHaveAttribute(
      "data-documents-count",
      "2",
    );
  });
});
