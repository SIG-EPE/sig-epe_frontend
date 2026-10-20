import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cachedQuery, clearQueryCache, publishCachedResource, readCachedQuery, setQueryCacheAuthNamespace } from "@/lib/query-cache";

const policy = { editor: true } as const;
const key = (id: number) => ["request-editor", id];
beforeEach(() => { clearQueryCache(); vi.useFakeTimers(); });
afterEach(() => { clearQueryCache(); vi.useRealTimers(); });
const put = (id: number, data: unknown = { id }) => publishCachedResource({ key: key(id), data, ttlMs: 30_000, policy });

it("limita a diez entradas, conserva referencias y usa un temporizador compartido de 30 segundos", () => {
  const dto = { id: 1 };
  put(1, dto);
  expect(readCachedQuery(key(1))).toBe(dto);
  for (let i = 2; i <= 11; i++) put(i);
  expect(readCachedQuery(key(1))).toBeNull();
  expect(readCachedQuery(key(2))).not.toBeNull();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(30_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(readCachedQuery(key(11))).toBeNull();
});

it("limita el agregado a 256 KiB y no retiene respuestas demasiado grandes", async () => {
  put(1, "x".repeat(140_000));
  put(2, "x".repeat(140_000));
  expect(readCachedQuery(key(1))).toBeNull();
  expect(readCachedQuery(key(2))).not.toBeNull();
  const huge = "x".repeat(262_145);
  expect(await cachedQuery({ key: key(3), ttlMs: 30_000, policy, queryFn: async () => huge })).toBe(huge);
  expect(readCachedQuery(key(3))).toBeNull();
});

it("publicar cerca una lectura pendiente aunque ignore abort", async () => {
  let resolve!: (value: string) => void;
  const pending = cachedQuery({ key: key(1), ttlMs: 30_000, policy, queryFn: () => new Promise<string>((done) => { resolve = done; }) });
  const outcome = pending.catch((error: unknown) => error);
  put(1, "nuevo");
  resolve("viejo");
  expect(await outcome).toMatchObject({ name: "AbortError" });
  expect(readCachedQuery(key(1))).toBe("nuevo");
});

it("limpia temporizador y entradas al cambiar identidad o cerrar sesión", () => {
  put(1);
  setQueryCacheAuthNamespace("otra-identidad:rol");
  expect(readCachedQuery(key(1))).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  put(2);
  clearQueryCache();
  expect(vi.getTimerCount()).toBe(0);
});

it("recorta TTL a expiración absoluta y programa solamente el vencimiento más próximo", () => {
  publishCachedResource({ key: key(1), data: "lease", ttlMs: 30_000, policy: { editor: true, expiresAt: Date.now() + 1000 } });
  put(2);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1000);
  expect(readCachedQuery(key(1))).toBeNull();
  expect(readCachedQuery(key(2))).not.toBeNull();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(29_000);
  expect(vi.getTimerCount()).toBe(0);
});
