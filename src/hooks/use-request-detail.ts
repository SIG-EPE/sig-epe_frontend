"use client";

import { useEffect, useRef, useState } from "react";
import { getRequestDetail } from "@/lib/request-detail";
import { projectDetailRequestToEditor } from "@/lib/request-editor-projection";
import { editorKey, editorPolicy, editorTags } from "@/lib/request-editor-cache";
import { getQueryCacheAuthNamespace, getQueryCachePublicationStamp, publishCachedResource } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { RequestDetail } from "@/types/requests";

interface DetailRefetchOptions { background?: boolean; force?: boolean }

/** Una sola respuesta en estado local; solo EDITOR compacto usa la caché acotada existente. */
export function useRequestDetail(id?: string) {
  const [request, setRequest] = useState<RequestDetail | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(Boolean(id));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  const loadedIdentity = useRef<string | null>(null);
  const pollCount = useRef(0);
  const authIsLoading = useAuthStore((state) => state.isLoading);
  const authenticated = useAuthStore((state) => Boolean(state.accessToken));
  useAuthStore((state) => state.user);
  useAuthStore((state) => state.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const identity = `${session}:${id}`;

  const read = async (options?: DetailRefetchOptions): Promise<void> => {
    if (!id || authIsLoading || !authenticated || session !== getQueryCacheAuthNamespace()) return;
    if (pending.current && !options?.force) return pending.current;
    const run = async () => {
      const currentGeneration = ++generation.current;
      controller.current?.abort();
      const currentController = new AbortController();
      controller.current = currentController;
      const background = options?.background === true || loadedIdentity.current === identity;
      setIsInitialLoading(!background);
      setIsRefreshing(background);
      setError(null);
      const key = editorKey(session, id);
      const expectedStamp = getQueryCachePublicationStamp(key);
      try {
        const next = await getRequestDetail(id, currentController.signal);
        if (generation.current !== currentGeneration || currentController.signal.aborted || session !== getQueryCacheAuthNamespace()) return;
        if (next.view !== "detail" || next.id !== id) throw new Error("Respuesta de detalle inválida");
        const editor = projectDetailRequestToEditor(next);
        if (editor) publishCachedResource({ key, data: editor, ttlMs: 30_000,
          tags: editorTags, policy: editorPolicy(editor), expectedStamp });
        loadedIdentity.current = identity;
        setRequest(next);
      } catch (cause) {
        if (generation.current !== currentGeneration || currentController.signal.aborted || session !== getQueryCacheAuthNamespace() ||
          (cause instanceof Error && cause.name === "AbortError")) return;
        setError(cause instanceof Error ? cause : new Error("Error al cargar la solicitud"));
      } finally {
        if (generation.current === currentGeneration) {
          controller.current = null;
          setIsInitialLoading(false);
          setIsRefreshing(false);
        }
      }
    };
    const task = run().finally(() => { if (pending.current === task) pending.current = null; });
    pending.current = task;
    return task;
  };
  const readRef = useRef(read);
  readRef.current = read;
  const refetch = useRef((options?: DetailRefetchOptions) => readRef.current(options)).current;

  useEffect(() => {
    loadedIdentity.current = null;
    pollCount.current = 0;
    setRequest(null);
    setError(null);
    if (!id || authIsLoading || !authenticated) {
      setIsInitialLoading(false);
      setIsRefreshing(false);
      return;
    }
    void refetch();
    return () => {
      generation.current += 1;
      controller.current?.abort();
      controller.current = null;
      pending.current = null;
    };
  }, [id, session, authIsLoading, authenticated, refetch]);

  useEffect(() => {
    const status = request?.rexan_activation?.status;
    const shouldPoll = status === "PENDING" || status === "PROCESSING" || status === "RETRYING";
    if (!shouldPoll || pollCount.current >= 10) {
      if (!shouldPoll) pollCount.current = 0;
      return;
    }
    const timer = window.setTimeout(() => { pollCount.current += 1; void refetch({ background: true }); }, 1_500);
    return () => window.clearTimeout(timer);
  }, [request?.rexan_activation?.status, request?.rexan_activation?.attempt_count, refetch]);

  const visible = loadedIdentity.current === identity && authenticated ? request : null;
  return { request: visible, data: visible, isInitialLoading, isRefreshing, isLoading: isInitialLoading, error, refetch };
}
