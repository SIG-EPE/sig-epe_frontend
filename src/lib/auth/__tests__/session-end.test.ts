import { beforeEach, describe, expect, it } from "vitest";

import { REFRESH_OUTCOME } from "@/lib/auth/refresh-session";
import {
  isAccessTokenUsable,
  settleRefreshAfterUnauthorized,
  settleRefreshOutcome,
} from "@/lib/auth/session-end";
import { SESSION_END_REASON, useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

const USER = { id: "user-1", role: { code: "GIOF_GESTOR", name: "GIOF Gestor" } } as AuthUser;

function openSession(accessTokenExpiresAt: string): void {
  useAuthStore.getState().setAuth(USER, "token-actual", { accessTokenExpiresAt });
  document.cookie = "access_token=token-actual; path=/";
}

describe("política única para un refresh fallido", () => {
  beforeEach(() => {
    useSessionStatus.getState().reset();
    useAuthStore.getState().clearAuth();
  });

  it("un rechazo termina la sesión sin recargar y deja el motivo para la página", () => {
    openSession("2099-01-01T00:00:00.000Z");

    settleRefreshOutcome({ outcome: REFRESH_OUTCOME.REJECTED }, { accessTokenUsable: true });

    expect(useAuthStore.getState()).toMatchObject({ user: null, accessToken: null });
    expect(document.cookie).not.toContain("access_token=token-actual");
    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.REJECTED, wasActive: true });
  });

  it("una falla pasajera con el token todavía vigente conserva la sesión", () => {
    openSession("2099-01-01T00:00:00.000Z");

    settleRefreshOutcome({ outcome: REFRESH_OUTCOME.UNAVAILABLE }, { accessTokenUsable: true });

    expect(useAuthStore.getState().user?.id).toBe("user-1");
    expect(useSessionStatus.getState().ended).toBeNull();
  });

  it("una falla pasajera con el token vencido termina la sesión en forma suave", () => {
    openSession("2000-01-01T00:00:00.000Z");

    settleRefreshOutcome({ outcome: REFRESH_OUTCOME.UNAVAILABLE }, { accessTokenUsable: isAccessTokenUsable() });

    expect(useAuthStore.getState().user).toBeNull();
    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.UNAVAILABLE, wasActive: true });
  });

  it("varios pedidos que ven el mismo rechazo no pisan el primer final", () => {
    openSession("2099-01-01T00:00:00.000Z");

    settleRefreshAfterUnauthorized({ outcome: REFRESH_OUTCOME.REJECTED });
    settleRefreshOutcome({ outcome: REFRESH_OUTCOME.REJECTED }, { accessTokenUsable: false });

    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.REJECTED, wasActive: true });
  });

  it("después de un 401 sin sesión activa decide quien hidrata, no la API", () => {
    settleRefreshAfterUnauthorized({ outcome: REFRESH_OUTCOME.REJECTED });

    expect(useSessionStatus.getState().ended).toBeNull();
  });

  it("una renovación cancelada por un logout no marca un final", () => {
    openSession("2099-01-01T00:00:00.000Z");

    settleRefreshOutcome({ outcome: REFRESH_OUTCOME.CANCELLED }, { accessTokenUsable: false });

    expect(useSessionStatus.getState().ended).toBeNull();
    expect(useAuthStore.getState().user?.id).toBe("user-1");
  });
});
