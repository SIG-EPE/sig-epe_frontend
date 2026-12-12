import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PaymentQueueTable } from "@/components/payments/payment-queue-table";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
} from "@/types/requests";
import type { GiofWorkMetadata } from "@/types/giof-work";

const ownWork: GiofWorkMetadata = {
  pool: "PAYMENT",
  assigneeId: "giof-1",
  assigneeName: "Gestor Uno",
  assignmentVersion: "1",
  assignmentState: "SELF",
  leaseState: "NONE",
  lease: null,
  canAssign: true,
  canAcquire: true,
  canEdit: false,
  readOnly: true,
};

function makeRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "req-1",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.REIMBURSEMENT,
    status: REQUEST_STATUS.APPROVED,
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
    beneficiary_name: "Beneficiario",
    beneficiary_document_type: null,
    beneficiary_document_number: null,
    bank_code: null,
    bank_name: null,
    account_type: null,
    bank_account: null,
    bank_cci: null,
    submitted_at: null,
    observed_at: null,
    approved_at: "2026-11-10T10:00:00.000Z",
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    giof_work: ownWork,
    created_at: "2026-11-10T10:00:00.000Z",
    updated_at: "2026-11-10T10:00:00.000Z",
    ...overrides,
  };
}

function renderQueue(
  requests: PaymentRequest[] = [makeRequest()],
  { canAssign = true }: { canAssign?: boolean } = {},
) {
  return render(
    <PaymentQueueTable
      requests={requests}
      isLoading={false}
      onRegisterPayment={vi.fn()}
      currentUserId="giof-1"
      isGiofManager={canAssign}
      bulkAssignmentMode={canAssign ? undefined : null}
      selectedRequestIds={[]}
      onToggleRequest={vi.fn()}
      onToggleAll={vi.fn()}
      selectedAssignmentIds={[]}
      onToggleAssignment={vi.fn()}
      onToggleAllAssignments={vi.fn()}
    />,
  );
}

