"use client";

import { useEffect, useRef, useState } from "react";
import { createDraftEditor, getRequestEditor, updateDraftEditor } from "@/lib/request-editor";
import { cachedQuery, getQueryCacheAuthNamespace, publishCachedResource } from "@/lib/query-cache";
import { editorKey, editorTags, editorPolicy } from "@/lib/request-editor-cache";
import { invalidateRequestCaches } from "@/hooks/use-requests";
import { useAuthStore } from "@/stores/auth-store";
import type { CreateRequestDto, RequestEditor, UpdateRequestDto } from "@/types/requests";

/** Reutilización exclusiva del DTO EDITOR dentro de la sesión vigente. */
export function useRequestEditor(id?: string) {
  const [request, setRequest] = useState<RequestEditor | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(Boolean(id));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [retry, setRetry] = useState(0);
  const authIsLoading = useAuthStore((state) => state.isLoading);
  // La rotación del token no cambia la identidad del editor ni sus borradores.
  const accessToken = useAuthStore((state) => Boolean(state.accessToken));
  useAuthStore((state) => state.user);
  useAuthStore((state) => state.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const generation = useRef(0);
  const loaded = useRef<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  const readRef = useRef<(options?: { background?: boolean; force?: boolean }) => Promise<void>>(async () => {});

  readRef.current = async (options) => {
    if (!id || authIsLoading || !accessToken || session !== getQueryCacheAuthNamespace()) return;
    if (pending.current && !options?.force) return pending.current;
    const revision = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const background = options?.background === true || loaded.current === `${session}:${id}`;
    setIsInitialLoading(!background);
    setIsRefreshing(background);
    setError(null);
    const operation = (async () => {
      try {
        const response = await cachedQuery({
          key: editorKey(session, id), ttlMs: 30_000, tags: editorTags,
          policy: editorPolicy, signal: abort.signal, force: options?.force,
          queryFn: (signal) => getRequestEditor(id, signal),
        });
        if (revision !== generation.current || abort.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        loaded.current = `${session}:${id}`;
        setRequest(response);
      } catch (caught) {
        if (revision !== generation.current || abort.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        setError(caught instanceof Error ? caught : new Error("Error al cargar la solicitud"));
      } finally {
        if (revision === generation.current) {
          setIsInitialLoading(false);
          setIsRefreshing(false);
          pending.current = null;
        }
      }
    })();
    pending.current = operation;
    return operation;
  };

  useEffect(() => {
    loaded.current = null;
    setRequest(null);
    setError(null);
    if (!id || authIsLoading || !accessToken) {
      setIsInitialLoading(false);
      setIsRefreshing(false);
    } else void readRef.current();
    return () => {
      generation.current += 1;
      controller.current?.abort();
      pending.current = null;
    };
  }, [id, authIsLoading, accessToken, session, retry]);

  return {
    request: accessToken && loaded.current === `${session}:${id}` ? request : null,
    isInitialLoading, isRefreshing, isLoading: isInitialLoading, error,
    refetch: async (options?: { background?: boolean; force?: boolean }) => {
      if (session !== getQueryCacheAuthNamespace()) return;
      await readRef.current({ ...options, force: options?.force ?? true });
    },
    retry: () => setRetry((value) => value + 1),
  };
}

export function useEditorDraftMutations() {
  const [isLoading, setIsLoading] = useState(false);
  async function mutate(operation: () => Promise<RequestEditor>): Promise<RequestEditor> {
    const namespace = getQueryCacheAuthNamespace();
    setIsLoading(true);
    try {
      const response = await operation();
      invalidateRequestCaches();
      if (namespace === getQueryCacheAuthNamespace()) {
        publishCachedResource({ key: editorKey(namespace, response.id), data: response,
          ttlMs: 30_000, tags: editorTags, policy: editorPolicy(response) });
      }
      return response;
    } finally { setIsLoading(false); }
  }
  return {
    isLoading,
    createRequest: (dto: CreateRequestDto) => mutate(() => createDraftEditor(dto)),
    updateRequest: (id: string, dto: UpdateRequestDto) => mutate(() => updateDraftEditor(id, dto)),
  };
}
