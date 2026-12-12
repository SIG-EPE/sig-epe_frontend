"use client";

import { useEffect, useRef, useState } from "react";

import { awaitQueryWithSignal, cachedQuery, getQueryCacheAuthNamespace, logQueryCacheDiagnostic, stableSerialize } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";

export const CACHED_RESOURCE_CACHE_MODE = {
  CACHE_FIRST: "cache-first",
  NO_STORE: "no-store",
} as const;

export type CachedResourceCacheMode = (typeof CACHED_RESOURCE_CACHE_MODE)[keyof typeof CACHED_RESOURCE_CACHE_MODE];

export interface CachedResourceOptions<T> {
  enabled?: boolean;
  key: readonly unknown[];
  ttlMs: number;
  tags?: readonly string[];
  keepPreviousData?: boolean;
  cacheMode?: CachedResourceCacheMode;
  errorMessage?: string;
  queryFn: (signal: AbortSignal) => Promise<T>;
}

export interface CachedResourceState<T> {
  data: T | null;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  /** True while the visible data still belongs to the previous key. */
  isPreviousData: boolean;
  isLoading: boolean;
  error: Error | null;
  refetch: (options?: { force?: boolean }) => Promise<void>;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

export function useCachedResource<T>({
  enabled = true,
  key,
  ttlMs,
  tags = [],
  keepPreviousData = true,
  cacheMode = CACHED_RESOURCE_CACHE_MODE.CACHE_FIRST,
  errorMessage = "Error al cargar datos",
  queryFn,
}: CachedResourceOptions<T>): CachedResourceState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loadedKeySignature, setLoadedKeySignature] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [errorKeySignature, setErrorKeySignature] = useState<string | null>(null);
  const runnerRef = useRef<((force: boolean) => Promise<void>) | null>(null);
  const dataRef = useRef<T | null>(null);
  const dataSessionRef = useRef<string | null>(null);
  const errorSessionRef = useRef<string | null>(null);
  const queryFnRef = useRef(queryFn);
  const authIsLoading = useAuthStore((state) => state.isLoading);
  const hasAccessToken = useAuthStore((state) => Boolean(state.accessToken));
  useAuthStore((state) => state.user);
  useAuthStore((state) => state.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const keySignature = stableSerialize(key);
  const tagsSignature = stableSerialize(tags);
  const isWaitingForAuth = enabled && (authIsLoading || !hasAccessToken);

  // La próxima lectura usa la closure vigente (incluidas credenciales), sin reiniciar la actual.
  useEffect(() => { queryFnRef.current = queryFn; });

  function refetch(options?: { force?: boolean }): Promise<void> {
    const promise = runnerRef.current?.(options?.force === true)
      ?? Promise.reject(new DOMException("Recurso no disponible", "AbortError"));
    // Los consumidores imperativos pueden await/catch; los eventos legacy usan error del recurso.
    void promise.catch(() => undefined);
    return promise;
  }

  useEffect(() => {
    if (!enabled || authIsLoading || !hasAccessToken) return;

    let active = true;
    let pending: Promise<void> | null = null;
    let controller: AbortController | null = null;
    if (!keepPreviousData || dataSessionRef.current !== session) {
      dataRef.current = null;
      setData(null);
      setLoadedKeySignature(null);
    }
    function run(force: boolean): Promise<void> {
      if (pending) return pending;
      controller = new AbortController();
      const signal = controller.signal;
      const hasPreviousData = keepPreviousData && dataRef.current !== null;
      setIsInitialLoading(!hasPreviousData);
      setIsRefreshing(hasPreviousData);
      setError(null);
      setErrorKeySignature(null);

      const readDirect = async () => queryFnRef.current(signal);
      const request = cacheMode === CACHED_RESOURCE_CACHE_MODE.NO_STORE
        ? awaitQueryWithSignal(readDirect(), signal)
        : cachedQuery<T>({
          key,
          ttlMs,
          tags,
          force,
          signal,
          queryFn: (signal) => queryFnRef.current(signal),
        });

      pending = request
        .then((result) => {
          if (!active || signal.aborted || session !== getQueryCacheAuthNamespace()) {
            logQueryCacheDiagnostic("stale-response-ignore", key);
            throw new DOMException("Lectura obsoleta", "AbortError");
          }
          dataRef.current = result;
          dataSessionRef.current = session;
          setData(result);
          setLoadedKeySignature(keySignature);
        })
        .catch((unknownError: unknown) => {
          const failure = isAbortError(unknownError)
            ? new DOMException("Lectura cancelada", "AbortError")
            : unknownError instanceof Error ? unknownError : new Error(errorMessage);
          if (active && session === getQueryCacheAuthNamespace() && !isAbortError(failure)) {
            errorSessionRef.current = session;
            setError(failure);
            setErrorKeySignature(keySignature);
          }
          throw failure;
        })
        .finally(() => {
          pending = null;
          if (active) {
            setIsInitialLoading(false);
            setIsRefreshing(false);
          }
        });
      return pending;
    }
    runnerRef.current = run;
    void run(false).catch(() => undefined);

    return () => {
      active = false;
      runnerRef.current = null;
      controller?.abort();
    };
  }, [enabled, authIsLoading, hasAccessToken, session, keySignature, tagsSignature, ttlMs, keepPreviousData, cacheMode]);

  const hasDataForCurrentKey = data !== null && loadedKeySignature === keySignature;
  const canExposePreviousData = keepPreviousData && data !== null;
  const visibleData = hasAccessToken && dataSessionRef.current === session && (hasDataForCurrentKey || canExposePreviousData) ? data : null;
  const visibleError = hasAccessToken && errorSessionRef.current === session && errorKeySignature === keySignature ? error : null;
  const effectiveIsInitialLoading = enabled && (isWaitingForAuth
    || isInitialLoading
    || (!hasDataForCurrentKey && !canExposePreviousData && visibleError === null));

  return {
    data: visibleData,
    isLoading: effectiveIsInitialLoading,
    isInitialLoading: effectiveIsInitialLoading,
    isRefreshing: enabled && !isWaitingForAuth && isRefreshing,
    isPreviousData: visibleData !== null && !hasDataForCurrentKey,
    error: visibleError,
    refetch,
  };
}
