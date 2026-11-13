"use client";

import { useEffect, useRef, useState } from "react";
import { readGlobalRefund, globalRefundReadError } from "@/lib/global-refund";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { GlobalRefundRead } from "@/types/global-refund";

interface ReadState {
  key: string;
  data: GlobalRefundRead | null;
  error: string | null;
  loading: boolean;
}

/** NO_STORE: un DTO, una lectura compartida y un AbortController por contexto. */
export function useGlobalRefund(requestId: string, enabled: boolean, sourceVersion: unknown, refreshSignal = 0) {
  const namespace = useAuthStore(() => getQueryCacheAuthNamespace());
  const context = JSON.stringify([namespace, requestId]);
  const history = useRef({ context, present: false });
  if (history.current.context !== context) history.current = { context, present: false };
  const source = useRef({ value: sourceVersion, revision: 0 });
  if (source.current.value !== sourceVersion) source.current = { value: sourceVersion, revision: source.current.revision + 1 };
  const key = JSON.stringify([namespace, requestId, enabled, source.current.revision, refreshSignal]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [state, setState] = useState<ReadState>({ key: "", data: null, error: null, loading: false });
  const reload = useRef<(() => Promise<GlobalRefundRead | null>) | null>(null);
  const reloadAfterWrite = useRef<(() => Promise<GlobalRefundRead | null>) | null>(null);

  useEffect(() => {
    if (!enabled) { reload.current = null; reloadAfterWrite.current = null; setState({ key, data: null, error: null, loading: false }); return; }
    let active = true;
    let pending: Promise<GlobalRefundRead | null> | null = null;
    let controller: AbortController | null = null;
    let publicationGeneration = 0;
    const current = () => active && currentKey.current === key && namespace === getQueryCacheAuthNamespace();
    const load = (): Promise<GlobalRefundRead | null> => {
      if (pending) return pending;
      const generation = publicationGeneration;
      const publishable = () => current() && generation === publicationGeneration;
      controller = new AbortController();
      setState({ key, data: null, error: null, loading: true });
      pending = readGlobalRefund(requestId, controller.signal).then(
        (data) => {
          if (publishable()) {
            history.current = { context, present: data.refund_id !== null || data.legacy_blocked };
             setState({ key, data, error: null, loading: false });
             return data;
           }
           return null;
         },
         (error: unknown) => { if (publishable()) setState({ key, data: null, error: globalRefundReadError(error), loading: false }); return null; },
      ).finally(() => { pending = null; });
      return pending;
    };
    reload.current = load;
    // No unir el read-back financiero a una lectura iniciada antes del PATCH.
    reloadAfterWrite.current = async () => {
      // El GET anterior al recibo puede terminar, pero ya no publicar su snapshot.
      publicationGeneration += 1;
      setState({ key, data: null, error: null, loading: true });
      if (pending) await pending;
      return current() ? load() : null;
    };
    void load();
    return () => { active = false; controller?.abort(); reload.current = null; reloadAfterWrite.current = null; };
  }, [key, enabled, namespace, requestId, context]);

  const visible = state.key === key ? state : { data: null, error: null, loading: enabled };
  return { data: visible.data, error: visible.error, loading: visible.loading, context,
    hasGlobalHistory: enabled && history.current.present, refetch: () => reload.current?.() ?? Promise.resolve(null),
    refetchAfterWrite: () => reloadAfterWrite.current?.() ?? Promise.resolve(null) };
}
