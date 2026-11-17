import { create } from "zustand";

// -------------------------------------------------------
// Estado visible de la sesión, aparte del store de auth:
// el aviso de reconexión, el final suave y la falla al entrar.
// -------------------------------------------------------

export const SESSION_END_REASON = {
  // El servidor rechazó la renovación (401/403): la sesión venció o se cerró.
  REJECTED: "rejected",
  // No se pudo renovar por un problema de conexión y el token ya no sirve.
  UNAVAILABLE: "unavailable",
} as const;

export type SessionEndReason = (typeof SESSION_END_REASON)[keyof typeof SESSION_END_REASON];

export interface SessionEnd {
  reason: SessionEndReason;
  // true si la persona estaba usando la app: se le muestra el final suave en la página.
  wasActive: boolean;
}

interface SessionStatusState {
  reconnecting: boolean;
  ended: SessionEnd | null;
  hydrationFailed: boolean;
  hydrationAttempt: number;
}

interface SessionStatusActions {
  setReconnecting: (reconnecting: boolean) => void;
  markEnded: (end: SessionEnd) => void;
  clearEnded: () => void;
  markHydrationFailed: () => void;
  retryHydration: () => void;
  reset: () => void;
}

const INITIAL_STATE: SessionStatusState = {
  reconnecting: false,
  ended: null,
  hydrationFailed: false,
  hydrationAttempt: 0,
};

export const useSessionStatus = create<SessionStatusState & SessionStatusActions>((set) => ({
  ...INITIAL_STATE,
  setReconnecting: (reconnecting) => set({ reconnecting }),
  // El primer final manda: varios pedidos pueden ver el mismo rechazo.
  markEnded: (end) => set((state) => (state.ended ? state : { ended: end, reconnecting: false })),
  clearEnded: () => set({ ended: null }),
  markHydrationFailed: () => set({ hydrationFailed: true, reconnecting: false }),
  retryHydration: () =>
    set((state) => ({ hydrationFailed: false, hydrationAttempt: state.hydrationAttempt + 1 })),
  reset: () => set(INITIAL_STATE),
}));
