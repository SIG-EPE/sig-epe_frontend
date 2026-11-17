"use client";

import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";

import {
  ConnectionProblemScreen,
  ReconnectingNotice,
  SessionEndedScreen,
} from "@/components/auth/session-status-screens";
import { buildLoginPathForCurrentLocation } from "@/lib/auth/return-to";
import { useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";

// -------------------------------------------------------
// AuthGate: único dueño de lo que se ve cuando no hay sesión.
// - Si terminó mientras la persona usaba la app: final suave en la página.
// - Si no se pudo conectar al entrar: pantalla para reintentar.
// - Si no hay sesión al entrar: la única redirección al login.
// -------------------------------------------------------

export function AuthGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const setLoading = useAuthStore((state) => state.setLoading);
  const ended = useSessionStatus((state) => state.ended);
  const hydrationFailed = useSessionStatus((state) => state.hydrationFailed);
  const reconnecting = useSessionStatus((state) => state.reconnecting);
  const redirected = useRef(false);

  const softEnd = !user && ended?.wasActive ? ended : null;
  const shouldRedirect = !isLoading && !user && !hydrationFailed && !softEnd;

  useEffect(() => {
    if (!shouldRedirect || redirected.current) return;
    redirected.current = true;
    router.replace(
      buildLoginPathForCurrentLocation() as Parameters<typeof router.replace>[0],
    );
  }, [router, shouldRedirect]);

  // Una sesión nueva deja atrás el final anterior.
  useEffect(() => {
    if (user && useSessionStatus.getState().ended) useSessionStatus.getState().clearEnded();
  }, [user]);

  function signInAgain() {
    redirected.current = true;
    router.replace(
      buildLoginPathForCurrentLocation() as Parameters<typeof router.replace>[0],
    );
  }

  function retryConnection() {
    setLoading(true);
    useSessionStatus.getState().retryHydration();
  }

  if (softEnd) return <SessionEndedScreen reason={softEnd.reason} onSignIn={signInAgain} />;

  if (!user && hydrationFailed) return <ConnectionProblemScreen onRetry={retryConnection} />;

  if (isLoading || !user) {
    return (
      <div className="flex min-h-[200px] items-center justify-center">
        {reconnecting && <ReconnectingNotice />}
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <>
      {reconnecting && <ReconnectingNotice />}
      {children}
    </>
  );
}
