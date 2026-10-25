"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiRequestError } from "@/lib/api-client";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import type { PlanningLine } from "@/types/budget";

/** Una apertura exige una lectura FULL fresca; nunca un borrador parcial. */
export function FreshPlanningLine({ id, status, children, onDenied }: { id: string; status: PlanningLine["status"]; children: (line: PlanningLine) => ReactNode; onDenied: () => void }) {
  const [line, setLine] = useState<PlanningLine | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const denied = useRef(onDenied); denied.current = onDenied;
  useEffect(() => {
    const controller = new AbortController(), session = getQueryCacheAuthNamespace();
    setLine(null); setError(false);
    api.get<PlanningLine>(`/budget/planning-lines/${encodeURIComponent(id)}`, { signal: controller.signal }).then((full) => {
      if (controller.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
      if (full.id !== id || full.status !== status) throw new Error("Estado de edición cambió");
      setLine(full);
    }).catch((cause: unknown) => { if (!controller.signal.aborted && session === getQueryCacheAuthNamespace()) { if (cause instanceof ApiRequestError && [401, 403].includes(cause.status)) denied.current(); else setError(true); } });
    return () => controller.abort();
  }, [id, status, attempt]);
  if (error) return <div role="alert">No se pudo cargar el detalle fresco para editar. No se habilitó el formulario.<Button onClick={() => setAttempt((v) => v + 1)}>Reintentar editor</Button></div>;
  if (!line) return <div role="status"><p>Cargando detalle para editar</p><Skeleton className="h-24 motion-reduce:animate-none" /></div>;
  return children(line);
}
