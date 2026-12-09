import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError } from "@/lib/api-client";
import { formatRequestCurrency } from "@/lib/requests";
import { RequestDetailPage } from "@/components/requests/request-detail-page";
import { REQUEST_TYPE, type FxValuation, type RequestDetail, type RequestDetailPayment } from "@/types/requests";
import { makeDetail, makeDetailPayment } from "./fixtures/detail-fixtures";
import { makeEditor } from "./fixtures/editor-fixtures";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refetch: vi.fn(),
  useRequest: vi.fn(),
  role: "SOLICITANTE_EPE",
  query: "",
  extraModal: vi.fn(),
  leaseOptions: vi.fn(),
  documentsCard: vi.fn(),
  reportCard: vi.fn(),
  startAdvanceSettlement: vi.fn(),
  startResponse: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "request-secret" }),
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(mocks.query),
}));

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({
    user: { id: "user-1", role: { code: mocks.role } },
  }),
}));

vi.mock("@/hooks/use-request-detail", () => ({ useRequestDetail: () => mocks.useRequest() }));
vi.mock("@/hooks/use-requests", () => ({
  useRequestDocuments: () => ({ documents: [], isLoading: false, refetch: vi.fn() }),
  useRequestReceiptReviews: () => ({ receipts: [], isLoading: false, error: null, refetch: vi.fn() }),
  useRequestRenditionReport: () => ({ report: null, isLoading: false, refetch: vi.fn() }),
  useSettlementContext: () => ({ context: null, isLoading: false, refetch: vi.fn() }),
  useApproveRequest: () => ({ approveRequest: vi.fn(), isLoading: false }),
  useObserveRequest: () => ({ observeRequest: vi.fn(), isLoading: false }),
  useRejectRequest: () => ({ rejectRequest: vi.fn(), isLoading: false }),
  useStartAdvanceSettlement: (response?: string) => { mocks.startResponse(response); return { startAdvanceSettlement: mocks.startAdvanceSettlement, isLoading: false }; },
  useRetryRexanActivation: () => ({ retryRexanActivation: vi.fn(), isLoading: false }),
}));

vi.mock("@/hooks/use-giof-work", () => ({
  useAutoAcquireGiofWorkLease: (options: unknown) => { mocks.leaseOptions(options); return { release: vi.fn(), captureCommittedActionCompletion: () => vi.fn() }; },
}));

vi.mock("@/hooks/use-drive-projection-polling", () => ({
  useDriveProjectionPolling: vi.fn(),
}));

vi.mock("@/components/requests/request-documents-card", () => ({
  RequestDocumentsCard: (props: unknown) => { mocks.documentsCard(props); return null; },
}));
vi.mock("@/components/requests/request-extra-documents-modal", () => ({
  RequestExtraDocumentsModal: (props: unknown) => { mocks.extraModal(props); return <span>Gestión extra operativa</span>; },
}));
vi.mock("@/components/requests/structured-rendition-report-card", () => ({
  StructuredRenditionReportCard: (props: unknown) => { mocks.reportCard(props); return null; },
}));

const valuation: FxValuation = {
  amount_pen: "375.00", accounting_currency: "PEN", state: "PROVISIONAL",
  reference: null, final_rate: null, final_confirmed_at: null,
  final_confirmed_by: null, origin_execution_id: null,
};

function makeRequest(overrides: Partial<RequestDetail> = {}): RequestDetail {
  return makeDetail({
    id: "request-secret", request_code: "USD-100", sequential_number: null,
    request_type: REQUEST_TYPE.SUPPLIER_PAYMENT, status: "PAID", fiscal_year: 2026,
    requested_amount: "100.00", currency: "USD", concept: "Detalle mensual",
    requester_id: "user-1", budget_planning_line_id: null, budget_month: 9,
    organizational_unit_id: null, scheduled_rendition_at: null,
    related_request_id: null, supplier_ruc: null, supplier_name: null,
    document_type: null, has_associated_contract: false,
    beneficiary_name: "Beneficiario", beneficiary_document_type: null,
    beneficiary_document_number: null, bank_code: null, bank_name: null,
    account_type: null, bank_account: null, bank_cci: null,
    submitted_at: null, observed_at: null, approved_at: null, rejected_at: null,
    paid_at: null, disbursed_at: null, amount_disbursed: null, notes: null,
    created_at: "2026-09-01T10:00:00Z", updated_at: "2026-09-01T10:00:00Z",
    fx_policy_version: "MONTHLY_V1", valuation,
    monthly_fx_applied_close_month: null, monthly_fx_applied_close_rate: null,
    ...overrides,
  });
}

