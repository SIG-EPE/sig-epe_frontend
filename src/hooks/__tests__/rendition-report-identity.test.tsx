import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport } from "@/hooks/use-requests";
import { api } from "@/lib/api-client";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { RequestRenditionReport, RequestRenditionRow } from "@/types/requests";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn() } };
});
const actor = { id: "identity-owner", role: { code: "GIOF_GESTOR" } } as AuthUser;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function report(id: string): RequestRenditionReport {
  return { id, request_id: "same-request", rows: [{ id: `${id}-row`, detail: id }] } as RequestRenditionReport;
}
function resources() {
  return { report: useRequestRenditionReport("same-request"), documents: useRequestDocuments("same-request"), receipts: useRequestReceiptReviews("same-request") };
}
beforeEach(() => {
  vi.mocked(api.get).mockReset(); clearQueryCache();
  useAuthStore.getState().setAuth(actor, "same-token", { sessionExpiresAt: "2026-10-23T00:00:00Z" });
});
afterEach(() => { cleanup(); clearQueryCache(); });

it.each(["actor", "role", "relogin"] as const)("same request: %s change hides retained resources, aborts reads and ignores stale callbacks/responses", async change => {
  const pending = deferred<unknown>();
  let generation = "old";
  let delay = false;
  vi.mocked(api.get).mockImplementation(path => {
    if (delay) return pending.promise;
    return Promise.resolve(path.endsWith("/rendition-report") ? report(generation)
      : path.endsWith("/documents") ? [{ id: `${generation}-doc` }] : [{ receipt: { id: `${generation}-receipt` } }]);
  });
  const view = renderHook(resources);
  await waitFor(() => expect(view.result.current.report.report?.id).toBe("old"));
  await waitFor(() => expect(view.result.current.documents.documents).toHaveLength(1));
  const old = view.result.current;
  delay = true;
  let reads!: Promise<unknown[]>;
  act(() => { reads = Promise.all([old.report.refetchOrThrow(), old.documents.refetch(), old.receipts.refetch()]); });
  const signals = vi.mocked(api.get).mock.calls.slice(-3).map(([, options]) => options?.signal);
  act(() => {
    // Un login nuevo del mismo actor cierra la sesión anterior antes de guardar la nueva.
    if (change === "relogin") useAuthStore.getState().clearAuth();
    useAuthStore.getState().setAuth({ ...actor, id: change === "actor" ? "next-owner" : actor.id,
      role: change === "role" ? { name: "Admin", code: "ADMIN_SISTEMA" } : actor.role }, "same-token",
    { sessionExpiresAt: change === "relogin" ? "2026-10-24T00:00:00Z" : "2026-10-23T00:00:00Z" });
  });
  expect(view.result.current.report.report).toBeNull();
  expect(view.result.current.report.data).toBeNull();
  expect(view.result.current.documents.documents).toEqual([]);
  expect(view.result.current.receipts.receipts).toEqual([]);
  signals.forEach(signal => expect(signal?.aborted).toBe(true));
  const count = vi.mocked(api.get).mock.calls.length;
  await act(async () => {
    old.report.replaceReport(report("leaked"));
    old.report.upsertReportRow({ id: "leaked" } as RequestRenditionRow);
    old.report.removeReportRow("old-row");
    await old.report.refetchOrThrow();
  });
  expect(api.get).toHaveBeenCalledTimes(count);
  expect(view.result.current.report.report).toBeNull();
  // El transporte ignora abort: tampoco puede publicar el resultado tardío.
  generation = "new"; delay = false;
  await act(async () => { pending.resolve(undefined); await reads; });
  await act(async () => {
    await Promise.all([view.result.current.report.refetchOrThrow(), view.result.current.documents.refetch(), view.result.current.receipts.refetch()]);
  });
  expect(view.result.current.report.report?.id).toBe("new");
  expect(view.result.current.report.report?.rows[0].id).toBe("new-row");
  expect(view.result.current.documents.documents[0].id).toBe("new-doc");
  expect(view.result.current.receipts.receipts[0].receipt.id).toBe("new-receipt");
});

it("out-of-order GET cannot replace a newer report or clear its loading state", async () => {
  const first = deferred<RequestRenditionReport>(); const second = deferred<RequestRenditionReport>();
  vi.mocked(api.get).mockResolvedValueOnce(report("initial")).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const view = renderHook(() => useRequestRenditionReport("same-request"));
  await waitFor(() => expect(view.result.current.report?.id).toBe("initial"));
  let a!: Promise<unknown>; let b!: Promise<unknown>;
  act(() => { a = view.result.current.refetchOrThrow(); });
  const firstSignal = vi.mocked(api.get).mock.calls[1][1]?.signal;
  act(() => { b = view.result.current.refetchOrThrow(); });
  expect(firstSignal?.aborted).toBe(true);
  await act(async () => { first.resolve(report("stale")); await a; });
  expect(view.result.current.isRefreshing).toBe(true);
  expect(view.result.current.report?.id).toBe("initial");
  await act(async () => { second.resolve(report("latest")); await b; });
  expect(view.result.current.report?.id).toBe("latest");
  expect(view.result.current.isRefreshing).toBe(false);
});

it("local row edit in unchanged session survives an already pending GET", async () => {
  const pending = deferred<RequestRenditionReport>();
  vi.mocked(api.get).mockResolvedValueOnce(report("initial")).mockReturnValueOnce(pending.promise);
  const view = renderHook(() => useRequestRenditionReport("same-request"));
  await waitFor(() => expect(view.result.current.report?.id).toBe("initial"));
  let read!: Promise<unknown>;
  act(() => { read = view.result.current.refetchOrThrow(); });
  act(() => { view.result.current.upsertReportRow({ ...view.result.current.report!.rows[0], detail: "user edit" }); });
  await act(async () => { pending.resolve(report("old server")); await read; });
  expect(view.result.current.report?.rows[0].detail).toBe("user edit");
  expect(view.result.current.isRefreshing).toBe(false);
});

it("unmounted report read is aborted and cannot publish", async () => {
  const pending = deferred<RequestRenditionReport>(); vi.mocked(api.get).mockReturnValueOnce(pending.promise);
  const view = renderHook(() => useRequestRenditionReport("same-request"));
  const signal = vi.mocked(api.get).mock.calls[0][1]?.signal;
  view.unmount(); expect(signal?.aborted).toBe(true);
  await act(async () => { pending.resolve(report("late")); });
});
