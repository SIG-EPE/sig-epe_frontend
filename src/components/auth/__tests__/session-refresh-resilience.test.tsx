import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthGate } from "@/components/auth/auth-gate";
import { RouteAccessGuard } from "@/components/auth/route-access-guard";
import { SessionManager } from "@/components/auth/session-manager";
import { useRequests } from "@/hooks/use-requests";
import { useSessionStatus } from "@/lib/auth/session-status";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { BackendAuthUser } from "@/types/auth";

const { mockReplace } = vi.hoisted(() => ({ mockReplace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: vi.fn() }),
  usePathname: () => "/requests",
}));

const ENTRY_TIME = new Date("2026-11-16T10:00:00.000Z");
const ACCESS_TTL_MS = 15 * 60_000;
const LOGIN_RETURN_PATH = "/login?returnTo=%2Frequests%3Fscope%3Dmine";
const BACKEND_USER: BackendAuthUser = {
  id: "requester-1",
  firstName: "Persona",
  lastName: "Solicitante",
  email: "persona@example.test",
  epeDni: "10000002",
  onboardingCompleted: true,
  authSource: "LOCAL",
  roles: [{ code: "SOLICITANTE_EPE", name: "Solicitante" }],
};

function base64Url(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function syntheticAccessToken(expiresAtMs: number): string {
  return [
    base64Url({ alg: "HS256", typ: "JWT" }),
    base64Url({ sub: BACKEND_USER.id, role: "SOLICITANTE_EPE", scope: "full", exp: Math.floor(expiresAtMs / 1000) }),
    "firma-sintetica",
  ].join(".");
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(status === 200 ? { data } : { message: "error" }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renewedSession(): Response {
  const now = Date.now();
  return json({
    accessToken: syntheticAccessToken(now + ACCESS_TTL_MS),
    accessTokenExpiresAt: new Date(now + ACCESS_TTL_MS).toISOString(),
    sessionExpiresAt: new Date(now + 7 * 24 * 60 * 60_000).toISOString(),
    onboardingRequired: false,
    user: BACKEND_USER,
  });
}

function RequestsListPage() {
  const { total, isInitialLoading } = useRequests({ scope: "mine", page: 1, limit: 20 });
  return <p>{isInitialLoading ? "Cargando solicitudes" : `Solicitudes: ${total}`}</p>;
}

function renderApp() {
  return render(
    <SessionManager>
      <AuthGate>
        <RouteAccessGuard>
          <RequestsListPage />
        </RouteAccessGuard>
      </AuthGate>
    </SessionManager>,
  );
}

describe("fallas pasajeras al renovar la sesión", () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  let refreshResponses: Array<() => Response | Promise<Response>>;
  let meResponses: Array<() => Response>;

  function calls(path: string): number {
    return fetchMock.mock.calls.filter(([input]) => new URL(String(input)).pathname === path).length;
  }

  async function advance(ms: number): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function enterWithAccessCookie(): Promise<void> {
    document.cookie = `access_token=${syntheticAccessToken(ENTRY_TIME.getTime() + ACCESS_TTL_MS)}; path=/`;
    renderApp();
    await advance(0);
    await advance(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(ENTRY_TIME);
    // Jitter factor 1: each retry waits exactly the backoff.
    vi.spyOn(Math, "random").mockReturnValue(0);
    mockReplace.mockReset();
    window.history.replaceState(null, "", "/requests?scope=mine");
    clearQueryCache();
    useSessionStatus.getState().reset();
    useAuthStore.setState({ user: null, accessToken: null, accessTokenExpiresAt: null, sessionExpiresAt: null, isLoading: true });
    refreshResponses = [];
    meResponses = [];
    fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/auth/me") return (meResponses.shift() ?? (() => json(BACKEND_USER)))();
      if (path === "/auth/refresh") return (refreshResponses.shift() ?? renewedSession)();
      if (path === "/requests") return json({ requests: [], total: 3, page: 1, limit: 20 });
      return json(null, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.cookie = "access_token=; path=/; max-age=0";
  });

  it("si el segundo intento funciona, conserva la sesión y el aviso de reconexión desaparece", async () => {
    await enterWithAccessCookie();
    refreshResponses.push(() => json(null, 503));

    await advance(ACCESS_TTL_MS - 60_000);
    expect(screen.getByRole("status")).toHaveTextContent("Problema de conexión, reintentando…");
    expect(screen.getByText("Solicitudes: 3")).toBeInTheDocument();

    await advance(1_000);
    expect(screen.queryByText("Problema de conexión, reintentando…")).not.toBeInTheDocument();
    expect(screen.getByText("Solicitudes: 3")).toBeInTheDocument();
    expect(calls("/auth/refresh")).toBe(2);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("con el token todavía vigente, agotar los reintentos no cierra la sesión", async () => {
    await enterWithAccessCookie();
    refreshResponses.push(() => json(null, 503), () => json(null, 502), () => json(null, 504));

    await advance(ACCESS_TTL_MS - 60_000);
    await advance(10_000);

    expect(calls("/auth/refresh")).toBe(3);
    expect(screen.getByText("Solicitudes: 3")).toBeInTheDocument();
    expect(useAuthStore.getState().user?.id).toBe(BACKEND_USER.id);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("si el token venció y los reintentos se agotan, termina en forma suave sin recargar", async () => {
    await enterWithAccessCookie();
    refreshResponses.push(...Array.from({ length: 6 }, () => () => json(null, 503)));
    await advance(ACCESS_TTL_MS - 60_000);
    await advance(10_000);

    // La persona vuelve a la pestaña cuando el token ya venció.
    await advance(60_000);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await advance(10_000);

    expect(screen.getByRole("alertdialog", { name: "No pudimos mantener tu sesión" })).toBeInTheDocument();
    expect(screen.queryByText("Solicitudes: 3")).not.toBeInTheDocument();
    expect(useAuthStore.getState().user).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("un rechazo del servidor termina la sesión en la página y «Volver a iniciar sesión» lleva al login con la ruta actual", async () => {
    await enterWithAccessCookie();
    refreshResponses.push(() => json(null, 401));

    await advance(ACCESS_TTL_MS - 60_000);

    expect(screen.getByRole("alertdialog", { name: "Tu sesión terminó" })).toBeInTheDocument();
    expect(screen.queryByText("Solicitudes: 3")).not.toBeInTheDocument();
    expect(calls("/auth/refresh")).toBe(1);
    expect(mockReplace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Volver a iniciar sesión" }));

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(LOGIN_RETURN_PATH);
  });

  it("al entrar sin sesión válida hay una sola redirección al login, con la ruta actual", async () => {
    refreshResponses.push(() => json(null, 401));

    renderApp();
    await advance(0);
    await advance(0);

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(LOGIN_RETURN_PATH);
  });

  it("si /auth/me falla por el servidor, muestra «No pudimos conectar.» sin redirigir ni borrar la cookie, y «Reintentar» entra", async () => {
    meResponses.push(() => json(null, 503));

    await enterWithAccessCookie();

    expect(screen.getByRole("alert")).toHaveTextContent("No pudimos conectar.");
    expect(mockReplace).not.toHaveBeenCalled();
    expect(document.cookie).toContain("access_token=");

    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await advance(0);
    await advance(0);

    expect(screen.getByText("Solicitudes: 3")).toBeInTheDocument();
    expect(calls("/auth/me")).toBe(2);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("si al entrar sin cookie el refresh no está disponible, ofrece reintentar en vez de mandar al login", async () => {
    refreshResponses.push(() => json(null, 503), () => json(null, 503), () => json(null, 503));

    renderApp();
    await advance(10_000);

    expect(screen.getByRole("alert")).toHaveTextContent("No pudimos conectar.");
    expect(calls("/auth/refresh")).toBe(3);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("un 403 de /auth/me no se reintenta: termina la sesión y redirige una sola vez", async () => {
    meResponses.push(() => json(null, 403));

    await enterWithAccessCookie();

    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(LOGIN_RETURN_PATH);
    expect(document.cookie).not.toContain("access_token=ey");
  });
});
