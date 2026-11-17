import type { ApiResponse } from "@/types/api";
import type { LoginResponse } from "@/types/auth";
import {
  REFRESH_OUTCOME,
  RefreshSessionError,
  type RefreshResult,
} from "@/lib/auth/refresh-outcome";
import { syncAuthSession, toSessionSyncInput } from "@/lib/auth/session-sync";
import { useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

const REFRESH_SESSION_REASON = {
  HYDRATE: "hydrate",
  API_401: "api-401",
  PROACTIVE: "proactive",
  INACTIVITY: "inactivity",
} as const;

type RefreshSessionReason = (typeof REFRESH_SESSION_REASON)[keyof typeof REFRESH_SESSION_REASON];

interface RefreshSessionOptions {
  reason?: RefreshSessionReason;
}

export { REFRESH_OUTCOME, RefreshSessionError, type RefreshResult } from "@/lib/auth/refresh-outcome";

export const REFRESH_RETRY_POLICY = {
  MAX_ATTEMPTS: 3,
  BASE_DELAY_MS: 1_000,
  MAX_DELAY_MS: 8_000,
  MAX_JITTER_FACTOR: 1.5,
  ATTEMPT_TIMEOUT_MS: 15_000,
} as const;

// Solo estas respuestas son pasajeras y se reintentan; un 500 no.
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const REJECTION_STATUSES = new Set([401, 403]);

type AttemptResult =
  | { kind: "renewed"; data: LoginResponse }
  | { kind: "rejected" }
  | { kind: "retryable"; retryAfterMs: number | null }
  // Un 500 o una respuesta que no se pudo leer: no se reintenta.
  | { kind: "failed" }
  // Tiempo agotado: el pedido pudo llegar al servidor y rotar el token.
  | { kind: "ambiguous" };

let inFlightRenewal: Promise<RefreshResult> | null = null;

/**
 * Renueva la sesión con la política de reintentos. Un solo ciclo a la vez:
 * el temporizador, la visibilidad y el 401 de la API comparten el mismo.
 * No borra la sesión: quien decide es `settleRefreshOutcome`.
 */
export function renewSession(_options: RefreshSessionOptions = {}): Promise<RefreshResult> {
  if (!inFlightRenewal) {
    inFlightRenewal = runRenewalAttempts().finally(() => {
      inFlightRenewal = null;
    });
  }
  return inFlightRenewal;
}

/** Compatibilidad: devuelve los datos de la sesión renovada o lanza. No borra la sesión. */
export async function refreshSession(options: RefreshSessionOptions = {}): Promise<LoginResponse> {
  const result = await renewSession(options);
  if (result.outcome === REFRESH_OUTCOME.RENEWED) return result.data;
  throw new RefreshSessionError(result.outcome);
}

/**
 * Wait before the next attempt: the longer of Retry-After and the exponential backoff,
 * times a jitter factor between 1 and 1.5 so several tabs do not retry together, capped.
 */
export function getRetryDelayMs(attempt: number, retryAfterMs: number | null): number {
  const { BASE_DELAY_MS, MAX_DELAY_MS, MAX_JITTER_FACTOR } = REFRESH_RETRY_POLICY;
  const backoff = BASE_DELAY_MS * 2 ** (attempt - 1);
  const base = Math.max(retryAfterMs ?? 0, backoff);
  const jitter = 1 + Math.random() * (MAX_JITTER_FACTOR - 1);
  return Math.min(Math.round(base * jitter), MAX_DELAY_MS);
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(seconds, 0) * 1_000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(date - Date.now(), 0);
}

async function runRenewalAttempts(): Promise<RefreshResult> {
  const ownerId = useAuthStore.getState().user?.id ?? null;
  const status = useSessionStatus.getState();
  try {
    for (let attempt = 1; attempt <= REFRESH_RETRY_POLICY.MAX_ATTEMPTS; attempt += 1) {
      const result = await attemptRefresh();
      if (result.kind === "renewed") {
        // Si la persona cerró sesión mientras tanto, no se la vuelve a abrir.
        if (hasOwnerChanged(ownerId)) return { outcome: REFRESH_OUTCOME.CANCELLED };
        syncAuthSession(toSessionSyncInput(result.data));
        return { outcome: REFRESH_OUTCOME.RENEWED, data: result.data };
      }
      if (result.kind === "rejected") return { outcome: REFRESH_OUTCOME.REJECTED };
      if (result.kind !== "retryable" || attempt === REFRESH_RETRY_POLICY.MAX_ATTEMPTS) break;

      status.setReconnecting(true);
      const proceed = await waitBeforeRetry(getRetryDelayMs(attempt, result.retryAfterMs), ownerId);
      if (!proceed) return { outcome: REFRESH_OUTCOME.CANCELLED };
    }
    return { outcome: REFRESH_OUTCOME.UNAVAILABLE };
  } finally {
    status.setReconnecting(false);
  }
}

async function attemptRefresh(): Promise<AttemptResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REFRESH_RETRY_POLICY.ATTEMPT_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      signal: controller.signal,
    });
    if (REJECTION_STATUSES.has(response.status)) return { kind: "rejected" };
    if (RETRYABLE_STATUSES.has(response.status)) {
      return { kind: "retryable", retryAfterMs: parseRetryAfterMs(response.headers.get("Retry-After")) };
    }
    if (!response.ok) return { kind: "failed" };
    try {
      const json = (await response.json()) as ApiResponse<LoginResponse>;
      return { kind: "renewed", data: json.data };
    } catch {
      // El servidor respondió OK pero no se pudo leer: pudo rotar el token.
      return { kind: "ambiguous" };
    }
  } catch {
    // Sin respuesta: si fue el tiempo agotado es ambiguo; si no, no llegó al servidor.
    return controller.signal.aborted ? { kind: "ambiguous" } : { kind: "retryable", retryAfterMs: null };
  } finally {
    clearTimeout(timeout);
  }
}

function hasOwnerChanged(ownerId: string | null): boolean {
  return ownerId !== null && useAuthStore.getState().user?.id !== ownerId;
}

/** Espera antes de reintentar; se cancela si la persona cierra sesión o cambia de usuario. */
function waitBeforeRetry(delayMs: number, ownerId: string | null): Promise<boolean> {
  return new Promise((resolve) => {
    const unsubscribe = useAuthStore.subscribe(() => {
      if (!hasOwnerChanged(ownerId)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(false);
    });
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(true);
    }, delayMs);
  });
}
