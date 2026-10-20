const QUERY_CACHE_NAMESPACE_ANONYMOUS = "anonymous" as const;

export const QUERY_CACHE_TTL_MS = {
  DASHBOARD: 30_000,
  CATALOG: 5 * 60_000,
  POA_LOOKUP: 5 * 60_000,
  REQUEST_DETAIL: 30_000,
  MUTABLE_LIST: 15_000,
} as const;

type QueryCacheTtlKey = keyof typeof QUERY_CACHE_TTL_MS;

interface QueryCacheEntry<T> {
  data: T;
  expiresAt: number;
  tags: Set<string>;
  keyParts: readonly unknown[];
  editorBytes?: number;
}

export interface QueryCachePolicy {
  editor: true;
  expiresAt?: number;
}

export interface PublishCachedResourceOptions<T> {
  key: readonly unknown[];
  data: T;
  ttlMs: number;
  tags?: readonly string[];
  policy?: QueryCachePolicy;
  expectedStamp?: string;
}

interface InFlightQuery<T> {
  promise: Promise<T>;
  controller: AbortController;
  consumers: Set<symbol>;
  tags: Set<string>;
  keyParts: readonly unknown[];
}

export interface CachedQueryOptions<T> {
  key: readonly unknown[];
  ttlMs: number;
  tags?: readonly string[];
  force?: boolean;
  signal?: AbortSignal;
  queryFn: (signal: AbortSignal) => Promise<T>;
  policy?: QueryCachePolicy | ((data: T) => QueryCachePolicy);
}

const QUERY_CACHE_DEBUG_ENABLED =
  process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_QUERY_CACHE_DEBUG === "true";

const cache = new Map<string, QueryCacheEntry<unknown>>();
const inFlight = new Map<string, InFlightQuery<unknown>>();
// Reloj conservador sin mapa adicional: también cerca invalidaciones sin entrada.
let publicationEpoch = 0;
let editorExpiryTimer: ReturnType<typeof setTimeout> | undefined;

// Una sola cola de expiración; las entradas genéricas no cambian de política.
function cleanupEditorCache(): void {
  if (editorExpiryTimer !== undefined) clearTimeout(editorExpiryTimer);
  editorExpiryTimer = undefined;
  let earliest = Infinity;
  for (const [key, entry] of cache) {
    if (entry.editorBytes === undefined) continue;
    if (entry.expiresAt <= Date.now()) cache.delete(key);
    else earliest = Math.min(earliest, entry.expiresAt);
  }
  if (earliest !== Infinity) {
    editorExpiryTimer = setTimeout(cleanupEditorCache, Math.max(0, earliest - Date.now()));
  }
}

function storeResource<T>({ key, data, ttlMs, tags = [], policy }: PublishCachedResourceOptions<T>, cacheKey: string): void {
  publicationEpoch += 1;
  cleanupEditorCache();
  let editorBytes: number | undefined;
  if (policy?.editor) {
    // Cuenta bytes UTF-8 serializados, sin clonar ni retener otra copia del DTO.
    try { editorBytes = new TextEncoder().encode(JSON.stringify(data)).byteLength; }
    catch { return; }
    cache.delete(cacheKey);
    if (editorBytes > 256 * 1024) { cleanupEditorCache(); return; }
    const entries = [...cache.entries()].filter(([, entry]) => entry.editorBytes !== undefined);
    let total = entries.reduce((sum, [, entry]) => sum + (entry.editorBytes ?? 0), 0);
    while (entries.length >= 10 || total + editorBytes > 256 * 1024) {
      const oldest = entries.shift();
      if (!oldest) break;
      total -= oldest[1].editorBytes ?? 0;
      cache.delete(oldest[0]);
    }
  }
  const expiresAt = Math.min(Date.now() + (policy?.editor ? Math.min(ttlMs, 30_000) : ttlMs), policy?.expiresAt ?? Infinity);
  if (!policy?.editor || expiresAt > Date.now()) {
    cache.set(cacheKey, { data, expiresAt, tags: new Set(tags), keyParts: key, editorBytes });
  }
  cleanupEditorCache();
}

