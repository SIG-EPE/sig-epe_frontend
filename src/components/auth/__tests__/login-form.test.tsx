// src/components/auth/__tests__/login-form.test.tsx
import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockBuildOnboardingPath, mockResolvePostAuthDestination } = vi.hoisted(() => ({
  mockBuildOnboardingPath: vi.fn(),
  mockResolvePostAuthDestination: vi.fn(),
}));

// -------------------------------------------------------
// Mocks
// -------------------------------------------------------

// Mock api-client — NO es un flujo de auth real, es test de UI
vi.mock("@/lib/api-client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
  ApiRequestError: class ApiRequestError extends Error {
    constructor(
      public status: number,
      public body: { statusCode: number; code?: string; message: string; error: string; timestamp: string; path: string },
      public headers = new Headers(),
    ) {
      super(body.message);
      this.name = "ApiRequestError";
    }
  },
}));

// Mock sonner
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("@/lib/auth/return-to", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/return-to")>(
    "@/lib/auth/return-to",
  );
  mockBuildOnboardingPath.mockImplementation(actual.buildOnboardingPath);
  mockResolvePostAuthDestination.mockImplementation(actual.resolvePostAuthDestination);
  return {
    ...actual,
    buildOnboardingPath: mockBuildOnboardingPath,
    resolvePostAuthDestination: mockResolvePostAuthDestination,
  };
});

// Mock next/navigation (no usado en LoginForm, pero evita errores de módulo)
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/login",
}));

// Mock ROUTES constant
vi.mock("@/lib/constants", async () => {
  const actual = await vi.importActual<typeof import("@/lib/constants")>("@/lib/constants");
  return actual;
});

// -------------------------------------------------------
// Helpers
// -------------------------------------------------------

import { LoginForm } from "@/components/auth/login-form";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import { resetSsoExchangeStateForTests } from "@/lib/auth/sso-exchange";
import { BULK_MARK_PAID_RUN_STORAGE_PREFIX } from "@/lib/bulk-mark-paid-run-storage";
import { bindGiofLeaseCredential, getGiofLeaseCredential } from "@/lib/giof-work-lease-session";
import { cachedQuery, getQueryCacheAuthNamespace, readCachedQuery } from "@/lib/query-cache";

function renderLoginForm() {
  return render(<LoginForm />);
}

// -------------------------------------------------------
// Tests
// -------------------------------------------------------

