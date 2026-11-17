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

interface Reader {
  read: () => Promise<GlobalRefundRead | null>;
  readAfterWrite: () => Promise<GlobalRefundRead | null>;
  hold: () => () => void;
  sync: () => void;
}

export interface GlobalRefundResource {
  data: GlobalRefundRead | null;
  error: string | null;
  loading: boolean;
  context: string;
  hasGlobalHistory: boolean;
  refetch: () => Promise<GlobalRefundRead | null>;
  refetchAfterWrite: () => Promise<GlobalRefundRead | null>;
  /** Opcional: un recurso armado a mano puede no tenerlo, y entonces el comando corre sin diferir lecturas. */
  deferReadsDuring?: <T>(command: () => Promise<T>) => Promise<T>;
}

/**
 * NO_STORE: un DTO, una lectura compartida y un AbortController por contexto.
 * Cada GET toma locks en el servidor, así que nunca hay dos en vuelo: si el informe cambia
 * durante una lectura, esa lectura termina sin publicarse y le sigue una sola, con el informe final.
 */
export function useGlobalRefund(requestId: string, enabled: boolean, sourceVersion: unknown, refreshSignal = 0): GlobalRefundResource {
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
  const [settled, setSettled] = useState(0);
  const reader = useRef<Reader | null>(null);

  // Un lector por contexto (sesión, solicitud, habilitado). Un cambio del informe no lo reinicia.
  useEffect(() => {
    if (!enabled) { reader.current = null; setState({ key: currentKey.current, data: null, error: null, loading: false }); return; }
    let active = true;
    let controller: AbortController | null = null;
    let loop: Promise<GlobalRefundRead | null> | null = null;
    let lastReadKey: string | null = null;
    let publicationGeneration = 0;
    let holds = 0;
    let demanded = false;
    const live = () => active && namespace === getQueryCacheAuthNamespace();
    const read = (): Promise<GlobalRefundRead | null> => {
      if (loop) return loop;
      loop = (async () => {
        try {
          for (;;) {
            const readKey = currentKey.current;
            const generation = publicationGeneration;
            lastReadKey = readKey;
            controller = new AbortController();
            setState({ key: readKey, data: null, error: null, loading: true });
            let data: GlobalRefundRead | null = null;
            let error: string | null = null;
            try { data = await readGlobalRefund(requestId, controller.signal); } catch (reason: unknown) { error = globalRefundReadError(reason); }
            if (!live()) return null;
            if (readKey === currentKey.current && generation === publicationGeneration) {
              if (data) history.current = { context, present: data.refund_id !== null || data.legacy_blocked };
              setState({ key: readKey, data, error, loading: false });
              return data;
            }
            // El informe o un guardado cambió durante la lectura y su resultado ya no vale. Si un
            // comando sigue cambiando el informe, se lee al terminar (sync); si no, ahora, una sola vez.
            if (holds > 0 && !demanded) return null;
          }
        } finally { loop = null; demanded = false; }
      })();
      return loop;
    };
    reader.current = {
      read: () => { demanded = true; return read(); },
      // No unir el read-back financiero a una lectura iniciada antes del PATCH.
      readAfterWrite: () => {
        // El GET anterior al recibo puede terminar, pero ya no publicar su snapshot.
        publicationGeneration += 1;
        demanded = true;
        setState({ key: currentKey.current, data: null, error: null, loading: true });
        return read();
      },
      hold: () => {
        holds += 1;
        let released = false;
        return () => { if (!released) { released = true; holds -= 1; } };
      },
      sync: () => { if (holds === 0 && lastReadKey !== currentKey.current) void read(); },
    };
    void read();
    return () => { active = false; controller?.abort(); reader.current = null; };
  }, [enabled, namespace, requestId, context]);

  // Tras un cambio del informe, o cuando termina un comando que lo cambiaba, se lee el informe ya renderizado.
  useEffect(() => { reader.current?.sync(); }, [key, settled]);

  /**
   * Un comando que cambia el informe varias veces (filas locales y luego el informe del servidor)
   * no dispara lecturas mientras corre; al terminar se lee una sola vez, con el informe final.
   */
  async function deferReadsDuring<T>(command: () => Promise<T>): Promise<T> {
    const release = reader.current?.hold();
    try {
      return await command();
    } finally {
      release?.();
      // El informe final se publica en el mismo render que este aviso; sync lee después de ese render.
      setSettled((count) => count + 1);
    }
  }

  const visible = state.key === key ? state : { data: null, error: null, loading: enabled };
  return { data: visible.data, error: visible.error, loading: visible.loading, context,
    hasGlobalHistory: enabled && history.current.present, refetch: () => reader.current?.read() ?? Promise.resolve(null),
    refetchAfterWrite: () => reader.current?.readAfterWrite() ?? Promise.resolve(null), deferReadsDuring };
}