function makePayment(overrides: Partial<RequestDetailPayment> = {}): RequestDetailPayment {
  return makeDetailPayment({
    id: "payment-1", payment_request_id: "request-secret",
    paid_at: "2026-09-15T10:00:00Z", operation_reference: null,
    amount_paid: 100,
    proof_document_id: null,
    valuation, monthly_fx_reference: { year: 2026, month: 9, reference_rate: "3.75" },
    ...overrides,
  });
}

function loadRequest(request: RequestDetail): void {
  mocks.useRequest.mockReturnValue({
    request, isInitialLoading: false, isRefreshing: false, error: null,
    refetch: mocks.refetch, patchRequest: vi.fn(),
  });
}

describe("RequestDetailPage contexto personal", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.query = ""; mocks.role = "GIOF_GESTOR"; });
  afterEach(() => { mocks.query = ""; mocks.role = "SOLICITANTE_EPE"; });

  it.each(["", "manageExtra=1", "context=personal&manageExtra=1&mode=process"])("no monta gestión EXTRA en lectura personal/directa: %s", (query) => {
    mocks.query = query;
    loadRequest(makeRequest());
    render(<RequestDetailPage />);
    expect(mocks.extraModal).not.toHaveBeenCalled();
    expect(screen.queryByText("Gestión extra operativa")).not.toBeInTheDocument();
  });

  it.each(["GIOF_MANAGER", "GIOF_GESTOR"])("preserva EXTRA operativo para %s sin exigir Procesar", (role) => {
    mocks.role = role;
    mocks.query = "context=operational&manageExtra=1";
    loadRequest(makeRequest());
    render(<RequestDetailPage />);
    expect(mocks.extraModal).toHaveBeenCalledWith(expect.objectContaining({ initialOpen: true, request: expect.objectContaining({ id: "request-secret" }) }));
  });

  it.each(["SOLICITANTE_EPE", "ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("el marcador operativo no concede gestión a %s", (role) => {
    mocks.role = role;
    mocks.query = "context=operational&manageExtra=1";
    loadRequest(makeRequest());
    render(<RequestDetailPage />);
    expect(mocks.extraModal).not.toHaveBeenCalled();
  });

  it("cambia de operativo a personal y vuelve con la identidad actual", () => {
    mocks.query = "context=operational&manageExtra=1";
    loadRequest(makeRequest());
    const { rerender } = render(<RequestDetailPage />);
    expect(screen.getByText("Gestión extra operativa")).toBeInTheDocument();
    mocks.query = "context=personal&manageExtra=1";
    rerender(<RequestDetailPage />);
    expect(screen.queryByText("Gestión extra operativa")).not.toBeInTheDocument();
    mocks.query = "context=operational&manageExtra=1";
    loadRequest(makeRequest({ id: "request-next" }));
    rerender(<RequestDetailPage />);
    expect(mocks.extraModal).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ id: "request-next" }) }));
  });

  it("conserva Continuar edición del borrador propio GIOF en contexto personal", () => {
    mocks.query = "context=personal";
    loadRequest(makeRequest({ status: "DRAFT" }));
    render(<RequestDetailPage />);
    fireEvent.click(screen.getByRole("button", { name: "Continuar edición" }));
    expect(mocks.push).toHaveBeenCalledWith("/requests/request-secret/edit");
    expect(mocks.extraModal).not.toHaveBeenCalled();
  });

  it("el contexto personal no adquiere lease ni expone revisión aunque el trabajo sea editable", () => {
    mocks.query = "context=personal&mode=process&manageExtra=1";
    loadRequest(makeRequest({ status: "SUBMITTED", giof_work: { pool: "REQUEST", assignmentVersion: "1", assigneeId: "user-1", canAcquire: true, canEdit: true, readOnly: false } }));
    render(<RequestDetailPage />);
    expect(mocks.leaseOptions).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
    expect(screen.queryByText("Acciones de revisión")).not.toBeInTheDocument();
    expect(mocks.extraModal).not.toHaveBeenCalled();
  });
});

