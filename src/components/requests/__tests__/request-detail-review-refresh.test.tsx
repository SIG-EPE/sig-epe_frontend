import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RequestDetailPage } from "@/components/requests/request-detail-page";
import { REQUEST_STATUS, REQUEST_TYPE, type RequestDetail } from "@/types/requests";
import { makeDetail } from "./fixtures/detail-fixtures";

const mocks = vi.hoisted(() => ({
  approveRequest: vi.fn(),
  observeRequest: vi.fn(),
  rejectRequest: vi.fn(),
  useRequest: vi.fn(),
  requestRefetch: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "req-1" }),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({
    user: { id: "giof-1", role: { code: "GIOF_GESTOR", name: "GIOF Gestor" } },
  }),
}));
vi.mock("@/hooks/use-request-detail", () => ({ useRequestDetail: (id?: string) => mocks.useRequest(id) }));
vi.mock("@/hooks/use-requests", () => ({
  useRequestDocuments: () => ({ documents: [], isLoading: false, error: null, refetch: vi.fn() }),
  useRequestReceiptReviews: () => ({ receipts: [], isLoading: false, error: null, refetch: vi.fn() }),
  useRequestRenditionReport: () => ({ report: null, isLoading: false, error: null, refetch: vi.fn() }),
  useSettlementContext: () => ({ context: null, isLoading: false, error: null, refetch: vi.fn() }),
  useApproveRequest: () => ({ approveRequest: mocks.approveRequest, isLoading: false }),
  useObserveRequest: () => ({ observeRequest: mocks.observeRequest, isLoading: false }),
  useRejectRequest: () => ({ rejectRequest: mocks.rejectRequest, isLoading: false }),
  useStartAdvanceSettlement: () => ({ startAdvanceSettlement: vi.fn(), isLoading: false }),
  useRetryRexanActivation: () => ({ retryRexanActivation: vi.fn(), isLoading: false }),
}));
vi.mock("@/hooks/use-global-refund", () => ({
  useGlobalRefund: () => ({
    data: null, error: null, loading: false, hasGlobalHistory: false, context: "approval-offline", refetch: vi.fn(), refetchAfterWrite: vi.fn(),
  }),
}));
vi.mock("@/components/requests/request-status-stepper", () => ({ RequestStatusStepper: () => <div /> }));
vi.mock("@/components/requests/request-documents-card", () => ({ RequestDocumentsCard: () => <div /> }));
vi.mock("@/components/requests/structured-rendition-report-card", () => ({ StructuredRenditionReportCard: () => <div /> }));
vi.mock("@/components/requests/status-badge", () => ({
  StatusBadge: ({ status }: { status: string }) => <span data-testid="status-badge">{status}</span>,
}));

function makeRequest(status: RequestDetail["status"]): RequestDetail {
  return makeDetail({
    id: "req-1",
    request_code: "SOL-1",
    request_type: REQUEST_TYPE.ADVANCE,
    status,
    requester_id: "user-1",
    giof_work: {
      pool: "REQUEST",
      assigneeId: "giof-1",
      assigneeName: "Gestor Uno",
      assignmentVersion: "1",
      lease: { ownerId: "giof-1", heartbeatAt: "2026-05-01T10:00:00.000Z", expiresAt: "2099-05-01T10:05:00.000Z" },
      canAssign: true,
      canAcquire: true,
      canEdit: true,
      readOnly: false,
    },
  });
}

let currentStatus: RequestDetail["status"];
let refreshControl: { resolve: () => void; reject: () => void };

type Flow = {
  open: string;
  field?: { text: (name: string) => HTMLElement; value: string };
  confirm: string;
  toast: string;
  mock: ReturnType<typeof vi.fn>;
};

const flows: Record<string, Flow> = {
  Observar: {
    open: "Observar",
    field: { text: () => screen.getByLabelText("Comentario *"), value: "Falta el sustento" },
    confirm: "Registrar observación",
    toast: "Solicitud observada correctamente",
    mock: mocks.observeRequest,
  },
  Rechazar: {
    open: "Rechazar",
    field: { text: () => screen.getByPlaceholderText("Motivo del rechazo *"), value: "No corresponde" },
    confirm: "Rechazar solicitud",
    toast: "Solicitud rechazada correctamente",
    mock: mocks.rejectRequest,
  },
};