describe("LoginForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSsoExchangeStateForTests();
    useAuthStore.setState({ user: null, accessToken: null, isLoading: true });
    document.cookie = "access_token=; path=/; max-age=0; SameSite=Strict";
  });

  it("✅ Renderiza los campos DNI/correo y contraseña", () => {
    renderLoginForm();

    expect(
      screen.getByPlaceholderText(/12345678 o usuario@correo.com/i)
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(/Tu contraseña/i)
    ).toBeInTheDocument();
  });

  it("✅ Muestra error de validación si DNI está vacío al submit", async () => {
    const user = userEvent.setup();
    renderLoginForm();

    const submitButton = screen.getByRole("button", { name: /ingresar/i });
    await user.click(submitButton);

    await waitFor(() => {
      expect(
        screen.getByText(/Ingresa tu DNI o correo electrónico/i)
      ).toBeInTheDocument();
    });
  });

  it("✅ Muestra error de validación si password está vacía al submit", async () => {
    const user = userEvent.setup();
    renderLoginForm();

    const dniInput = screen.getByPlaceholderText(/12345678 o usuario@correo.com/i);
    await user.type(dniInput, "12345678");

    const submitButton = screen.getByRole("button", { name: /ingresar/i });
    await user.click(submitButton);

    await waitFor(() => {
      expect(
        screen.getByText(/Ingresa tu contraseña/i)
      ).toBeInTheDocument();
    });
  });

  it("✅ Botón submit se deshabilita durante envío (isSubmitting)", async () => {
    const { api } = await import("@/lib/api-client");
    const mockPost = vi.mocked(api.post);

    // La promesa nunca resuelve → simula "cargando"
    mockPost.mockReturnValue(new Promise(() => {}));

    const user = userEvent.setup();
    renderLoginForm();

    const dniInput = screen.getByPlaceholderText(/12345678 o usuario@correo.com/i);
    const passwordInput = screen.getByPlaceholderText(/Tu contraseña/i);
    const submitButton = screen.getByRole("button", { name: /ingresar/i });

    await user.type(dniInput, "12345678");
    await user.type(passwordInput, "Password123");
    await user.click(submitButton);

    await waitFor(() => {
      expect(submitButton).toBeDisabled();
    });
  });

  it("✅ Toggle show/hide password funciona", async () => {
    const user = userEvent.setup();
    renderLoginForm();

    const passwordInput = screen.getByPlaceholderText(/Tu contraseña/i);
    expect(passwordInput).toHaveAttribute("type", "password");

    // Click en el botón de ojo
    const toggleButton = screen.getByRole("button", { name: /mostrar contraseña/i });
    await user.click(toggleButton);

    expect(passwordInput).toHaveAttribute("type", "text");

    // Click de nuevo para ocultar
    const hideButton = screen.getByRole("button", { name: /ocultar contraseña/i });
    await user.click(hideButton);

    expect(passwordInput).toHaveAttribute("type", "password");
  });

  it("preserva la sesión previa y sanea la URL si falla un handoff SSO", async () => {
    const { api, ApiRequestError } = await import("@/lib/api-client");
    const { toast } = await import("sonner");
    const mockPost = vi.mocked(api.post);
    const mockGet = vi.mocked(api.get);

    const previousUser: AuthUser = {
      id: "user-previo",
      firstName: "Usuario",
      lastName: "Previo",
      email: "previo@example.com",
      documentNumber: "12345678",
      onboardingCompleted: true,
      authSource: "LOCAL",
      role: { code: "ADMIN_SISTEMA", name: "Administrador del Sistema" },
    };

    useAuthStore.getState().setAuth(previousUser, "old-access-token");
    document.cookie = "access_token=old-access-token; path=/; SameSite=Strict";

    mockPost.mockResolvedValue(undefined);
    mockGet.mockRejectedValue(
      new ApiRequestError(401, {
        statusCode: 401,
        message: "Invalid handoff token",
        error: "Unauthorized",
        timestamp: new Date().toISOString(),
        path: "/auth/sso",
      }),
    );

    render(<LoginForm ssoToken="invalid" />);

    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(
        "/auth/sso?token=invalid",
        expect.objectContaining({
          headers: expect.objectContaining({
            "Idempotency-Key": expect.any(String),
            "X-Request-Id": expect.any(String),
          }),
        }),
      );
    });

    expect(mockPost).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toEqual(previousUser);
    expect(useAuthStore.getState().accessToken).toBe("old-access-token");
    expect(document.cookie).toContain("old-access-token");
    expect(window.location.pathname).toBe("/login");
    expect(window.location.search).toBe("");
    expect(toast.error).toHaveBeenCalledWith(
      "El enlace de acceso es inválido, expiró o ya fue utilizado. Inicia sesión manualmente.",
    );
  });

  it("permite enviar el login manual sin refresh después de un fallo SSO", async () => {
    const { api, ApiRequestError } = await import("@/lib/api-client");
    const mockGet = vi.mocked(api.get);
    const mockPost = vi.mocked(api.post);
    mockGet.mockRejectedValue(
      new ApiRequestError(401, {
        statusCode: 401,
        message: "Invalid handoff token",
        error: "Unauthorized",
        timestamp: new Date().toISOString(),
        path: "/auth/sso",
      }),
    );
    mockPost.mockResolvedValue(new Promise(() => undefined));

    const user = userEvent.setup();
    render(<LoginForm ssoToken="invalid" />);

    const identifier = await screen.findByPlaceholderText(
      /12345678 o usuario@correo.com/i,
    );
    const password = screen.getByPlaceholderText(/Tu contraseña/i);
    await user.type(identifier, "12345678");
    await user.type(password, "Password123");
    await user.click(screen.getByRole("button", { name: /ingresar/i }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith("/auth/login", {
        identifier: "12345678",
        password: "Password123",
      });
    });
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/login");
    expect(window.location.search).toBe("");
  });

  it("mantiene un único exchange bajo Strict Mode y converge a la sesión B", async () => {
    const { api } = await import("@/lib/api-client");
    const mockGet = vi.mocked(api.get);
    let resolveExchange!: (value: never) => void;
    mockGet.mockReturnValue(
      new Promise((resolve) => {
        resolveExchange = resolve;
      }),
    );

    const previousUser: AuthUser = {
      id: "session-a",
      firstName: "Session",
      lastName: "A",
      email: "a@example.com",
      documentNumber: "11111111",
      onboardingCompleted: true,
      authSource: "LOCAL",
      role: { code: "ADMIN_SISTEMA", name: "Admin" },
    };
    useAuthStore.getState().setAuth(previousUser, "access-a");
    document.cookie = "access_token=access-a; path=/; SameSite=Strict";

    render(
      <StrictMode>
        <LoginForm ssoToken="handoff-b" />
      </StrictMode>,
    );

    expect(mockGet).toHaveBeenCalledTimes(1);
    resolveExchange({
      accessToken: "access-b",
      accessTokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      sessionExpiresAt: new Date(Date.now() + 120_000).toISOString(),
      onboardingRequired: false,
      user: {
        id: "session-b",
        firstName: "Session",
        lastName: "B",
        email: "b@example.com",
        epeDni: "22222222",
        onboardingCompleted: true,
        authSource: "EPE",
        roles: [{ code: "EMPLEADO_EPE", name: "Empleado EPE" }],
      },
    } as never);

    await waitFor(() => {
      expect(useAuthStore.getState().user?.id).toBe("session-b");
      expect(useAuthStore.getState().accessToken).toBe("access-b");
    });
    expect(document.cookie).toContain("access_token=access-b");
    expect(window.location.search).toBe("");
    expect(api.post).not.toHaveBeenCalledWith("/auth/logout", expect.anything());
  });

  it("unmount cancela efectos de UI sin cancelar ni destruir la sesión A", async () => {
    const { api } = await import("@/lib/api-client");
    const { toast } = await import("sonner");
    const mockGet = vi.mocked(api.get);
    let rejectExchange!: (reason: unknown) => void;
    mockGet.mockReturnValue(
      new Promise((_, reject) => {
        rejectExchange = reject;
      }),
    );
    const previousUser: AuthUser = {
      id: "session-a",
      firstName: "Session",
      lastName: "A",
      email: "a@example.com",
      documentNumber: "11111111",
      onboardingCompleted: true,
      authSource: "LOCAL",
      role: { code: "ADMIN_SISTEMA", name: "Admin" },
    };
    useAuthStore.getState().setAuth(previousUser, "access-a");
    document.cookie = "access_token=access-a; path=/; SameSite=Strict";

    const view = render(<LoginForm ssoToken="handoff-b" />);
    view.unmount();
    rejectExchange(new Error("offline"));
    await Promise.resolve();

    expect(useAuthStore.getState().user).toEqual(previousUser);
    expect(useAuthStore.getState().accessToken).toBe("access-a");
    expect(document.cookie).toContain("access_token=access-a");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("sin token deja el login manual operativo y no inicia SSO", async () => {
    const { api } = await import("@/lib/api-client");
    const mockGet = vi.mocked(api.get);
    const mockPost = vi.mocked(api.post).mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();

    renderLoginForm();
    await user.type(screen.getByPlaceholderText(/12345678 o usuario@correo.com/i), "12345678");
    await user.type(screen.getByPlaceholderText(/Tu contraseña/i), "Password123");
    await user.click(screen.getByRole("button", { name: /ingresar/i }));

    expect(mockGet).not.toHaveBeenCalled();
    expect(mockPost).toHaveBeenCalledWith("/auth/login", {
      identifier: "12345678",
      password: "Password123",
    });
  });

  it("preserva returnTo al enviar un login manual a onboarding", async () => {
    const { api } = await import("@/lib/api-client");
    vi.mocked(api.post).mockResolvedValue({
      accessToken: "access",
      onboardingRequired: true,
      user: {
        id: "user-1",
        firstName: "Ada",
        lastName: "Lovelace",
        email: null,
        epeDni: "12345678",
        onboardingCompleted: false,
        authSource: "LOCAL",
        roles: [{ code: "SOLICITANTE_EPE", name: "Solicitante" }],
      },
    } as never);
    const user = userEvent.setup();
    render(<LoginForm returnTo="/requests/abc?mode=process" />);

    await user.type(screen.getByPlaceholderText(/12345678 o usuario@correo.com/i), "12345678");
    await user.type(screen.getByPlaceholderText(/Tu contraseña/i), "Password123");
    await user.click(screen.getByRole("button", { name: /ingresar/i }));

    await waitFor(() => {
      expect(mockBuildOnboardingPath).toHaveBeenCalledWith("/requests/abc?mode=process");
    });
  });

  it("resuelve returnTo con el rol después del login manual", async () => {
    const { api } = await import("@/lib/api-client");
    vi.mocked(api.post).mockResolvedValue({
      accessToken: "access",
      onboardingRequired: false,
      user: {
        id: "user-1",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        epeDni: "12345678",
        onboardingCompleted: true,
        authSource: "LOCAL",
        roles: [{ code: "SOLICITANTE_EPE", name: "Solicitante" }],
      },
    } as never);
    const user = userEvent.setup();
    render(<LoginForm returnTo="/requests/abc?mode=process" />);

    await user.type(screen.getByPlaceholderText(/12345678 o usuario@correo.com/i), "12345678");
    await user.type(screen.getByPlaceholderText(/Tu contraseña/i), "Password123");
    await user.click(screen.getByRole("button", { name: /ingresar/i }));

    await waitFor(() => {
      expect(mockResolvePostAuthDestination).toHaveBeenCalledWith(
        "/requests/abc?mode=process",
        "SOLICITANTE_EPE",
      );
    });
  });

  it.each([
    ["SSO_INACTIVE", "Tu usuario está inactivo o suspendido."],
    ["SSO_BUSY", "El acceso ya se está procesando. Intenta nuevamente en unos segundos."],
    ["SSO_EXPIRED", "El enlace de acceso es inválido, expiró o ya fue utilizado. Inicia sesión manualmente."],
    ["SSO_REPLAY", "El enlace de acceso es inválido, expiró o ya fue utilizado. Inicia sesión manualmente."],
    ["SSO_PROVISIONING_FAILED", "No se pudo preparar tu acceso. Tu sesión anterior se conserva; inicia sesión manualmente."],
    ["SSO_SESSION_PERSISTENCE_FAILED", "No se pudo guardar la nueva sesión. Tu sesión anterior se conserva; inicia sesión manualmente."],
    ["SSO_FINALIZE_FAILED", "No se pudo finalizar el acceso automático. Tu sesión anterior se conserva; intenta nuevamente o inicia sesión manualmente."],
    ["SSO_UPSTREAM_UNAVAILABLE", "Error al procesar el acceso automático. Tu sesión anterior se conserva; inicia sesión manualmente."],
  ])("muestra el mensaje recuperable correcto para %s", async (code, message) => {
    const { api, ApiRequestError } = await import("@/lib/api-client");
    const { toast } = await import("sonner");
    vi.mocked(api.get).mockRejectedValue(
      new ApiRequestError(409, {
        statusCode: 409,
        code,
        message: code,
        error: "Conflict",
        timestamp: new Date().toISOString(),
        path: "/auth/sso",
      }),
    );

    render(<LoginForm ssoToken={`token-${code}`} />);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(screen.getByRole("button", { name: /ingresar/i })).toBeEnabled();
  });
});

