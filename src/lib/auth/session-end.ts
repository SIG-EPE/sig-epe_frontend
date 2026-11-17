import { REFRESH_OUTCOME, RefreshSessionError, type RefreshResult } from "@/lib/auth/refresh-outcome";
import { clearClientAuthSession } from "@/lib/auth/session-sync";
import { SESSION_END_REASON, type SessionEndReason, useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";

// -------------------------------------------------------
// Único dueño de la decisión de terminar la sesión tras un refresh.
// Nadie más borra la sesión ni redirige por una renovación fallida.
// -------------------------------------------------------

// Margen para no usar un token a punto de vencer.
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 5_000;

export const SESSION_ERROR_CODE = {
  REJECTED: "SESSION_REJECTED",
  UNAVAILABLE: "SESSION_UNAVAILABLE",
} as const;

export function isAccessTokenUsable(now = Date.now()): boolean {
  const expiresAt = useAuthStore.getState().accessTokenExpiresAt;
  if (!expiresAt) return false;
  const time = new Date(expiresAt).getTime();
  return Number.isFinite(time) && time - now > ACCESS_TOKEN_EXPIRY_SKEW_MS;
}

/** Final suave: borra la sesión sin recargar y deja el motivo para mostrarlo en la página. */
export function endClientSession(reason: SessionEndReason): void {
  const wasActive = useAuthStore.getState().user !== null;
  clearClientAuthSession();
  useSessionStatus.getState().markEnded({ reason, wasActive });
}

/**
 * Aplica la política a un resultado de renovación:
 * - rechazo (401/403): la sesión termina;
 * - no disponible: se conserva mientras el token siga sirviendo; si no, termina;
 * - renovada o cancelada: no hay nada que hacer.
 */
export function settleRefreshOutcome(
  result: RefreshResult,
  { accessTokenUsable }: { accessTokenUsable: boolean },
): void {
  if (result.outcome === REFRESH_OUTCOME.REJECTED) {
    endClientSession(SESSION_END_REASON.REJECTED);
    return;
  }
  if (result.outcome === REFRESH_OUTCOME.UNAVAILABLE && !accessTokenUsable) {
    endClientSession(SESSION_END_REASON.UNAVAILABLE);
  }
}

/**
 * Después de un 401 de la API el token ya no sirve. Con una sesión activa se aplica
 * la política aquí; al entrar a la app (sin usuario) decide quien hidrata.
 */
export function settleRefreshAfterUnauthorized(result: RefreshResult): void {
  if (!useAuthStore.getState().user) return;
  settleRefreshOutcome(result, { accessTokenUsable: false });
}

/**
 * Convierte lo que devolvió refreshSession (datos o RefreshSessionError) en un
 * resultado tipado. Cualquier otra falla, o una respuesta sin token, se trata
 * como rechazo: ante la duda la sesión no queda abierta.
 */
export function toRefreshResult(settled: PromiseSettledResult<{ accessToken?: string } | null | undefined>): RefreshResult {
  if (settled.status === "fulfilled") {
    const data = settled.value;
    return data?.accessToken
      ? ({ outcome: REFRESH_OUTCOME.RENEWED, data } as RefreshResult)
      : { outcome: REFRESH_OUTCOME.REJECTED };
  }
  return settled.reason instanceof RefreshSessionError
    ? ({ outcome: settled.reason.outcome } as RefreshResult)
    : { outcome: REFRESH_OUTCOME.REJECTED };
}

export function getSessionErrorCode(result: RefreshResult): string | undefined {
  if (result.outcome === REFRESH_OUTCOME.REJECTED) return SESSION_ERROR_CODE.REJECTED;
  if (result.outcome === REFRESH_OUTCOME.UNAVAILABLE) return SESSION_ERROR_CODE.UNAVAILABLE;
  return undefined;
}