describe("RequestDetailPage review actions refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentStatus = REQUEST_STATUS.SUBMITTED;
    mocks.useRequest.mockImplementation(() => ({
      request: makeRequest(currentStatus), isLoading: false, error: null, refetch: mocks.requestRefetch, patchRequest: vi.fn(),
    }));
    mocks.approveRequest.mockResolvedValue({});
    mocks.observeRequest.mockResolvedValue({});
    mocks.rejectRequest.mockResolvedValue({});
    mocks.requestRefetch.mockImplementation(
      () => new Promise<void>((resolve, reject) => {
        refreshControl = {
          resolve: () => { currentStatus = REQUEST_STATUS.APPROVED; resolve(); },
          reject: () => reject(new Error("refresh failed")),
        };
      }),
    );
  });

  async function startFlow(flow: Flow) {
    const user = userEvent.setup();
    render(<RequestDetailPage />);
    await user.click(screen.getByRole("button", { name: flow.open }));
    if (flow.field) await user.type(flow.field.text(flow.open), flow.field.value);
    return user;
  }

  function lastButton(name: string): HTMLElement {
    const buttons = screen.getAllByRole("button", { name });
    return buttons[buttons.length - 1];
  }

  describe.each(Object.keys(flows))("%s", (key) => {
    const flow = flows[key];

    it("waits for the refresh before the toast and keeps review buttons disabled meanwhile", async () => {
      const user = await startFlow(flow);
      await user.click(lastButton(flow.confirm));
      await waitFor(() => expect(mocks.requestRefetch).toHaveBeenCalledWith({ background: true, force: true }));

      expect(flow.mock).toHaveBeenCalledTimes(1);
      expect(mocks.toastSuccess).not.toHaveBeenCalled();
      for (const name of ["Observar", "Aprobar", "Rechazar"]) {
        expect(screen.getByRole("button", { name })).toBeDisabled();
      }

      await act(async () => { refreshControl.resolve(); });
      await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(flow.toast));
      expect(screen.getByTestId("status-badge")).toHaveTextContent(REQUEST_STATUS.APPROVED);
    });

    it("shows «Actualizando...» on the disabled confirm button while the refresh runs, then closes the dialog", async () => {
      const user = await startFlow(flow);
      await user.click(lastButton(flow.confirm));
      const updating = await screen.findByRole("button", { name: "Actualizando..." });
      expect(updating).toBeDisabled();
      expect(screen.queryByRole("button", { name: flow.confirm })).not.toBeInTheDocument();

      await act(async () => { refreshControl.resolve(); });
      await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(flow.toast));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Actualizando..." })).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("sends one request on a double click", async () => {
      const user = await startFlow(flow);
      await user.dblClick(lastButton(flow.confirm));
      await waitFor(() => expect(flow.mock).toHaveBeenCalled());
      expect(flow.mock).toHaveBeenCalledTimes(1);
      await act(async () => { refreshControl.resolve(); });
    });

    it("still shows the success toast when the refresh fails", async () => {
      const user = await startFlow(flow);
      await user.click(lastButton(flow.confirm));
      await waitFor(() => expect(mocks.requestRefetch).toHaveBeenCalled());
      await act(async () => { refreshControl.reject(); });
      await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(flow.toast));
      expect(mocks.toastError).not.toHaveBeenCalled();
    });
  });

  it("shows «Actualizando...» on the approve confirm button while the refresh runs", async () => {
    const user = userEvent.setup();
    render(<RequestDetailPage />);
    await user.click(screen.getByRole("button", { name: "Aprobar" }));
    await user.click(lastButton("Aprobar solicitud"));
    expect(await screen.findByRole("button", { name: "Actualizando..." })).toBeDisabled();
    await act(async () => { refreshControl.resolve(); });
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Solicitud enviada a gestión de pago"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps approving: one request on a double click and the toast after the refresh", async () => {
    const user = userEvent.setup();
    render(<RequestDetailPage />);
    await user.click(screen.getByRole("button", { name: "Aprobar" }));
    await user.dblClick(lastButton("Aprobar solicitud"));
    await waitFor(() => expect(mocks.approveRequest).toHaveBeenCalledTimes(1));
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    await act(async () => { refreshControl.resolve(); });
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Solicitud enviada a gestión de pago"));
    expect(mocks.approveRequest).toHaveBeenCalledTimes(1);
  });

  describe("after a completed review action the work is no longer editable", () => {
    beforeEach(() => {
      mocks.useRequest.mockImplementation(() => {
        const request = makeRequest(currentStatus);
        const done = currentStatus !== REQUEST_STATUS.SUBMITTED;
        return {
          request: done && request.giof_work
            ? { ...request, giof_work: { ...request.giof_work, canEdit: false, readOnly: true } }
            : request,
          isLoading: false, error: null, refetch: mocks.requestRefetch, patchRequest: vi.fn(),
        };
      });
    });

    it.each([
      ["Aprobar", "Aprobar solicitud", undefined, "Solicitud aprobada. Pasó a la Cola de Pagos."],
      ["Observar", "Registrar observación", flows.Observar.field, "Solicitud observada. Volvió al solicitante para que la corrija."],
      ["Rechazar", "Rechazar solicitud", flows.Rechazar.field, "Solicitud rechazada."],
    ])("%s shows the outcome instead of the read-only hint", async (open, confirm, field, message) => {
      const user = userEvent.setup();
      render(<RequestDetailPage />);
      await user.click(screen.getByRole("button", { name: open }));
      if (field) await user.type(field.text(open), field.value);
      await user.click(lastButton(confirm));
      await waitFor(() => expect(mocks.requestRefetch).toHaveBeenCalled());
      await act(async () => { refreshControl.resolve(); });

      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByText(/Vista de solo lectura/)).not.toBeInTheDocument();
    });
  });
});