describe("LoginForm: un login abre una sesión nueva aunque sea del mismo usuario", () => {
  const sameUser: AuthUser = {
    id: "user-1",
    firstName: "Gestora",
    lastName: "Prueba",
    email: "gestora@example.test",
    documentNumber: "10000001",
    onboardingCompleted: true,
    authSource: "LOCAL",
    role: { code: "GIOF_GESTOR", name: "GIOF Gestor" },
  };
  const loginResponse = {
    accessToken: "access-nuevo-login",
    accessTokenExpiresAt: "2099-01-01T00:15:00.000Z",
    sessionExpiresAt: "2099-01-08T00:00:00.000Z",
    onboardingRequired: false,
    user: {
      id: sameUser.id,
      firstName: sameUser.firstName,
      lastName: sameUser.lastName,
      email: sameUser.email,
      epeDni: sameUser.documentNumber,
      onboardingCompleted: true,
      authSource: "LOCAL",
      roles: [{ code: "GIOF_GESTOR", name: "GIOF Gestor" }],
    },
  };
  const runKey = `${BULK_MARK_PAID_RUN_STORAGE_PREFIX}sesion-previa`;

  async function seedPreviousSession(): Promise<string> {
    useAuthStore.getState().clearAuth();
    useAuthStore.getState().setAuth(sameUser, "access-previo", { sessionExpiresAt: "2099-01-07T00:00:00.000Z" });
    await cachedQuery({ key: ["requests", "mine"], ttlMs: 60_000, queryFn: async () => "lista-previa" });
    bindGiofLeaseCredential({
      pool: "PAYMENT",
      requestId: "request-1",
      ownerId: sameUser.id,
      token: "00000000-0000-4000-8000-000000000009",
      assignmentVersion: "1",
      ttlSeconds: 300,
      heartbeatIntervalSeconds: 60,
      heartbeatAt: null,
      expiresAt: "2099-01-01T00:05:00.000Z",
    });
    sessionStorage.setItem(runKey, "corrida-previa");
    return getQueryCacheAuthNamespace();
  }

  function expectPreviousSessionCleared(previousNamespace: string): void {
    expect(useAuthStore.getState().accessToken).toBe("access-nuevo-login");
    expect(getQueryCacheAuthNamespace()).not.toBe(previousNamespace);
    expect(readCachedQuery(["requests", "mine"])).toBeNull();
    expect(getGiofLeaseCredential("request-1")).toBeUndefined();
    expect(sessionStorage.getItem(runKey)).toBeNull();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetSsoExchangeStateForTests();
    sessionStorage.clear();
  });

  it("el login manual limpia caché, leases y pago masivo de la sesión anterior", async () => {
    const { api } = await import("@/lib/api-client");
    vi.mocked(api.post).mockResolvedValue(loginResponse as never);
    const previousNamespace = await seedPreviousSession();
    const user = userEvent.setup();
    render(<LoginForm />);

    await user.type(screen.getByPlaceholderText(/12345678 o usuario@correo.com/i), "10000001");
    await user.type(screen.getByPlaceholderText(/Tu contraseña/i), "Password123");
    await user.click(screen.getByRole("button", { name: /ingresar/i }));

    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe("access-nuevo-login"));
    expectPreviousSessionCleared(previousNamespace);
  });

  it("el acceso SSO limpia caché, leases y pago masivo de la sesión anterior", async () => {
    const { api } = await import("@/lib/api-client");
    vi.mocked(api.get).mockResolvedValue(loginResponse as never);
    const previousNamespace = await seedPreviousSession();

    render(<LoginForm ssoToken="handoff-mismo-usuario" />);

    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe("access-nuevo-login"));
    expectPreviousSessionCleared(previousNamespace);
  });
});
