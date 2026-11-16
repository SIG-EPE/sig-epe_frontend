import { StrictMode, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRequestDetail } from "@/hooks/use-request-detail";
import { makeDetail, makeDetailPayment } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import { useDriveProjectionPolling } from '@/hooks/use-drive-projection-polling';
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { RequestDetail, RexanActivation } from "@/types/requests";
import type { AuthUser } from '@/types/auth';

vi.mock("@/lib/api-client", () => ({ api: { get: vi.fn() } }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function detail(concept: string, status?: RexanActivation["status"]): RequestDetail {
  return makeDetail({ id: ["old", "current"].includes(concept) ? concept : "request-1", concept,
    rexan_activation: status ? { status, attempt_count: 0 } : null });
}

function strictWrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  useAuthStore.setState({ accessToken: "token-a", isLoading: false });
});

describe("useRequestDetail GET lifecycle", () => {
  it.each(['role', 'relogin', 'logout'])('isolates late direct detail results on %s with same token', async (mode) => {
    const user = { id: 'direct-user', role: { code: 'GIOF_GESTOR' } } as AuthUser;
    const expiry = '2026-10-18T12:00:00Z';
    useAuthStore.getState().setAuth(user, 'same-token', { sessionExpiresAt: expiry });
    const old = deferred<RequestDetail>();
    vi.mocked(api.get).mockReturnValueOnce(old.promise).mockResolvedValue(detail('new-identity'));
    const { result } = renderHook(() => useRequestDetail('request-1'));
    const captured = result.current.refetch;
    act(() => {
      if (mode === 'role') useAuthStore.getState().setAuth({ ...user, role: { code: 'ADMIN_SISTEMA', name: 'Admin' } }, 'same-token', { sessionExpiresAt: expiry });
      if (mode === 'relogin') {
        useAuthStore.getState().clearAuth();
        useAuthStore.getState().setAuth(user, 'same-token', { sessionExpiresAt: '2026-10-19T12:00:00Z' });
      }
      if (mode === 'logout') useAuthStore.getState().clearAuth();
    });
    await act(async () => old.resolve(detail('old-private')));
    expect(result.current.request?.concept ?? null).toBe(mode === 'logout' ? null : 'new-identity');
    const count = vi.mocked(api.get).mock.calls.length;
    await act(async () => captured());
    expect(api.get).toHaveBeenCalledTimes(mode === 'logout' ? count : count + 1);
  });
  it("aborta inmediatamente el primer GET en el remount de StrictMode", async () => {
    const first = deferred<RequestDetail>();
    vi.mocked(api.get)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(detail("new"));
    const firstMount = renderHook(() => useRequestDetail("request-1"), {
      wrapper: strictWrapper,
    });
    firstMount.unmount();
    const { result, unmount } = renderHook(() => useRequestDetail("request-1"), {
      wrapper: strictWrapper,
    });
    expect(api.get).toHaveBeenCalledTimes(2);
    const oldSignal = vi.mocked(api.get).mock.calls[0]?.[1]?.signal;
    const currentSignal = vi.mocked(api.get).mock.calls[1]?.[1]?.signal;
    expect(oldSignal?.aborted).toBe(true);
    expect(currentSignal?.aborted).toBe(false);
    await waitFor(() => expect(result.current.request?.concept).toBe("new"));
    await act(async () =>
      first.reject(new DOMException("aborted", "AbortError")),
    );
    expect(result.current.error).toBeNull();
    unmount();
    expect(currentSignal?.aborted).toBe(false);
  });

  it("aborta por ID y descarta respuesta/error tardíos sin apagar la carga actual", async () => {
    const old = deferred<RequestDetail>();
    const current = deferred<RequestDetail>();
    vi.mocked(api.get)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const { result, rerender } = renderHook(({ id }) => useRequestDetail(id), {
      initialProps: { id: "old" },
    });
    rerender({ id: "current" });
    expect(vi.mocked(api.get).mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.mocked(api.get).mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    await act(async () => old.reject(new Error("obsolete failure")));
    expect(result.current.isInitialLoading).toBe(true);
    expect(result.current.error).toBeNull();
    await act(async () => current.resolve(detail("current")));
    expect(result.current.request?.id).toBe("current");
    expect(result.current.isInitialLoading).toBe(false);
  });

  it("conserva el GET lento al rotar token en la misma sesión y cancela al perder autenticación", async () => {
    const old = deferred<RequestDetail>();
    vi.mocked(api.get)
      .mockReturnValueOnce(old.promise);
    const { result } = renderHook(() => useRequestDetail("request-1"));
    act(() => useAuthStore.setState({ accessToken: "token-b" }));
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.get).mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    expect(result.current.isInitialLoading).toBe(true);
    await act(async () => old.resolve(detail("fresh")));
    expect(result.current.request?.concept).toBe("fresh");
    const pending = deferred<RequestDetail>();
    vi.mocked(api.get).mockReturnValueOnce(pending.promise);
    act(() => { void result.current.refetch(); });
    act(() => useAuthStore.setState({ accessToken: null }));
    expect(vi.mocked(api.get).mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(detail("late-private")));
    expect(result.current.request).toBeNull();
    expect(result.current.isInitialLoading).toBe(false);
  });

  it("coalesce manual/poll reads and keeps confirmed detail during background failure", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(detail("initial"));
    const { result } = renderHook(() => useRequestDetail("request-1"));
    await waitFor(() => expect(result.current.request?.concept).toBe("initial"));
    const active = deferred<RequestDetail>();
    vi.mocked(api.get)
      .mockReturnValueOnce(active.promise);
    act(() => {
      void result.current.refetch({ background: true });
    });
    act(() => {
      void result.current.refetch({ background: true });
    });
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.get).mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    expect(result.current.request?.concept).toBe("initial");
    expect(result.current.isRefreshing).toBe(true);
    await act(async () => active.reject(new Error("network failed")));
    expect(result.current.request?.concept).toBe("initial");
    expect(result.current.error?.message).toBe("network failed");
    expect(result.current.isRefreshing).toBe(false);
  });

  it('force after mutation fences an older poll and reads fresh authority', async () => {
    const old = deferred<RequestDetail>();
    const fresh = deferred<RequestDetail>();
    vi.mocked(api.get).mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const { result } = renderHook(() => useRequestDetail('request-1'));
    act(() => { void result.current.refetch({ force: true, background: true }); });
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.get).mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => old.resolve(detail('stale')));
    expect(result.current.request).toBeNull();
    await act(async () => fresh.resolve(detail('fresh')));
    expect(result.current.request?.concept).toBe('fresh');
  });

  it("mantiene el polling REXAN acotado y aborta una consulta al desmontar", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(detail("request-1", "PENDING"));
    const polling = deferred<RequestDetail>();
    const { result, unmount } = renderHook(() => useRequestDetail("request-1"));
    await waitFor(() => expect(result.current.request?.id).toBe("request-1"));
    vi.mocked(api.get).mockReturnValueOnce(polling.promise);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1600));
    });
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(result.current.isRefreshing).toBe(true);
    const signal = vi.mocked(api.get).mock.calls[1]?.[1]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () =>
      polling.reject(new DOMException("aborted", "AbortError")),
    );
  });

  it('coalesces actual manual and Drive polling GETs and stops on terminal projection', async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    const pending = deferred<RequestDetail>();
    vi.mocked(api.get).mockReturnValueOnce(pending.promise);
    const { result, unmount } = renderHook(() => {
      const resource = useRequestDetail('request-1');
      useDriveProjectionPolling({
        hasPendingProjection: !resource.request || resource.request.payment?.drive_projection_status === 'PENDING',
        refetch: resource.refetch,
      });
      return resource;
    });
    try {
      act(() => { void result.current.refetch(); });
      await act(async () => vi.advanceTimersByTimeAsync(45_000));
      expect(api.get).toHaveBeenCalledTimes(1);
      await act(async () => pending.resolve({ ...detail('request-1'), payment: makeDetailPayment({ drive_projection_status: 'SUCCEEDED' }) }));
      await act(async () => vi.advanceTimersByTimeAsync(180_000));
      expect(api.get).toHaveBeenCalledTimes(1);
    } finally { unmount(); vi.useRealTimers(); }
  });
});