describe("RequestDetailPage actual valuation integration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("starts with a receipt and navigates to the settlement ID, retaining normal source cleanup", async () => {
    mocks.role = "SOLICITANTE_EPE";
    loadRequest(makeRequest({ request_type: REQUEST_TYPE.ADVANCE, status: "PAID" }));
    mocks.startAdvanceSettlement.mockResolvedValueOnce({ id: "new-settlement-id", status: "DRAFT", response: "receipt" });
    render(<RequestDetailPage />);
    fireEvent.click(screen.getByRole("button", { name: /iniciar rendición/i }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/requests/new-settlement-id/edit?step=documents"));
    expect(mocks.startResponse).toHaveBeenCalledWith("receipt");
    expect(mocks.startAdvanceSettlement).toHaveBeenCalledExactlyOnceWith("request-secret");
  });

  it("keeps original USD separate from server PEN and bank/approval/close stages", () => {
    const reference: NonNullable<FxValuation["reference"]> = {
      rate: "3.70", source: "MANUAL", side: "SALE", series: null,
      effective_date: "2026-09-01", retrieved_at: "2026-09-02T10:00:00Z",
      manual_source: null, reason: null,
    };
    const open = makeRequest({ payment: makePayment({ valuation: { ...valuation, reference } }) });
    loadRequest(open);
    const { rerender } = render(<RequestDetailPage />);
    expect(screen.getByText(formatRequestCurrency(100, "USD").replace(/\s/g, " "))).toBeInTheDocument();
    expect(screen.getByText(/PEN 375.00.*Provisional/)).toBeInTheDocument();
    expect(screen.getByText(/Referencia bancaria mensual: 3.75.*2026-09/)).toBeInTheDocument();
    expect(screen.getByText(/Aprobación: 3.70/)).toBeInTheDocument();
    expect(screen.queryByText(/TC final confirmado|TC de cierre mensual/)).not.toBeInTheDocument();

    const finalValuation: FxValuation = {
      ...valuation, reference, amount_pen: "378.00", state: "FINAL", final_rate: "3.780000000000",
    };
    const closed = makeRequest({
      monthly_fx_applied_close_month: "2026-09-01",
      monthly_fx_applied_close_rate: "3.780000000000",
      payment: makePayment({ valuation: finalValuation }),
    });
    loadRequest(closed);
    rerender(<RequestDetailPage />);
    expect(screen.getByText(/PEN 378.00.*Cerrado/)).toBeInTheDocument();
    expect(screen.getByText(/TC de cierre mensual: 3.78.*2026-09/)).toBeInTheDocument();
    loadRequest({ ...closed, payment: makePayment({ valuation: finalValuation, paid_at: "2026-10-05T10:00:00Z" }) });
    rerender(<RequestDetailPage />);
    expect(screen.getByText(formatRequestCurrency(100, "USD").replace(/\s/g, " "))).toBeInTheDocument();
    expect(screen.getByText(/PEN 378.00.*Cerrado/)).toBeInTheDocument();
    expect(screen.getByText(/TC de cierre mensual: 3.78.*2026-09/)).toBeInTheDocument();
    expect(screen.getByText(/Referencia bancaria mensual: 3.75.*2026-09/)).toBeInTheDocument();
    expect(screen.queryByText(/TC final confirmado/)).not.toBeInTheDocument();
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it.each([null, undefined, makePayment({ valuation: null, monthly_fx_reference: null })])(
    "uses request valuation when payment evidence is absent: %s",
    (payment) => {
      loadRequest(makeRequest({ payment }));
      render(<RequestDetailPage />);
      expect(screen.getByText(/PEN 375.00.*Provisional/)).toBeInTheDocument();
      expect(screen.queryByText(/Referencia bancaria|TC final confirmado/)).not.toBeInTheDocument();
    },
  );

  it("preserves exact rate strings and displays stored PEN without recalculation", () => {
    loadRequest(makeRequest({
      monthly_fx_applied_close_month: "2026-09-01",
      monthly_fx_applied_close_rate: "3.123456789012",
      payment: makePayment({
        valuation: { ...valuation, amount_pen: "378.00", state: "FINAL" },
        monthly_fx_reference: { year: 2026, month: 9, reference_rate: "3.234567890123" },
      }),
    }));
    render(<RequestDetailPage />);
    expect(screen.getByText(/PEN 378.00.*Cerrado/)).toBeInTheDocument();
    expect(screen.getByText(/TC de cierre mensual: 3.123456789012/)).toBeInTheDocument();
    expect(screen.getByText(/Referencia bancaria mensual: 3.234567890123/)).toBeInTheDocument();
  });

  it.each([
    ["2026-09-01", null], [null, "3.78"], ["2026-09-02", "3.78"],
    ["2026-13-01", "3.78"], ["2026-09-01", " 3.78"], ["2026-09-01", "0"],
  ])("fails closed for partial/malformed close pair %s / %s", (month, rate) => {
    loadRequest(makeRequest({
      monthly_fx_applied_close_month: month, monthly_fx_applied_close_rate: rate,
      payment: makePayment({ valuation: { ...valuation, state: "FINAL", final_rate: "3.78" } }),
    }));
    render(<RequestDetailPage />);
    expect(screen.getByText(/PEN 375.00.*Provisional/)).toBeInTheDocument();
    expect(screen.queryByText(/Cerrado|TC de cierre|TC final confirmado/)).not.toBeInTheDocument();
  });

  it("preserves legacy manual source and individual confirmed rate labels", () => {
    loadRequest(makeRequest({
      fx_policy_version: null,
      payment: makePayment({ valuation: {
        ...valuation, state: "FINAL", final_rate: "3.81", final_confirmed_at: "2026-09-03",
        reference: { rate: "3.70", source: "MANUAL", side: "SALE", series: null,
          effective_date: "2026-09-01", retrieved_at: "2026-09-02T10:00:00Z",
          manual_source: "Histórico", reason: null },
      } }),
    }));
    render(<RequestDetailPage />);
    expect(screen.getByText(/PEN 375.00.*Final/)).toBeInTheDocument();
    expect(screen.getByText(/TC referencial: 3.70.*MANUAL.*2026-09-01/)).toBeInTheDocument();
    expect(screen.getByText("Fuente manual: Histórico")).toBeInTheDocument();
    expect(screen.getByText(/TC final confirmado: 3.81.*2026-09-03/)).toBeInTheDocument();
    expect(screen.queryByText(/Referencia bancaria mensual|Cerrado/)).not.toBeInTheDocument();
  });

  it("retains PEN REXAN identity and original amount", () => {
    loadRequest(makeRequest({
      request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, currency: "PEN", fx_policy_version: null,
      valuation: { ...valuation, amount_pen: "100.00", state: "IDENTITY" },
    }));
    render(<RequestDetailPage />);
    expect(screen.getByText(/PEN 100.00.*Identidad PEN/)).toBeInTheDocument();
    expect(screen.getByText(formatRequestCurrency(100, "PEN").replace(/\s/g, " "))).toBeInTheDocument();
    expect(screen.queryByText(/Referencia bancaria|TC de cierre|TC final confirmado/)).not.toBeInTheDocument();
  });
});

describe("RequestDetailPage contrato DETAIL y flujo de lectura", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.role = "SOLICITANTE_EPE"; });

  it("comparte exactamente el mismo recurso de informe con documentos después de enviar", () => {
    mocks.query = "context=personal";
    mocks.role = "ADMIN_SISTEMA";
    loadRequest(makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, status: "SUBMITTED", requester_id: "user-1" }));
    render(<RequestDetailPage />);
    const reportProps = mocks.reportCard.mock.lastCall?.[0] as { reportResource: unknown };
    const documentProps = mocks.documentsCard.mock.lastCall?.[0] as { reportResource: unknown; presentationContext: string };
    expect(documentProps.reportResource).toBe(reportProps.reportResource);
    expect(documentProps.presentationContext).toBe("requester");
  });

  it.each([
    ["GIOF_GESTOR", "context=personal", "user-1", "requester"],
    ["GIOF_GESTOR", "context=operational", "user-1", "giof"],
    ["GIOF_GESTOR", "mode=process", "user-1", "giof"],
    ["ADMIN_SISTEMA", "", "user-1", "requester"],
    ["GIOF_GESTOR", "", "another-owner", "giof"],
    // The URL can only narrow the audience: a requester never gets the GIOF Drive link.
    ["SOLICITANTE_EPE", "context=operational", "user-1", "requester"],
    ["SOLICITANTE_EPE", "mode=process", "user-1", "requester"],
    // Oversight roles only read: never the GIOF management audience, whatever the URL says.
    ["ADMIN_SISTEMA", "context=operational", "another-owner", "reader"],
    ["ADMIN_SISTEMA", "", "another-owner", "reader"],
    ["AUDITOR_DIRECCION", "", "another-owner", "reader"],
    ["AUDITOR_DIRECCION", "context=operational", "another-owner", "reader"],
    ["SOLICITANTE_EPE", "context=operational", "another-owner", undefined],
  ])("propagates actual report audience: %s %s %s", (role, query, owner, expected) => {
    mocks.role = role; mocks.query = query;
    loadRequest(makeRequest({ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, requester_id: owner }));
    render(<RequestDetailPage />);
    expect(mocks.reportCard).toHaveBeenLastCalledWith(expect.objectContaining({ presentationContext: expected, readOnly: true }));
    // Both cards present the same generated report, so they share one audience.
    expect((mocks.documentsCard.mock.lastCall?.[0] as { presentationContext?: string }).presentationContext).toBe(expected);
  });

  it.each(["DRAFT", "SUBMITTED", "OBSERVED", "PAID", "BANK_REJECTED"] as const)("%s preserva datos bancarios, POA raíz y documentos readonly", (status) => {
    const line = makeEditor().allocations[0].planning_line;
    loadRequest(makeRequest({ status: status === "BANK_REJECTED" ? "APPROVED" : status,
      payment: status === "BANK_REJECTED" ? makeDetailPayment({ status: "BANK_REJECTED" }) : null,
      planning_line: line, bank_account: "123-456", bank_cci: "00212345678901234567" }));
    render(<RequestDetailPage />);
    expect(screen.getByText("123-456")).toBeInTheDocument();
    expect(screen.getByText("00212345678901234567")).toBeInTheDocument();
    expect(screen.getByText(/POA-1.*Línea de prueba/)).toBeInTheDocument();
    expect(mocks.documentsCard).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true, documentsResource: expect.objectContaining({ documents: [] }) }));
    expect(screen.queryByText("Acciones de revisión")).not.toBeInTheDocument();
  });

  it("OBSERVED muestra observación y actor desde el DTO sin grafo FULL", () => {
    loadRequest(makeRequest({ status: "OBSERVED", observations: [{
      id: "ob-1", payment_request_id: "request-secret", observer_id: "reviewer", observer: { id: "reviewer", firstName: "Ana", lastName: "Revisora" },
      field_reference: "Concepto", comment: "Corregir concepto", is_resolved: false, resolved_at: null,
      created_at: "2026-09-03T10:00:00Z", updated_at: "2026-09-03T10:00:00Z",
    }], statusHistory: [{ id: "history-1", payment_request_id: "request-secret", from_status: "SUBMITTED", to_status: "OBSERVED",
      actor_id: "reviewer", actor_role: "GIOF_GESTOR", actor: { first_name: "Ana", last_name: "Revisora" }, reason: null, comment: "Historial real", created_at: "2026-09-03T10:00:00Z" }] }));
    render(<RequestDetailPage />);
    expect(screen.getAllByText("Corregir concepto")).toHaveLength(2);
    expect(screen.getByText("Revisor: Ana Revisora")).toBeInTheDocument();
  });

  it("GIOF SUBMITTED de otro actor conserva banner readonly y oculta revisión", () => {
    mocks.role = "GIOF_GESTOR";
    loadRequest(makeRequest({ status: "SUBMITTED", giof_work: { pool: "REQUEST", assignmentVersion: "2", assigneeId: "other",
      assigneeName: "Otra persona", canEdit: false, canAcquire: false, readOnly: true } }));
    render(<RequestDetailPage />);
    expect(screen.getByText(/Vista de solo lectura/)).toBeInTheDocument();
    expect(screen.queryByText("Acciones de revisión")).not.toBeInTheDocument();
  });

  it("GIOF no manda a «Procesar» cuando la solicitud ya no tiene trabajo pendiente", () => {
    mocks.role = "GIOF_GESTOR";
    const finished = { pool: "REXAN" as const, assignmentVersion: "4", assigneeId: null, canEdit: false, canAcquire: false, readOnly: true };
    loadRequest(makeRequest({ status: "APPROVED", request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, rexan_outcome: "DEVOLUCION", giof_work: finished }));
    const { unmount } = render(<RequestDetailPage />);
    expect(screen.getByText(/Vista de solo lectura/)).toBeInTheDocument();
    expect(screen.queryByText(/Procesar/)).not.toBeInTheDocument();
    unmount();

    loadRequest(makeRequest({ status: "PAID", giof_work: { ...finished, pool: "PAYMENT" as const } }));
    render(<RequestDetailPage />);
    expect(screen.getByText(/Vista de solo lectura/)).toBeInTheDocument();
    expect(screen.queryByText(/Procesar/)).not.toBeInTheDocument();
  });
});

