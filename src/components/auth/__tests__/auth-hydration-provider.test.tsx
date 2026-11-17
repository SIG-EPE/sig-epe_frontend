import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockPost,
  mockGet,
  mockSetAuth,
  mockSetLoading,
  mockGetAccessTokenFromCookie,
  mockRenewSession,
  mockClearClientAuthSession,
} = vi.hoisted(() => ({
  mockPost: vi.fn(),
  mockGet: vi.fn(),
  mockSetAuth: vi.fn(),
  mockSetLoading: vi.fn(),
  mockGetAccessTokenFromCookie: vi.fn(),
  mockRenewSession: vi.fn(),
  mockClearClientAuthSession: vi.fn(),
}));

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: vi.fn((selector: (state: {
    user: null;
    isLoading: boolean;
    setAuth: typeof mockSetAuth;
    setLoading: typeof mockSetLoading;
  }) => unknown) =>
    selector({
      user: null,
      isLoading: true,
      setAuth: mockSetAuth,
      setLoading: mockSetLoading,
    })),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    post: mockPost,
    get: mockGet,
  },
  ApiRequestError: class ApiRequestError extends Error {
    constructor(public status: number, public body: { code?: string } = {}) {
      super(`status-${status}`);
      this.name = "ApiRequestError";
    }
  },
}));

vi.mock("@/lib/auth/session-sync", () => ({
  clearClientAuthSession: mockClearClientAuthSession,
  getAccessTokenFromCookie: mockGetAccessTokenFromCookie,
  normalizeAuthUser: vi.fn(),
}));

vi.mock("@/lib/auth/refresh-session", () => ({
  REFRESH_OUTCOME: { RENEWED: "renewed", REJECTED: "rejected", UNAVAILABLE: "unavailable", CANCELLED: "cancelled" },
  renewSession: mockRenewSession,
}));

vi.mock("@/lib/auth/session-end", () => ({
  SESSION_ERROR_CODE: { REJECTED: "SESSION_REJECTED", UNAVAILABLE: "SESSION_UNAVAILABLE" },
}));

import { AuthHydrationProvider } from "@/components/auth/auth-hydration-provider";

describe("AuthHydrationProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccessTokenFromCookie.mockReturnValue(null);
    window.history.pushState({}, "", "/");
  });

  it("skips refresh hydration on SSO login handoff URLs", async () => {
    window.history.pushState({}, "", "/login?token=handoff-token");

    render(
      <AuthHydrationProvider>
        <div>sso content</div>
      </AuthHydrationProvider>,
    );

    await waitFor(() => {
      expect(mockSetLoading).toHaveBeenCalledWith(false);
    });

    expect(mockPost).not.toHaveBeenCalled();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("rehydrates the session through refresh when only the refresh cookie survives", async () => {
    const refreshResponse = {
      accessToken: "new-token",
      accessTokenExpiresAt: "2099-01-01T00:15:00.000Z",
      sessionExpiresAt: "2099-01-01T02:00:00.000Z",
      onboardingRequired: false,
      user: {
        id: "user-1",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        epeDni: "12345678",
        onboardingCompleted: true,
        authSource: "LOCAL",
        roles: [{ code: "ADMIN_SISTEMA", name: "Admin" }],
      },
    };

    mockRenewSession.mockResolvedValue({ outcome: "renewed", data: refreshResponse });

    render(
      <AuthHydrationProvider>
        <div>protected content</div>
      </AuthHydrationProvider>,
    );

    expect(screen.queryByText("protected content")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(mockRenewSession).toHaveBeenCalledWith({ reason: "hydrate" });
    });
  });

  it("stops loading and clears the session when refresh continuity is rejected", async () => {
    mockRenewSession.mockResolvedValue({ outcome: "rejected" });

    render(
      <AuthHydrationProvider>
        <div>protected content</div>
      </AuthHydrationProvider>,
    );

    await waitFor(() => {
      expect(mockSetLoading).toHaveBeenCalledWith(false);
    });
    expect(mockClearClientAuthSession).toHaveBeenCalledTimes(1);
  });

  it("una falla pasajera deja de cargar sin borrar las cookies de la sesión", async () => {
    mockRenewSession.mockResolvedValue({ outcome: "unavailable" });
    document.cookie = "access_token=; path=/; max-age=0";
    document.cookie = "refresh_token=sintetico; path=/";

    render(
      <AuthHydrationProvider>
        <div>protected content</div>
      </AuthHydrationProvider>,
    );

    await waitFor(() => {
      expect(mockSetLoading).toHaveBeenCalledWith(false);
    });
    expect(mockClearClientAuthSession).not.toHaveBeenCalled();
    expect(document.cookie).toContain("refresh_token=sintetico");
    document.cookie = "refresh_token=; path=/; max-age=0";
  });

  it("con cookie, un 401 de /auth/me ya renovado por la API no dispara otro refresh", async () => {
    mockGetAccessTokenFromCookie.mockReturnValue("token-vencido");
    const { ApiRequestError } = await import("@/lib/api-client");
    mockGet.mockRejectedValue(new ApiRequestError(401, { code: "SESSION_REJECTED", message: "Session expired" } as never));

    render(
      <AuthHydrationProvider>
        <div>protected content</div>
      </AuthHydrationProvider>,
    );

    await waitFor(() => {
      expect(mockSetLoading).toHaveBeenCalledWith(false);
    });
    expect(mockRenewSession).not.toHaveBeenCalled();
    expect(mockClearClientAuthSession).toHaveBeenCalledTimes(1);
  });
});