export function publishCachedResource<T>(options: PublishCachedResourceOptions<T>): void {
  if (options.expectedStamp !== undefined && options.expectedStamp !== getQueryCachePublicationStamp(options.key)) return;
  const cacheKey = buildScopedKey(options.key);
  const pending = inFlight.get(cacheKey);
  if (pending) abortInFlight(cacheKey, pending);
  storeResource(options, cacheKey);
}

/** Token opaco de sesión/clave; no retiene datos ni entradas por cada lectura FULL. */
export function getQueryCachePublicationStamp(key: readonly unknown[]): string {
  return stableSerialize([buildScopedKey(key), publicationEpoch]);
}

let authNamespace: string = QUERY_CACHE_NAMESPACE_ANONYMOUS;
let sessionGeneration = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableNormalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableNormalize);
  if (!isRecord(value)) return String(value);

  return Object.keys(value)
    .sort((a, b) => a.localeCompare(b))
    .reduce<Record<string, unknown>>((normalized, key) => {
      const nextValue = value[key];
      if (nextValue !== undefined && nextValue !== "") normalized[key] = stableNormalize(nextValue);
      return normalized;
    }, {});
}

export function stableSerialize(value: unknown): string {
  return JSON.stringify(stableNormalize(value));
}

export function getQueryCacheAuthNamespace(): string {
  return `${authNamespace}:g${sessionGeneration}`;
}

export function setQueryCacheAuthNamespace(namespace: string): void {
  if (namespace === authNamespace) return;
  authNamespace = namespace;
  sessionGeneration += 1;
  clearQueryCache();
}

export function bumpQueryCacheSessionGeneration(): void {
  sessionGeneration += 1;
  clearQueryCache();
}

function buildScopedKey(key: readonly unknown[]): string {
  return stableSerialize(["auth", getQueryCacheAuthNamespace(), ...key]);
}

function getSafeDebugKey(key: readonly unknown[]): string {
  return stableSerialize(key);
}

function logQueryCacheDebug(event: string, key: readonly unknown[], details?: Record<string, unknown>): void {
  if (key.some((part) => typeof part === "string" && part.includes(":request-editor:"))) return;
  if (!QUERY_CACHE_DEBUG_ENABLED) return;
  console.debug("[query-cache]", event, { key: getSafeDebugKey(key), ...details });
}

export function logQueryCacheDiagnostic(event: string, key: readonly unknown[], details?: Record<string, unknown>): void {
  logQueryCacheDebug(event, key, details);
}

function isFresh(entry: QueryCacheEntry<unknown> | undefined, now = Date.now()): boolean {
  return Boolean(entry && entry.expiresAt > now);
}

function abortInFlight(cacheKey: string, entry: InFlightQuery<unknown>): void {
  if (inFlight.get(cacheKey) === entry) inFlight.delete(cacheKey);
  entry.controller.abort();
}

// La cancelación liquida al consumidor aunque el loader ignore AbortSignal.
export function awaitQueryWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException("Lectura cancelada", "AbortError"));
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal?.removeEventListener("abort", abort));
  });
}

function subscribeToInFlight<T>(cacheKey: string, entry: InFlightQuery<unknown>, signal?: AbortSignal): Promise<T> {
  const consumer = Symbol(cacheKey);
  let isSubscribed = true;
  entry.consumers.add(consumer);

  const unsubscribe = () => {
    if (!isSubscribed) return;
    isSubscribed = false;
    signal?.removeEventListener("abort", unsubscribe);
    entry.consumers.delete(consumer);
    if (entry.consumers.size > 0) return;

    queueMicrotask(() => {
      if (inFlight.get(cacheKey) !== entry || entry.consumers.size > 0) return;
      abortInFlight(cacheKey, entry);
    });
  };

  if (signal?.aborted) unsubscribe();
  else signal?.addEventListener("abort", unsubscribe, { once: true });

  void entry.promise.then(unsubscribe, unsubscribe);
  return awaitQueryWithSignal(entry.promise as Promise<T>, signal);
}

