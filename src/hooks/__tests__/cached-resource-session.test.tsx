import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useCachedResource, CACHED_RESOURCE_CACHE_MODE } from "@/hooks/use-cached-resource";
import { useGiofOwnershipCommands, useGiofSelfClaim } from "@/hooks/use-giof-work";
import { useRequests, useRequestReview } from "@/hooks/use-requests";
import { api } from "@/lib/api-client";
import { clearQueryCache, getQueryCacheAuthNamespace, readCachedQuery } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import { GIOF_WORK_POOL } from "@/types/giof-work";

vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn() } };
});

const user = { id: "causal-user", role: { code: "GIOF_GESTOR" } } as AuthUser;
const expiry = "2026-10-17T12:00:00.000Z";
// Cada refresh firma un refresh token nuevo de 7 días: el vencimiento de sesión se desliza.
const slidExpiry = "2026-10-24T12:00:00.000Z";
beforeEach(() => {
  vi.resetAllMocks();
  clearQueryCache();
  useAuthStore.getState().clearAuth();
  useAuthStore.getState().setAuth(user, "same-token", { sessionExpiresAt: expiry });
});

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["role", "relogin", "user", "logout"])("real auth store %s fences no-store pending promises even with identical token", async (mode) => {
  let finish!: (value: string) => void;
  vi.mocked(api.get).mockResolvedValueOnce("confirmed").mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; })).mockResolvedValue("new identity");
  const hook = renderHook(() => useCachedResource({
    key: ["private-causal"], ttlMs: 60_000, cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE,
    queryFn: (signal) => api.get<string>("/unit-only", { signal }),
  }));
  await waitFor(() => expect(hook.result.current.data).toBe("confirmed"));
  let old!: Promise<unknown>;
  await act(async () => { old = hook.result.current.refetch().catch((error: unknown) => error); });
  await act(async () => {
    if (mode === "role") useAuthStore.getState().setAuth({ ...user, role: { code: "ADMIN_SISTEMA", name: "Admin" } }, "same-token", { sessionExpiresAt: expiry });
    if (mode === "relogin") {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(user, "same-token", { sessionExpiresAt: "2026-10-18T12:00:00.000Z" });
    }
    if (mode === "user") useAuthStore.getState().setAuth({ ...user, id: "other-user" }, "same-token", { sessionExpiresAt: expiry });
    if (mode === "logout") useAuthStore.getState().clearAuth();
    await expect(old).resolves.toMatchObject({ name: "AbortError" });
  });
  await act(async () => { finish("old private data"); });
  expect(hook.result.current.data).toBe(mode === "logout" ? null : "new identity");
  expect(readCachedQuery(["private-causal"])).toBeNull();
});

it("real auth store mantiene namespace, lectura y refetch pendiente al renovar token", async () => {
  let finish!: (value: string) => void;
  const read = vi.fn((_token: string | null, _signal: AbortSignal) => Promise.resolve("initial"))
    .mockImplementationOnce(() => Promise.resolve("initial"))
    .mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
  const hook = renderHook(() => {
    const token = useAuthStore((state) => state.accessToken);
    return useCachedResource({ key: ["rotation-pending"], ttlMs: 60_000, cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE, queryFn: (signal) => read(token, signal) });
  });
  await waitFor(() => expect(hook.result.current.data).toBe("initial"));
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.refetch(); });
  const signal = read.mock.calls[1][1];
  const namespace = getQueryCacheAuthNamespace();
  act(() => { useAuthStore.getState().setAuth({ ...user }, "renewed", { sessionExpiresAt: slidExpiry }); });
  expect(getQueryCacheAuthNamespace()).toBe(namespace);
  expect(read).toHaveBeenCalledTimes(2);
  expect(signal.aborted).toBe(false);
  await act(async () => { finish("confirmed"); await pending; });
  expect(hook.result.current.data).toBe("confirmed");
  await act(async () => { await hook.result.current.refetch(); });
  expect(read.mock.calls[2][0]).toBe("renewed");
});

it("logout y reingreso del mismo actor cercan caché y promesas de la generación anterior", async () => {
  let finish!: (value: string) => void;
  const read = vi.fn().mockResolvedValueOnce("initial")
    .mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }))
    .mockResolvedValue("new session");
  const hook = renderHook(() => useCachedResource({ key: ["reentry"], ttlMs: 60_000, queryFn: read }));
  await waitFor(() => expect(hook.result.current.data).toBe("initial"));
  let outcome!: Promise<unknown>;
  act(() => { outcome = hook.result.current.refetch({ force: true }).catch((error: unknown) => error); });
  const namespace = getQueryCacheAuthNamespace();
  await act(async () => {
    useAuthStore.getState().clearAuth();
    await expect(outcome).resolves.toMatchObject({ name: "AbortError" });
  });
  expect(hook.result.current.data).toBeNull();
  expect(readCachedQuery(["reentry"])).toBeNull();
  act(() => { useAuthStore.getState().setAuth(user, "same-token", { sessionExpiresAt: expiry }); });
  await waitFor(() => expect(hook.result.current.data).toBe("new session"));
  expect(getQueryCacheAuthNamespace()).not.toBe(namespace);
  await act(async () => { finish("old private data"); });
  expect(readCachedQuery(["reentry"])).toBe("new session");
  expect(hook.result.current.isLoading).toBe(false);
});