function apiError(status: number): ApiRequestError {
  return new ApiRequestError(status, {
    statusCode: status,
    message: "sensitive backend detail",
    error: "Error",
    timestamp: "2026-09-17T00:00:00.000Z",
    path: "/requests/request-secret",
  });
}

describe("RequestDetailPage inicio de rendición por rol", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.query = ""; });
  afterEach(() => { mocks.role = "SOLICITANTE_EPE"; });

  it.each(["ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("%s no inicia la rendición de un anticipo ajeno", role => {
    mocks.role = role;
    loadRequest(makeRequest({ request_type: REQUEST_TYPE.ADVANCE, status: "PAID", currency: "PEN", requester_id: "another-owner" }));
    render(<RequestDetailPage />);
    expect(screen.queryByRole("button", { name: "Iniciar rendición" })).not.toBeInTheDocument();
    expect(mocks.startAdvanceSettlement).not.toHaveBeenCalled();
  });

  it.each(["ADMIN_SISTEMA", "AUDITOR_DIRECCION", "SOLICITANTE_EPE"])("%s dueño conserva «Iniciar rendición» en su anticipo", role => {
    mocks.role = role;
    loadRequest(makeRequest({ request_type: REQUEST_TYPE.ADVANCE, status: "PAID", currency: "PEN", requester_id: "user-1" }));
    render(<RequestDetailPage />);
    expect(screen.getByRole("button", { name: "Iniciar rendición" })).toBeEnabled();
  });
});

