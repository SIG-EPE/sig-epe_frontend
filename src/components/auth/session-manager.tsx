"use client";

import { useEffect } from "react";

import { api, ApiRequestError } from "@/lib/api-client";
import { readAccessTokenExpiry } from "@/lib/auth-token-expiry";
import { REFRESH_OUTCOME, renewSession } from "@/lib/auth/refresh-session";
import {
  endClientSession,
  isAccessTokenUsable,
  SESSION_ERROR_CODE,
  settleRefreshOutcome,
} from "@/lib/auth/session-end";
import { SESSION_END_REASON, useSessionStatus } from "@/lib/auth/session-status";
import { getAccessTokenFromCookie, normalizeAuthUser } from "@/lib/auth/session-sync";
import { useAuthStore } from "@/stores/auth-store";
import type { LoginResponse } from "@/types/auth";

// -------------------------------------------------------
// SessionManager: hidrata la sesión y la renueva antes de que venza.
// No redirige: el final de la sesión lo muestra AuthGate.
// -------------------------------------------------------

const PROACTIVE_REFRESH_WINDOW_MS = 60 * 1000;
const MIN_REFRESH_DELAY_MS = 5 * 1000;
const MAX_REFRESH_DELAY_MS = 2_147_483_647;

type MeResponseRaw = LoginResponse["user"];

function getRefreshDelay(accessTokenExpiresAt: string | null): number {
  if (!accessTokenExpiresAt) return MIN_REFRESH_DELAY_MS;

  const expiresAt = new Date(accessTokenExpiresAt).getTime();
  if (Number.isNaN(expiresAt)) return MIN_REFRESH_DELAY_MS;

  return Math.min(
    Math.max(expiresAt - Date.now() - PROACTIVE_REFRESH_WINDOW_MS, 0),
    MAX_REFRESH_DELAY_MS,
  );
}

function isAccessNearExpiry(accessTokenExpiresAt: string | null): boolean {
  if (!accessTokenExpiresAt) return true;

  const expiresAt = new Date(accessTokenExpiresAt).getTime();
  if (Number.isNaN(expiresAt)) return true;

  return expiresAt - Date.now() <= PROACTIVE_REFRESH_WINDOW_MS;
}

// Renovación con la sesión abierta: se conserva mientras el token siga sirviendo.
function renewActiveSession(): void {
  void renewSession({ reason: "proactive" }).then((result) => {
    settleRefreshOutcome(result, { accessTokenUsable: isAccessTokenUsable() });
  });
}

export function SessionManager({ children }: { children: React.ReactNode }) {
  const user = useAuthStore((state) => state.user);
  const accessToken = useAuthStore((state) => state.accessToken);
  const accessTokenExpiresAt = useAuthStore((state) => state.accessTokenExpiresAt);
  const setAuth = useAuthStore((state) => state.setAuth);
  const setLoading = useAuthStore((state) => state.setLoading);
  const hydrationAttempt = useSessionStatus((state) => state.hydrationAttempt);

  useEffect(() => {
    let cancelled = false;

    // No se pudo confirmar la sesión por un problema del servidor o de la red:
    // se ofrece reintentar en vez de mandar al login (el middleware devolvería aquí).
    function showConnectionProblem() {
      useSessionStatus.getState().markHydrationFailed();
      setLoading(false);
    }

    async function renewOnEntry() {
      const result = await renewSession({ reason: "hydrate" });
      if (cancelled) return;
      if (result.outcome === REFRESH_OUTCOME.UNAVAILABLE) {
        showConnectionProblem();
        return;
      }
      settleRefreshOutcome(result, { accessTokenUsable: false });
    }

    async function hydrateSession() {
      if (user && accessToken) {
        setLoading(false);
        return;
      }

      // Una sesión que ya terminó no se vuelve a intentar sola: espera el nuevo login.
      if (useSessionStatus.getState().ended) {
        setLoading(false);
        return;
      }

      const cookieToken = getAccessTokenFromCookie();

      if (!cookieToken) {
        await renewOnEntry();
        return;
      }

      // Con el vencimiento del token, la primera renovación llega cerca de su fin
      // y no a los 5 s de cada entrada.
      const cookieExpiries = { accessTokenExpiresAt: readAccessTokenExpiry(cookieToken) };

      if (user?.id) {
        setAuth(user, cookieToken, cookieExpiries);
        return;
      }

      try {
        const raw = await api.get<MeResponseRaw>("/auth/me", {
          headers: { Authorization: `Bearer ${cookieToken}` },
        });

        if (!cancelled) {
          setAuth(normalizeAuthUser(raw), cookieToken, cookieExpiries);
        }
      } catch (error) {
        if (cancelled) return;

        if (error instanceof ApiRequestError && error.status === 401) {
          // La API ya intentó renovar; su código dice cómo terminó.
          if (error.body.code === SESSION_ERROR_CODE.UNAVAILABLE) showConnectionProblem();
          else endClientSession(SESSION_END_REASON.REJECTED);
        } else if (error instanceof ApiRequestError && error.status === 403) {
          endClientSession(SESSION_END_REASON.REJECTED);
        } else {
          // S2: sin respuesta válida no se borra la cookie ni se redirige.
          showConnectionProblem();
        }
      }
    }

    hydrateSession();

    return () => {
      cancelled = true;
    };
  }, [accessToken, setAuth, setLoading, user, hydrationAttempt]);

  useEffect(() => {
    if (!user) return undefined;

    const timer = window.setTimeout(
      renewActiveSession,
      Math.max(getRefreshDelay(accessTokenExpiresAt), MIN_REFRESH_DELAY_MS),
    );

    return () => window.clearTimeout(timer);
  }, [accessTokenExpiresAt, user]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState !== "visible") return;
      if (!useAuthStore.getState().user) return;
      if (!isAccessNearExpiry(useAuthStore.getState().accessTokenExpiresAt)) return;

      renewActiveSession();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  return <>{children}</>;
}
