import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeDetail } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import { makeEditor } from "@/components/requests/__tests__/fixtures/editor-fixtures";
import { EditRequestPage } from "@/components/requests/edit-request-page";
import { useCachedResource } from "@/hooks/use-cached-resource";
import { useRequestDetail } from "@/hooks/use-request-detail";
import { syncAuthSession } from "@/lib/auth/session-sync";
import { clearQueryCache } from "@/lib/query-cache";
import { getRequestDetail } from "@/lib/request-detail";
import { getRequestEditor } from "@/lib/request-editor";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser, BackendAuthUser } from "@/types/auth";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "request-1" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/request-editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/request-editor")>()),
  getRequestEditor: vi.fn(),
}));

vi.mock("@/lib/request-detail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/request-detail")>()),
  getRequestDetail: vi.fn(),
}));

vi.mock("@/hooks/use-requests", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-requests")>()),
  useSettlementContext: () => ({ context: null, isLoading: false, error: null, refetch: vi.fn() }),
}));

// El formulario real es grande; basta un campo no controlado: si se desmonta, lo escrito se pierde.
vi.mock("@/components/requests/request-form", () => ({
  RequestForm: () => <input aria-label="Concepto del gasto" />,
}));

const USER: AuthUser = {
  id: "requester-1",
  firstName: "Persona",
  lastName: "Solicitante",
  email: "persona@example.test",
  documentNumber: "10000002",
  onboardingCompleted: true,
  authSource: "LOCAL",
  role: { code: "SOLICITANTE_EPE", name: "Solicitante" },
};
const BACKEND_USER: BackendAuthUser = {
  id: USER.id,
  firstName: USER.firstName,
  lastName: USER.lastName,
  email: USER.email,
  epeDni: USER.documentNumber,
  onboardingCompleted: true,
  authSource: "LOCAL",
  roles: [{ code: "SOLICITANTE_EPE", name: "Solicitante" }],
};
const LOGIN_EXPIRY = "2026-11-23T10:00:00.000Z";
const SLID_EXPIRY = "2026-11-23T10:15:00.000Z";
const UNSAVED_TEXT = "Pasajes a la sede regional";

function renewToken(): void {
  // Mismo usuario y rol, token nuevo y vencimiento de sesión deslizado, como responde /auth/refresh.
  syncAuthSession({
    accessToken: "token-renovado",
    accessTokenExpiresAt: "2026-11-16T10:30:00.000Z",
    sessionExpiresAt: SLID_EXPIRY,
    user: BACKEND_USER,
  });
}

beforeEach(() => {
  vi.mocked(getRequestEditor).mockReset();
  vi.mocked(getRequestDetail).mockReset();
  clearQueryCache();
  useAuthStore.getState().clearAuth();
  useAuthStore.getState().setAuth(USER, "token-login", {
    accessTokenExpiresAt: "2026-11-16T10:15:00.000Z",
    sessionExpiresAt: LOGIN_EXPIRY,
  });
});

afterEach(() => {
  cleanup();
  clearQueryCache();
});

describe("editor de solicitud ante una renovación del token", () => {
  beforeEach(() => {
    vi.mocked(getRequestEditor).mockResolvedValue(
      makeEditor({ id: "request-1", requester_id: USER.id, status: "DRAFT" }),
    );
  });

  async function typeUnsavedConcept(): Promise<void> {
    render(<EditRequestPage />);
    const field = await screen.findByRole("textbox", { name: "Concepto del gasto" });
    await userEvent.setup().type(field, UNSAVED_TEXT);
    expect(field).toHaveValue(UNSAVED_TEXT);
  }

  it("conserva el formulario abierto y lo escrito sin guardar cuando el refresh desliza el vencimiento", async () => {
    await typeUnsavedConcept();

    act(() => renewToken());

    expect(screen.getByRole("textbox", { name: "Concepto del gasto" })).toHaveValue(UNSAVED_TEXT);
    expect(screen.queryByText("Cargando solicitud...")).not.toBeInTheDocument();
    expect(getRequestEditor).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["logout y nuevo login del mismo usuario", () => {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(USER, "token-nuevo-login", { sessionExpiresAt: "2026-11-23T11:00:00.000Z" });
    }],
    ["otro usuario", () => {
      useAuthStore.getState().setAuth({ ...USER, id: "requester-2" }, "token-otro", { sessionExpiresAt: LOGIN_EXPIRY });
    }],
  ])("%s descarta el editor y lo escrito", async (_label, change) => {
    await typeUnsavedConcept();
    vi.mocked(getRequestEditor).mockReturnValue(new Promise(() => undefined));

    act(() => change());

    expect(screen.queryByRole("textbox", { name: "Concepto del gasto" })).not.toBeInTheDocument();
    expect(getRequestEditor).toHaveBeenCalledTimes(2);
  });
});

describe("detalle y listas ante una renovación del token", () => {
  it("el detalle no vuelve al skeleton ni se vuelve a pedir", async () => {
    vi.mocked(getRequestDetail).mockResolvedValue(makeDetail({ id: "request-1", concept: "Detalle vigente" }));
    const { result } = renderHook(() => useRequestDetail("request-1"));
    await waitFor(() => expect(result.current.request?.concept).toBe("Detalle vigente"));

    act(() => renewToken());

    expect(result.current.request?.concept).toBe("Detalle vigente");
    expect(result.current.isInitialLoading).toBe(false);
    expect(getRequestDetail).toHaveBeenCalledTimes(1);
  });

  it("una lista en caché conserva sus filas y no se vuelve a pedir", async () => {
    const read = vi.fn(async () => ["fila-1", "fila-2"]);
    const { result } = renderHook(() => useCachedResource({ key: ["requests", "mine", 1], ttlMs: 60_000, queryFn: read }));
    await waitFor(() => expect(result.current.data).toEqual(["fila-1", "fila-2"]));

    act(() => renewToken());

    expect(result.current.data).toEqual(["fila-1", "fila-2"]);
    expect(result.current.isInitialLoading).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("el logout sigue vaciando la lista", async () => {
    const read = vi.fn(async () => ["fila-privada"]);
    const { result } = renderHook(() => useCachedResource({ key: ["requests", "mine", 1], ttlMs: 60_000, queryFn: read }));
    await waitFor(() => expect(result.current.data).toEqual(["fila-privada"]));

    act(() => useAuthStore.getState().clearAuth());

    expect(result.current.data).toBeNull();
  });
});
