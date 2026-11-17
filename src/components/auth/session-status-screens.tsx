"use client";

import { Loader2, WifiOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SESSION_END_REASON, type SessionEndReason } from "@/lib/auth/session-status";

// Textos para personas de 40 años o más: qué pasó y qué hacer, sin términos técnicos.
const SESSION_END_COPY: Record<SessionEndReason, { title: string; description: string }> = {
  [SESSION_END_REASON.REJECTED]: {
    title: "Tu sesión terminó",
    description: "Por seguridad, tu sesión se cerró.",
  },
  [SESSION_END_REASON.UNAVAILABLE]: {
    title: "No pudimos mantener tu sesión",
    description: "Hubo un problema de conexión y tu sesión se cerró por seguridad.",
  },
};

export function ReconnectingNotice() {
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-2 z-50 mx-auto flex w-fit items-center gap-2 rounded-md border bg-background px-4 py-2 text-sm shadow-md"
    >
      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
      Problema de conexión, reintentando…
    </div>
  );
}

export function SessionEndedScreen({
  reason,
  onSignIn,
}: {
  reason: SessionEndReason;
  onSignIn: () => void;
}) {
  const copy = SESSION_END_COPY[reason];
  return (
    <section
      role="alertdialog"
      aria-labelledby="session-ended-title"
      aria-describedby="session-ended-description"
      className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center"
    >
      <h1 id="session-ended-title" className="text-xl font-semibold">{copy.title}</h1>
      <div id="session-ended-description" className="space-y-2 text-muted-foreground">
        <p>{copy.description}</p>
        <p>Vuelve a iniciar sesión para seguir en esta misma página.</p>
        <p>Si estabas escribiendo algo que no guardaste, tendrás que volver a ingresarlo.</p>
      </div>
      <Button onClick={onSignIn}>Volver a iniciar sesión</Button>
    </section>
  );
}

export function ConnectionProblemScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <section
      role="alert"
      aria-labelledby="connection-problem-title"
      className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center"
    >
      <WifiOff className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <h1 id="connection-problem-title" className="text-xl font-semibold">No pudimos conectar.</h1>
      <p className="text-muted-foreground">Revisa tu conexión a internet e intenta de nuevo.</p>
      <Button onClick={onRetry}>Reintentar</Button>
    </section>
  );
}