it.each(["mine", "review"] as const)("bandeja real %s conserva recursos 20/100 y totales al renovar token sin duplicarlos", async (scope) => {
  let finish!: (value: unknown) => void;
  const slow = new Promise<unknown>((resolve) => { finish = resolve; });
  vi.mocked(api.get).mockReturnValue(slow);
  const useList = scope === "mine" ? useRequests : useRequestReview;
  const options = { cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE, keepPreviousData: false };
  const hook = renderHook(() => ({
    page: useList({ scope, page: 1, limit: 20 }, options),
    summary: useList({ scope, page: 1, limit: 100 }, options),
  }));
  const paths = vi.mocked(api.get).mock.calls.map(([path]) => path);
  expect(paths).toHaveLength(2);
  expect(new Set(paths).size).toBe(2);
  // Review omite su límite predeterminado 20 en la URL canónica; 100 sigue siendo otro recurso.
  expect(paths.map((path) => new URL(path, "https://unit.invalid").searchParams.get("limit"))).toEqual(scope === "review" ? [null, "100"] : ["20", "100"]);
  act(() => { useAuthStore.getState().setAuth({ ...user }, "renewed", { sessionExpiresAt: slidExpiry }); });
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.get).mock.calls.every(([, options]) => options?.signal?.aborted === false)).toBe(true);
  await act(async () => { finish({ requests: [], total: 177, page: 1, limit: 20 }); await slow; });
  expect(hook.result.current.page.total).toBe(177);
  expect(hook.result.current.summary.total).toBe(177);
  expect(hook.result.current.page.isLoading).toBe(false);
  await act(async () => { await hook.result.current.page.refetch({ force: true }); });
  expect(api.get).toHaveBeenCalledTimes(3);
  expect(vi.mocked(api.get).mock.calls[2][0]).toBe(paths[0]);
});

it.each([200, 401])("dos recursos 401 comparten refresh y reintentan exactamente una vez (retry %s)", async (retryStatus) => {
  const { api: realApi } = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  let finishRefresh!: (response: Response) => void;
  const refresh = new Promise<Response>((resolve) => { finishRefresh = resolve; });
  const calls: Array<{ path: string; token: string | null; signal: AbortSignal | null | undefined }> = [];
  const fakeFetch = vi.fn((input: string | URL | Request, options?: RequestInit) => {
    const path = String(input).split("/").pop()!;
    if (path === "refresh") return refresh;
    const token = new Headers(options?.headers).get("Authorization");
    calls.push({ path, token, signal: options?.signal });
    const status = token === "Bearer renewed" ? retryStatus : 401;
    return Promise.resolve(new Response(JSON.stringify(status === 200 ? { data: path } : { message: "Unauthorized" }), { status }));
  });
  vi.stubGlobal("fetch", fakeFetch);
  const namespace = getQueryCacheAuthNamespace();
  const hook = renderHook(() => ({
    first: useCachedResource({ key: ["unit-first"], ttlMs: 60_000, cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE, queryFn: (signal) => realApi.get<string>("/unit-first", { signal }) }),
    second: useCachedResource({ key: ["unit-second"], ttlMs: 60_000, cacheMode: CACHED_RESOURCE_CACHE_MODE.NO_STORE, queryFn: (signal) => realApi.get<string>("/unit-second", { signal }) }),
  }));
  await waitFor(() => expect(fakeFetch).toHaveBeenCalledTimes(3));
  await act(async () => {
    finishRefresh(new Response(JSON.stringify({ data: { accessToken: "renewed", sessionExpiresAt: slidExpiry } }), { status: 200 }));
    await refresh;
  });
  await waitFor(() => expect(hook.result.current.first.isLoading).toBe(false));
  await waitFor(() => expect(hook.result.current.second.isLoading).toBe(false));
  expect(getQueryCacheAuthNamespace()).toBe(namespace);
  expect(fakeFetch).toHaveBeenCalledTimes(5);
  for (const path of ["unit-first", "unit-second"]) {
    const resourceCalls = calls.filter((call) => call.path === path);
    expect(resourceCalls.map((call) => call.token)).toEqual(["Bearer same-token", "Bearer renewed"]);
    expect(resourceCalls.every((call) => call.signal?.aborted === false)).toBe(true);
  }
  if (retryStatus === 200) {
    expect(hook.result.current.first.data).toBe("unit-first");
    expect(hook.result.current.second.data).toBe("unit-second");
  } else {
    expect(hook.result.current.first.error).toMatchObject({ status: 401 });
    expect(hook.result.current.second.error).toMatchObject({ status: 401 });
  }
});

it.each(["take", "claim"])("%s preserves committed command when actual cached refetch rejects; no write retry", async (mode) => {
  const committed = { requestId: "request", pool: GIOF_WORK_POOL.REQUEST, assignmentVersion: "2", changed: true };
  vi.mocked(api.get).mockResolvedValueOnce("initial").mockRejectedValue(new Error("read unavailable"));
  vi.mocked(api.post).mockResolvedValue(committed);
  const hook = renderHook(() => {
    const resource = useCachedResource({ key: ["requests", "causal-queue"], tags: ["requests"], ttlMs: 60_000, queryFn: (signal) => api.get<string>("/unit-only", { signal }) });
    return {
      resource,
      owner: useGiofOwnershipCommands({ pool: GIOF_WORK_POOL.REQUEST, refetchPoolQueue: resource.refetch }),
      claim: useGiofSelfClaim({ pool: GIOF_WORK_POOL.REQUEST, refetchPoolQueue: resource.refetch, refetchClaimable: resource.refetch }),
    };
  });
  await waitFor(() => expect(hook.result.current.resource.data).toBe("initial"));
  await act(async () => {
    const result = mode === "take"
      ? await hook.result.current.owner.take({ requestId: "request", pool: GIOF_WORK_POOL.REQUEST, expectedVersion: 1 })
      : await hook.result.current.claim.claim({ requestId: "request", expectedVersion: 1 });
    expect(result).toEqual(committed);
  });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(hook.result.current.resource.error?.message).toBe("read unavailable");
  expect((mode === "take" ? hook.result.current.owner : hook.result.current.claim).error?.message).toContain("asignación terminó");
});
