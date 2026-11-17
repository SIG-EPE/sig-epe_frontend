import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  REFRESH_OUTCOME,
  REFRESH_RETRY_POLICY,
  getRetryDelayMs,
  refreshSession,
  renewSession,
} from "@/lib/auth/refresh-session";
import { useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

const USER = { id: "user-1", role: { code: "GIOF_GESTOR", name: "GIOF Gestor" } } as AuthUser;
const RENEWED = {
  accessToken: "token-renovado",
  accessTokenExpiresAt: "2099-01-01T00:15:00.000Z",
  sessionExpiresAt: "2099-01-08T00:00:00.000Z",
  onboardingRequired: false,
  user: {
    id: "user-1", firstName: "Ada", lastName: "Prueba", email: "ada@example.test", epeDni: "10000001",
    onboardingCompleted: true, authSource: "LOCAL", roles: [{ code: "GIOF_GESTOR", name: "GIOF Gestor" }],
  },
};

function respond(status: number, headers: Record<string, string> = {}): Response {
  const body = status === 200 ? { data: RENEWED } : { message: "error" };
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

const fetchMock = vi.fn<typeof fetch>();

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  // Deterministic jitter: factor 1, so each wait is exactly the backoff.
  vi.spyOn(Math, "random").mockReturnValue(0);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  useSessionStatus.getState().reset();
  useAuthStore.getState().clearAuth();
  useAuthStore.getState().setAuth(USER, "token-actual", { accessTokenExpiresAt: "2099-01-01T00:00:00.000Z" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("renewSession: solo un rechazo del servidor termina la sesión", () => {
  it.each([401, 403])("un %s es un rechazo: no reintenta y no borra la sesión por su cuenta", async (status) => {
    fetchMock.mockResolvedValue(respond(status));

    const result = await renewSession({ reason: "proactive" });

    expect(result).toEqual({ outcome: REFRESH_OUTCOME.REJECTED });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Quien decide el final de la sesión es la política, no el refresh.
    expect(useAuthStore.getState().user?.id).toBe("user-1");
  });

  it.each([429, 502, 503, 504])("un %s se reintenta hasta 3 intentos con espera creciente y termina como no disponible", async (status) => {
    fetchMock.mockImplementation(async () => respond(status));

    const pending = renewSession({ reason: "proactive" });
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useSessionStatus.getState().reconnecting).toBe(true);

    await advance(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await advance(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await expect(pending).resolves.toEqual({ outcome: REFRESH_OUTCOME.UNAVAILABLE });
    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(REFRESH_RETRY_POLICY.MAX_ATTEMPTS);
    expect(useSessionStatus.getState().reconnecting).toBe(false);
    expect(useAuthStore.getState().user?.id).toBe("user-1");
  });

  it("un error de red antes de llegar al servidor también se reintenta hasta 3 intentos", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const pending = renewSession({ reason: "api-401" });
    await advance(10_000);

    await expect(pending).resolves.toEqual({ outcome: REFRESH_OUTCOME.UNAVAILABLE });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("si el segundo intento funciona, renueva la sesión y el aviso desaparece", async () => {
    fetchMock.mockResolvedValueOnce(respond(503)).mockResolvedValueOnce(respond(200));

    const pending = renewSession({ reason: "proactive" });
    await advance(0);
    expect(useSessionStatus.getState().reconnecting).toBe(true);
    await advance(1_000);

    await expect(pending).resolves.toMatchObject({ outcome: REFRESH_OUTCOME.RENEWED });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(useSessionStatus.getState().reconnecting).toBe(false);
    expect(useAuthStore.getState().accessToken).toBe("token-renovado");
  });

  it("un error del servidor que no es pasajero (500) no se reintenta y no termina la sesión", async () => {
    fetchMock.mockResolvedValue(respond(500));

    await expect(renewSession({ reason: "proactive" })).resolves.toEqual({ outcome: REFRESH_OUTCOME.UNAVAILABLE });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user?.id).toBe("user-1");
  });

  it("un tiempo de espera agotado cuenta como un intento y no se reintenta, porque pudo llegar al servidor", async () => {
    fetchMock.mockImplementation((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Tiempo agotado", "AbortError")));
    }));

    const pending = renewSession({ reason: "proactive" });
    await advance(REFRESH_RETRY_POLICY.ATTEMPT_TIMEOUT_MS);

    await expect(pending).resolves.toEqual({ outcome: REFRESH_OUTCOME.UNAVAILABLE });
    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("respeta Retry-After cuando se puede leer, acotado por el tope del cliente", async () => {
    fetchMock
      .mockResolvedValueOnce(respond(429, { "Retry-After": "3" }))
      .mockResolvedValueOnce(respond(429, { "Retry-After": "120" }))
      .mockResolvedValueOnce(respond(200));

    const pending = renewSession({ reason: "proactive" });
    await advance(2_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(REFRESH_RETRY_POLICY.MAX_DELAY_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(1);

    await expect(pending).resolves.toMatchObject({ outcome: REFRESH_OUTCOME.RENEWED });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("applies jitter on top of Retry-After: 2 so tabs do not retry together", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    fetchMock.mockImplementation(async () => respond(503, { "Retry-After": "2" }));

    const pending = renewSession({ reason: "proactive" });
    await advance(2_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(2_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await expect(pending).resolves.toEqual({ outcome: REFRESH_OUTCOME.UNAVAILABLE });
  });

  it("el temporizador, la visibilidad y el 401 comparten un solo ciclo de reintentos", async () => {
    fetchMock.mockImplementation(async () => respond(503));

    const all = Promise.all([
      renewSession({ reason: "proactive" }),
      renewSession({ reason: "api-401" }),
      renewSession({ reason: "proactive" }),
    ]);
    await advance(10_000);

    const results = await all;
    expect(results.every((result) => result.outcome === REFRESH_OUTCOME.UNAVAILABLE)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("un logout durante la espera cancela los reintentos pendientes", async () => {
    fetchMock.mockImplementation(async () => respond(503));

    const pending = renewSession({ reason: "proactive" });
    await advance(0);
    useAuthStore.getState().clearAuth();
    await advance(10_000);

    await expect(pending).resolves.toEqual({ outcome: REFRESH_OUTCOME.CANCELLED });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useSessionStatus.getState().reconnecting).toBe(false);
  });

  it("refreshSession sigue devolviendo los datos o lanzando, sin borrar la sesión", async () => {
    fetchMock.mockResolvedValueOnce(respond(200)).mockResolvedValueOnce(respond(401));

    await expect(refreshSession({ reason: "inactivity" })).resolves.toMatchObject({ accessToken: "token-renovado" });
    await expect(refreshSession({ reason: "inactivity" })).rejects.toThrow();
    expect(useAuthStore.getState().user?.id).toBe("user-1");
  });
});

describe("getRetryDelayMs", () => {
  it("grows exponentially, adds a jitter factor between 1 and 1.5 and respects the cap", () => {
    expect(getRetryDelayMs(1, null)).toBe(1_000);
    expect(getRetryDelayMs(2, null)).toBe(2_000);
    vi.spyOn(Math, "random").mockReturnValue(1);
    expect(getRetryDelayMs(1, null)).toBe(1_500);
    expect(getRetryDelayMs(2, null)).toBe(3_000);
    expect(getRetryDelayMs(10, null)).toBe(REFRESH_RETRY_POLICY.MAX_DELAY_MS);
  });

  it("waits the longer of Retry-After and the backoff, with jitter, capped at 8 s", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    expect(getRetryDelayMs(1, 2_000)).toBe(2_500);
    expect(getRetryDelayMs(2, 1_000)).toBe(2_500);
    vi.spyOn(Math, "random").mockReturnValue(1);
    expect(getRetryDelayMs(1, 7_000)).toBe(REFRESH_RETRY_POLICY.MAX_DELAY_MS);
    expect(REFRESH_RETRY_POLICY.MAX_DELAY_MS).toBe(8_000);
  });

  it("acota Retry-After entre el mínimo y el tope del cliente", () => {
    expect(getRetryDelayMs(1, 0)).toBe(REFRESH_RETRY_POLICY.BASE_DELAY_MS);
    expect(getRetryDelayMs(1, 3_000)).toBe(3_000);
    expect(getRetryDelayMs(1, 600_000)).toBe(REFRESH_RETRY_POLICY.MAX_DELAY_MS);
  });
});