describe("Row selection checkbox", () => {
  const otherLease = {
    ownerId: "giof-2",
    heartbeatAt: null,
    expiresAt: "2999-01-01T00:00:00.000Z",
  };

  it.each([
    [
      "unassigned",
      { assigneeId: null, assigneeName: null, assignmentState: "UNASSIGNED" as const },
      {},
      /Asígnate esta solicitud/,
    ],
    [
      "assigned to someone else",
      { assigneeId: "giof-2", assigneeName: "Gestor Dos", assignmentState: "OTHER" as const },
      {},
      /Asígnate esta solicitud/,
    ],
    [
      "in use by someone else",
      { lease: otherLease },
      {},
      /En uso por otra persona/,
    ],
    [
      "in use and not acquirable",
      { lease: otherLease, leaseState: "ACTIVE_OTHER" as const, canAcquire: false },
      {},
      /En uso por otra persona/,
    ],
    [
      "in an unsupported currency",
      {},
      { currency: null },
      /Moneda no soportada/,
    ],
    [
      "already registered",
      {},
      { payment_id: "payment-1" },
      /no está pendiente de pago/,
    ],
  ])("shows a disabled box with the payment reason when %s", (_case, work, request, reason) => {
    // Without assignment rights the box only selects for payment, so it carries the payment reason.
    renderQueue([makeRequest({ ...request, giof_work: { ...ownWork, ...work } })], {
      canAssign: false,
    });
    const checkbox = screen.getByRole("checkbox", {
      name: "Seleccionar SOL-1",
    });
    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    // Tooltip and accessible description carry the same reason.
    expect(checkbox).toHaveAttribute("title", expect.stringMatching(reason));
    expect(checkbox).toHaveAccessibleDescription(reason);
    expect(screen.queryByTestId("payment-row-checkbox")).not.toBeInTheDocument();
  });

  it("keeps an assigned, free row selectable without a reason", () => {
    const onToggleRequest = vi.fn();
    render(
      <PaymentQueueTable
        requests={[makeRequest()]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="giof-1"
        selectedRequestIds={[]}
        onToggleRequest={onToggleRequest}
        onToggleAll={vi.fn()}
      />,
    );
    const checkbox = screen.getByTestId("payment-row-checkbox");
    expect(checkbox).toBeEnabled();
    expect(checkbox).not.toHaveAttribute("title");
    checkbox.click();
    expect(onToggleRequest).toHaveBeenCalledWith("req-1", true);
  });

  it("selects the row from a click next to the small box, not only on it", () => {
    const onToggleRequest = vi.fn();
    render(
      <PaymentQueueTable
        requests={[makeRequest()]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="giof-1"
        selectedRequestIds={[]}
        onToggleRequest={onToggleRequest}
        onToggleAll={vi.fn()}
      />,
    );

    screen.getByTestId("payment-row-checkbox").parentElement!.click();

    expect(onToggleRequest).toHaveBeenCalledWith("req-1", true);
  });

  it("does not let a disabled Pagar box toggle the selection", () => {
    const onToggleRequest = vi.fn();
    render(
      <PaymentQueueTable
        requests={[
          makeRequest({
            giof_work: { ...ownWork, assigneeId: null, assignmentState: "UNASSIGNED" },
          }),
        ]}
        isLoading={false}
        onRegisterPayment={vi.fn()}
        currentUserId="giof-1"
        selectedRequestIds={[]}
        onToggleRequest={onToggleRequest}
        onToggleAll={vi.fn()}
      />,
    );
    screen.getByRole("checkbox", { name: "Seleccionar SOL-1" }).click();
    expect(onToggleRequest).not.toHaveBeenCalled();
    expect(screen.getByTestId("payment-select-all-checkbox")).toBeDisabled();
  });
});

describe("Solo lectura badge in the payment queue", () => {
  it("is shown to someone who is not the assignee and explains it", () => {
    renderQueue([
      makeRequest({
        giof_work: { ...ownWork, assigneeId: null, assigneeName: null, assignmentState: "UNASSIGNED" },
      }),
    ]);
    const badge = screen.getByLabelText("Asignación GIOF: Solo lectura");
    expect(badge).toHaveAttribute(
      "title",
      expect.stringMatching(/asígnate este trabajo/),
    );
  });

  it("is hidden for the assignee, who can pay without opening a session first", () => {
    renderQueue();
    expect(screen.getByText("Asignada a ti")).toBeInTheDocument();
    expect(screen.queryByText("Solo lectura")).not.toBeInTheDocument();
  });
});

describe("Amount cell", () => {
  it("shows a PEN amount alone, without repeating it as an accounting valuation", () => {
    renderQueue([makeRequest({ currency: REQUEST_CURRENCY.PEN, requested_amount: 2800 })]);

    expect(screen.getByText("PEN 2,800.00")).toBeInTheDocument();
    expect(screen.queryByText(/Valoración contable/)).not.toBeInTheDocument();
    expect(screen.queryByText("Principal original de solicitud")).not.toBeInTheDocument();
  });

  it("keeps a cut-off beneficiary readable on hover", () => {
    renderQueue([
      makeRequest({
        registered_party_name: "Beneficiaria Con Un Nombre Muy Largo",
        created_by_display_name: "Registrante Con Un Nombre Muy Largo",
      }),
    ]);

    expect(screen.getByText("Beneficiaria Con Un Nombre Muy Largo")).toHaveAttribute(
      "title",
      "Beneficiaria Con Un Nombre Muy Largo",
    );
    expect(screen.getByText("Registrado por: Registrante Con Un Nombre Muy Largo")).toHaveAttribute(
      "title",
      "Registrado por: Registrante Con Un Nombre Muy Largo",
    );
  });

  it("keeps the accounting valuation for a USD amount", () => {
    renderQueue([makeRequest({ currency: REQUEST_CURRENCY.USD, requested_amount: 160 })]);

    expect(screen.getByText("USD 160.00")).toBeInTheDocument();
    expect(screen.getByText(/Valoración contable/)).toBeInTheDocument();
  });
});
