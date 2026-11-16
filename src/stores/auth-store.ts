import { create } from "zustand";
import {
  setQueryCacheAuthNamespace,
  bumpQueryCacheSessionGeneration,
  clearQueryCache,
} from "@/lib/query-cache";
import { clearBulkMarkPaidRunStorage } from "@/lib/bulk-mark-paid-run-storage";
import { clearGiofLeaseCredentials } from "@/lib/giof-work-lease-session";
import type { AuthUser } from "@/types/auth";

// -------------------------------------------------------
// Auth store — Zustand 5
// access_token kept in memory only (NOT localStorage) — XSS safe
// -------------------------------------------------------

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  accessTokenExpiresAt: string | null;
  sessionExpiresAt: string | null;
  isLoading: boolean;
}

interface AuthActions {
  setAuth: (
    user: AuthUser,
    token: string,
    expiries?: { accessTokenExpiresAt?: string; sessionExpiresAt?: string },
  ) => void;
  clearAuth: () => void;
  setLoading: (loading: boolean) => void;
  patchUser: (partial: Partial<AuthUser>) => void;
}

type AuthStore = AuthState & AuthActions;

function buildAuthCacheNamespace(user: AuthUser): string {
  return [user.id, user.role?.code ?? "sin-rol"].join(":");
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  user: null,
  accessToken: null,
  accessTokenExpiresAt: null,
  sessionExpiresAt: null,
  isLoading: true,

  setAuth: (user, accessToken, expiries) => {
    const current = get();
    const namespace = buildAuthCacheNamespace(user);
    // La identidad de la sesión es quién entró (usuario y rol), no el vencimiento.
    // Cada refresh firma un refresh token nuevo y desliza sessionExpiresAt: renovar
    // el token del mismo usuario y rol conserva la caché, los leases de GIOF y el
    // pago masivo. Un login, un logout o una sesión vencida pasan por clearAuth;
    // otro usuario u otro rol reinician todo aquí.
    if (current.user && buildAuthCacheNamespace(current.user) !== namespace) {
      clearBulkMarkPaidRunStorage();
      clearGiofLeaseCredentials();
    }
    // Un namespace distinto sube la generación y vacía la caché.
    setQueryCacheAuthNamespace(namespace);
    set({
      user,
      accessToken,
      accessTokenExpiresAt: expiries?.accessTokenExpiresAt ?? null,
      sessionExpiresAt: expiries?.sessionExpiresAt ?? null,
      isLoading: false,
    });
  },

  clearAuth: () => {
    clearBulkMarkPaidRunStorage();
    clearGiofLeaseCredentials();
    clearQueryCache();
    bumpQueryCacheSessionGeneration();
    if (typeof document !== "undefined") {
      document.cookie = "access_token=; path=/; max-age=0; SameSite=Strict";
    }
    return set({
      user: null,
      accessToken: null,
      accessTokenExpiresAt: null,
      sessionExpiresAt: null,
      isLoading: false,
    });
  },

  setLoading: (isLoading) => set({ isLoading }),

  patchUser: (partial) =>
    set((state) => ({
      user: state.user ? { ...state.user, ...partial } : null,
    })),
}));
