import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useRequestDocuments, useRequestReceiptReviews } from "@/hooks/use-requests";
import { useRequestDetail } from "@/hooks/use-request-detail";
import { makeDetail } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

const user: AuthUser = {
  id: "refresh-user", firstName: "Prueba", lastName: "Local", email: null,
  documentNumber: "", onboardingCompleted: true, authSource: "LOCAL",
  role: { code: "GIOF_GESTOR", name: "Gestor" },
};
const expiry = "2026-10-21T12:00:00Z";
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), {
  status, headers: { "Content-Type": "application/json" },
});

function refreshResult() {
  return json({ accessToken: "new-token", sessionExpiresAt: expiry,
    accessTokenExpiresAt: "2026-10-20T12:00:00Z", user });
}

afterEach(() => { vi.unstubAllGlobals(); });

it("tres GET 401 concurrentes comparten un refresh real y reintentan una sola vez sin reinicios de hooks", async () => {
  useAuthStore.getState().setAuth(user, "old-token", { sessionExpiresAt: expiry });
  let finishRefresh!: (response: Response) => void;
  const refresh = new Promise<Response>((resolve) => { finishRefresh = resolve; });
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (url, options) => {
    if (String(url).endsWith("/auth/refresh")) return refresh;
    if (new Headers(options?.headers).get("Authorization") === "Bearer old-token") return json(null, 401);
    return json(String(url).endsWith("/request-1?view=detail") ? makeDetail({ id: "request-1", concept: "DETAIL" }) : []);
  });
  vi.stubGlobal("fetch", fetchMock);
  const { result } = renderHook(() => ({
    detail: useRequestDetail("request-1"), documents: useRequestDocuments("request-1"),
    receipts: useRequestReceiptReviews("request-1"),
  }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  await act(async () => finishRefresh(refreshResult()));
  await waitFor(() => expect(result.current.detail.request?.concept).toBe("DETAIL"));
  expect(result.current.documents.isInitialLoading).toBe(false);
  expect(result.current.receipts.isInitialLoading).toBe(false);
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/refresh"))).toHaveLength(1);
  for (const path of ["/request-1?view=detail", "/documents", "/receipts"]) {
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith(path));
    expect(calls).toHaveLength(2);
    expect(calls[0][1]?.signal).toBe(calls[1][1]?.signal);
    expect(calls[1][1]?.signal?.aborted).toBe(false);
    expect(new Headers(calls[1][1]?.headers).get("Authorization")).toBe("Bearer new-token");
  }
});

it("refresh de otro recurso no cancela DETAIL lento; el siguiente refetch usa token vigente", async () => {
  useAuthStore.getState().setAuth(user, "old-token", { sessionExpiresAt: expiry });
  let finishDetail!: (response: Response) => void;
  const pendingDetail = new Promise<Response>((resolve) => { finishDetail = resolve; });
  let detailCalls = 0;
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (url, options) => {
    if (String(url).endsWith("/auth/refresh")) return refreshResult();
    if (String(url).endsWith("/request-1?view=detail")) {
      detailCalls += 1;
      return detailCalls === 1 ? pendingDetail : json(makeDetail({ id: "request-1", concept: "Actual" }));
    }
    return new Headers(options?.headers).get("Authorization") === "Bearer old-token" ? json(null, 401) : json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  const { result } = renderHook(() => useRequestDetail("request-1"));
  await act(async () => { await api.get("/refresh-trigger"); });
  expect(detailCalls).toBe(1);
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await act(async () => finishDetail(json(makeDetail({ id: "request-1", concept: "Completo" }))));
  expect(result.current.request?.concept).toBe("Completo");
  await act(async () => result.current.refetch());
  expect(detailCalls).toBe(2);
  expect(new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers).get("Authorization")).toBe("Bearer new-token");
});
