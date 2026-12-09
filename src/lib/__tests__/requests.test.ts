import { describe, expect, it, vi } from "vitest";

import { ApiRequestError } from "@/lib/api-client";
import {
  ACTIVE_REVIEW_STATUSES,
  PAYMENT_PROOF_ACCEPT,
  PAYMENT_PROOF_ACCEPTED_FORMATS_LABEL,
  REQUEST_DOCUMENT_PRESENTATION,
  getPlannedRequestDocumentCategories,
  REQUEST_TYPE_LABELS,
  REQUEST_TYPE_OPTIONS,
  REQUEST_LIST_SORT,
  REQUEST_LIST_SORT_OPTIONS,
  REQUEST_REVIEW_QUEUE,
  REQUEST_REVIEW_QUEUE_CARDS,
  REQUEST_STATUS_FILTER_OPTIONS,
  REQUEST_STATUS_SUMMARY_CARDS,
  canEditDraftRequest,
  canEditRequest,
  canCorrectObservedRequest,
  canReviewRequest,
  deriveRexanApprovalPreview,
  deriveRexanPreviewOutcome,
  formatRequestDate,
  formatRequestCurrency,
  formatRequestDateTime,
  getBeneficiaryDocumentHelp,
  getBeneficiaryDocumentInputMode,
  getBeneficiaryDocumentMaxLength,
  getBeneficiaryDocumentPlaceholder,
  API_ERROR_GENERIC_MESSAGE,
  getApiErrorMessage,
  getApiErrorMessages,
  getRequestErrorStep,
  isMonthlyFxReferenceRequiredError,
  getOtherDocumentTitleFromFileName,
  validateOtherDocumentDisplayName,
  getMissingDocumentMessagesFromError,
  canManageRequestDocuments,
  canStartAdvanceSettlement,
  getAdvanceSettlementCta,
  formatRequestDocumentSize,
  getActiveAdvanceSettlement,
  getNewAdvancePendingSettlementBlockMessage,
  getRequestDocumentCategoryLabel,
  getRequestDocumentDisplayName,
  getRequestDocumentAccept,
  getRequestDocumentAcceptedFormatsLabel,
  getRequestDocumentMimeLabel,
  getRequestDocumentPermissionMessage,
  getRequestDocumentStorageProviderLabel,
  getRequestDocumentUploadStatusLabel,
  isRetryableRequestDocumentUploadError,
  getRequestPayableAmount,
  getRequestEditStep,
  getRequestEditStepperItems,
  getRequestReviewNavigationIssues,
  getRequiredDocumentChecklist,
  isBankCciRequired,
  isBcpBank,
  getRequestReviewQueueCount,
  getRequestReviewQueueFilter,
  validateRequestDocumentFile,
  validatePaymentProofFile,
  validateRexanReturnProofSelection,
  validateRequestDataForSubmit,
  validateRequestDataForSubmitIssues,
  REQUEST_SUBMIT_FIELD,
  getPaymentRequestCreatorDisplayName,
  getPaymentRequestParty,
  getRegisteredPartyDisplay,
  getRegisteredPartyDocumentLabel,
  getPaymentQueueStatusLabel,
  getReturnProofDocuments,
  getRexanOutcomeLabel,
  getPaymentRequestRenditionStatus,
  getRenditionDueLabel,
  isRenditionDueSoon,
  getRenditionNextStepGuidance,
  getRenditionStatusLabel,
  getRenditionSummaryCount,
  getRequestListActions,
  getRequestStatusLabel,
  getRequestStatusStepperItems,
  sortRequestsForList,
  sanitizeBeneficiaryDocumentNumber,
  sanitizeBudgetMessage,
  sanitizeDigits,
  isBudgetPreviewBlocking,
  isRequestStateConflict,
  rejectApprovedPayment,
  parsePaymentRejectionProjection,
  parseRequestListSort,
  parseRequestReviewUrl,
  parseRequestReviewQueue,
  parseRequestStatusFilter,
  parseRenditionSortDirection,
  parseRenditionSortField,
  parseRenditionStatusFilter,
  REQUEST_EDIT_STEP,
  serializeRequestReviewUrl,
  updateRequestReviewUrl,
} from "@/lib/requests";
import { ROLE_CODE } from "@/lib/constants";
import { api } from "@/lib/api-client";
import {
  ACCOUNT_TYPE,
  BANK_CODE,
  BENEFICIARY_DOCUMENT_TYPE,
  RENDITION_DEADLINE_STATE,
  RENDITION_SORT_DIRECTION,
  RENDITION_SORT_FIELD,
  RENDITION_STATUS,
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_STORAGE_PROVIDER,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_STATUS,
  REQUEST_TYPE,
  REXAN_OUTCOME,
  type PaymentRequest,
  type RenditionInboxCounts,
  type RenditionInboxRow,
  type RequestBudgetPreview,
  type RequestDocument,
  type RequestReviewResponse,
  type RequestStatusHistoryItem,
} from "@/types/requests";

const REQUEST_STATE_CONFLICT_BODY = {
  statusCode: 409,
  code: "REQUEST_STATE_CONFLICT",
  message: "Conflict",
  error: "Conflict",
  timestamp: "2026-07-26T00:00:00.000Z",
  path: "/requests/request-1",
};

describe("request review URL contract", () => {
  it("models exact decimal-string summaries from GET /requests/review", () => {
    const response: RequestReviewResponse = {
      requests: [],
      total: 2,
      page: 1,
      limit: 20,
      summary: {
        count: 2,
        requested_amount_by_currency: { PEN: "150.50", USD: "20.00" },
        status_counts: { SUBMITTED: 2 },
      },
    };

    expect(response.summary.requested_amount_by_currency.PEN).toBe("150.50");
  });

  it("round-trips the exact review allowlist in canonical order without sort", () => {
    const parsed = parseRequestReviewUrl(
      new URLSearchParams(
        "search=SOL-2026&org_unit_id=123e4567-e89b-12d3-a456-426614174000&amount_max=2500.50&amount_min=10.00&currency=PEN&assigned_to=2026-08-27T17%3A00&assigned_from=2026-08-27T08%3A00&submitted_to=2026-08-28T00%3A00&submitted_from=2026-08-27T00%3A00&status=SUBMITTED&request_type=ADVANCE&assignee_id=123e4567-e89b-12d3-a456-426614174001&work_scope=assignee&limit=50&page=3",
      ),
    );

    expect(parsed.invalidKeys).toEqual([]);
    expect(serializeRequestReviewUrl(parsed.filters).toString()).toBe(
      "page=3&limit=50&work_scope=assignee&assignee_id=123e4567-e89b-12d3-a456-426614174001&request_type=ADVANCE&status=SUBMITTED&submitted_from=2026-08-27T00%3A00&submitted_to=2026-08-28T00%3A00&assigned_from=2026-08-27T08%3A00&assigned_to=2026-08-27T17%3A00&currency=PEN&amount_min=10.00&amount_max=2500.50&org_unit_id=123e4567-e89b-12d3-a456-426614174000&search=SOL-2026",
    );
    expect(serializeRequestReviewUrl(parsed.filters).has("sort")).toBe(false);
    expect(serializeRequestReviewUrl(parsed.filters).has("direction")).toBe(
      false,
    );
  });

  it("keeps valid state while rejecting duplicate, unknown, malformed, and cross-field-invalid values", () => {
    const parsed = parseRequestReviewUrl(
      new URLSearchParams(
        "page=2&page=3&limit=20&status=SUBMITTED&unknown=x&sort=NEWEST_FIRST&submitted_from=2026-08-27T00%3A00&submitted_to=2026-08-27T00%3A00&assigned_from=2026-02-30T08%3A00&assigned_to=2026-03-01T08%3A00&amount_min=20.00&amount_max=10.00&assignee_id=123e4567-e89b-12d3-a456-426614174001&work_scope=mine",
      ),
    );

    expect(parsed.filters).toEqual({
      page: 1,
      limit: 20,
      status: REQUEST_STATUS.SUBMITTED,
      work_scope: "mine",
    });
    expect(parsed.invalidKeys).toEqual(
      expect.arrayContaining([
        "page",
        "submitted_from",
        "submitted_to",
        "assigned_from",
        "assigned_to",
        "amount_min",
        "amount_max",
        "assignee_id",
      ]),
    );
    expect(parsed.unknownKeys).toEqual(["unknown", "sort"]);
  });

  it("omits defaults and resets page when a filter changes", () => {
    expect(serializeRequestReviewUrl({ page: 1, limit: 20 }).toString()).toBe(
      "",
    );

    const updated = updateRequestReviewUrl(
      new URLSearchParams(
        "scope=review&page=4&limit=20&status=SUBMITTED&sort=OLDEST_FIRST",
      ),
      { status: REQUEST_STATUS.OBSERVED },
    );

    expect(updated.toString()).toBe("scope=review&status=OBSERVED");
  });
});

describe("isRequestStateConflict", () => {
  it("detecta solo ApiRequestError 409 con el código estable", () => {
    expect(
      isRequestStateConflict(
        new ApiRequestError(409, REQUEST_STATE_CONFLICT_BODY),
      ),
    ).toBe(true);
    expect(
      isRequestStateConflict(
        new ApiRequestError(400, REQUEST_STATE_CONFLICT_BODY),
      ),
    ).toBe(false);
    expect(
      isRequestStateConflict(
        new ApiRequestError(409, {
          ...REQUEST_STATE_CONFLICT_BODY,
          code: "OTHER",
        }),
      ),
    ).toBe(false);
    expect(isRequestStateConflict(new Error("Conflict"))).toBe(false);
  });
});

describe("rejectApprovedPayment client", () => {
  it("serializes the mandatory reason and PAYMENT lease headers", async () => {
    const response = {
      id: "request-1",
      status: REQUEST_STATUS.REJECTED,
    } as PaymentRequest;
    const post = vi.spyOn(api, "post").mockResolvedValueOnce(response);

    await expect(
      rejectApprovedPayment(
        "request-1",
        { reason: "  Banco rechazó la transferencia  " },
        { assignmentVersion: "4", token: "lease-token" },
      ),
    ).resolves.toBe(response);

    expect(post).toHaveBeenCalledWith(
      "/requests/request-1/reject-payment",
      { reason: "Banco rechazó la transferencia" },
      {
        headers: {
          "x-giof-assignment-version": "4",
          "x-giof-lease-token": "lease-token",
        },
      },
    );
    post.mockRestore();
  });

  it("rejects blank reasons locally and preserves ApiRequestError responses", async () => {
    await expect(
      rejectApprovedPayment(
        "request-1",
        { reason: "   " },
        { assignmentVersion: "4", token: "lease-token" },
      ),
    ).rejects.toThrow("motivo");

    const conflict = new ApiRequestError(409, {
      statusCode: 409,
      code: "PAYMENT_EXECUTION_EXISTS",
      message: "Conflict",
      error: "Conflict",
      timestamp: "2026-09-15T00:00:00.000Z",
      path: "/requests/request-1/reject-payment",
    });
    const post = vi.spyOn(api, "post").mockRejectedValueOnce(conflict);
    await expect(
      rejectApprovedPayment(
        "request-1",
        { reason: "Cuenta cerrada" },
        { assignmentVersion: "4", token: "lease-token" },
      ),
    ).rejects.toBe(conflict);
    post.mockRestore();
  });
});

describe("payment rejection DTO projection", () => {
  it("parses only the public rejection fields and drops actor PII", () => {
    expect(
      parsePaymentRejectionProjection({
        reason: "Cuenta cerrada",
        rejected_at: "2026-09-15T18:00:00.000Z",
        actor: {
          id: "user-1",
          first_name: "Ana",
          last_name: "Pérez",
          email: "private@example.com",
          password_hash: "never",
        },
        metadata: { internal: true },
      }),
    ).toEqual({
      reason: "Cuenta cerrada",
      rejected_at: "2026-09-15T18:00:00.000Z",
      actor: { id: "user-1", first_name: "Ana", last_name: "Pérez" },
    });
  });

  it("rejects an incomplete projection and maps payment rejection conflicts", () => {
    expect(
      parsePaymentRejectionProjection({
        reason: "Rechazo de revisión",
        rejected_at: "2026-09-15T18:00:00.000Z",
      }),
    ).toBeNull();

    expect(
      getApiErrorMessages(
        new ApiRequestError(409, {
          statusCode: 409,
          code: "PAYMENT_REJECTION_STATE_CONFLICT",
          message: "Conflict",
          error: "Conflict",
          timestamp: "2026-09-15T00:00:00.000Z",
          path: "/requests/request-1/reject-payment",
        }),
      ),
    ).toEqual([
      "La solicitud ya no está aprobada para pago. Actualiza la cola antes de continuar.",
    ]);
    expect(
      getApiErrorMessages(
        new ApiRequestError(409, {
          statusCode: 409,
          code: "PAYMENT_REJECTION_STATUS_CONFLICT",
          message: "Conflict",
          error: "Conflict",
          timestamp: "2026-09-15T00:00:00.000Z",
          path: "/requests/request-1/reject-payment",
        }),
      ),
    ).toEqual([
      "La solicitud ya no está aprobada para pago. Actualiza la cola antes de continuar.",
    ]);
  });
});

function makeHistoryItem(
  overrides: Partial<RequestStatusHistoryItem>,
): RequestStatusHistoryItem {
  return {
    id: "history-1",
    payment_request_id: "req-1",
    from_status: REQUEST_STATUS.DRAFT,
    to_status: REQUEST_STATUS.SUBMITTED,
    actor_id: null,
    actor_role: null,
    reason: null,
    comment: null,
    created_at: "2026-05-02T10:00:00.000Z",
    ...overrides,
  };
}

function makePreview(
  overrides: Partial<RequestBudgetPreview>,
): RequestBudgetPreview {
  return {
    planning_line: {
      id: "line-1",
      line_code: "POA-1",
      resource_description: "Recurso",
      planning_type: "PROGRAMA",
      type_resource: "PROGRAMA",
      total_cost: 100,
      status: "APPROVED",
      fiscal_year: null,
      org_unit: null,
      category: null,
      program: null,
      action: null,
      monthly_summary: [],
    },
    month: 1,
    amount: 10,
    org_unit: null,
    org_unit_ceiling: 100,
    current_consumed_amount: 0,
    submitted_pending_amount: 0,
    remaining_ceiling: 100,
    willExceedOrgUnitCeiling: false,
    orgUnitBlockingErrors: [],
    planned_line_month_amount: 100,
    planned_line_month_executed_amount: 0,
    line_consumed_amount: 0,
    line_planned_remaining: 100,
    lineWarning: false,
    lineWarningMessage: null,
    warnings: [],
    ...overrides,
  };
}

