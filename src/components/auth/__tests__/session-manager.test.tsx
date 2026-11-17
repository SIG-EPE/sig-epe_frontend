import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "@/components/auth/session-manager";
import { REFRESH_OUTCOME } from "@/lib/auth/refresh-session";
import { SESSION_END_REASON, useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

const { mockReplace, mockRenewSession, mockGetAccessTokenFromCookie, mockClearClientAuthSession } =
  vi.hoisted(() => ({
    mockReplace: vi.fn(),
    mockRenewSession: vi.fn(),
    mockGetAccessTokenFromCookie: vi.fn(),
    mockClearClientAuthSession: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

vi.mock("@/lib/auth/refresh-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/refresh-session")>()),
  renewSession: mockRenewSession,
}));

vi.mock("@/lib/auth/session-sync", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/session-sync")>(
    "@/lib/auth/session-sync",
  );

  return {
    ...actual,
    getAccessTokenFromCookie: mockGetAccessTokenFromCookie,
    clearClientAuthSession: mockClearClientAuthSession.mockImplementation(() => {
      useAuthStore.getState().clearAuth();
    }),
  };
});

const AUTH_USER: AuthUser = {
  id: "user-1",
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  documentNumber: "12345678",
  onboardingCompleted: true,
  authSource: "LOCAL",
  role: { code: "ADMIN_SISTEMA", name: "Admin" },
};

function resetAuthStore() {
  useAuthStore.setState({
    user: null,
    accessToken: null,
    accessTokenExpiresAt: null,
    sessionExpiresAt: null,
    isLoading: true,
  });
}

function startActiveSession(accessTokenExpiresAt: string) {
  useAuthStore.setState({
    user: AUTH_USER,
    accessToken: "live-token",
    accessTokenExpiresAt,
    sessionExpiresAt: "2026-01-01T02:00:00.000Z",
    isLoading: false,
  });
}

describe("SessionManager", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    resetAuthStore();
    useSessionStatus.getState().reset();
    window.history.replaceState(null, "", "/requests/abc?mode=process");
    mockGetAccessTokenFromCookie.mockReturnValue(null);
    mockRenewSession.mockResolvedValue({ outcome: REFRESH_OUTCOME.RENEWED, data: { accessToken: "refreshed-token" } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("hydrates once for protected layout rerenders", async () => {
    const { rerender } = render(
      <SessionManager>
        <div>protected shell</div>
      </SessionManager>,
    );

    await waitFor(() => {
      expect(mockRenewSession).toHaveBeenCalledWith({ reason: "hydrate" });
    });

    rerender(
      <SessionManager>
        <div>protected shell updated</div>
      </SessionManager>,
    );

    expect(mockRenewSession).toHaveBeenCalledTimes(1);
  });

  it("schedules proactive refresh before access expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startActiveSession("2026-01-01T00:02:00.000Z");

    render(<SessionManager><div>protected shell</div></SessionManager>);

    expect(mockRenewSession).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_999);
    });
    expect(mockRenewSession).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mockRenewSession).toHaveBeenCalledWith({ reason: "proactive" });
  });

  it("al entrar, un refresh rechazado limpia la sesión sin redirigir: la única redirección es de AuthGate", async () => {
    mockRenewSession.mockResolvedValue({ outcome: REFRESH_OUTCOME.REJECTED });

    render(<SessionManager><div>protected shell</div></SessionManager>);

    await waitFor(() => expect(mockClearClientAuthSession).toHaveBeenCalledTimes(1));
    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.REJECTED, wasActive: false });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("un rechazo en la renovación proactiva termina la sesión en forma suave, sin redirigir", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    mockRenewSession.mockResolvedValue({ outcome: REFRESH_OUTCOME.REJECTED });
    startActiveSession("2026-01-01T00:01:05.000Z");

    render(<SessionManager><div>protected shell</div></SessionManager>);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(mockClearClientAuthSession).toHaveBeenCalledTimes(1);
    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.REJECTED, wasActive: true });
    expect(mockReplace).not.toHaveBeenCalled();
    // La sesión terminada no se vuelve a intentar sola.
    expect(mockRenewSession).toHaveBeenCalledTimes(1);
  });

  it("una renovación no disponible con el token todavía vigente conserva la sesión", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    mockRenewSession.mockResolvedValue({ outcome: REFRESH_OUTCOME.UNAVAILABLE });
    startActiveSession("2026-01-01T00:02:00.000Z");

    render(<SessionManager><div>protected shell</div></SessionManager>);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(mockRenewSession).toHaveBeenCalledTimes(1);
    expect(mockClearClientAuthSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe("user-1");
    expect(useSessionStatus.getState().ended).toBeNull();
  });

  it("al volver a la pestaña con el token por vencer aplica la misma política", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    mockRenewSession.mockResolvedValue({ outcome: REFRESH_OUTCOME.REJECTED });
    startActiveSession("2026-01-01T00:00:30.000Z");

    render(<SessionManager><div>protected shell</div></SessionManager>);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mockRenewSession).toHaveBeenCalledWith({ reason: "proactive" });
    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.REJECTED, wasActive: true });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("recovers the protected shell after reload when access expired but refresh succeeds", async () => {
    mockRenewSession.mockImplementation(async () => {
      useAuthStore.getState().setAuth(AUTH_USER, "refreshed-token", {
        accessTokenExpiresAt: "2099-01-01T00:15:00.000Z",
        sessionExpiresAt: "2099-01-08T00:00:00.000Z",
      });
      return { outcome: REFRESH_OUTCOME.RENEWED, data: { accessToken: "refreshed-token" } };
    });

    render(<SessionManager><div>protected shell</div></SessionManager>);

    await waitFor(() => {
      expect(useAuthStore.getState().accessToken).toBe("refreshed-token");
    });

    expect(mockRenewSession).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockClearClientAuthSession).not.toHaveBeenCalled();
  });
});
