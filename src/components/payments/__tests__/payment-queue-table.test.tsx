import { render, screen, within } from "@testing-library/react";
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

function renderQueue(requests: PaymentRequest[] = [makeRequest()]) {
  return render(
    <PaymentQueueTable
      requests={requests}
      isLoading={false}
      onRegisterPayment={vi.fn()}
      currentUserId="giof-1"
      isGiofManager
      selectedRequestIds={[]}
      onToggleRequest={vi.fn()}
      onToggleAll={vi.fn()}
      selectedAssignmentIds={[]}
      onToggleAssignment={vi.fn()}
      onToggleAllAssignments={vi.fn()}
    />,
  );
}

describe("Pagar checkbox", () => {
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
      "Asígnate esta solicitud para pagarla.",
    ],
    [
      "assigned to someone else",
      { assigneeId: "giof-2", assigneeName: "Gestor Dos", assignmentState: "OTHER" as const },
      {},
      "Asígnate esta solicitud para pagarla.",
    ],
    [
      "in use by someone else",
      { lease: otherLease },
      {},
      "En uso por otra persona.",
    ],
    [
      "in use and not acquirable",
      { lease: otherLease, leaseState: "ACTIVE_OTHER" as const, canAcquire: false },
      {},
      "En uso por otra persona.",
    ],
    [
      "in an unsupported currency",
      {},
      { currency: null },
      "Moneda no soportada: actualiza la solicitud.",
    ],
    [
      "already registered",
      {},
      { payment_id: "payment-1" },
      "Esta solicitud ya no está pendiente de pago.",
    ],
  ])("shows a disabled Pagar box with the reason when %s", (_case, work, request, reason) => {
    renderQueue([makeRequest({ ...request, giof_work: { ...ownWork, ...work } })]);
    const checkbox = screen.getByRole("checkbox", {
      name: "Seleccionar SOL-1 para pago masivo",
    });
    expect(checkbox).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toHaveAttribute("title", reason);
    expect(checkbox).toHaveAccessibleDescription(reason);
    expect(checkbox).toHaveClass("disabled:cursor-not-allowed");
    expect(checkbox.closest("label")).toHaveAttribute("title", reason);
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
    screen.getByRole("checkbox", { name: "Seleccionar SOL-1 para pago masivo" }).click();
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
      "Solo consulta: asígnate este trabajo para operarlo.",
    );
  });

  it("is hidden for the assignee, who can pay without opening a session first", () => {
    renderQueue();
    expect(screen.getByText("Asignada a ti")).toBeInTheDocument();
    expect(screen.queryByText("Solo lectura")).not.toBeInTheDocument();
  });
});

describe("payment queue table layout", () => {
  it("scrolls inside a bounded container so the horizontal bar stays visible", () => {
    renderQueue();
    const container = screen.getByRole("table").parentElement!;
    expect(container).toHaveClass("max-h-[calc(100dvh-16rem)]", "overflow-auto");
    expect(container.parentElement).not.toHaveClass("overflow-x-auto");
  });

  it("keeps the header row fixed while scrolling", () => {
    renderQueue();
    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveClass("sticky", "top-0", "bg-background");
    }
  });

  it("pins Acciones to the right in the header and in every row", () => {
    renderQueue([makeRequest(), makeRequest({ id: "req-2", request_code: "SOL-2" })]);
    expect(screen.getByRole("columnheader", { name: "Acciones" })).toHaveClass(
      "sticky",
      "right-0",
      "top-0",
      "border-l",
      "bg-background",
    );
    for (const row of screen.getAllByTestId("payment-queue-row")) {
      const cells = within(row).getAllByRole("cell");
      expect(cells.at(-1)).toHaveClass("sticky", "right-0", "border-l", "bg-background");
    }
  });

  it("keeps the Asignar column pinned to the left", () => {
    renderQueue();
    expect(screen.getByRole("columnheader", { name: /Asignar/ })).toHaveClass(
      "sticky",
      "left-0",
      "top-0",
    );
    const firstCell = within(screen.getByTestId("payment-queue-row")).getAllByRole("cell")[0];
    expect(firstCell).toHaveClass("sticky", "left-0");
  });
});
