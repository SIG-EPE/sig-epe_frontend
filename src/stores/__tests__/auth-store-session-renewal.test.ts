import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REFRESH_OUTCOME, refreshSession, renewSession } from "@/lib/auth/refresh-session";
import { settleRefreshOutcome } from "@/lib/auth/session-end";
import { syncAuthSession } from "@/lib/auth/session-sync";
import { BULK_MARK_PAID_RUN_STORAGE_PREFIX } from "@/lib/bulk-mark-paid-run-storage";
import {
  bindGiofLeaseCredential,
  getGiofLeaseCredential,
  getGiofLeaseCredentialGeneration,
} from "@/lib/giof-work-lease-session";
import {
  cachedQuery,
  clearQueryCache,
  getQueryCacheAuthNamespace,
  readCachedQuery,
} from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser, BackendAuthUser } from "@/types/auth";
import { GIOF_WORK_POOL, type GiofWorkLease } from "@/types/giof-work";

const USER: AuthUser = {
  id: "user-1",
  firstName: "Gestora",
  lastName: "Prueba",
  email: "gestora@example.test",
  documentNumber: "10000001",
  onboardingCompleted: true,
  authSource: "LOCAL",
  role: { code: "GIOF_GESTOR", name: "GIOF Gestor" },
};
const BACKEND_USER: BackendAuthUser = {
  id: USER.id,
  firstName: USER.firstName,
  lastName: USER.lastName,
  email: USER.email,
  epeDni: USER.documentNumber,
  onboardingCompleted: true,
  authSource: "LOCAL",
  roles: [{ code: "GIOF_GESTOR", name: "GIOF Gestor" }],
};
// El backend vuelve a firmar el refresh token con 7 días nuevos: el vencimiento se desliza.
const LOGIN_EXPIRY = "2026-11-23T10:00:00.000Z";
const SLID_EXPIRY = "2026-11-23T10:15:00.000Z";
const LEASE: GiofWorkLease = {
  pool: GIOF_WORK_POOL.PAYMENT,
  requestId: "request-1",
  ownerId: USER.id,
  token: "00000000-0000-4000-8000-000000000001",
  assignmentVersion: "3",
  ttlSeconds: 300,
  heartbeatIntervalSeconds: 60,
  heartbeatAt: "2099-01-01T00:00:00.000Z",
  expiresAt: "2099-01-01T00:05:00.000Z",
};
const RUN_KEY = `${BULK_MARK_PAID_RUN_STORAGE_PREFIX}scope-actual`;
const LIST_KEY = ["requests", "mine", { page: 1 }] as const;

async function openSessionWithWork(): Promise<void> {
  useAuthStore.getState().setAuth(USER, "token-login", {
    accessTokenExpiresAt: "2026-11-16T10:15:00.000Z",
    sessionExpiresAt: LOGIN_EXPIRY,
  });
  await cachedQuery({ key: LIST_KEY, ttlMs: 60_000, queryFn: async () => "lista" });
  bindGiofLeaseCredential(LEASE, ["payment-1"]);
  sessionStorage.setItem(RUN_KEY, "corrida-en-curso");
  sessionStorage.setItem("ajeno", "se-conserva");
}

function expectSessionWorkCleared(namespaceBefore: string): void {
  expect(getQueryCacheAuthNamespace()).not.toBe(namespaceBefore);
  expect(readCachedQuery(LIST_KEY)).toBeNull();
  expect(getGiofLeaseCredential("request-1")).toBeUndefined();
  expect(getGiofLeaseCredential("payment-1")).toBeUndefined();
  expect(sessionStorage.getItem(RUN_KEY)).toBeNull();
  expect(sessionStorage.getItem("ajeno")).toBe("se-conserva");
}