describe("RequestDetailPage rendición del solicitante", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.query = ""; });
  afterEach(() => { mocks.role = "SOLICITANTE_EPE"; });

  function paidAdvance(overrides: Partial<RequestDetail> = {}): RequestDetail {
    return makeRequest({ request_type: REQUEST_TYPE.ADVANCE, status: "PAID", currency: "PEN", requester_id: "user-1",
      scheduled_rendition_at: "2099-12-31", ...overrides });
  }
  const draftSettlement = { id: "settlement-1", request_code: "REXAN-1", sequential_number: null, request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: "DRAFT" as const, requested_amount: 100, currency: "PEN" as const, concept: "Rendición", requester_id: "user-1", created_at: "2026-05-01T10:00:00Z" };

  it("muestra un borrador como «En preparación» y explica el botón que ve el solicitante", () => {
    loadRequest(paidAdvance({ advanceSettlements: [draftSettlement] }));
    render(<RequestDetailPage />);
    expect(screen.getByText("En preparación")).toBeInTheDocument();
    expect(screen.queryByText("En revisión")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar rendición" })).toBeInTheDocument();
    expect(screen.getByText('Prepara tu rendición con el botón "Continuar rendición". Cuando la envíes, Finanzas (GIOF) la revisará.')).toBeInTheDocument();
    expect(screen.queryByText(/Bandeja de Rendiciones/)).not.toBeInTheDocument();
  });

  it("muestra «Vencida» antes que «En preparación» cuando el plazo pasó", () => {
    loadRequest(paidAdvance({ scheduled_rendition_at: "2020-01-01", advanceSettlements: [draftSettlement] }));
    render(<RequestDetailPage />);
    expect(screen.getByText("Vencida")).toBeInTheDocument();
    expect(screen.queryByText("En preparación")).not.toBeInTheDocument();
  });

  const technical = {
    rexan_activation: { job_id: "job-1", status: "RETRYING" as const, attempt_count: 2, next_attempt_at: "2026-07-26T18:00:00.000Z" },
    payment: makePayment({ drive_projection_status: "PENDING", drive_projection_attempt_count: 1, drive_projection_max_attempts: 5 }),
  };

  it("oculta al solicitante los intentos técnicos de activación y de archivo en Drive", () => {
    loadRequest(paidAdvance(technical));
    render(<RequestDetailPage />);
    expect(screen.queryByText("Activación de rendición")).not.toBeInTheDocument();
    expect(screen.queryByText("Archivo contable en Drive")).not.toBeInTheDocument();
    expect(screen.queryByText("Próximo intento")).not.toBeInTheDocument();
  });

  it("avisa al solicitante qué hacer si la activación falló", () => {
    loadRequest(paidAdvance({ ...technical, rexan_activation: { ...technical.rexan_activation, status: "FAILED" } }));
    render(<RequestDetailPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("No pudimos preparar tu rendición. Avisa a Finanzas (GIOF) para que la vuelva a intentar.");
    expect(screen.queryByText("Próximo intento")).not.toBeInTheDocument();
  });

  it.each(["GIOF_GESTOR", "ADMIN_SISTEMA"])("%s sigue viendo los intentos técnicos", role => {
    mocks.role = role;
    loadRequest(paidAdvance({ ...technical, requester_id: "another-owner" }));
    render(<RequestDetailPage />);
    expect(screen.getByText("Activación de rendición")).toBeInTheDocument();
    expect(screen.getByText("Archivo contable en Drive")).toBeInTheDocument();
  });
});

describe("RequestDetailPage error states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [403, "No tienes acceso a esta solicitud."],
    [404, "La solicitud no existe o ya no está disponible."],
    // A malformed link (for example /requests/renditions) gets a 400 from the API.
    [400, "La solicitud no existe o ya no está disponible."],
  ])("renders a safe %s state without retrying or exposing backend details", (status, message) => {
    mocks.useRequest.mockReturnValue({
      request: null,
      isInitialLoading: false,
      isRefreshing: false,
      error: apiError(status),
      refetch: mocks.refetch,
      patchRequest: vi.fn(),
    });

    render(<RequestDetailPage />);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText("sensitive backend detail")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /reintentar/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /volver a solicitudes/i }));
    expect(mocks.push).toHaveBeenCalledWith("/requests");
    expect(window.location.pathname).not.toBe("/login");
  });

  it("retains generic retry behavior for non-terminal errors", () => {
    mocks.useRequest.mockReturnValue({
      request: null,
      isInitialLoading: false,
      isRefreshing: false,
      error: new Error("No se pudo cargar"),
      refetch: mocks.refetch,
      patchRequest: vi.fn(),
    });

    render(<RequestDetailPage />);
    expect(screen.getByText("No se pudo cargar")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /reintentar/i }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });
});
