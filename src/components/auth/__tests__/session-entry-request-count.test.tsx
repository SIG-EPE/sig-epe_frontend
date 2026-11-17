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
const SESSION_TTL_MS = 7 * 24 * 60 * 60_000;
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

// Token sintético con la forma de un JWT: el cliente solo lee `exp` para agendar la renovación.
function syntheticAccessToken(expiresAtMs: number): string {
  return [
    base64Url({ alg: "HS256", typ: "JWT" }),
    base64Url({ sub: BACKEND_USER.id, role: "SOLICITANTE_EPE", scope: "full", iat: Math.floor(Date.now() / 1000), exp: Math.floor(expiresAtMs / 1000) }),
    "firma-sintetica",
  ].join(".");
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), { status, headers: { "Content-Type": "application/json" } });
}

function RequestsListPage() {
  const { total, isInitialLoading } = useRequests({ scope: "mine", page: 1, limit: 20 });
  return <p>{isInitialLoading ? "Cargando solicitudes" : `Solicitudes: ${total}`}</p>;
}

function renderProtectedListPage() {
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

describe("entrada a la app: cada recurso se pide una sola vez", () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  function requestCounts(): Record<string, number> {
    return fetchMock.mock.calls.reduce<Record<string, number>>((counts, [input, init]) => {
      const key = `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`;
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    }, {});
  }

  async function advance(ms: number): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(ENTRY_TIME);
    mockReplace.mockReset();
    window.history.replaceState(null, "", "/requests?scope=mine");
    clearQueryCache();
    useSessionStatus.getState().reset();
    // Estado de una pestaña recién cargada: el store vive solo en memoria.
    useAuthStore.setState({ user: null, accessToken: null, accessTokenExpiresAt: null, sessionExpiresAt: null, isLoading: true });
    document.cookie = `access_token=${syntheticAccessToken(ENTRY_TIME.getTime() + ACCESS_TTL_MS)}; path=/`;
    fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path === "/auth/me") return json(BACKEND_USER);
      if (path === "/auth/refresh") {
        const now = Date.now();
        return json({
          accessToken: syntheticAccessToken(now + ACCESS_TTL_MS),
          accessTokenExpiresAt: new Date(now + ACCESS_TTL_MS).toISOString(),
          // El backend firma un refresh token nuevo de 7 días: el vencimiento de sesión se desliza.
          sessionExpiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
          onboardingRequired: false,
          user: BACKEND_USER,
        });
      }
      if (path === "/requests") return json({ requests: [], total: 3, page: 1, limit: 20 });
      return json(null, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.cookie = "access_token=; path=/; max-age=0";
  });

  it("una recarga de la lista pide /auth/me y la lista una vez, y solo renueva cerca del vencimiento", async () => {
    renderProtectedListPage();
    await advance(0);
    await advance(0);
    const timeline: Record<string, Record<string, number>> = { entrada: requestCounts() };

    // Un minuto después de entrar todavía no hace falta renovar.
    await advance(60_000);
    timeline.primerMinuto = requestCounts();

    // Primer refresh un minuto antes de que venza el access token.
    await advance(ACCESS_TTL_MS - 2 * 60_000);
    timeline.primerRefresh = requestCounts();

    // Segundo refresh: el vencimiento de sesión se vuelve a deslizar.
    await advance(ACCESS_TTL_MS);
    timeline.segundoRefresh = requestCounts();

    expect(timeline).toEqual({
      entrada: { "GET /auth/me": 1, "GET /requests": 1 },
      primerMinuto: { "GET /auth/me": 1, "GET /requests": 1 },
      primerRefresh: { "GET /auth/me": 1, "POST /auth/refresh": 1, "GET /requests": 1 },
      segundoRefresh: { "GET /auth/me": 1, "POST /auth/refresh": 2, "GET /requests": 1 },
    });
    expect(screen.getByText("Solicitudes: 3")).toBeInTheDocument();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("si el refresh es rechazado, limpia la sesión y el final suave lleva al login conservando la ruta", async () => {
    renderProtectedListPage();
    await advance(0);
    await advance(0);
    fetchMock.mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      return path === "/auth/refresh" ? new Response(JSON.stringify({ message: "Sesión expirada" }), { status: 401 }) : json(null, 404);
    });

    await advance(ACCESS_TTL_MS);

    expect(useAuthStore.getState().user).toBeNull();
    // Sin recarga ni redirección automática: la página explica qué pasó.
    expect(mockReplace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Volver a iniciar sesión" }));
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/login?returnTo=%2Frequests%3Fscope%3Dmine");
  });
});