describe("una renovación del token no es una sesión nueva", () => {
  beforeEach(() => {
    sessionStorage.clear();
    clearQueryCache();
    useAuthStore.getState().clearAuth();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("el refresh del mismo usuario con vencimiento deslizado conserva caché, leases y pago masivo", async () => {
    await openSessionWithWork();
    const namespace = getQueryCacheAuthNamespace();
    const leaseGeneration = getGiofLeaseCredentialGeneration();

    syncAuthSession({
      accessToken: "token-renovado",
      accessTokenExpiresAt: "2026-11-16T10:30:00.000Z",
      sessionExpiresAt: SLID_EXPIRY,
      user: BACKEND_USER,
    });

    expect(useAuthStore.getState()).toMatchObject({
      accessToken: "token-renovado",
      accessTokenExpiresAt: "2026-11-16T10:30:00.000Z",
      sessionExpiresAt: SLID_EXPIRY,
    });
    expect(getQueryCacheAuthNamespace()).toBe(namespace);
    expect(readCachedQuery(LIST_KEY)).toBe("lista");
    expect(getGiofLeaseCredential("payment-1")).toEqual(LEASE);
    expect(getGiofLeaseCredentialGeneration()).toBe(leaseGeneration);
    expect(sessionStorage.getItem(RUN_KEY)).toBe("corrida-en-curso");
  });

  it("un refresh real por fetch con vencimiento deslizado tampoco reinicia la sesión", async () => {
    await openSessionWithWork();
    const namespace = getQueryCacheAuthNamespace();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: {
        accessToken: "token-renovado",
        accessTokenExpiresAt: "2026-11-16T10:30:00.000Z",
        sessionExpiresAt: SLID_EXPIRY,
        onboardingRequired: false,
        user: BACKEND_USER,
      },
    }), { status: 200 })));

    await refreshSession({ reason: "proactive" });

    expect(useAuthStore.getState().accessToken).toBe("token-renovado");
    expect(getQueryCacheAuthNamespace()).toBe(namespace);
    expect(readCachedQuery(LIST_KEY)).toBe("lista");
    expect(getGiofLeaseCredential("request-1")).toEqual(LEASE);
    expect(sessionStorage.getItem(RUN_KEY)).toBe("corrida-en-curso");
  });

  it.each([
    ["login de otro usuario", () => {
      useAuthStore.getState().setAuth({ ...USER, id: "user-2" }, "token-otro", { sessionExpiresAt: LOGIN_EXPIRY });
    }],
    ["refresh que devuelve otro usuario", () => {
      syncAuthSession({ accessToken: "token-otro", sessionExpiresAt: SLID_EXPIRY, user: { ...BACKEND_USER, id: "user-2" } });
    }],
    ["cambio de rol", () => {
      useAuthStore.getState().setAuth({ ...USER, role: { code: "ADMIN_SISTEMA", name: "Admin" } }, "token-rol", { sessionExpiresAt: SLID_EXPIRY });
    }],
    ["logout", () => {
      useAuthStore.getState().clearAuth();
    }],
    ["logout y nuevo login del mismo usuario", () => {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(USER, "token-nuevo-login", { sessionExpiresAt: "2026-11-23T11:00:00.000Z" });
    }],
  ])("%s abre una sesión nueva y limpia caché, leases y pago masivo", async (_label, change) => {
    await openSessionWithWork();
    const namespace = getQueryCacheAuthNamespace();

    change();

    expectSessionWorkCleared(namespace);
  });

  it("una sesión vencida o revocada en el servidor limpia todo al fallar el refresh", async () => {
    await openSessionWithWork();
    const namespace = getQueryCacheAuthNamespace();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "Sesión expirada" }), { status: 401 })));

    // El refresh ya no limpia la sesión por sí mismo: el dueño de la política decide con el resultado.
    const result = await renewSession({ reason: "api-401" });
    expect(result).toEqual({ outcome: REFRESH_OUTCOME.REJECTED });
    settleRefreshOutcome(result, { accessTokenUsable: false });

    expect(useAuthStore.getState()).toMatchObject({ user: null, accessToken: null, sessionExpiresAt: null });
    expectSessionWorkCleared(namespace);
  });
});
