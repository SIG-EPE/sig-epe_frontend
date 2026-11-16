import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useRequestDocuments, useRequestReceiptReviews } from "@/hooks/use-requests";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

vi.mock("@/lib/api-client", () => ({ api: { get: vi.fn() } }));

function deferred() {
  let resolve!: (value: unknown[]) => void;
  const promise = new Promise<unknown[]>((yes) => { resolve = yes; });
  return { promise, resolve };
}

const user = { id: "collections-user", role: { code: "GIOF_GESTOR" } } as AuthUser;
const expiry = "2026-10-20T12:00:00Z";
const hooks = [useRequestDocuments, useRequestReceiptReviews];

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  useAuthStore.getState().setAuth(user, "token-a", { sessionExpiresAt: expiry });
});

it.each(hooks)("%s: no repite la lectura pendiente ni completada al renovar token", async (useCollection) => {
  const pending = deferred();
  vi.mocked(api.get).mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useCollection("request-1"));
  // Cada refresh desliza el vencimiento de sesión: sigue siendo la misma sesión.
  act(() => useAuthStore.getState().setAuth({ ...user }, "token-b", { sessionExpiresAt: "2026-10-27T12:00:00Z" }));
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(vi.mocked(api.get).mock.calls[0][1]?.signal?.aborted).toBe(false);
  await act(async () => pending.resolve([]));
  await waitFor(() => expect(result.current.isInitialLoading).toBe(false));
  act(() => useAuthStore.getState().setAuth({ ...user }, "token-c", { sessionExpiresAt: "2026-10-27T12:15:00Z" }));
  expect(api.get).toHaveBeenCalledTimes(1);
});

for (const useCollection of hooks) {
  it.each(["user", "role", "relogin", "logout", "id", "disable", "unmount"])(`${useCollection.name}: cancela y descarta resultados tras %s`, async (mode) => {
    const old = deferred();
    const fresh = deferred();
    vi.mocked(api.get).mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const { result, rerender, unmount } = renderHook(({ id, enabled }) => useCollection(id, { enabled }), {
      initialProps: { id: "old", enabled: true },
    });
    const captured = result.current.refetch;
    const signal = vi.mocked(api.get).mock.calls[0][1]?.signal;
    act(() => {
      if (mode === "user") useAuthStore.getState().setAuth({ ...user, id: "other" }, "token-a", { sessionExpiresAt: expiry });
      if (mode === "role") useAuthStore.getState().setAuth({ ...user, role: { code: "ADMIN_SISTEMA", name: "Admin" } }, "token-a", { sessionExpiresAt: expiry });
      if (mode === "relogin") {
        useAuthStore.getState().clearAuth();
        useAuthStore.getState().setAuth(user, "token-a", { sessionExpiresAt: "2026-10-21T12:00:00Z" });
      }
      if (mode === "logout") useAuthStore.getState().clearAuth();
    });
    if (mode === "id") rerender({ id: "new", enabled: true });
    if (mode === "disable") rerender({ id: "old", enabled: false });
    if (mode === "unmount") unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => old.resolve([{ id: "late-private" }]));
    expect(result.current.data).toEqual([]);
    if (["user", "role", "relogin", "logout"].includes(mode)) {
      const count = vi.mocked(api.get).mock.calls.length;
      await act(async () => captured());
      expect(api.get).toHaveBeenCalledTimes(count);
    }
    await act(async () => fresh.resolve([]));
  });
}
