import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BulkMarkPaidModal } from "@/components/payments/bulk-mark-paid-modal";
import { RegisterPaymentModal } from "@/components/payments/register-payment-modal";
import { ApiRequestError } from "@/lib/api-client";
import type { PaymentRequest } from "@/types/requests";

// Key fragment: who registers the rate, where, and what to do next.
const PAYMENT_GUIDANCE = /GIOF Manager.*Tipo de cambio mensual.*vuelve a registrar el pago/;

const mocks = vi.hoisted(() => ({
  registerPayment: vi.fn(),
  bulkMarkPaid: vi.fn(),
}));

vi.mock("@/hooks/use-requests", () => ({
  useRegisterPayment: () => ({
    registerPayment: mocks.registerPayment,
    isLoading: false,
    error: null,
  }),
  useBulkMarkPaid: () => ({
    bulkMarkPaid: mocks.bulkMarkPaid,
    isLoading: false,
  }),
}));

const usdRequest = {
  id: "usd-1",
  request_code: "SOL-USD-1",
  requested_amount: 100,
  currency: "USD",
  request_type: "REIMBURSEMENT",
  status: "APPROVED",
  giof_work: {
    pool: "PAYMENT",
    assigneeId: "giof-1",
    assigneeName: "Gestor Uno",
    assignmentVersion: "1",
    lease: null,
    canAssign: true,
    canAcquire: true,
    canEdit: false,
    readOnly: true,
  },
} as PaymentRequest;

// El servidor nombra el mes de la fecha efectiva del pago, no el mes actual.
const SERVER_MESSAGE =
  "Falta el tipo de cambio referencial de octubre de 2026. Un usuario GIOF Manager debe registrarlo en Catálogos › Tipo de cambio mensual. Luego vuelve a registrar el pago.";

function monthlyFxReferenceRequired(message: string): ApiRequestError {
  return new ApiRequestError(400, {
    statusCode: 400,
    code: "MONTHLY_FX_REFERENCE_REQUIRED",
    message,
    error: "Bad Request",
    timestamp: "2026-11-13T00:00:00.000Z",
    path: "/requests/usd-1/payments",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("missing monthly FX reference while paying", () => {
  it.each([
    ["shows the server message that names the month of the payment", SERVER_MESSAGE, /octubre de 2026.*GIOF Manager.*Tipo de cambio mensual.*vuelve a registrar el pago/],
    ["falls back to the Manager guidance when the server sends no message", "", PAYMENT_GUIDANCE],
  ])("single payment %s", async (_label, message, expected) => {
    mocks.registerPayment.mockRejectedValue(monthlyFxReferenceRequired(message));
    const user = userEvent.setup();
    render(
      <RegisterPaymentModal
        request={usdRequest}
        open
        operationalContext={{
          pool: "PAYMENT",
          requestId: "usd-1",
          ownerId: "giof-1",
          token: "lease-token",
          assignmentVersion: "1",
          ttlSeconds: 60,
          heartbeatIntervalSeconds: 20,
          heartbeatAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await user.type(screen.getByTestId("payment-reference-input"), "OP-12345");
    await user.upload(
      screen.getByTestId("payment-proof-input"),
      new File(["proof"], "constancia.pdf", { type: "application/pdf" }),
    );
    await user.click(
      screen.getAllByRole("button", { name: "Registrar pago" }).at(-1)!,
    );

    await waitFor(() => expect(mocks.registerPayment).toHaveBeenCalledOnce());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(expected);
  });

  it.each([
    ["shows the server message that names the month of the payment", SERVER_MESSAGE, /octubre de 2026.*GIOF Manager.*Tipo de cambio mensual.*vuelve a registrar el pago/],
    ["falls back to the Manager guidance when the server sends no message", "", PAYMENT_GUIDANCE],
  ])("bulk item rejected for a missing monthly rate %s", async (_label, message, expected) => {
    mocks.bulkMarkPaid.mockImplementation(async (input) => ({
      items: [
        {
          request_id: "usd-1",
          command_id: input.items[0].command_id,
          outcome: "FAILED",
          payment_id: null,
          code: "MONTHLY_FX_REFERENCE_REQUIRED",
          message,
          original: { amount: "100.00", currency: "USD" },
          actual_disbursement: null,
          missing_fields: [],
          valuation: null,
          rexan_activation: null,
        },
      ],
      amounts_by_currency: {},
      unresolved_count: 0,
      totals_complete: false,
    }));
    const user = userEvent.setup();
    render(
      <BulkMarkPaidModal
        requests={[usdRequest]}
        open
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
        prepareItems={async (requests) =>
          requests.map((row) => ({
            request_id: row.id,
            assignment_version: 1,
            lease_token: "lease",
          }))
        }
      />,
    );

    await user.type(screen.getByLabelText(/Fecha efectiva/), "2026-11-10T10:30");
    await user.click(screen.getByLabelText(/Confirmo que las transferencias/));
    await user.click(screen.getByRole("button", { name: "Marcar 1 pagos" }));

    const results = await screen.findByRole("list", { name: "Resultados por solicitud" });
    await waitFor(() => expect(results).toHaveTextContent(expected));
  });

  it("keeps the backend message for other bulk item codes", async () => {
    mocks.bulkMarkPaid.mockImplementation(async (input) => ({
      items: [
        {
          request_id: "usd-1",
          command_id: input.items[0].command_id,
          outcome: "FAILED",
          payment_id: null,
          code: "PAYMENT_COMMAND_CONFLICT",
          message: "Error independiente",
          original: { amount: "100.00", currency: "USD" },
          actual_disbursement: null,
          missing_fields: [],
          valuation: null,
          rexan_activation: null,
        },
      ],
      amounts_by_currency: {},
      unresolved_count: 0,
      totals_complete: false,
    }));
    const user = userEvent.setup();
    render(
      <BulkMarkPaidModal
        requests={[usdRequest]}
        open
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
        prepareItems={async (requests) =>
          requests.map((row) => ({
            request_id: row.id,
            assignment_version: 1,
            lease_token: "lease",
          }))
        }
      />,
    );

    await user.type(screen.getByLabelText(/Fecha efectiva/), "2026-11-10T10:30");
    await user.click(screen.getByLabelText(/Confirmo que las transferencias/));
    await user.click(screen.getByRole("button", { name: "Marcar 1 pagos" }));

    const results = await screen.findByRole("list", { name: "Resultados por solicitud" });
    await waitFor(() => expect(results).toHaveTextContent("Error independiente"));
    expect(results).not.toHaveTextContent(PAYMENT_GUIDANCE);
  });
});