export async function cachedQuery<T>({ key, ttlMs, tags = [], force = false, signal, queryFn, policy }: CachedQueryOptions<T>): Promise<T> {
  cleanupEditorCache();
  if (signal?.aborted) throw new DOMException("Lectura cancelada", "AbortError");
  const cacheKey = buildScopedKey(key);
  const cached = cache.get(cacheKey);
  if (!force && isFresh(cached)) {
    logQueryCacheDebug("hit", key);
    return cached?.data as T;
  }

  const currentInFlight = inFlight.get(cacheKey);
  if (currentInFlight) {
    logQueryCacheDebug("dedupe", key);
    return subscribeToInFlight<T>(cacheKey, currentInFlight, signal);
  }

  if (force) {
    logQueryCacheDebug("force", key);
  }

  const startedAt = Date.now();
  logQueryCacheDebug("miss", key);

  const controller = new AbortController();
  const tagSet = new Set(tags);
  const namespace = getQueryCacheAuthNamespace();
  const promise = awaitQueryWithSignal(queryFn(controller.signal), controller.signal)
    .then((data) => {
      if (controller.signal.aborted || namespace !== getQueryCacheAuthNamespace() || inFlight.get(cacheKey) !== entry) {
        throw new DOMException("Lectura obsoleta", "AbortError");
      }
      storeResource({ key, data, ttlMs, tags, policy: typeof policy === "function" ? policy(data) : policy }, cacheKey);
      logQueryCacheDebug("success", key, { latencyMs: Date.now() - startedAt });
      return data;
    })
    .catch((error: unknown) => {
      logQueryCacheDebug("error", key, {
        latencyMs: Date.now() - startedAt,
        error: error instanceof Error ? error.name : "unknown",
      });
      throw error;
    })
    .finally(() => {
      if (inFlight.get(cacheKey)?.promise === promise) inFlight.delete(cacheKey);
    });

  const entry: InFlightQuery<unknown> = {
    promise,
    controller,
    consumers: new Set(),
    tags: tagSet,
    keyParts: key,
  };
  inFlight.set(cacheKey, entry);
  return subscribeToInFlight<T>(cacheKey, entry, signal);
}

export function readCachedQuery<T>(key: readonly unknown[]): T | null {
  cleanupEditorCache();
  const entry = cache.get(buildScopedKey(key));
  return isFresh(entry) ? (entry?.data as T) : null;
}

export function invalidateQueryPrefix(prefix: readonly unknown[]): void {
  publicationEpoch += 1;
  for (const [key, entry] of cache.entries()) {
    if (prefix.every((part, index) => stableSerialize(entry.keyParts[index]) === stableSerialize(part))) {
      logQueryCacheDebug("invalidate-prefix", entry.keyParts, { prefix: getSafeDebugKey(prefix) });
      cache.delete(key);
    }
  }
  for (const [key, entry] of inFlight.entries()) {
    if (prefix.every((part, index) => stableSerialize(entry.keyParts[index]) === stableSerialize(part))) {
      abortInFlight(key, entry);
    }
  }
  cleanupEditorCache();
}

export function invalidateQueryTag(tag: string): void {
  publicationEpoch += 1;
  for (const [key, entry] of cache.entries()) {
    if (entry.tags.has(tag)) {
      logQueryCacheDebug("invalidate-tag", entry.keyParts, { tag });
      cache.delete(key);
    }
  }
  for (const [key, entry] of inFlight.entries()) {
    if (entry.tags.has(tag)) {
      abortInFlight(key, entry);
    }
  }
  cleanupEditorCache();
}

export function clearQueryCache(): void {
  publicationEpoch += 1;
  if (editorExpiryTimer !== undefined) clearTimeout(editorExpiryTimer);
  editorExpiryTimer = undefined;
  cache.clear();
  const activeEntries = [...inFlight.values()];
  inFlight.clear();
  for (const entry of activeEntries) entry.controller.abort();
}

export type { QueryCacheTtlKey };
