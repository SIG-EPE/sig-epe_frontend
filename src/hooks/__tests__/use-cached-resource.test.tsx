import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CACHED_RESOURCE_CACHE_MODE, useCachedResource } from "@/hooks/use-cached-resource";
import { clearQueryCache, QUERY_CACHE_TTL_MS, setQueryCacheAuthNamespace } from "@/lib/query-cache";

const authState = vi.hoisted(() => ({
  value: { isLoading: false, accessToken: "token" as string | null },
}));

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (selector: (state: { isLoading: boolean; accessToken: string | null }) => unknown) => selector(authState.value),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

describe("useCachedResource", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearQueryCache();
    setQueryCacheAuthNamespace("cached-resource-test:ADMIN");
    authState.value = { isLoading: false, accessToken: "token" };
  });

  it("muestra loading en el primer render antes de que el efecto dispare la consulta", () => {
    const pending = deferred<{ value: string }>();
    const queryFn = vi.fn(() => pending.promise);

    const { result } = renderHook(() => useCachedResource<{ value: string }>({
      key: ["requests", "list", { scope: "review" }],
      ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
      keepPreviousData: false,
      queryFn,
    }));

    expect(result.current.data).toBeNull();
    expect(result.current.isInitialLoading).toBe(true);
    expect(result.current.isLoading).toBe(true);
  });

  it("mantiene loading inicial mientras la autenticación aún no habilita la consulta", async () => {
    authState.value = { isLoading: true, accessToken: null };
    const queryFn = vi.fn().mockResolvedValue({ value: "mis solicitudes" });

    const { result, rerender } = renderHook(() => useCachedResource<{ value: string }>({
      key: ["requests", "list", { scope: "mine", page: 1, limit: 20 }],
      ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
      keepPreviousData: false,
      queryFn,
    }));

    expect(result.current.data).toBeNull();
    expect(result.current.isInitialLoading).toBe(true);
    expect(result.current.isLoading).toBe(true);
    expect(queryFn).not.toHaveBeenCalled();

    authState.value = { isLoading: false, accessToken: "token" };
    rerender();

    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.data?.value).toBe("mis solicitudes"));
    expect(result.current.isLoading).toBe(false);
  });

  it("no aborta la solicitud deduplicada al desmontar uno de dos consumidores", async () => {
    const pending = deferred<{ value: string }>();
    let sharedSignal: AbortSignal | undefined;
    const queryFn = vi.fn((signal: AbortSignal) => {
      sharedSignal = signal;
      return new Promise<{ value: string }>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        pending.promise.then(resolve, reject);
      });
    });

    const first = renderHook(() => useCachedResource<{ value: string }>({ key: ["requests", "list"], ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST, queryFn }));
    const second = renderHook(() => useCachedResource<{ value: string }>({ key: ["requests", "list"], ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST, queryFn }));

    expect(queryFn).toHaveBeenCalledTimes(1);
    first.unmount();
    await act(async () => Promise.resolve());
    expect(sharedSignal?.aborted).toBe(false);

    await act(async () => {
      pending.resolve({ value: "ok" });
      await pending.promise;
    });

    await waitFor(() => expect(second.result.current.data?.value).toBe("ok"));
  });

  it("resuelve con abort real durante el replay de StrictMode", async () => {
    const pending = deferred<{ value: string }>();
    const queryFn = vi.fn((signal: AbortSignal) => new Promise<{ value: string }>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      pending.promise.then(resolve, reject);
    }));
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;

    const { result } = renderHook(() => useCachedResource<{ value: string }>({
      key: ["requests", "strict-mode"],
      ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
      queryFn,
    }), { wrapper });

    await act(async () => {
      pending.resolve({ value: "vigente" });
      await pending.promise;
    });

    await waitFor(() => expect(result.current.data?.value).toBe("vigente"));
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("conserva o relanza A al cambiar A a B y volver a A rápidamente", async () => {
    const requestA = deferred<{ value: string }>();
    const requestB = deferred<{ value: string }>();
    const signals = new Map<string, AbortSignal>();
    const queryFn = vi.fn((signal: AbortSignal, key: string) => {
      signals.set(key, signal);
      const pending = key === "A" ? requestA : requestB;
      return new Promise<{ value: string }>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        pending.promise.then(resolve, reject);
      });
    });
    const { result, rerender } = renderHook(
      ({ keyPart }: { keyPart: string }) => useCachedResource<{ value: string }>({
        key: ["requests", keyPart],
        ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
        keepPreviousData: false,
        queryFn: (signal) => queryFn(signal, keyPart),
      }),
      { initialProps: { keyPart: "A" } },
    );

    rerender({ keyPart: "B" });
    expect(queryFn.mock.calls.some(([, key]) => key === "B")).toBe(true);
    rerender({ keyPart: "A" });

    await act(async () => {
      requestA.resolve({ value: "A vigente" });
      await requestA.promise;
    });

    await waitFor(() => expect(result.current.data?.value).toBe("A vigente"));
    expect(signals.get("A")?.aborted).toBe(false);
    expect(queryFn.mock.calls.filter(([, key]) => key === "A")).toHaveLength(1);
  });

  it("marca como previos los datos de otra clave mientras llega la nueva", async () => {
    const requestB = deferred<{ value: string }>();
    const { result, rerender } = renderHook(
      ({ keyPart }: { keyPart: string }) => useCachedResource<{ value: string }>({
        key: ["requests", "previous", keyPart],
        ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
        queryFn: () => (keyPart === "A" ? Promise.resolve({ value: "A" }) : requestB.promise),
      }),
      { initialProps: { keyPart: "A" } },
    );
    await waitFor(() => expect(result.current.data?.value).toBe("A"));
    expect(result.current.isPreviousData).toBe(false);

    rerender({ keyPart: "B" });
    expect(result.current.data?.value).toBe("A");
    expect(result.current.isPreviousData).toBe(true);

    await act(async () => {
      requestB.resolve({ value: "B" });
      await requestB.promise;
    });
    await waitFor(() => expect(result.current.data?.value).toBe("B"));
    expect(result.current.isPreviousData).toBe(false);
  });

  it("mantiene datos previos y coalesce refetch concurrente hasta la lectura real", async () => {
    const queryFn = vi.fn().mockResolvedValueOnce({ value: "inicial" });
    const { result } = renderHook(() => useCachedResource<{ value: string }>({ key: ["users", "list"], ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST, queryFn }));

    await waitFor(() => expect(result.current.data?.value).toBe("inicial"));

    const slow = deferred<{ value: string }>();
    queryFn.mockReturnValueOnce(slow.promise);
    let first!: Promise<void>;
    let second!: Promise<void>;
    const settled = vi.fn();

    act(() => {
      first = result.current.refetch({ force: true });
      void first.then(settled);
    });
    await waitFor(() => expect(result.current.isRefreshing).toBe(true));
    expect(result.current.data?.value).toBe("inicial");

    act(() => {
      second = result.current.refetch({ force: true });
    });

    expect(settled).not.toHaveBeenCalled();
    expect(queryFn).toHaveBeenCalledTimes(2);
    await act(async () => {
      slow.resolve({ value: "vigente" });
      await Promise.all([first, second]);
    });

    await waitFor(() => expect(result.current.data?.value).toBe("vigente"));
    expect(result.current.isRefreshing).toBe(false);
  });

  it("rechaza refetch fallido y conserva datos y error del recurso", async () => {
    const failure = new Error("readback failed");
    const queryFn = vi.fn().mockResolvedValueOnce("confirmed").mockRejectedValueOnce(failure);
    const { result } = renderHook(() => useCachedResource({ key: ["failure"], ttlMs: 60_000, queryFn }));
    await waitFor(() => expect(result.current.data).toBe("confirmed"));
    await act(async () => {
      await expect(result.current.refetch({ force: true })).rejects.toBe(failure);
    });
    expect(result.current.data).toBe("confirmed");
    expect(result.current.error).toBe(failure);
    expect(result.current.isRefreshing).toBe(false);
  });

  it.each(["unmount", "logout", "role", "key"])("%s liquida el refetch y descarta un loader que ignora abort", async (mode) => {
    const old = deferred<string>();
    const queryFn = vi.fn().mockResolvedValueOnce("confirmed").mockReturnValueOnce(old.promise).mockResolvedValue("new");
    const hook = renderHook(({ id }) => useCachedResource({ key: [id], ttlMs: 60_000, queryFn }), { initialProps: { id: "old" } });
    await waitFor(() => expect(hook.result.current.data).toBe("confirmed"));
    let outcome!: Promise<unknown>;
    act(() => { outcome = hook.result.current.refetch({ force: true }).catch((error: unknown) => error); });
    act(() => {
      if (mode === "unmount") hook.unmount();
      if (mode === "logout") {
        setQueryCacheAuthNamespace("anonymous");
        authState.value.accessToken = null;
        hook.rerender({ id: "old" });
      }
      if (mode === "role") {
        setQueryCacheAuthNamespace("other:ROLE");
        hook.rerender({ id: "old" });
      }
      if (mode === "key") hook.rerender({ id: "new" });
    });
    await act(async () => { await expect(outcome).resolves.toMatchObject({ name: "AbortError" }); });
    await act(async () => { old.resolve("private stale"); await old.promise; });
    if (mode !== "unmount") expect(hook.result.current.data).not.toBe("private stale");
    if (mode === "logout") expect(hook.result.current.data).toBeNull();
  });

  it("force es por invocación: filtro y token posteriores usan caché normal", async () => {
    const queryFn = vi.fn().mockResolvedValue("value");
    const hook = renderHook(({ id }) => useCachedResource({ key: [id], ttlMs: 60_000, queryFn }), { initialProps: { id: "A" } });
    await waitFor(() => expect(hook.result.current.data).toBe("value"));
    await act(async () => { await hook.result.current.refetch({ force: true }); });
    hook.rerender({ id: "B" });
    await waitFor(() => expect(queryFn).toHaveBeenCalledTimes(3));
    hook.rerender({ id: "A" });
    authState.value.accessToken = "renewed";
    hook.rerender({ id: "A" });
    await act(async () => { await Promise.resolve(); });
    expect(queryFn).toHaveBeenCalledTimes(3);
  });

  it("no-store espera, rechaza y cancela sin depender del loader", async () => {
    const pending = deferred<string>();
    const failure = new Error("direct failed");
    const queryFn = vi.fn().mockResolvedValueOnce("initial").mockRejectedValueOnce(failure).mockReturnValue(pending.promise);
    const hook = renderHook(() => useCachedResource({ key: ["direct"], ttlMs: 60_000, cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE, queryFn }));
    await waitFor(() => expect(hook.result.current.data).toBe("initial"));
    await act(async () => { await expect(hook.result.current.refetch()).rejects.toBe(failure); });
    let outcome!: Promise<unknown>;
    await act(async () => { outcome = hook.result.current.refetch().catch((error: unknown) => error); });
    expect(hook.result.current.isRefreshing).toBe(true);
    hook.unmount();
    await expect(outcome).resolves.toMatchObject({ name: "AbortError" });
    pending.resolve("abandoned");
  });

  it.each([CACHED_RESOURCE_CACHE_MODE.NO_STORE, CACHED_RESOURCE_CACHE_MODE.CACHE_FIRST])("%s conserva la lectura al renovar token y usa la closure vigente en el próximo refetch", async (cacheMode) => {
    const slow = deferred<string>();
    const read = vi.fn((_token: string | null, _signal: AbortSignal) => slow.promise);
    const hook = renderHook(() => {
      const token = authState.value.accessToken;
      return useCachedResource({
        key: ["rotation"], ttlMs: 60_000, cacheMode,
        queryFn: (signal) => read(token, signal),
      });
    });
    const originalSignal = read.mock.calls[0][1];
    authState.value.accessToken = "renewed";
    hook.rerender();
    await act(async () => { await Promise.resolve(); });
    expect(read).toHaveBeenCalledTimes(1);
    expect(originalSignal.aborted).toBe(false);
    await act(async () => { slow.resolve("confirmed"); await slow.promise; });
    expect(hook.result.current.data).toBe("confirmed");
    await act(async () => { await hook.result.current.refetch({ force: true }); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0]).toBe("renewed");
    await act(async () => { await hook.result.current.refetch(); });
    expect(read).toHaveBeenCalledTimes(cacheMode === CACHED_RESOURCE_CACHE_MODE.NO_STORE ? 3 : 2);
  });

  it("una nueva closure no recarga; filtros y metadatos sí cancelan la lectura anterior", async () => {
    const slow = deferred<string>();
    const read = vi.fn((_id: string, _signal: AbortSignal) => slow.promise);
    const hook = renderHook(({ id, tag }) => useCachedResource({
      key: ["filters", { id }], tags: [tag], ttlMs: 60_000,
      cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
      queryFn: (signal) => read(id, signal),
    }), { initialProps: { id: "A", tag: "original" } });
    hook.rerender({ id: "A", tag: "original" });
    expect(read).toHaveBeenCalledTimes(1);
    const firstSignal = read.mock.calls[0][1];
    hook.rerender({ id: "B", tag: "original" });
    expect(firstSignal.aborted).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0]).toBe("B");
    const secondSignal = read.mock.calls[1][1];
    hook.rerender({ id: "B", tag: "updated" });
    expect(secondSignal.aborted).toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
    await act(async () => { slow.resolve("current"); await slow.promise; });
    expect(hook.result.current.data).toBe("current");
  });

  it("no-store mantiene el replay real de StrictMode sin diferir el fetch", async () => {
    const slow = deferred<string>();
    const read = vi.fn((_signal: AbortSignal) => slow.promise);
    const hook = renderHook(() => useCachedResource({
      key: ["strict-direct"], ttlMs: 60_000, cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE, queryFn: read,
    }), { reactStrictMode: true });
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0][0].aborted).toBe(true);
    expect(read.mock.calls[1][0].aborted).toBe(false);
    await act(async () => { slow.resolve("current"); await slow.promise; });
    expect(hook.result.current.data).toBe("current");
  });

  it("dos consumidores force coalescen una sola lectura y sus promesas esperan", async () => {
    const pending = deferred<string>();
    let signal!: AbortSignal;
    const queryFn = vi.fn().mockResolvedValueOnce("initial").mockImplementation((nextSignal: AbortSignal) => { signal = nextSignal; return pending.promise; });
    const first = renderHook(() => useCachedResource({ key: ["shared-force"], ttlMs: 60_000, queryFn }));
    await waitFor(() => expect(first.result.current.data).toBe("initial"));
    const second = renderHook(() => useCachedResource({ key: ["shared-force"], ttlMs: 60_000, queryFn }));
    await waitFor(() => expect(second.result.current.data).toBe("initial"));
    let abandoned!: Promise<unknown>;
    let current!: Promise<void>;
    act(() => {
      abandoned = first.result.current.refetch({ force: true }).catch((error: unknown) => error);
      current = second.result.current.refetch({ force: true });
    });
    first.unmount();
    await act(async () => { await expect(abandoned).resolves.toMatchObject({ name: "AbortError" }); });
    expect(signal.aborted).toBe(false);
    expect(queryFn).toHaveBeenCalledTimes(2);
    await act(async () => { pending.resolve("updated"); await current; });
    expect(second.result.current.data).toBe("updated");
  });

  it("limpia el error visible al reintentar una bandeja fallida", async () => {
    const queryFn = vi.fn()
      .mockRejectedValueOnce(new Error("No cargó la bandeja"))
      .mockResolvedValueOnce({ value: "recuperada" });
    const { result } = renderHook(() => useCachedResource<{ value: string }>({
      key: ["requests", "list", { scope: "review" }],
      ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
      queryFn,
    }));

    await waitFor(() => expect(result.current.error?.message).toBe("No cargó la bandeja"));

    act(() => {
      void result.current.refetch({ force: true });
    });

    expect(result.current.error).toBeNull();
    await waitFor(() => expect(result.current.data?.value).toBe("recuperada"));
    expect(result.current.error).toBeNull();
  });

  it("descarta datos previos cuando cambia la clave y keepPreviousData está desactivado", async () => {
    const reviewLoad = deferred<{ value: string }>();
    const queryFn = vi.fn()
      .mockResolvedValueOnce({ value: "mis solicitudes" })
      .mockReturnValueOnce(reviewLoad.promise);
    const { result, rerender } = renderHook(
      ({ scope }: { scope: string }) => useCachedResource<{ value: string }>({
        key: ["requests", "list", { scope }],
        ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
        keepPreviousData: false,
        queryFn,
      }),
      { initialProps: { scope: "mine" } },
    );

    await waitFor(() => expect(result.current.data?.value).toBe("mis solicitudes"));

    rerender({ scope: "review" });

    await waitFor(() => expect(result.current.isInitialLoading).toBe(true));
    expect(result.current.data).toBeNull();

    await act(async () => {
      reviewLoad.resolve({ value: "bandeja revisión" });
      await reviewLoad.promise;
    });

    await waitFor(() => expect(result.current.data?.value).toBe("bandeja revisión"));
  });

  it("no reutiliza respuestas cacheadas cuando cacheMode es no-store", async () => {
    const queryFn = vi.fn()
      .mockResolvedValueOnce({ value: "respuesta inicial" })
      .mockResolvedValueOnce({ value: "respuesta directa" });

    const first = renderHook(() => useCachedResource<{ value: string }>({
      key: ["requests", "list", { scope: "mine" }],
      ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
      queryFn,
    }));

    await waitFor(() => expect(first.result.current.data?.value).toBe("respuesta inicial"));
    first.unmount();

    const second = renderHook(() => useCachedResource<{ value: string }>({
      key: ["requests", "list", { scope: "mine" }],
      ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
      cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
      keepPreviousData: false,
      queryFn,
    }));

    expect(second.result.current.isLoading).toBe(true);
    await waitFor(() => expect(second.result.current.data?.value).toBe("respuesta directa"));
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it("ignora una respuesta vacía obsoleta cuando cambia de scope", async () => {
    const emptyReview = deferred<{ value: string }>();
    const mineResult = deferred<{ value: string }>();
    const queryFn = vi.fn()
      .mockReturnValueOnce(emptyReview.promise)
      .mockReturnValueOnce(mineResult.promise);

    const { result, rerender } = renderHook(
      ({ scope }: { scope: string }) => useCachedResource<{ value: string }>({
        key: ["requests", "list", { scope }],
        ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
        cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
        keepPreviousData: false,
        queryFn,
      }),
      { initialProps: { scope: "review" } },
    );

    rerender({ scope: "mine" });

    await act(async () => {
      emptyReview.resolve({ value: "vacío obsoleto" });
      await emptyReview.promise;
    });
    expect(result.current.data).toBeNull();
    expect(result.current.isLoading).toBe(true);

    await act(async () => {
      mineResult.resolve({ value: "mis solicitudes vigentes" });
      await mineResult.promise;
    });

    await waitFor(() => expect(result.current.data?.value).toBe("mis solicitudes vigentes"));
  });
});
