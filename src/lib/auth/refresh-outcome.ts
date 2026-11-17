import type { LoginResponse } from "@/types/auth";

// Resultado tipado de una renovación. Vive aparte de refresh-session para que la
// política (session-end) y la API no dependan de la implementación del refresh.

export const REFRESH_OUTCOME = {
  RENEWED: "renewed",
  // 401/403: el servidor rechazó la renovación. Nunca se reintenta.
  REJECTED: "rejected",
  // Falla pasajera agotada (o no reintentable): la sesión no se dio por terminada.
  UNAVAILABLE: "unavailable",
  // Se cerró la sesión mientras se esperaba para reintentar.
  CANCELLED: "cancelled",
} as const;

export type RefreshResult =
  | { outcome: typeof REFRESH_OUTCOME.RENEWED; data: LoginResponse }
  | { outcome: typeof REFRESH_OUTCOME.REJECTED }
  | { outcome: typeof REFRESH_OUTCOME.UNAVAILABLE }
  | { outcome: typeof REFRESH_OUTCOME.CANCELLED };

export type RefreshFailureOutcome = Exclude<RefreshResult["outcome"], typeof REFRESH_OUTCOME.RENEWED>;

export class RefreshSessionError extends Error {
  constructor(public readonly outcome: RefreshFailureOutcome) {
    super("Session refresh failed");
    this.name = "RefreshSessionError";
  }
}