function makeRequest(overrides: Partial<PaymentRequest>): PaymentRequest {
  return {
    id: "req-1",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.ADVANCE,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Solicitud de prueba",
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
    beneficiary_name: null,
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
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-05-01T10:00:00.000Z",
    updated_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeRenditionRow(
  overrides: Partial<RenditionInboxRow> = {},
): RenditionInboxRow {
  return {
    advance_id: "advance-1",
    request_code: "SOL-1",
    requester: "Solicitante",
    org_unit: "Área",
    concept: "Anticipo",
    requested_amount: 100,
    amount_paid: 100,
    paid_at: "2026-05-01T00:00:00.000Z",
    scheduled_rendition_at: "2026-05-20",
    rendition_status: RENDITION_STATUS.PENDING,
    days_overdue: null,
    days_until_due: null,
    days_remaining: null,
    settlement_request_id: null,
    settlement_status: null,
    settlement_updated_at: null,
    settlement_submitted_at: null,
    settlement_document_count: 0,
    settlement_documents_complete: false,
    payment_proof_document_id: null,
    last_activity_at: null,
    ...overrides,
  };
}

function makeDocument(
  overrides: Partial<RequestDocument> = {},
): RequestDocument {
  return {
    id: "doc-1",
    payment_request_id: "req-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    safe_filename: "comprobante.pdf",
    original_filename: "Comprobante.pdf",
    mime_type: "application/pdf",
    size_bytes: 2048,
    storage_provider: REQUEST_DOCUMENT_STORAGE_PROVIDER.DRIVE,
    upload_status: REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT,
    created_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("requests helpers", () => {
  it("ofrece 14 opciones específicas y planifica dos adicionales para anticipo/reembolso", () => {
    const oldCodes = [
      REQUEST_DOCUMENT_CATEGORY.PXQ,
      REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
      REQUEST_DOCUMENT_CATEGORY.INVOICE,
      REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT,
      REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
      REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
      REQUEST_DOCUMENT_CATEGORY.QUOTATION,
      REQUEST_DOCUMENT_CATEGORY.EVIDENCE,
      REQUEST_DOCUMENT_CATEGORY.FOURTH_CATEGORY_SUSPENSION,
      REQUEST_DOCUMENT_CATEGORY.CONTRACT,
      REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
      REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
      REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF,
      REQUEST_DOCUMENT_CATEGORY.OTHER,
    ];
    for (const requestType of [REQUEST_TYPE.ADVANCE, REQUEST_TYPE.REIMBURSEMENT]) {
      const planned = getPlannedRequestDocumentCategories(requestType);
      expect(planned.map((entry) => entry.category)).toEqual([
        ...oldCodes,
        REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET,
        REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION,
      ]);
      expect(planned.every((entry) => entry.label && entry.formats && entry.scope)).toBe(true);
    }
    expect(getPlannedRequestDocumentCategories(REQUEST_TYPE.SUPPLIER_PAYMENT)).toEqual([]);
    expect(getPlannedRequestDocumentCategories(REQUEST_TYPE.ADVANCE_SETTLEMENT).map((entry) => entry.category)).toEqual(
      oldCodes.filter((code) => code !== REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT && code !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF),
    );
  });

  it("anota formatos reales, controles operativos y el PXQ/comprobante pendiente sin prometer carga libre", () => {
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET]).toMatchObject({
      formats: "PDF, XLSX", scope: "REQUEST_OR_ALLOCATION", uploadMode: "generic",
    });
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION].formats).toBe("PDF, XLSX, DOCX");
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.PXQ]).toMatchObject({
      formats: "XLS o XLSX", uploadMode: "required-or-generic",
    });
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.RECEIPT].formats).toBe("PDF, JPG o PNG");
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.EVIDENCE].formats).toBe("PDF, JPG, JPEG, PNG, XLSX, DOCX, RAR, ZIP");
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.CONTRACT].formats).toBe("PDF");
    for (const category of Object.values(REQUEST_DOCUMENT_CATEGORY)) {
      expect(REQUEST_DOCUMENT_PRESENTATION[category].formats).toBe(
        getRequestDocumentAcceptedFormatsLabel(category),
      );
      expect(REQUEST_DOCUMENT_PRESENTATION[category].label).toBe(
        getRequestDocumentCategoryLabel(category),
      );
    }
    expect(validateRequestDocumentFile(new File(["x"], "hoja.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }), REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET)).toBeNull();
    expect(validateRequestDocumentFile(new File(["x"], "declaracion.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }), REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION)).toBeNull();
    expect(validateRequestDocumentFile(new File(["x"], "declaracion.zip", {
      type: "application/zip",
    }), REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION)).toContain("Formato no permitido");
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT]).toMatchObject({
      formats: "XLS o XLSX", uploadMode: "operational", operation: "structured-report-export",
    });
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF]).toMatchObject({
      formats: "PDF, JPG o PNG", uploadMode: "operational", operation: "rexan-allocation-return",
    });
    expect(REQUEST_DOCUMENT_PRESENTATION[REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF]).toMatchObject({
      formats: "PDF, JPG o PNG", scope: "REQUEST", uploadMode: "operational", operation: "payment-execution",
      statuses: [REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID],
      // Payment proofs belong to the GIOF payment operation; admin only reads them.
      roles: [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER],
    });
    expect(getPlannedRequestDocumentCategories(REQUEST_TYPE.ADVANCE, [REQUEST_DOCUMENT_CATEGORY.PXQ]).find((entry) => entry.category === REQUEST_DOCUMENT_CATEGORY.PXQ)?.placement).toBe("required");
    const reimbursementChoices = getPlannedRequestDocumentCategories(REQUEST_TYPE.REIMBURSEMENT, [REQUEST_DOCUMENT_CATEGORY.RECEIPT]);
    expect(reimbursementChoices.filter((entry) => entry.placement === "required").map((entry) => entry.category)).toEqual([
      REQUEST_DOCUMENT_CATEGORY.INVOICE,
      REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT,
      REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
      REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
    ]);
    expect(reimbursementChoices.map((entry) => entry.category)).not.toContain(REQUEST_DOCUMENT_CATEGORY.RECEIPT);
    expect(getPlannedRequestDocumentCategories(REQUEST_TYPE.ADVANCE, [REQUEST_DOCUMENT_CATEGORY.RECEIPT]).find((entry) => entry.category === REQUEST_DOCUMENT_CATEGORY.INVOICE)?.placement).toBe("grouped");
  });
  it("etiqueta todos los tipos del contrato y mantiene Rexan fuera de opciones iniciales", () => {
    expect(Object.keys(REQUEST_TYPE_LABELS)).toEqual([
      REQUEST_TYPE.ADVANCE,
      REQUEST_TYPE.REIMBURSEMENT,
      REQUEST_TYPE.SUPPLIER_PAYMENT,
      REQUEST_TYPE.ADVANCE_SETTLEMENT,
    ]);
    expect(REQUEST_TYPE_OPTIONS.map((option) => option.value)).not.toContain(
      REQUEST_TYPE.ADVANCE_SETTLEMENT,
    );
  });

  it("ordena las opciones de tipo de solicitud para el formulario", () => {
    expect(REQUEST_TYPE_OPTIONS.map((option) => option.label)).toEqual([
      "Anticipo",
      "Pago a Proveedor",
      "Reembolso",
    ]);
    expect(REQUEST_TYPE_OPTIONS.map((option) => option.value)).toEqual([
      REQUEST_TYPE.ADVANCE,
      REQUEST_TYPE.SUPPLIER_PAYMENT,
      REQUEST_TYPE.REIMBURSEMENT,
    ]);
  });

  it("extrae mensajes de ApiRequestError", () => {
    const error = new ApiRequestError(400, {
      statusCode: 400,
      message: ["Campo requerido", "Monto inválido"],
      error: "Bad Request",
      timestamp: "2026-05-07T00:00:00.000Z",
      path: "/requests",
    });

    expect(getApiErrorMessages(error)).toEqual([
      "Campo requerido",
      "Monto inválido",
    ]);
  });

  it.each([
    ["SUPPLIER_IDENTITY_REQUIRED", "data", "proveedor"],
    ["SUPPLIER_IDENTITY_INVALID", "data", "proveedor"],
    ["SUPPLIER_IDENTITY_CONFLICT", "data", "proveedor"],
    ["SUPPLIER_PRIMARY_DOCUMENT_REQUIRED", "documents", "principal"],
    ["SUPPLIER_DOCUMENT_INELIGIBLE", "documents", "servidor"],
    ["UIT_NOT_CONFIGURED", "review", "validación anterior"],
    ["CONTRACT_REQUIRED_BY_UIT", "review", "validación anterior"],
    ["POA_CURRENCY_MISMATCH", "data", "moneda"],
    ["LEGACY_CURRENCY_RESOLUTION_REQUIRED", "data", "autorizada"],
    ["SETTLEMENT_BALANCE_MISMATCH", "documents", "rendición"],
    ["REIMBURSEMENT_RECEIPT_REQUIRED", "documents", "comprobante"],
  ])(
    "traduce y dirige el código real %s sin depender del texto",
    (code, step, text) => {
      const error = new ApiRequestError(400, {
        statusCode: 400,
        code,
        message: "A supplier document is required.",
        error: "Bad Request",
        timestamp: "2026-09-11T00:00:00.000Z",
        path: "/requests/r/submit",
      });
      expect(getApiErrorMessages(error)[0]).toContain(text);
      expect(getRequestErrorStep(error)).toBe(step);
      expect(getMissingDocumentMessagesFromError(error)).toEqual(
        step === "documents" ? getApiErrorMessages(error) : [],
      );
      expect(error.body.code).toBe(code);
    },
  );

  it("explains in Spanish that an existing request cannot change currency", () => {
    const error = new ApiRequestError(400, {
      statusCode: 400,
      code: "MONTHLY_FX_CURRENCY_IMMUTABLE",
      message: "A monthly USD request cannot change currency.",
      error: "Bad Request",
      timestamp: "2026-11-13T00:00:00.000Z",
      path: "/requests/r",
    });
    const message = getApiErrorMessage(error);
    expect(message).toContain("no se puede cambiar");
    expect(message).not.toContain("cannot change currency");
    expect(getRequestErrorStep(error)).toBe("data");
  });

  it("recognizes the missing monthly FX reference only from its API code", () => {
    const error = new ApiRequestError(400, {
      statusCode: 400,
      code: "MONTHLY_FX_REFERENCE_REQUIRED",
      message: "Manager must configure the monthly FX reference for 2026-11 before PAID.",
      error: "Bad Request",
      timestamp: "2026-11-13T00:00:00.000Z",
      path: "/requests/r/payments",
    });
    expect(isMonthlyFxReferenceRequiredError(error)).toBe(true);
    expect(isMonthlyFxReferenceRequiredError(new Error("MONTHLY_FX_REFERENCE_REQUIRED"))).toBe(false);
  });

  it.each([
    ["Correo de sustento.pdf", "Correo de sustento"],
    ["RENDICIÓN_Informe final.v2.pdf", "RENDICIÓN_Informe final.v2"],
    ['Informe "final" <v2>/anexo.pdf', "Informe final v2 anexo"],
    ["  espacios   dobles  .png", "espacios dobles"],
    ["sin-extension", "sin-extension"],
    ["informe..pdf", "informe"],
    ["ab.pdf", "Documento ab"],
    ["CON.pdf", "Documento CON"],
    ["<>.pdf", "Documento extra"],
    [".pdf", "Documento extra"],
  ])("derives a valid OTHER title from the file name %j", (fileName, expected) => {
    const title = getOtherDocumentTitleFromFileName(fileName);
    expect(title).toBe(expected);
    expect(validateOtherDocumentDisplayName(title)).toBeNull();
  });

  it("trims a long file name to the OTHER title limit and keeps it valid", () => {
    const title = getOtherDocumentTitleFromFileName(`${"Á".repeat(80)} ${"b".repeat(80)}.pdf`);
    expect(Array.from(title)).toHaveLength(120);
    expect(validateOtherDocumentDisplayName(title)).toBeNull();
  });

  it("mantiene el fallback documental y no inventa pasos para errores desconocidos", () => {
    expect(getRequestErrorStep(new Error("Falta adjuntar Excel PxQ."))).toBe(
      "documents",
    );
    expect(getRequestErrorStep(new Error("Conflicto desconocido"))).toBeNull();
    expect(getApiErrorMessages(new Error("Conflicto desconocido"))).toEqual([
      "Conflicto desconocido",
    ]);
  });

  it("conserva moneda nullable al leer sin etiquetar el principal como soles", () => {
    const request = makeRequest({ currency: null });
    expect(
      formatRequestCurrency(request.requested_amount, request.currency),
    ).toContain("Moneda pendiente de resolución");
    expect(deriveRexanApprovalPreview(100, 90, request.currency)).toBeNull();
  });

  it("traduce duplicados, permisos y conflictos de pago sin exponer códigos internos", () => {
    expect(
      getApiErrorMessages(
        new ApiRequestError(409, {
          statusCode: 409,
          code: "PAYMENT_ALREADY_EXISTS",
          message: "PAYMENT_ALREADY_EXISTS",
          error: "Conflict",
          timestamp: "2026-08-21T00:00:00.000Z",
          path: "/requests/request-1/payments",
        }),
      ),
    ).toEqual([
      "Esta solicitud ya tiene un pago registrado. Actualiza la cola para ver su estado.",
    ]);
    expect(
      getApiErrorMessages(
        new ApiRequestError(403, {
          statusCode: 403,
          message: "FORBIDDEN",
          error: "Forbidden",
          timestamp: "2026-08-21T00:00:00.000Z",
          path: "/requests/request-1/payments",
        }),
      ),
    ).toEqual([
      "No tienes permiso para realizar esta acción o tu asignación ya no está vigente.",
    ]);
  });

  it("usa lenguaje genérico para asignación GIOF y conserva errores específicos de pago", () => {
    const makeApiError = (code: string, message = "Backend message") =>
      new ApiRequestError(409, {
        statusCode: 409,
        code,
        message,
        error: "Conflict",
        timestamp: "2026-09-16T00:00:00.000Z",
        path: "/requests/request-1/rendition-report/rows",
      });

    expect(getApiErrorMessage(makeApiError("GIOF_NOT_ASSIGNED_OWNER"))).toBe(
      "Este trabajo no está asignado a tu usuario o cambió de responsable. Actualiza la bandeja.",
    );
    expect(getApiErrorMessage(makeApiError("UNKNOWN_CONFLICT"))).toBe(
      [API_ERROR_GENERIC_MESSAGE, "Código: UNKNOWN_CONFLICT"].join("\n"),
    );
    expect(getApiErrorMessage(makeApiError("PAYMENT_ALREADY_EXISTS"))).toBe(
      "Esta solicitud ya tiene un pago registrado. Actualiza la cola para ver su estado.",
    );
    expect(
      getApiErrorMessage(makeApiError("INSTITUTIONAL_ISSUER_EXCLUDED")),
    ).toContain("RUC institucional");
    expect(getApiErrorMessage(makeApiError("OCR_RETRY_IN_PROGRESS"))).toContain(
      "lectura en curso",
    );
  });

  it.each([
    "GIOF_WORK_ASSIGNMENT_REQUIRED",
    "GIOF_WORK_LEASE_REQUIRED",
    "GIOF_ASSIGNMENT_VERSION_REQUIRED",
    "GIOF_ASSIGNMENT_VERSION_STALE",
    "GIOF_LEASE_TOKEN_REQUIRED",
    "GIOF_LEASE_EXPIRED",
    "GIOF_LEASE_FOREIGN",
    "GIOF_OPERATION_FORBIDDEN",
    "GIOF_LIFECYCLE_CONFLICT",
  ])("mantiene el conflicto GIOF %s preciso y neutral al pool", (code) => {
    const message = getApiErrorMessage(
      new ApiRequestError(409, {
        statusCode: 409,
        code,
        message: "Conflict",
        error: "Conflict",
        timestamp: "2026-09-16T00:00:00.000Z",
        path: "/requests/request-1/rendition-report",
      }),
    );

    expect(message).toMatch(/trabajo|asignación|sesión/);
    expect(message).not.toMatch(/pago/i);
  });

  it.each([
    [
      "PAYMENT_COMPLETION_COMMAND_CONFLICT",
      "La finalización del pago ya fue aceptada con otro comando o contenido.",
    ],
    [
      "PAYMENT_ALREADY_COMPLETED",
      "La finalización del pago ya fue aceptada con otro comando o contenido.",
    ],
    [
      "PAYMENT_COMPLETION_CAS_CONFLICT",
      "La finalización cambió concurrentemente; vuelve a consultar el pago.",
    ],
    [
      "DOCUMENT_FILE_TOO_LARGE",
      "El archivo supera el máximo permitido de 10 MB.",
    ],
  ])(
    "mapea el código de finalización %s sin colapsar el 409",
    (code, expected) => {
      const error = new ApiRequestError(409, {
        statusCode: 409,
        code,
        message: "Backend fallback",
        error: "Conflict",
        timestamp: "2026-09-18T00:00:00.000Z",
        path: "/request-payments/payment-1/details",
      });
      expect(getApiErrorMessage(error)).toBe(expected);
    },
  );

  it.each([
    [
      "RECEIPT_SOURCE_STALE",
      "El comprobante cambió desde que lo abriste. Recarga el comprobante para ver los datos vigentes antes de volver a guardar.",
    ],
    [
      "RECEIPT_SOURCE_REPAIR_REQUIRED",
      "No pudimos revisar este comprobante. Recarga el comprobante y revisa su gasto en el informe antes de corregirlo.",
    ],
    [
      "REXAN_REFUND_RECONCILIATION_REQUIRED",
      "Este cambio no coincide con la devolución que registraste. Corrige primero la devolución en el paso 3 y vuelve a guardar.",
    ],
    [
      "REXAN_REFUND_TRANSITION_STALE",
      "La rendición o su devolución cambió mientras guardabas. Recarga los datos y revisa el cambio antes de reintentar.",
    ],
    [
      "REXAN_REFUND_SOURCE_UNAVAILABLE",
      "No se pudo verificar el anticipo pagado ni la devolución vigente, así que no se guardó el cambio. Recarga la rendición e inténtalo de nuevo.",
    ],
  ])(
    "traduce el conflicto de fuente REXAN %s en lugar de mostrar «Conflict Exception»",
    (code, expected) => {
      const error = new ApiRequestError(409, {
        statusCode: 409,
        code,
        message: "Conflict Exception",
        error: "Conflict",
        timestamp: "2026-11-13T00:00:00.000Z",
        path: "/requests/request-1/receipts/receipt-1/save-and-confirm",
      });
      expect(getApiErrorMessage(error)).toBe(expected);
    },
  );

  it("habilita inicio de rendición solo para anticipos pagados y usuarios autorizados", () => {
    const paidAdvance = makeRequest({
      status: REQUEST_STATUS.PAID,
      requester_id: "user-1",
    });
    const paidReimbursement = makeRequest({
      request_type: REQUEST_TYPE.REIMBURSEMENT,
      status: REQUEST_STATUS.PAID,
    });
    const paidSupplierPayment = makeRequest({
      request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
      status: REQUEST_STATUS.PAID,
    });

    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.SOLICITANTE_EPE,
        paidAdvance,
        "user-1",
      ),
    ).toBe(true);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.GIOF_GESTOR,
        paidAdvance,
        "reviewer-1",
      ),
    ).toBe(true);
    // Admin starts a settlement only on an advance it owns; auditor keeps today's rule.
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.ADMIN_SISTEMA,
        paidAdvance,
        "admin-1",
      ),
    ).toBe(false);
    expect(canStartAdvanceSettlement(ROLE_CODE.ADMIN_SISTEMA, paidAdvance, "user-1")).toBe(true);
    expect(canStartAdvanceSettlement(ROLE_CODE.AUDITOR_DIRECCION, paidAdvance, "auditor-1")).toBe(false);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.SOLICITANTE_EPE,
        paidAdvance,
        "other-user",
      ),
    ).toBe(false);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.SOLICITANTE_EPE,
        makeRequest({ status: REQUEST_STATUS.APPROVED }),
        "user-1",
      ),
    ).toBe(false);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.SOLICITANTE_EPE,
        paidReimbursement,
        "user-1",
      ),
    ).toBe(false);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.GIOF_GESTOR,
        paidReimbursement,
        "reviewer-1",
      ),
    ).toBe(false);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.ADMIN_SISTEMA,
        paidSupplierPayment,
        "admin-1",
      ),
    ).toBe(false);
    expect(
      getAdvanceSettlementCta(
        ROLE_CODE.SOLICITANTE_EPE,
        paidReimbursement,
        "user-1",
      ),
    ).toBeNull();
    expect(
      getAdvanceSettlementCta(
        ROLE_CODE.GIOF_GESTOR,
        paidSupplierPayment,
        "reviewer-1",
      ),
    ).toBeNull();
  });

  it("detecta una rendición activa y evita duplicar el inicio", () => {
    const settlement = {
      id: "settlement-1",
      request_code: "REXAN-1",
      sequential_number: null,
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.DRAFT,
      requested_amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      concept: "Rendición",
      requester_id: "user-1",
      created_at: "2026-05-01T10:00:00.000Z",
    };
    const paidAdvance = makeRequest({
      status: REQUEST_STATUS.PAID,
      advanceSettlements: [settlement],
    });

    expect(getActiveAdvanceSettlement(paidAdvance)).toEqual(settlement);
    expect(
      canStartAdvanceSettlement(
        ROLE_CODE.SOLICITANTE_EPE,
        paidAdvance,
        "user-1",
      ),
    ).toBe(false);
  });

  it("deriva CTA de rendición para iniciar, continuar, reintentar y marcar completada", () => {
    const paidAdvance = makeRequest({
      status: REQUEST_STATUS.PAID,
      requester_id: "user-1",
    });
    const draftSettlement = {
      id: "settlement-draft",
      request_code: "REXAN-1",
      sequential_number: null,
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.DRAFT,
      requested_amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      concept: "Rendición",
      requester_id: "user-1",
      created_at: "2026-05-01T10:00:00.000Z",
    };
    const submittedSettlement = {
      ...draftSettlement,
      id: "settlement-submitted",
      status: REQUEST_STATUS.SUBMITTED,
    };
    const rejectedSettlement = {
      ...draftSettlement,
      id: "settlement-rejected",
      status: REQUEST_STATUS.REJECTED,
    };
    const approvedSettlement = {
      ...draftSettlement,
      id: "settlement-approved",
      status: REQUEST_STATUS.APPROVED,
    };

    expect(
      getAdvanceSettlementCta(ROLE_CODE.SOLICITANTE_EPE, paidAdvance, "user-1"),
    ).toMatchObject({
      state: "can-start",
      label: "Iniciar rendición",
      href: null,
      settlement: null,
    });
    expect(
      getAdvanceSettlementCta(
        ROLE_CODE.SOLICITANTE_EPE,
        makeRequest({
          status: REQUEST_STATUS.PAID,
          advanceSettlements: [draftSettlement],
        }),
        "user-1",
      ),
    ).toMatchObject({
      state: "continue-editable",
      label: "Continuar rendición",
      href: "/requests/settlement-draft/edit?step=documents",
      settlement: draftSettlement,
    });
    expect(
      getAdvanceSettlementCta(
        ROLE_CODE.SOLICITANTE_EPE,
        makeRequest({
          status: REQUEST_STATUS.PAID,
          advanceSettlements: [submittedSettlement],
        }),
        "user-1",
      ),
    ).toMatchObject({
      state: "view-existing",
      label: "Ver rendición",
      href: "/requests/settlement-submitted",
      settlement: submittedSettlement,
    });
    expect(
      getAdvanceSettlementCta(
        ROLE_CODE.SOLICITANTE_EPE,
        makeRequest({
          status: REQUEST_STATUS.PAID,
          advanceSettlements: [rejectedSettlement],
        }),
        "user-1",
      ),
    ).toMatchObject({
      state: "retry-after-rejected",
      label: "Iniciar nueva rendición",
      href: null,
      settlement: rejectedSettlement,
    });
    expect(
      getAdvanceSettlementCta(
        ROLE_CODE.SOLICITANTE_EPE,
        makeRequest({
          status: REQUEST_STATUS.PAID,
          advanceSettlements: [approvedSettlement],
        }),
        "user-1",
      ),
    ).toMatchObject({
      state: "completed",
      label: "Rendición completada",
      href: "/requests/settlement-approved",
      settlement: approvedSettlement,
    });
  });

  it("aclara el siguiente paso de rendición según responsable", () => {
    const paidAdvance = makeRequest({
      status: REQUEST_STATUS.PAID,
      requester_id: "user-1",
    });
    const draftSettlement = {
      id: "settlement-draft",
      request_code: "REXAN-1",
      sequential_number: null,
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.DRAFT,
      requested_amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      concept: "Rendición",
      requester_id: "user-1",
      created_at: "2026-05-01T10:00:00.000Z",
    };

    expect(
      getRenditionNextStepGuidance(
        ROLE_CODE.SOLICITANTE_EPE,
        paidAdvance,
        "user-1",
      ),
    ).toMatchObject({
      title: "Siguiente paso: preparar rendición",
      actionLabel: "Iniciar rendición",
      action: "start",
      href: null,
    });
    expect(
      getRenditionNextStepGuidance(
        ROLE_CODE.GIOF_GESTOR,
        paidAdvance,
        "giof-1",
      ),
    ).toMatchObject({
      title: "Siguiente paso: espera de rendición del solicitante",
      actionLabel: "Ir a Bandeja de Rendiciones",
      action: "navigate",
      href: "/renditions",
    });
    expect(
      getRenditionNextStepGuidance(
        ROLE_CODE.GIOF_GESTOR,
        makeRequest({ status: REQUEST_STATUS.PAID, requester_id: "giof-1" }),
        "giof-1",
      ),
    ).toMatchObject({
      title: "Siguiente paso: preparar rendición",
      actionLabel: "Iniciar rendición",
      action: "start",
      href: null,
    });
    expect(
      getRenditionNextStepGuidance(
        ROLE_CODE.GIOF_GESTOR,
        makeRequest({
          status: REQUEST_STATUS.PAID,
          advanceSettlements: [draftSettlement],
        }),
        "giof-1",
      ),
    ).toMatchObject({
      actionLabel: "Ver rendición vinculada",
      href: "/requests/settlement-draft",
    });
    expect(
      getRenditionNextStepGuidance(
        ROLE_CODE.SOLICITANTE_EPE,
        makeRequest({
          request_type: REQUEST_TYPE.REIMBURSEMENT,
          status: REQUEST_STATUS.PAID,
        }),
        "user-1",
      ),
    ).toBeNull();
  });

  it("etiqueta y deriva estados de bandeja de rendiciones", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-15T00:00:00.000Z"));

    const counts: RenditionInboxCounts = {
      [RENDITION_STATUS.PENDING]: 2,
      [RENDITION_STATUS.OVERDUE]: 1,
      [RENDITION_STATUS.IN_REVIEW]: 1,
      [RENDITION_STATUS.OBSERVED]: 0,
      [RENDITION_STATUS.SETTLED]: 3,
      due_soon: 1,
    };
    const pendingDueSoon = makeRenditionRow({
      scheduled_rendition_at: "2026-05-20",
      days_until_due: 5,
      days_remaining: 5,
    });
    const overdue = makeRenditionRow({
      rendition_status: RENDITION_STATUS.OVERDUE,
      days_overdue: 2,
      days_remaining: -2,
    });
    const paidAdvance = makeRequest({
      status: REQUEST_STATUS.PAID,
      scheduled_rendition_at: "2026-05-20",
    });
    const overdueAdvance = makeRequest({
      status: REQUEST_STATUS.PAID,
      scheduled_rendition_at: "2026-05-14",
    });
    const observedSettlement = {
      id: "settlement-observed",
      request_code: "REXAN-1",
      sequential_number: null,
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.OBSERVED,
      requested_amount: 100,
      currency: REQUEST_CURRENCY.PEN,
      concept: "Rendición",
      requester_id: "user-1",
      created_at: "2026-05-01T10:00:00.000Z",
    };
    const rejectedSettlement = {
      ...observedSettlement,
      id: "settlement-rejected",
      status: REQUEST_STATUS.REJECTED,
    };

    try {
      expect(parseRenditionStatusFilter("OVERDUE")).toBe(
        RENDITION_STATUS.OVERDUE,
      );
      expect(parseRenditionSortField("paid_at")).toBe(
        RENDITION_SORT_FIELD.PAID_AT,
      );
      expect(parseRenditionSortField(null)).toBe(
        RENDITION_SORT_FIELD.LAST_ACTIVITY,
      );
      expect(parseRenditionSortDirection("desc")).toBe(
        RENDITION_SORT_DIRECTION.DESC,
      );
      expect(parseRenditionSortDirection(null)).toBe(
        RENDITION_SORT_DIRECTION.DESC,
      );
      expect(getRenditionStatusLabel(RENDITION_STATUS.IN_REVIEW)).toBe(
        "En revisión",
      );
      expect(getRenditionDueLabel(overdue)).toBe("Vencida hace 2 días");
      expect(
        getRenditionSummaryCount(
          { key: "due-soon", label: "Próximas a vencer", description: "" },
          counts,
          [pendingDueSoon, overdue],
        ),
      ).toBe(1);
      expect(getRenditionDueLabel(pendingDueSoon)).toBe("5 días para vencer");
      expect(getPaymentRequestRenditionStatus(paidAdvance)).toBe(
        RENDITION_STATUS.PENDING,
      );
      expect(
        getPaymentRequestRenditionStatus(
          makeRequest({
            status: REQUEST_STATUS.PAID,
            advanceSettlements: [observedSettlement],
          }),
        ),
      ).toBe(RENDITION_STATUS.OBSERVED);
      expect(
        getPaymentRequestRenditionStatus(
          makeRequest({
            status: REQUEST_STATUS.PAID,
            scheduled_rendition_at: "2026-05-20",
            advanceSettlements: [rejectedSettlement],
          }),
        ),
      ).toBe(RENDITION_STATUS.PENDING);
      expect(
        getPaymentRequestRenditionStatus({
          ...overdueAdvance,
          advanceSettlements: [rejectedSettlement],
        }),
      ).toBe(RENDITION_STATUS.OVERDUE);
    } finally {
      vi.useRealTimers();
    }
  });

  it("formats request dates and due labels in Lima business time", () => {
    expect(formatRequestDate("2026-06-01T04:59:59.000Z")).toContain("31 may");
    expect(formatRequestDateTime("2026-06-01T05:00:00.000Z")).toContain(
      "1 jun",
    );

    const pendingDueToday = makeRenditionRow({
      scheduled_rendition_at: "2026-05-31",
      days_until_due: 0,
      days_remaining: 0,
    });
    expect(getRenditionDueLabel(pendingDueToday)).toBe("Vence hoy");
  });

  it("formatea los seis estados canónicos sin convertir una fecha concreta en ausencia de plazo", () => {
    const cases = [
      [RENDITION_DEADLINE_STATE.NONE, null, null, "Sin fecha límite"],
      [RENDITION_DEADLINE_STATE.DUE_TODAY, "2026-05-15", 0, "Vence hoy"],
      [RENDITION_DEADLINE_STATE.OPEN, "2026-05-20", 5, "5 días para vencer"],
      [
        RENDITION_DEADLINE_STATE.OVERDUE,
        "2026-05-13",
        -2,
        "Vencida hace 2 días",
      ],
      [RENDITION_DEADLINE_STATE.PRESENTED, "2026-05-10", null, "Presentada"],
      [RENDITION_DEADLINE_STATE.COMPLETED, "2026-05-10", null, "Rendida"],
    ] as const;

    for (const [deadlineState, deadlineDate, days, expected] of cases) {
      expect(
        getRenditionDueLabel(
          makeRenditionRow({
            deadline_date: deadlineDate,
            deadline_state: deadlineState,
            calendar_days_to_deadline: days,
          }),
        ),
      ).toBe(expected);
    }

    expect(
      getRenditionDueLabel(
        makeRenditionRow({
          deadline_date: "2026-05-20",
          deadline_state: RENDITION_DEADLINE_STATE.OPEN,
          calendar_days_to_deadline: 5,
          days_remaining: -99,
        }),
      ),
    ).toBe("5 días para vencer");
  });

  it("muestra los días de atraso sin llamar «Vencida» a una rendición observada fuera de plazo", () => {
    const observedOverdue = (days: number) =>
      makeRenditionRow({
        rendition_status: RENDITION_STATUS.OBSERVED,
        settlement_status: REQUEST_STATUS.OBSERVED,
        deadline_date: "2026-05-13",
        deadline_state: RENDITION_DEADLINE_STATE.OVERDUE,
        calendar_days_to_deadline: days,
      });

    expect(getRenditionDueLabel(observedOverdue(-2))).toBe("2 días de atraso");
    expect(getRenditionDueLabel(observedOverdue(-1))).toBe("1 día de atraso");
    expect(
      getRenditionDueLabel(
        makeRenditionRow({
          rendition_status: RENDITION_STATUS.OVERDUE,
          deadline_date: "2026-05-13",
          deadline_state: RENDITION_DEADLINE_STATE.OVERDUE,
          calendar_days_to_deadline: -2,
        }),
      ),
    ).toBe("Vencida hace 2 días");
    expect(
      getRenditionDueLabel(
        makeRenditionRow({
          rendition_status: RENDITION_STATUS.OBSERVED,
          settlement_status: REQUEST_STATUS.OBSERVED,
          deadline_date: "2026-05-20",
          deadline_state: RENDITION_DEADLINE_STATE.OPEN,
          calendar_days_to_deadline: 5,
        }),
      ),
    ).toBe("5 días para vencer");
  });

  it("mantiene fallback temporal para payloads antiguos y todos los lifecycle existentes", () => {
    const lifecycleCases = [
      [REQUEST_STATUS.DRAFT, 5, "5 días para vencer"],
      [REQUEST_STATUS.SUBMITTED, null, "Presentada"],
      [REQUEST_STATUS.IN_VALIDATION, null, "Presentada"],
      [REQUEST_STATUS.OBSERVED, 0, "Vence hoy"],
      [REQUEST_STATUS.REJECTED, -2, "Vencida hace 2 días"],
      [REQUEST_STATUS.VOIDED, 5, "5 días para vencer"],
      [REQUEST_STATUS.APPROVED, null, "Rendida"],
      [REQUEST_STATUS.PAID, null, "Rendida"],
      [REQUEST_STATUS.CLOSED, null, "Rendida"],
    ] as const;

    for (const [settlementStatus, daysRemaining, expected] of lifecycleCases) {
      const oldPayload = makeRenditionRow({
        settlement_status: settlementStatus,
        days_remaining: daysRemaining,
        days_until_due: null,
        days_overdue: null,
      });
      expect(getRenditionDueLabel(oldPayload)).toBe(expected);
      expect(getRenditionDueLabel(oldPayload)).not.toBe("Sin fecha límite");
    }

    expect(
      getRenditionDueLabel(
        makeRenditionRow({
          scheduled_rendition_at: "2026-05-20",
          days_remaining: null,
          days_until_due: null,
          days_overdue: null,
        }),
      ),
    ).not.toBe("Sin fecha límite");
  });

  it("aplica al card due-soon solo OPEN entre 1 y 15 y separa DUE_TODAY", () => {
    const row = (
      deadlineState: (typeof RENDITION_DEADLINE_STATE)[keyof typeof RENDITION_DEADLINE_STATE],
      days: number | null,
    ) =>
      makeRenditionRow({
        deadline_date: "2026-05-20",
        deadline_state: deadlineState,
        calendar_days_to_deadline: days,
      });

    expect(isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.DUE_TODAY, 0))).toBe(
      false,
    );
    expect(isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.OPEN, 1))).toBe(
      true,
    );
    expect(isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.OPEN, 15))).toBe(
      true,
    );
    expect(isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.OPEN, 16))).toBe(
      false,
    );
    expect(isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.OVERDUE, -1))).toBe(
      false,
    );
    expect(
      isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.PRESENTED, null)),
    ).toBe(false);
    expect(
      isRenditionDueSoon(row(RENDITION_DEADLINE_STATE.COMPLETED, null)),
    ).toBe(false);
  });

  it("aplica mensaje de bloqueo de nuevo anticipo sin bloquear corrección REXAN", () => {
    const backendError = new ApiRequestError(400, {
      statusCode: 400,
      message:
        "Tienes 2 anticipos pagados pendientes de rendición antes de crear un nuevo anticipo.",
      error: "Bad Request",
      timestamp: "2026-05-15T00:00:00.000Z",
      path: "/requests",
    });

    expect(
      getNewAdvancePendingSettlementBlockMessage(
        REQUEST_TYPE.ADVANCE,
        backendError,
      ),
    ).toBe(
      "Tienes 2 anticipos pagados pendientes de rendición antes de crear un nuevo anticipo.",
    );
    expect(
      getNewAdvancePendingSettlementBlockMessage(REQUEST_TYPE.ADVANCE, null),
    ).toContain("dos o más anticipos pagados pendientes de rendición");
    expect(
      getNewAdvancePendingSettlementBlockMessage(
        REQUEST_TYPE.ADVANCE_SETTLEMENT,
        backendError,
      ),
    ).toBeNull();
  });

  it("valida archivos adjuntos permitidos para solicitudes", () => {
    const validPdf = new File(["contenido"], "sustento.pdf", {
      type: "application/pdf",
    });
    const validJpeg = new File(["contenido"], "foto.jpg", {
      type: "image/jpeg",
    });
    const validPng = new File(["contenido"], "captura.png", {
      type: "image/png",
    });
    const emptyPdf = new File([], "vacio.pdf", { type: "application/pdf" });
    const textFile = new File(["texto"], "nota.txt", { type: "text/plain" });
    const excelFile = new File(["contenido"], "pxq.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const excelFileWithoutMime = new File(["contenido"], "pxq.xls", {
      type: "",
    });
    const oversizedFile = new File(
      [new Uint8Array(10 * 1024 * 1024 + 1)],
      "grande.pdf",
      { type: "application/pdf" },
    );

    expect(validateRequestDocumentFile(validPdf)).toBeNull();
    expect(validateRequestDocumentFile(validJpeg)).toBeNull();
    expect(validateRequestDocumentFile(validPng)).toBeNull();
    expect(
      validateRequestDocumentFile(excelFile, REQUEST_DOCUMENT_CATEGORY.PXQ),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(
        excelFileWithoutMime,
        REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
      ),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(validPdf, REQUEST_DOCUMENT_CATEGORY.PXQ),
    ).toContain("Formato no permitido");
    expect(
      validateRequestDocumentFile(excelFile, REQUEST_DOCUMENT_CATEGORY.RECEIPT),
    ).toContain("Formato no permitido");
    expect(validateRequestDocumentFile(emptyPdf)).toContain("vacío");
    expect(validateRequestDocumentFile(textFile)).toContain(
      "Formato no permitido",
    );
    expect(validateRequestDocumentFile(oversizedFile)).toContain("10 MB");
    expect(validateRequestDocumentFile(null)).toContain(
      "Selecciona un archivo",
    );
  });

  it("aplica extensión y MIME por categoría documental de proveedor", () => {
    const pdf = new File(["pdf"], "documento.pdf", { type: "application/pdf" });
    const jpg = new File(["jpg"], "documento.jpg", { type: "image/jpeg" });
    const xlsx = new File(["xlsx"], "documento.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const docx = new File(["docx"], "documento.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const zip = new File(["zip"], "documento.zip", { type: "application/zip" });
    const disguisedContract = new File(["jpg"], "contrato.pdf", {
      type: "image/jpeg",
    });

    expect(
      validateRequestDocumentFile(jpg, REQUEST_DOCUMENT_CATEGORY.QUOTATION),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(pdf, REQUEST_DOCUMENT_CATEGORY.CONTRACT),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(xlsx, REQUEST_DOCUMENT_CATEGORY.EVIDENCE),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(docx, REQUEST_DOCUMENT_CATEGORY.EVIDENCE),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(zip, REQUEST_DOCUMENT_CATEGORY.OTHER),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(jpg, REQUEST_DOCUMENT_CATEGORY.INVOICE),
    ).toBeNull();
    expect(
      validateRequestDocumentFile(
        disguisedContract,
        REQUEST_DOCUMENT_CATEGORY.CONTRACT,
      ),
    ).toContain("Formato no permitido");
    expect(
      validateRequestDocumentFile(xlsx, REQUEST_DOCUMENT_CATEGORY.QUOTATION),
    ).toContain("Formato no permitido");
  });

  it("define estados activos de revisión y valida constancias de pago PDF o imagen", () => {
    const validPdf = new File(["contenido"], "telecredito.pdf", {
      type: "application/pdf",
    });
    const validPdfWithoutMime = new File(["contenido"], "telecredito.pdf", {
      type: "",
    });
    const validJpeg = new File(["contenido"], "telecredito.jpg", {
      type: "image/jpeg",
    });
    const validJpegWithoutMime = new File(["contenido"], "telecredito.jpeg", {
      type: "",
    });
    const validPng = new File(["contenido"], "telecredito.png", {
      type: "image/png",
    });
    const textFile = new File(["texto"], "telecredito.txt", {
      type: "text/plain",
    });
    const oversizedFile = new File(
      [new Uint8Array(10 * 1024 * 1024 + 1)],
      "grande.pdf",
      { type: "application/pdf" },
    );

    expect(ACTIVE_REVIEW_STATUSES).toEqual([
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.IN_VALIDATION,
      REQUEST_STATUS.OBSERVED,
    ]);
    expect(ACTIVE_REVIEW_STATUSES).not.toContain(REQUEST_STATUS.DRAFT);
    expect(ACTIVE_REVIEW_STATUSES).not.toContain(REQUEST_STATUS.APPROVED);
    expect(ACTIVE_REVIEW_STATUSES).not.toContain(REQUEST_STATUS.PAID);
    expect(PAYMENT_PROOF_ACCEPT).toContain("application/pdf");
    expect(PAYMENT_PROOF_ACCEPT).toContain("image/jpeg");
    expect(PAYMENT_PROOF_ACCEPT).toContain("image/png");
    expect(PAYMENT_PROOF_ACCEPT).toContain(".jpg");
    expect(PAYMENT_PROOF_ACCEPT).toContain(".jpeg");
    expect(PAYMENT_PROOF_ACCEPT).toContain(".png");
    expect(PAYMENT_PROOF_ACCEPTED_FORMATS_LABEL).toBe("PDF, JPG o PNG");
    expect(validatePaymentProofFile(validPdf)).toBeNull();
    expect(validatePaymentProofFile(validPdfWithoutMime)).toBeNull();
    expect(validatePaymentProofFile(validJpeg)).toBeNull();
    expect(validatePaymentProofFile(validJpegWithoutMime)).toBeNull();
    expect(validatePaymentProofFile(validPng)).toBeNull();
    expect(validatePaymentProofFile(textFile)).toContain("PDF, JPG o PNG");
    expect(validatePaymentProofFile(oversizedFile)).toContain("10 MB");
    expect(validatePaymentProofFile(null)).toContain("constancia");
  });

  it("formatea metadatos de documentos adjuntos", () => {
    expect(formatRequestDocumentSize(512)).toBe("512 B");
    expect(formatRequestDocumentSize(2048)).toBe("2.0 KB");
    expect(formatRequestDocumentSize(2 * 1024 * 1024)).toBe("2.0 MB");
    expect(
      getRequestDocumentCategoryLabel(REQUEST_DOCUMENT_CATEGORY.RECEIPT),
    ).toBe("Comprobante");
    expect(
      getRequestDocumentCategoryLabel(
        REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
      ),
    ).toBe("Sustento de solicitud");
    expect(
      getRequestDocumentCategoryLabel(REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF),
    ).toBe("Constancia de devolución");
    expect(getRequestDocumentCategoryLabel("RAW_UNKNOWN")).toBe(
      "Categoría no reconocida",
    );
    expect(
      getRequestDocumentUploadStatusLabel(
        REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT,
      ),
    ).toBe("Guardado");
    expect(getRequestDocumentUploadStatusLabel("RAW_UNKNOWN")).toBe(
      "Estado no reconocido",
    );
    expect(
      getRequestDocumentStorageProviderLabel(
        REQUEST_DOCUMENT_STORAGE_PROVIDER.DRIVE,
      ),
    ).toBe("Google Drive");
    expect(getRequestDocumentStorageProviderLabel("RAW_UNKNOWN")).toBe(
      "Proveedor no reconocido",
    );
    expect(getRequestDocumentMimeLabel("image/png")).toBe("PNG");
    expect(getRequestDocumentMimeLabel("application/vnd.ms-excel")).toBe("XLS");
    expect(
      getRequestDocumentAcceptedFormatsLabel(REQUEST_DOCUMENT_CATEGORY.PXQ),
    ).toBe("XLS o XLSX");
    expect(
      getRequestDocumentAcceptedFormatsLabel(REQUEST_DOCUMENT_CATEGORY.RECEIPT),
    ).toBe("PDF, JPG o PNG");
    expect(
      getRequestDocumentAccept(REQUEST_DOCUMENT_CATEGORY.PXQ),
    ).not.toContain("application/pdf");
    expect(
      getRequestDocumentAccept(REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT),
    ).toContain(".xlsx");
    expect(
      getRequestDocumentAccept(REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF),
    ).toContain("application/pdf");
  });

  it.each([
    ["PlanificaciÃ³n aÃ±o.xlsx", "Planificación año.xlsx"],
    ["Precio Â£.pdf", "Precio £.pdf"],
    ["Cotización del año.pdf", "Cotización del año.pdf"],
    ["reporte-final_2026.pdf", "reporte-final_2026.pdf"],
    ["契約書_日本語.pdf", "契約書_日本語.pdf"],
    ["Símbolo Ã aislado.pdf", "Símbolo Ã aislado.pdf"],
    ["João e Ângela.pdf", "João e Ângela.pdf"],
  ])(
    "normaliza el nombre documental %s solo cuando hay mojibake probable",
    (originalFilename, expectedFilename) => {
      expect(
        getRequestDocumentDisplayName(
          makeDocument({ original_filename: originalFilename }),
        ),
      ).toBe(expectedFilename);
    },
  );

  it("usa la clasificación retryable explícita del backend para fallos de Drive", () => {
    const permanentDriveFailure = new ApiRequestError(400, {
      statusCode: 400,
      code: "DRIVE_STORAGE_FAILED",
      message: "No se pudo guardar el documento",
      error: "Bad Request",
      timestamp: "2026-07-31T10:00:00.000Z",
      path: "/requests/request-1/documents",
      retryable: false,
    });
    const transientDriveFailure = new ApiRequestError(503, {
      statusCode: 503,
      code: "DRIVE_STORAGE_FAILED",
      message: "No se pudo guardar el documento",
      error: "Service Unavailable",
      timestamp: "2026-07-31T10:00:00.000Z",
      path: "/requests/request-1/documents",
      retryable: true,
      retry_after_ms: 1_500,
    });

    expect(isRetryableRequestDocumentUploadError(permanentDriveFailure)).toBe(
      false,
    );
    expect(isRetryableRequestDocumentUploadError(transientDriveFailure)).toBe(
      true,
    );
  });

  it("deriva resultado REXAN y valida constancia solo para devolución", () => {
    const returnProof = makeDocument({
      id: "return-proof-1",
      document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
    });
    const receipt = makeDocument({
      id: "receipt-1",
      document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    });

    expect(deriveRexanPreviewOutcome(100, 100)).toBe(REXAN_OUTCOME.EXACT);
    expect(deriveRexanPreviewOutcome("100.004", 100.004)).toBe(
      REXAN_OUTCOME.EXACT,
    );
    expect(deriveRexanPreviewOutcome(100, 80)).toBe(REXAN_OUTCOME.DEVOLUCION);
    expect(deriveRexanPreviewOutcome(100, 125.55)).toBe(REXAN_OUTCOME.EXCESS);
    expect(
      deriveRexanApprovalPreview(100, 100, REQUEST_CURRENCY.PEN),
    ).toMatchObject({
      outcome: REXAN_OUTCOME.EXACT,
      balanceAmount: 0,
      message: "Rendición exacta: no queda saldo pendiente.",
    });
    expect(
      deriveRexanApprovalPreview(100, 80, REQUEST_CURRENCY.PEN),
    ).toMatchObject({
      outcome: REXAN_OUTCOME.DEVOLUCION,
      balanceAmount: 20,
    });
    expect(
      deriveRexanApprovalPreview(100, 80, REQUEST_CURRENCY.PEN)?.message,
    ).toMatch(/Devolución: se debe registrar constancia por S\/\s*20\.00\./);
    expect(
      deriveRexanApprovalPreview(100, 125.555, REQUEST_CURRENCY.PEN),
    ).toMatchObject({
      outcome: REXAN_OUTCOME.EXCESS,
      balanceAmount: 25.56,
    });
    expect(
      deriveRexanApprovalPreview(100, 125.555, REQUEST_CURRENCY.PEN)?.message,
    ).toMatch(
      /Saldo adicional por pagar: S\/\s*25\.56 pasará a Cola de Pagos\./,
    );
    expect(getRexanOutcomeLabel(REXAN_OUTCOME.EXCESS)).toBe("Saldo a pagar");
    expect(getReturnProofDocuments([receipt, returnProof])).toEqual([
      returnProof,
    ]);
    expect(
      validateRexanReturnProofSelection(REXAN_OUTCOME.EXACT, undefined, []),
    ).toBeNull();
    expect(
      validateRexanReturnProofSelection(REXAN_OUTCOME.DEVOLUCION, undefined, [
        returnProof,
      ]),
    ).toContain("Selecciona una constancia");
    expect(
      validateRexanReturnProofSelection(REXAN_OUTCOME.DEVOLUCION, receipt.id, [
        receipt,
        returnProof,
      ]),
    ).toContain("constancia de devolución");
    expect(
      validateRexanReturnProofSelection(
        REXAN_OUTCOME.DEVOLUCION,
        returnProof.id,
        [receipt, returnProof],
      ),
    ).toBeNull();
  });

  it("construye el stepper de edición por query param", () => {
    expect(getRequestEditStep("documents")).toBe(REQUEST_EDIT_STEP.DOCUMENTS);
    expect(getRequestEditStep("review")).toBe(REQUEST_EDIT_STEP.REVIEW);
    expect(getRequestEditStep("unknown")).toBe(REQUEST_EDIT_STEP.DATA);

    const steps = getRequestEditStepperItems(REQUEST_EDIT_STEP.REVIEW);
    expect(steps.map((step) => step.label)).toEqual([
      "Datos",
      "Documentos",
      "Revisión/Envío",
    ]);
    expect(steps.map((step) => step.state)).toEqual([
      "completed",
      "completed",
      "current",
    ]);
  });

  it("no marca Datos como completado si faltan datos requeridos para envío", () => {
    const steps = getRequestEditStepperItems(REQUEST_EDIT_STEP.DOCUMENTS, {
      isDataComplete: false,
    });

    expect(steps.map((step) => step.state)).toEqual([
      "pending",
      "current",
      "pending",
    ]);
  });

  it("valida datos obligatorios de beneficiario y banco antes de revisión/envío", () => {
    const messages = validateRequestDataForSubmit(
      makeRequest({
        budget_planning_line_id: "line-1",
        beneficiary_name: "Ana Solicitante",
        beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
        beneficiary_document_number: "12345678",
        account_type: ACCOUNT_TYPE.SAVINGS,
        bank_account: "1234567890",
        bank_code: null,
        bank_cci: "stale-invalid-cci",
      }),
    );

    expect(messages).toEqual(["Selecciona el banco del beneficiario."]);
  });

  it("valida todos los datos base requeridos por backend antes de revisión/envío", () => {
    const messages = validateRequestDataForSubmit(
      makeRequest({
        budget_planning_line_id: null,
        requested_amount: 0,
        concept: "   ",
        beneficiary_name: " ",
        beneficiary_document_type: null,
        beneficiary_document_number: null,
        bank_code: null,
        account_type: null,
        bank_account: null,
        bank_cci: "123",
      }),
    );

    expect(messages).toEqual([
      "Selecciona una línea POA.",
      "Ingresa un monto mayor a cero.",
      "Describe el concepto o justificación.",
      "Ingresa el nombre del beneficiario.",
      "Selecciona el tipo de documento del beneficiario.",
      "Ingresa el número de documento del beneficiario.",
      "Selecciona el banco del beneficiario.",
      "Selecciona el tipo de cuenta bancaria.",
      "Ingresa una cuenta bancaria de 6 a 30 dígitos.",
    ]);
  });

  it("impide entrar a revisión cuando faltan datos obligatorios", () => {
    const checklist = getRequiredDocumentChecklist(REQUEST_TYPE.ADVANCE, [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "pxq.xlsx",
        safe_filename: "pxq.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ]);

    const result = getRequestReviewNavigationIssues(
      makeRequest({
        budget_planning_line_id: null,
        beneficiary_name: " ",
        beneficiary_document_type: null,
        beneficiary_document_number: null,
        bank_code: null,
        account_type: null,
        bank_account: null,
      }),
      checklist,
    );

    expect(result.canEnterReview).toBe(false);
    expect(result.documentMessages).toEqual([]);
    expect(result.dataIssues.map((issue) => issue.message)).toEqual(
      expect.arrayContaining([
        "Selecciona una línea POA.",
        "Ingresa el nombre del beneficiario.",
        "Selecciona el banco del beneficiario.",
      ]),
    );
  });

  it("impide entrar a revisión cuando falta el comprobante de reembolso", () => {
    const checklist = getRequiredDocumentChecklist(
      REQUEST_TYPE.REIMBURSEMENT,
      [],
    );
    const result = getRequestReviewNavigationIssues(
      makeRequest({
        request_type: REQUEST_TYPE.REIMBURSEMENT,
        budget_planning_line_id: "line-1",
        requested_amount: 100,
        concept: "Solicitud completa",
        beneficiary_name: "Ana Solicitante",
        beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
        beneficiary_document_number: "12345678",
        bank_code: BANK_CODE.BCP,
        account_type: ACCOUNT_TYPE.SAVINGS,
        bank_account: "1234567890",
      }),
      checklist,
    );

    expect(result.canEnterReview).toBe(false);
    expect(result.dataIssues).toEqual([]);
    expect(result.documentMessages).toEqual([
      "Falta adjuntar un comprobante real activo para continuar con el reembolso.",
    ]);
  });

  it("permite entrar a revisión cuando datos y documentos están completos", () => {
    const checklist = getRequiredDocumentChecklist(
      REQUEST_TYPE.SUPPLIER_PAYMENT,
      [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })],
      makeRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        currency: REQUEST_CURRENCY.USD,
      }),
      [],
      undefined,
      { primary_satisfied: true },
    );
    const result = getRequestReviewNavigationIssues(
      makeRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        supplier_name: "Proveedor A",
        supplier_ruc: "20123456789",
        budget_planning_line_id: "line-1",
        requested_amount: 100,
        concept: "Solicitud completa",
        beneficiary_name: "Ana Solicitante",
        beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
        beneficiary_document_number: "12345678",
        bank_code: BANK_CODE.BCP,
        account_type: ACCOUNT_TYPE.SAVINGS,
        bank_account: "1234567890",
      }),
      checklist,
    );

    expect(result).toEqual({
      canEnterReview: true,
      dataIssues: [],
      documentMessages: [],
    });
  });

  it("valida CCI cuando el banco lo requiere", () => {
    expect(
      validateRequestDataForSubmit(
        makeRequest({
          budget_planning_line_id: "line-1",
          beneficiary_name: "Ana Solicitante",
          beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
          beneficiary_document_number: "12345678",
          bank_code: BANK_CODE.BBVA,
          account_type: ACCOUNT_TYPE.SAVINGS,
          bank_account: "1234567890",
          bank_cci: "123",
        }),
      ),
    ).toContain("El CCI debe tener exactamente 20 dígitos.");

    expect(
      validateRequestDataForSubmit(
        makeRequest({
          budget_planning_line_id: "line-1",
          beneficiary_name: "Ana Solicitante",
          beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
          beneficiary_document_number: "12345678",
          bank_code: BANK_CODE.BBVA,
          account_type: ACCOUNT_TYPE.SAVINGS,
          bank_account: "1234567890",
          bank_cci: null,
        }),
      ),
    ).toContain("Ingresa el CCI de 20 dígitos.");
  });

  it("expone validaciones con campo y paso para mostrarlas cerca del formulario", () => {
    const issues = validateRequestDataForSubmitIssues(
      makeRequest({
        budget_planning_line_id: null,
        bank_code: null,
        bank_account: null,
      }),
    );

    expect(issues).toEqual(
      expect.arrayContaining([
        {
          field: REQUEST_SUBMIT_FIELD.BUDGET_PLANNING_LINE_ID,
          step: "data",
          message: "Selecciona una línea POA.",
        },
        {
          field: REQUEST_SUBMIT_FIELD.BANK_CODE,
          step: "data",
          message: "Selecciona el banco del beneficiario.",
        },
        {
          field: REQUEST_SUBMIT_FIELD.BANK_ACCOUNT,
          step: "data",
          message: "Ingresa una cuenta bancaria de 6 a 30 dígitos.",
        },
      ]),
    );
  });

  it("acepta los datos requeridos por backend para todos los tipos de solicitud", () => {
    for (const requestType of Object.values(REQUEST_TYPE)) {
      expect(
        validateRequestDataForSubmit(
          makeRequest({
            request_type: requestType,
            supplier_name: "Proveedor A",
            supplier_ruc: "20123456789",
            budget_planning_line_id: "line-1",
            requested_amount: 100,
            concept: "Solicitud completa",
            beneficiary_name: "Ana Solicitante",
            beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
            beneficiary_document_number: "12345678",
            bank_code: BANK_CODE.BCP,
            account_type: ACCOUNT_TYPE.SAVINGS,
            bank_account: "1234567890",
          }),
        ),
      ).toEqual([]);
    }
  });

  it("requiere CCI para bancos distintos a BCP y no para BCP", () => {
    expect(
      validateRequestDataForSubmit(
        makeRequest({
          budget_planning_line_id: "line-1",
          beneficiary_name: "Ana Solicitante",
          beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
          beneficiary_document_number: "12345678",
          bank_code: BANK_CODE.BCP,
          account_type: ACCOUNT_TYPE.SAVINGS,
          bank_account: "1234567890",
          bank_cci: null,
        }),
      ),
    ).not.toContain("El CCI debe tener exactamente 20 dígitos.");

    expect(
      validateRequestDataForSubmit(
        makeRequest({
          budget_planning_line_id: "line-1",
          beneficiary_name: "Ana Solicitante",
          beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.DNI,
          beneficiary_document_number: "12345678",
          bank_code: BANK_CODE.BBVA,
          account_type: ACCOUNT_TYPE.SAVINGS,
          bank_account: "1234567890",
          bank_cci: null,
        }),
      ),
    ).toContain("Ingresa el CCI de 20 dígitos.");
  });

  it("determina la regla de CCI por código canónico de banco", () => {
    expect(isBcpBank(BANK_CODE.BCP)).toBe(true);
    expect(isBankCciRequired(BANK_CODE.BCP)).toBe(false);
    expect(isBankCciRequired(BANK_CODE.BBVA)).toBe(true);
    expect(isBankCciRequired(BANK_CODE.PICHINCHA)).toBe(true);
    expect(isBankCciRequired(null)).toBe(false);
  });

  it("valida formato de documento de beneficiario requerido por backend", () => {
    expect(
      validateRequestDataForSubmit(
        makeRequest({
          budget_planning_line_id: "line-1",
          beneficiary_name: "Ana Solicitante",
          beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.RUC,
          beneficiary_document_number: "12345678",
          bank_code: BANK_CODE.BCP,
          account_type: ACCOUNT_TYPE.SAVINGS,
          bank_account: "1234567890",
        }),
      ),
    ).toContain("El RUC del beneficiario debe tener 11 dígitos.");

    expect(
      validateRequestDataForSubmit(
        makeRequest({
          budget_planning_line_id: "line-1",
          beneficiary_name: "Ana Solicitante",
          beneficiary_document_type: BENEFICIARY_DOCUMENT_TYPE.CE,
          beneficiary_document_number: "ABC",
          bank_code: BANK_CODE.BCP,
          account_type: ACCOUNT_TYPE.SAVINGS,
          bank_account: "1234567890",
        }),
      ),
    ).toContain(
      "El carné de extranjería del beneficiario debe tener de 6 a 12 letras o números.",
    );
  });

  it("traduce validaciones del backend a mensajes empresariales", () => {
    const error = new ApiRequestError(400, {
      statusCode: 400,
      message: [
        "budget_planning_line_id is required",
        "requested_amount must be greater than 0",
        "concept is required",
        "beneficiary_name is required",
        "beneficiary_document_type is required",
        "beneficiary_document_number is required",
        "beneficiary_document_number must contain exactly 8 digits for DNI",
        "beneficiary_document_number must contain exactly 11 digits for RUC",
        "beneficiary_document_number must contain 6 to 12 alphanumeric characters for CE",
        "bank_code is required",
        "account_type is required",
        "bank_account must contain 6 to 30 digits",
        "bank_cci must contain exactly 20 digits",
      ],
      error: "Bad Request",
      timestamp: "2026-05-01T10:00:00.000Z",
      path: "/requests/req-1/submit",
    });

    expect(getApiErrorMessages(error)).toEqual([
      "Selecciona una línea POA.",
      "Ingresa un monto mayor a cero.",
      "Describe el concepto o justificación.",
      "Ingresa el nombre del beneficiario.",
      "Selecciona el tipo de documento del beneficiario.",
      "Ingresa el número de documento del beneficiario.",
      "El DNI del beneficiario debe tener 8 dígitos.",
      "El RUC del beneficiario debe tener 11 dígitos.",
      "El carné de extranjería del beneficiario debe tener de 6 a 12 letras o números.",
      "Selecciona el banco del beneficiario.",
      "Selecciona el tipo de cuenta bancaria.",
      "Ingresa una cuenta bancaria de 6 a 30 dígitos.",
      "El CCI debe tener exactamente 20 dígitos.",
    ]);
  });

  it("oculta mensajes técnicos de validación no mapeados", () => {
    const error = new ApiRequestError(400, {
      statusCode: 400,
      message: "unknown_backend_field must be a UUID",
      error: "Bad Request",
      timestamp: "2026-05-01T10:00:00.000Z",
      path: "/requests/req-1/submit",
    });

    expect(getApiErrorMessages(error)).toEqual([
      "Revisa los datos ingresados. Hay un campo obligatorio o con formato inválido.",
    ]);
  });

  it("traduce PAYMENT_STATE_UNRESOLVED antes del fallback de campos", () => {
    const error = new ApiRequestError(409, {
      statusCode: 409,
      code: "PAYMENT_STATE_UNRESOLVED",
      message: "A registered payment is required for payment proof uploads.",
      error: "Conflict",
      timestamp: "2026-05-01T10:00:00.000Z",
      path: "/requests/req-1/documents",
    });
    expect(getApiErrorMessages(error)).toEqual([
      "La constancia de pago requiere un pago registrado en esta solicitud. Gestiona la constancia desde el pago correspondiente.",
    ]);
    expect(error.status).toBe(409);
  });

  it.each([
    ["REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", "No puedes guardar este cambio porque dejaría la rendición exacta o con exceso y todavía hay constancias de devolución. Revisa la devolución del paso 3 y sus constancias del paso 2 antes de continuar. El gasto no se ha modificado."],
    ["REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", "Conflict Exception"],
    ["UNKNOWN_CONFLICT", "Conflict Exception"],
  ])("prioriza el código de constancias %s sobre el mensaje %s", (code, message) => {
    const error = new ApiRequestError(409, {
      statusCode: 409, code, message, retryable: false, error: "CONFLICT",
      timestamp: "2026-10-29T00:00:00Z", path: "/requests/req-1/rendition-report/rows/row-1",
    });
    expect(getApiErrorMessages(error)).toEqual([
      code === "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED"
        ? "Revisa la devolución y sus constancias antes de guardar este cambio."
        : API_ERROR_GENERIC_MESSAGE,
      ...(code === "UNKNOWN_CONFLICT" ? ["Código: UNKNOWN_CONFLICT"] : []),
    ]);
    expect(error.status).toBe(409);
    expect(error.body).toMatchObject({ statusCode: 409, code, message, retryable: false });
  });

  it.each([
    "Quedaría en EXACTO: no requiere devolución. Revisa las constancias existentes antes de guardar.",
    "Quedaría en EXCESO: no admite constancias de devolución. Revisa las existentes antes de guardar.",
  ])("conserva el mensaje contextual canónico de constancias %s", message => {
    const error = new ApiRequestError(409, {
      statusCode: 409, code: "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", message, retryable: false,
      error: "CONFLICT", timestamp: "2026-10-29T00:00:00Z", path: "/requests/req-1/rendition-report/rows/row-1",
    });
    expect(getApiErrorMessages(error)).toEqual([message]);
    expect(error.status).toBe(409);
    expect(error.body.retryable).toBe(false);
  });

  it.each(["", "Unknown outcome"])("no inventa resultado de constancias sin mensaje contextual %s", message => {
    const error = new ApiRequestError(409, {
      statusCode: 409, code: "REXAN_REFUND_PROOF_RETIREMENT_REQUIRED", message, retryable: false,
      error: "CONFLICT", timestamp: "2026-10-29T00:00:00Z", path: "/requests/req-1/rendition-report/rows/row-1",
    });
    expect(getApiErrorMessages(error)).toEqual(["Revisa la devolución y sus constancias antes de guardar este cambio."]);
  });

  it.each([
    [409, undefined, "payment must be registered before uploading"],
    [409, "UNKNOWN_BUSINESS_CONFLICT", "A registered payment is required."],
    [400, "UNKNOWN_BUSINESS_RULE", "payment must match the approved amount"],
    [400, undefined, "A registered payment is required."],
  ])("no muestra en inglés ni como error de campo el error de negocio %s/%s", (status, code, message) => {
    const error = new ApiRequestError(status, {
      statusCode: status, code, message, error: "Business error",
      timestamp: "2026-05-01T10:00:00.000Z", path: "/requests/req-1/documents",
    });
    expect(getApiErrorMessages(error)).toEqual([API_ERROR_GENERIC_MESSAGE, ...(code ? [`Código: ${code}`] : [])]);
  });

  it.each([400, 422])("conserva el fallback para validación real HTTP %s", (status) => {
    const error = new ApiRequestError(status, {
      statusCode: status, message: ["unknown_field is required", "concept is required"],
      error: "Bad Request", timestamp: "2026-05-01T10:00:00.000Z", path: "/requests/req-1/submit",
    });
    expect(getApiErrorMessages(error)).toEqual([
      "Revisa los datos ingresados. Hay un campo obligatorio o con formato inválido.",
      "Describe el concepto o justificación.",
    ]);
  });

  it("aplica salida segura para errores técnicos desconocidos fuera de ApiRequestError", () => {
    expect(
      getApiErrorMessages(new Error("raw_backend_field should not be empty")),
    ).toEqual([
      "Revisa los datos ingresados. Hay un campo obligatorio o con formato inválido.",
    ]);
  });

  it.each([
    REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    REQUEST_DOCUMENT_CATEGORY.INVOICE,
    REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT,
    REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
    REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
  ])("satisface el único requisito de reembolso con %s vinculado", (category) => {
    const request = makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT });
    const document = makeDocument({ document_category: category });
    const linkedReceipt = { request_id: request.id, document_id: document.id, receipt_type: "INVOICE" };
    const complete = getRequiredDocumentChecklist(REQUEST_TYPE.REIMBURSEMENT, [document], request, [linkedReceipt]);
    expect(complete.isComplete).toBe(true);
    expect(complete.missingMessages).toEqual([]);
    expect(complete.items.filter((item) => item.required)).toHaveLength(1);
    expect(getRequiredDocumentChecklist(REQUEST_TYPE.REIMBURSEMENT, [document], request, []).isComplete).toBe(false);
  });

  it("evalúa checklist de documentos requeridos por tipo", () => {
    const advanceMissing = getRequiredDocumentChecklist(
      REQUEST_TYPE.ADVANCE,
      [],
    );
    expect(advanceMissing.isComplete).toBe(false);
    expect(advanceMissing.missingMessages).toEqual([
      "Falta adjuntar Excel PxQ.",
    ]);
    expect(advanceMissing.items).toEqual([
      expect.objectContaining({
        category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        required: true,
        satisfied: false,
      }),
    ]);

    const advanceComplete = getRequiredDocumentChecklist(REQUEST_TYPE.ADVANCE, [
      makeDocument({
        document_category: REQUEST_DOCUMENT_CATEGORY.PXQ,
        original_filename: "pxq.xlsx",
        safe_filename: "pxq.xlsx",
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ]);
    expect(advanceComplete.isComplete).toBe(true);

    const reimbursement = getRequiredDocumentChecklist(
      REQUEST_TYPE.REIMBURSEMENT,
      [
        makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.PXQ }),
        makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT }),
      ],
      makeRequest({ request_type: REQUEST_TYPE.REIMBURSEMENT }),
      [{ request_id: "req-1", document_id: "doc-1", receipt_type: "INVOICE" }],
    );
    expect(reimbursement.missingMessages).toEqual([]);

    const supplier = getRequiredDocumentChecklist(
      REQUEST_TYPE.SUPPLIER_PAYMENT,
      [],
      makeRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        currency: REQUEST_CURRENCY.USD,
      }),
    );
    expect(supplier.missingMessages).toEqual(["Debes adjuntar al menos uno."]);
    expect(supplier.conditionalNotes).toEqual([]);

    const supplierAtHalfUit = getRequiredDocumentChecklist(
      REQUEST_TYPE.SUPPLIER_PAYMENT,
      [makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE })],
      makeRequest({
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        currency: REQUEST_CURRENCY.PEN,
        requested_amount: 2500,
        uit_year_applied: 2026,
        uit_amount_applied: "5000.00",
      }),
      [],
      undefined,
      { primary_satisfied: true },
    );
    expect(
      supplierAtHalfUit.items.find(
        (item) => item.category === REQUEST_DOCUMENT_CATEGORY.CONTRACT,
      ),
    ).toEqual(expect.objectContaining({ required: false, satisfied: false }));
    expect(supplierAtHalfUit.missingMessages).toEqual([]);
    expect(supplierAtHalfUit.isComplete).toBe(true);

    const rexanMissing = getRequiredDocumentChecklist(
      REQUEST_TYPE.ADVANCE_SETTLEMENT,
      [],
    );
    expect(rexanMissing.items).toEqual([]);
    expect(rexanMissing.missingMessages).toEqual([]);
    expect(rexanMissing.isComplete).toBe(true);

    const rexanWrongReport = getRequiredDocumentChecklist(
      REQUEST_TYPE.ADVANCE_SETTLEMENT,
      [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
          original_filename: "reporte.pdf",
          safe_filename: "reporte.pdf",
          mime_type: "application/pdf",
        }),
        makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT }),
      ],
    );
    expect(rexanWrongReport.isComplete).toBe(true);
    expect(rexanWrongReport.missingMessages).toEqual([]);

    const rexanComplete = getRequiredDocumentChecklist(
      REQUEST_TYPE.ADVANCE_SETTLEMENT,
      [
        makeDocument({
          document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
          original_filename: "rexan.xlsx",
          safe_filename: "rexan.xlsx",
          mime_type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        makeDocument({ document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT }),
      ],
    );
    expect(rexanComplete.isComplete).toBe(true);
  });

  it("aplica heurística frontend para gestionar documentos", () => {
    const draft = makeRequest({
      status: REQUEST_STATUS.DRAFT,
      requester_id: "user-1",
    });
    const observed = makeRequest({
      status: REQUEST_STATUS.OBSERVED,
      requester_id: "user-1",
    });
    const observedRexan = makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.OBSERVED,
      requester_id: "user-1",
    });
    const submitted = makeRequest({
      status: REQUEST_STATUS.SUBMITTED,
      requester_id: "user-1",
    });

    expect(
      canManageRequestDocuments(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.DRAFT,
        draft,
        "user-1",
      ),
    ).toBe(true);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.DRAFT,
        draft,
        "other-user",
      ),
    ).toBe(false);
    // Admin and auditor only read requests they do not own.
    expect(
      canManageRequestDocuments(
        ROLE_CODE.AUDITOR_DIRECCION,
        REQUEST_STATUS.DRAFT,
        draft,
        "auditor-1",
      ),
    ).toBe(false);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.GIOF_GESTOR,
        REQUEST_STATUS.OBSERVED,
        { ...observed, giof_work: { canEdit: true } } as PaymentRequest,
        "giof-1",
      ),
    ).toBe(true);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.GIOF_GESTOR,
        REQUEST_STATUS.OBSERVED,
        observedRexan,
        "giof-1",
      ),
    ).toBe(false);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.OBSERVED,
        observedRexan,
        "user-1",
      ),
    ).toBe(true);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.ADMIN_SISTEMA,
        REQUEST_STATUS.DRAFT,
        draft,
        "admin-1",
      ),
    ).toBe(false);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.ADMIN_SISTEMA,
        REQUEST_STATUS.SUBMITTED,
        submitted,
        "admin-1",
      ),
    ).toBe(false);
    // Sus solicitudes propias siguen la regla del solicitante dueño: solo borrador u observación.
    for (const role of [ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION]) {
      expect(canManageRequestDocuments(role, REQUEST_STATUS.SUBMITTED, submitted, "user-1")).toBe(false);
      expect(canManageRequestDocuments(role, REQUEST_STATUS.DRAFT, draft, "user-1")).toBe(true);
      expect(getRequestDocumentPermissionMessage(role, REQUEST_STATUS.SUBMITTED, submitted, "oversight-1"))
        .toBe("Tu rol solo permite consultar los documentos de solicitudes de otras personas.");
    }
    expect(
      canManageRequestDocuments(
        ROLE_CODE.GIOF_MANAGER,
        REQUEST_STATUS.PAID,
        draft,
        "manager-1",
      ),
    ).toBe(false);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.GIOF_MANAGER,
        REQUEST_STATUS.PAID,
        { ...draft, giof_work: { canEdit: true } } as PaymentRequest,
        "manager-1",
      ),
    ).toBe(true);
    expect(
      canManageRequestDocuments(
        ROLE_CODE.AUDITOR_DIRECCION,
        REQUEST_STATUS.REJECTED,
        draft,
        "auditor-1",
      ),
    ).toBe(false);
    expect(
      getRequestDocumentPermissionMessage(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.SUBMITTED,
        submitted,
        "user-1",
      ),
    ).toContain("borrador u observación");
    expect(
      getRequestDocumentPermissionMessage(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.DRAFT,
        draft,
        "other-user",
      ),
    ).toContain("solicitante titular");
  });

  it("bloquea solo cuando el techo de unidad orgánica excede", () => {
    expect(isBudgetPreviewBlocking(makePreview({ lineWarning: true }))).toBe(
      false,
    );
    expect(
      isBudgetPreviewBlocking(
        makePreview({
          willExceedOrgUnitCeiling: true,
          orgUnitBlockingErrors: ["Techo excedido"],
        }),
      ),
    ).toBe(true);
  });

  it("mantiene PEN como moneda base del flujo", () => {
    expect(REQUEST_CURRENCY.PEN).toBe("PEN");
  });

  it("muestra fecha y hora en formato de lista", () => {
    expect(formatRequestDateTime("2026-05-07T15:30:00.000Z")).toMatch(/2026/);
    expect(formatRequestDateTime("2026-05-07T15:30:00.000Z")).toMatch(
      /\d{1,2}:\d{2}/,
    );
    expect(formatRequestDateTime(null)).toBe("—");
  });

  it("expone cards y opciones de orden para la bandeja de solicitudes", () => {
    expect(REQUEST_STATUS_SUMMARY_CARDS.map((card) => card.value)).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.OBSERVED,
      REQUEST_STATUS.APPROVED,
      REQUEST_STATUS.REJECTED,
    ]);
    expect(REQUEST_STATUS_SUMMARY_CARDS.map((card) => card.label)).toEqual([
      "Borrador",
      "Enviadas a revisión",
      "Observadas",
      "Aprobadas · pendientes de pago",
      "Rechazadas",
    ]);
    expect(REQUEST_LIST_SORT_OPTIONS.map((option) => option.label)).toEqual([
      "Prioridad de revisión",
      "Más antiguas primero",
      "Más recientes primero",
    ]);
    expect(
      REQUEST_STATUS_FILTER_OPTIONS.map((option) => [
        option.value,
        option.label,
      ]),
    ).toEqual([
      [REQUEST_STATUS.DRAFT, "Borrador"],
      [REQUEST_STATUS.SUBMITTED, "Enviada a revisión"],
      [REQUEST_STATUS.OBSERVED, "Observada"],
      [REQUEST_STATUS.IN_VALIDATION, "En validación"],
      [REQUEST_STATUS.APPROVED, "Aprobada · pendiente de pago"],
      [REQUEST_STATUS.PAID, "Pagada"],
      [REQUEST_STATUS.REJECTED, "Rechazada"],
    ]);
    expect(
      REQUEST_STATUS_FILTER_OPTIONS.map((option) => option.value),
    ).not.toContain(REQUEST_STATUS.CLOSED);
  });

  it("mapea las colas operativas GIOF a filtros de la bandeja de revisión", () => {
    expect(REQUEST_REVIEW_QUEUE_CARDS.map((card) => card.value)).toEqual([
      REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1,
      REQUEST_REVIEW_QUEUE.PENDING_LEVEL_2,
      REQUEST_REVIEW_QUEUE.OBSERVED_RETURNED,
    ]);
    expect(REQUEST_REVIEW_QUEUE_CARDS.map((card) => card.label)).toEqual([
      "Por revisar",
      "En validación",
      "Observadas",
    ]);
    expect(
      getRequestReviewQueueFilter(REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1),
    ).toMatchObject({
      status: REQUEST_STATUS.SUBMITTED,
      sort: REQUEST_LIST_SORT.REVIEW_PRIORITY,
    });
    expect(
      getRequestReviewQueueFilter(REQUEST_REVIEW_QUEUE.PENDING_LEVEL_2),
    ).toMatchObject({
      status: REQUEST_STATUS.IN_VALIDATION,
      sort: REQUEST_LIST_SORT.OLDEST_FIRST,
    });
    expect(
      getRequestReviewQueueFilter(REQUEST_REVIEW_QUEUE.OBSERVED_RETURNED),
    ).toMatchObject({
      status: REQUEST_STATUS.OBSERVED,
      sort: REQUEST_LIST_SORT.NEWEST_FIRST,
    });
    expect(
      getRequestReviewQueueFilter(REQUEST_REVIEW_QUEUE.BLOCKED)
        .unsupportedReason,
    ).toContain("Funcionalidad en preparación");
  });

  it("parsea filtros compartibles desde query params de revisión", () => {
    expect(parseRequestReviewQueue("pending-level-1")).toBe(
      REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1,
    );
    expect(parseRequestReviewQueue("unknown")).toBeUndefined();
    expect(parseRequestStatusFilter("IN_VALIDATION")).toBe(
      REQUEST_STATUS.IN_VALIDATION,
    );
    expect(parseRequestStatusFilter("unknown")).toBeUndefined();
    expect(parseRequestListSort("OLDEST_FIRST")).toBe(
      REQUEST_LIST_SORT.OLDEST_FIRST,
    );
    expect(parseRequestListSort("unknown")).toBe(
      REQUEST_LIST_SORT.NEWEST_FIRST,
    );
  });

  it("calcula conteos de tarjetas GIOF sin inventar bloqueos no soportados", () => {
    const submitted = makeRequest({
      id: "submitted",
      status: REQUEST_STATUS.SUBMITTED,
    });
    const validation = makeRequest({
      id: "validation",
      status: REQUEST_STATUS.IN_VALIDATION,
    });
    const observed = makeRequest({
      id: "observed",
      status: REQUEST_STATUS.OBSERVED,
    });

    expect(
      getRequestReviewQueueCount(
        [submitted, validation, observed],
        REQUEST_REVIEW_QUEUE.PENDING_LEVEL_1,
      ),
    ).toBe(1);
    expect(
      getRequestReviewQueueCount(
        [submitted, validation, observed],
        REQUEST_REVIEW_QUEUE.PENDING_LEVEL_2,
      ),
    ).toBe(1);
    expect(
      getRequestReviewQueueCount(
        [submitted, validation, observed],
        REQUEST_REVIEW_QUEUE.OBSERVED_RETURNED,
      ),
    ).toBe(1);
    expect(
      getRequestReviewQueueCount(
        [submitted, validation, observed],
        REQUEST_REVIEW_QUEUE.BLOCKED,
      ),
    ).toBe(0);
  });

  it("construye el avance de solicitud sin completar la ruta de aprobación para observadas", () => {
    const steps = getRequestStatusStepperItems(REQUEST_STATUS.OBSERVED, [
      makeHistoryItem({
        to_status: REQUEST_STATUS.SUBMITTED,
        created_at: "2026-05-02T10:00:00.000Z",
      }),
      makeHistoryItem({
        from_status: REQUEST_STATUS.SUBMITTED,
        to_status: REQUEST_STATUS.OBSERVED,
        created_at: "2026-05-03T10:00:00.000Z",
      }),
    ]);

    expect(steps.map((step) => step.label)).toEqual([
      "Borrador",
      "Enviada a revisión",
      "Observada",
      "Aprobada · pendiente de pago",
      "Pagada",
    ]);
    expect(
      steps.find((step) => step.status === REQUEST_STATUS.OBSERVED)?.state,
    ).toBe("current");
    expect(
      steps.find((step) => step.status === REQUEST_STATUS.APPROVED)?.state,
    ).toBe("pending");
  });

  it("usa una rama terminal para rechazadas sin mostrar aprobación como completada", () => {
    const steps = getRequestStatusStepperItems(REQUEST_STATUS.REJECTED, [
      makeHistoryItem({ to_status: REQUEST_STATUS.SUBMITTED }),
      makeHistoryItem({
        from_status: REQUEST_STATUS.SUBMITTED,
        to_status: REQUEST_STATUS.REJECTED,
      }),
    ]);

    expect(steps.map((step) => step.status)).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.REJECTED,
    ]);
    expect(
      steps.find((step) => step.status === REQUEST_STATUS.REJECTED)?.isBranch,
    ).toBe(true);
    expect(steps.some((step) => step.status === REQUEST_STATUS.APPROVED)).toBe(
      false,
    );
  });

  it("incluye validación solo cuando el estado aparece en el flujo", () => {
    const steps = getRequestStatusStepperItems(REQUEST_STATUS.IN_VALIDATION, [
      makeHistoryItem({ to_status: REQUEST_STATUS.SUBMITTED }),
      makeHistoryItem({
        from_status: REQUEST_STATUS.SUBMITTED,
        to_status: REQUEST_STATUS.IN_VALIDATION,
      }),
    ]);

    expect(steps.map((step) => step.status)).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.IN_VALIDATION,
      REQUEST_STATUS.APPROVED,
      REQUEST_STATUS.PAID,
    ]);
  });

  it("usa el vocabulario de detalle para no confundir revisión, aprobación y pago", () => {
    expect(getRequestStatusLabel(REQUEST_STATUS.SUBMITTED)).toBe(
      "Enviada a revisión",
    );
    expect(
      getRequestStatusLabel(
        REQUEST_STATUS.APPROVED,
        makeRequest({ status: REQUEST_STATUS.APPROVED }),
      ),
    ).toBe("Aprobada · pendiente de pago");
    expect(getRequestStatusLabel(REQUEST_STATUS.PAID)).toBe("Pagada");
    expect(getRequestStatusLabel(REQUEST_STATUS.CLOSED)).toBe("Cerrada");
  });

  it("muestra aprobaciones REXAN resueltas con contexto de rendición y EXCESS como pago pendiente", () => {
    const exactSettlement = makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.APPROVED,
      rexan_outcome: REXAN_OUTCOME.EXACT,
    });
    const returnSettlement = makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.APPROVED,
      rexan_outcome: REXAN_OUTCOME.DEVOLUCION,
    });
    const excessSettlement = makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.APPROVED,
      rexan_outcome: REXAN_OUTCOME.EXCESS,
    });
    const paidExcessSettlement = makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
      status: REQUEST_STATUS.PAID,
      rexan_outcome: REXAN_OUTCOME.EXCESS,
    });
    const normalApproved = makeRequest({ status: REQUEST_STATUS.APPROVED });

    expect(
      getRequestStatusLabel(REQUEST_STATUS.APPROVED, exactSettlement),
    ).toBe("Rendición aprobada");
    expect(
      getRequestStatusLabel(REQUEST_STATUS.APPROVED, returnSettlement),
    ).toBe("Rendición aprobada");
    expect(
      getRequestStatusLabel(REQUEST_STATUS.APPROVED, excessSettlement),
    ).toBe("Rendición aprobada");

    const exactSteps = getRequestStatusStepperItems(
      REQUEST_STATUS.APPROVED,
      [],
      {},
      exactSettlement,
    );
    const returnSteps = getRequestStatusStepperItems(
      REQUEST_STATUS.APPROVED,
      [],
      {},
      returnSettlement,
    );
    const excessApprovedSteps = getRequestStatusStepperItems(
      REQUEST_STATUS.APPROVED,
      [],
      {},
      excessSettlement,
    );
    const excessPaidSteps = getRequestStatusStepperItems(
      REQUEST_STATUS.PAID,
      [],
      {},
      paidExcessSettlement,
    );
    const normalApprovedSteps = getRequestStatusStepperItems(
      REQUEST_STATUS.APPROVED,
      [],
      {},
      normalApproved,
    );

    expect(exactSteps.map((step) => step.status)).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.APPROVED,
    ]);
    expect(returnSteps.map((step) => step.status)).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.APPROVED,
    ]);
    expect(
      exactSteps.find((step) => step.status === REQUEST_STATUS.APPROVED)?.label,
    ).toBe("Rendición aprobada");
    expect(excessApprovedSteps.map((step) => step.status)).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.APPROVED,
      REQUEST_STATUS.PAID,
    ]);
    expect(
      excessApprovedSteps.find(
        (step) => step.status === REQUEST_STATUS.APPROVED,
      )?.label,
    ).toBe("Rendición aprobada");
    expect(
      excessApprovedSteps.find((step) => step.status === REQUEST_STATUS.PAID)
        ?.state,
    ).toBe("pending");
    expect(
      excessPaidSteps.find((step) => step.status === REQUEST_STATUS.PAID)
        ?.state,
    ).toBe("current");
    expect(normalApprovedSteps.map((step) => step.status)).toContain(
      REQUEST_STATUS.PAID,
    );
  });

  it("mantiene CLOSED solo como compatibilidad cuando aparece en estado o historial", () => {
    expect(
      getRequestStatusStepperItems(REQUEST_STATUS.APPROVED).map(
        (step) => step.status,
      ),
    ).not.toContain(REQUEST_STATUS.CLOSED);
    expect(
      getRequestStatusStepperItems(REQUEST_STATUS.PAID).map(
        (step) => step.status,
      ),
    ).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.APPROVED,
      REQUEST_STATUS.PAID,
    ]);

    expect(
      getRequestStatusStepperItems(REQUEST_STATUS.CLOSED, [
        makeHistoryItem({
          from_status: REQUEST_STATUS.PAID,
          to_status: REQUEST_STATUS.CLOSED,
        }),
      ]).map((step) => step.status),
    ).toEqual([
      REQUEST_STATUS.DRAFT,
      REQUEST_STATUS.SUBMITTED,
      REQUEST_STATUS.APPROVED,
      REQUEST_STATUS.PAID,
      REQUEST_STATUS.CLOSED,
    ]);
  });

  it("ordena por prioridad de revisión con enviadas FIFO primero", () => {
    const draft = makeRequest({
      id: "draft",
      status: REQUEST_STATUS.DRAFT,
      created_at: "2026-05-08T10:00:00.000Z",
    });
    const newestSubmitted = makeRequest({
      id: "new-submitted",
      status: REQUEST_STATUS.SUBMITTED,
      submitted_at: "2026-05-07T10:00:00.000Z",
    });
    const oldestSubmitted = makeRequest({
      id: "old-submitted",
      status: REQUEST_STATUS.SUBMITTED,
      submitted_at: "2026-05-06T10:00:00.000Z",
    });

    expect(
      sortRequestsForList(
        [draft, newestSubmitted, oldestSubmitted],
        REQUEST_LIST_SORT.REVIEW_PRIORITY,
      ).map((request) => request.id),
    ).toEqual(["old-submitted", "new-submitted", "draft"]);
  });

  it("ordena por antigüedad o recencia usando envío y creación", () => {
    const oldest = makeRequest({
      id: "oldest",
      created_at: "2026-05-01T10:00:00.000Z",
    });
    const newest = makeRequest({
      id: "newest",
      submitted_at: "2026-05-03T10:00:00.000Z",
      created_at: "2026-05-02T10:00:00.000Z",
    });

    expect(
      sortRequestsForList([newest, oldest], REQUEST_LIST_SORT.OLDEST_FIRST).map(
        (request) => request.id,
      ),
    ).toEqual(["oldest", "newest"]);
    expect(
      sortRequestsForList([oldest, newest], REQUEST_LIST_SORT.NEWEST_FIRST).map(
        (request) => request.id,
      ),
    ).toEqual(["newest", "oldest"]);
  });

  it("expone ayudas dinámicas por tipo de documento del beneficiario", () => {
    expect(
      getBeneficiaryDocumentPlaceholder(BENEFICIARY_DOCUMENT_TYPE.DNI),
    ).toBe("8 dígitos");
    expect(
      getBeneficiaryDocumentPlaceholder(BENEFICIARY_DOCUMENT_TYPE.RUC),
    ).toBe("11 dígitos");
    expect(getBeneficiaryDocumentHelp(BENEFICIARY_DOCUMENT_TYPE.CE)).toContain(
      "6 a 12",
    );
    expect(getBeneficiaryDocumentMaxLength(BENEFICIARY_DOCUMENT_TYPE.DNI)).toBe(
      8,
    );
    expect(getBeneficiaryDocumentInputMode(BENEFICIARY_DOCUMENT_TYPE.RUC)).toBe(
      "numeric",
    );
    expect(getBeneficiaryDocumentInputMode(BENEFICIARY_DOCUMENT_TYPE.CE)).toBe(
      "text",
    );
  });

  it("obtiene etiqueta y contraparte para cola de pagos", () => {
    expect(getPaymentQueueStatusLabel(REQUEST_STATUS.APPROVED)).toBe(
      "Pendiente de pago",
    );
    expect(getPaymentQueueStatusLabel(REQUEST_STATUS.PAID)).toBe(
      "Pago registrado",
    );
    expect(
      getPaymentRequestParty(
        makeRequest({ registered_party_name: "Proveedor SAC" }),
      ),
    ).toBe("Proveedor SAC");
    expect(
      getRegisteredPartyDisplay(
        makeRequest({ supplier_name: "Proveedor Base SAC" }),
      ),
    ).toBe("Proveedor Base SAC");
    expect(
      getRegisteredPartyDisplay(
        makeRequest({ beneficiary_name: "Beneficiario" }),
      ),
    ).toBe("Beneficiario");
    expect(
      getRegisteredPartyDocumentLabel(
        makeRequest({
          registered_party_document_type: BENEFICIARY_DOCUMENT_TYPE.RUC,
          registered_party_document_number: "20123456789",
        }),
      ),
    ).toBe("RUC 20123456789");
    expect(
      getRegisteredPartyDocumentLabel(
        makeRequest({ requester_name: "Ana Paredes" }),
      ),
    ).toBe("—");
    expect(
      getRequestPayableAmount(
        makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          rexan_outcome: REXAN_OUTCOME.EXCESS,
          rexan_balance_amount: "25.55",
          requested_amount: 100,
        }),
      ),
    ).toBe(25.55);
    expect(
      getRequestPayableAmount(
        makeRequest({
          request_type: REQUEST_TYPE.REIMBURSEMENT,
          requested_amount: 80,
        }),
      ),
    ).toBe(80);
  });

  it("obtiene el creador de solicitud sin confundirlo con beneficiario o proveedor", () => {
    expect(
      getPaymentRequestCreatorDisplayName(
        makeRequest({
          request_type: REQUEST_TYPE.REIMBURSEMENT,
          beneficiary_name: "Beneficiario cuenta",
          requester_name: "Ana Paredes",
        }),
      ),
    ).toBe("Ana Paredes");
    expect(
      getPaymentRequestCreatorDisplayName(
        makeRequest({
          requester: { id: "user-1", firstName: "Luis", lastName: "Rojas" },
        }),
      ),
    ).toBe("Luis Rojas");
  });

  it("sanitiza documentos de beneficiario según el tipo seleccionado", () => {
    expect(
      sanitizeBeneficiaryDocumentNumber(
        "00000002aaa",
        BENEFICIARY_DOCUMENT_TYPE.DNI,
      ),
    ).toBe("00000002");
    expect(
      sanitizeBeneficiaryDocumentNumber(
        "20-123 456 789xxx",
        BENEFICIARY_DOCUMENT_TYPE.RUC,
      ),
    ).toBe("20123456789");
    expect(
      sanitizeBeneficiaryDocumentNumber(
        " ab-12 ñ$cd 34567890 ",
        BENEFICIARY_DOCUMENT_TYPE.CE,
      ),
    ).toBe("AB12CD345678");
  });

  it("sanitiza campos numéricos de pago con longitud máxima", () => {
    expect(sanitizeDigits("001-abc-234567890123456789012345678901", 30)).toBe(
      "001234567890123456789012345678",
    );
    expect(sanitizeDigits("002-abc", 20)).toBe("002");
  });

  it("oculta nombres técnicos en mensajes presupuestales", () => {
    expect(sanitizeBudgetMessage("budget_ceiling no configurado")).toBe(
      "límite presupuestal no configurado",
    );
  });

  it("habilita revisión a gestor y manager en solicitudes enviadas", () => {
    expect(
      canReviewRequest(ROLE_CODE.GIOF_GESTOR, REQUEST_STATUS.SUBMITTED),
    ).toBe(true);
    expect(
      canReviewRequest(ROLE_CODE.GIOF_MANAGER, REQUEST_STATUS.SUBMITTED),
    ).toBe(true);
    expect(
      canReviewRequest(ROLE_CODE.ADMIN_SISTEMA, REQUEST_STATUS.SUBMITTED),
    ).toBe(false);
    expect(
      canReviewRequest(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.SUBMITTED),
    ).toBe(false);
    expect(
      canReviewRequest(ROLE_CODE.GIOF_GESTOR, REQUEST_STATUS.OBSERVED),
    ).toBe(false);
  });

  it("habilita edición de borrador para cualquier rol autenticado", () => {
    expect(
      canEditDraftRequest(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.DRAFT),
    ).toBe(true);
    expect(
      canEditDraftRequest(ROLE_CODE.GIOF_GESTOR, REQUEST_STATUS.DRAFT),
    ).toBe(true);
    expect(
      canEditDraftRequest(ROLE_CODE.AUDITOR_DIRECCION, REQUEST_STATUS.DRAFT),
    ).toBe(true);
    expect(
      canEditDraftRequest(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.SUBMITTED),
    ).toBe(false);
  });

  it("habilita corrección para cualquier rol autenticado en solicitudes observadas", () => {
    expect(
      canCorrectObservedRequest(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.OBSERVED,
      ),
    ).toBe(true);
    expect(
      canCorrectObservedRequest(ROLE_CODE.GIOF_GESTOR, REQUEST_STATUS.OBSERVED),
    ).toBe(true);
    expect(
      canCorrectObservedRequest(
        ROLE_CODE.AUDITOR_DIRECCION,
        REQUEST_STATUS.OBSERVED,
      ),
    ).toBe(true);
    expect(
      canCorrectObservedRequest(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.SUBMITTED,
      ),
    ).toBe(false);
  });

  it("consolida edición para borradores y solicitudes observadas", () => {
    expect(
      canEditRequest(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.DRAFT),
    ).toBe(true);
    expect(
      canEditRequest(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.OBSERVED),
    ).toBe(true);
    expect(
      canEditRequest(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.SUBMITTED),
    ).toBe(false);
    expect(canEditRequest(ROLE_CODE.GIOF_GESTOR, REQUEST_STATUS.OBSERVED)).toBe(
      true,
    );
  });

  it("expone acciones de lista según rol y estado", () => {
    expect(
      getRequestListActions(
        ROLE_CODE.GIOF_GESTOR,
        REQUEST_STATUS.SUBMITTED,
        "req-1",
      ).map((action) => action.label),
    ).toEqual(["Gestionar"]);
    expect(
      getRequestListActions(
        ROLE_CODE.ADMIN_SISTEMA,
        REQUEST_STATUS.APPROVED,
        "req-1",
      ).map((action) => action.label),
    ).toEqual(["Ver detalle"]);
    expect(
      getRequestListActions(
        ROLE_CODE.ADMIN_SISTEMA,
        REQUEST_STATUS.REJECTED,
        "req-1",
      ).map((action) => action.label),
    ).toEqual(["Ver detalle"]);
    expect(
      getRequestListActions(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.DRAFT,
        "req-1",
        "user-1",
        "user-1",
      ).map((action) => action.label),
    ).toEqual(["Continuar edición"]);
    expect(
      getRequestListActions(
        ROLE_CODE.AUDITOR_DIRECCION,
        REQUEST_STATUS.DRAFT,
        "req-1",
        "auditor-1",
        "auditor-1",
      ).map((action) => action.label),
    ).toEqual(["Continuar edición"]);
    expect(
      getRequestListActions(
        ROLE_CODE.GIOF_GESTOR,
        REQUEST_STATUS.DRAFT,
        "req-1",
        "other",
        "giof-1",
      ).map((action) => action.label),
    ).toEqual(["Ver detalle"]);
    expect(
      getRequestListActions(
        ROLE_CODE.SOLICITANTE_EPE,
        REQUEST_STATUS.OBSERVED,
        "req-1",
        "user-1",
        "user-1",
      ).map((action) => action.label),
    ).toEqual(["Corregir", "Ver"]);
  });
});
