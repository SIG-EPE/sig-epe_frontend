import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRequestDetail } from "@/hooks/use-request-detail";
import { useRequestEditor } from "@/hooks/use-request-editor";
import { useApproveRequest, useObserveRequest, useRejectRequest, useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport } from "@/hooks/use-requests";
import { clearQueryCache, getQueryCacheAuthNamespace, invalidateQueryTag, readCachedQuery, setQueryCacheAuthNamespace } from "@/lib/query-cache";
import { editorKey } from "@/lib/request-editor-cache";
import { QUERY_TAGS } from "@/lib/query-tags";
import { useAuthStore } from "@/stores/auth-store";
import { makeDetail, makeDetailPayment } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import { makeEditor } from "@/components/requests/__tests__/fixtures/editor-fixtures";

const fetchMock = vi.fn<typeof fetch>();
const response = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "Content-Type": "application/json" } });
beforeEach(() => {
  clearQueryCache(); setQueryCacheAuthNamespace("detail-owner:SOLICITANTE_EPE");
  useAuthStore.setState({ accessToken: "detail-token", isLoading: false });
  vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset();
  fetchMock.mockImplementation(async (url) => response(String(url).includes("view=editor") ? makeEditor() : makeDetail()));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); clearQueryCache(); });

it.each(["ADVANCE", "REIMBURSEMENT", "SUPPLIER_PAYMENT", "ADVANCE_SETTLEMENT"] as const)("%s: DETAIL frío único, FULL cero y EDITOR reutilizado", async (request_type) => {
  fetchMock.mockResolvedValueOnce(response(makeDetail({ request_type })));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  await waitFor(() => expect(detail.result.current.request?.view).toBe("detail"));
  const editor = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(editor.result.current.request?.request_type).toBe(request_type));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/requests\/editor-1\?view=detail$/);
  expect(detail.result.current.request).not.toHaveProperty("documents");
  expect(detail.result.current.request).not.toHaveProperty("receipts");
});

it("rotación de token no aborta ni repite el GET pendiente", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  const signal = fetchMock.mock.calls[0][1]?.signal;
  act(() => useAuthStore.setState({ accessToken: "rotated-token" }));
  expect(signal?.aborted).toBe(false);
  await act(async () => finish(response(makeDetail())));
  await waitFor(() => expect(detail.result.current.request?.view).toBe("detail"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each(["logout", "role", "session", "unmount"])("descarta DETAIL tardío después de %s", async (change) => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  const oldKey = editorKey(getQueryCacheAuthNamespace(), "editor-1");
  const signal = fetchMock.mock.calls[0][1]?.signal;
  act(() => {
    if (change === "logout") useAuthStore.getState().clearAuth();
    else if (change === "unmount") detail.unmount();
    else { setQueryCacheAuthNamespace(`detail-${change}`); detail.rerender(); }
  });
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(response(makeDetail({ bank_account: "old-private-bank" }))));
  expect(readCachedQuery(oldKey)).toBeNull();
  if (change !== "unmount") expect(detail.result.current.request?.bank_account).not.toBe("old-private-bank");
});

it.each(["incomplete", "expired"])("%s: un único EDITOR frío", async (reason) => {
  fetchMock.mockResolvedValueOnce(response(reason === "incomplete" ? { ...makeDetail(), notes: undefined } : makeDetail()));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  await waitFor(() => expect(detail.result.current.request).not.toBeNull());
  if (reason === "expired") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_001);
  const editor = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(editor.result.current.request?.view).toBe("editor"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("lectura forzada postcomando no reutiliza GET precommit ni permite sobrescritura tardía", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  act(() => invalidateQueryTag(QUERY_TAGS.REQUESTS));
  fetchMock.mockResolvedValueOnce(response(makeDetail({ status: "OBSERVED", concept: "Postcommit" })));
  await act(async () => detail.result.current.refetch({ background: true, force: true }));
  await act(async () => finish(response(makeDetail({ bank_account: "stale-bank" }))));
  expect(detail.result.current.request?.concept).toBe("Postcommit");
  const editor = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(editor.result.current.request?.concept).toBe("Postcommit"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("un GET iniciado antes de invalidar no publica EDITOR", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  act(() => invalidateQueryTag(QUERY_TAGS.REQUESTS));
  await act(async () => finish(response(makeDetail())));
  await waitFor(() => expect(detail.result.current.request).not.toBeNull());
  expect(readCachedQuery(editorKey(getQueryCacheAuthNamespace(), "editor-1"))).toBeNull();
});

it.each(["DRAFT", "SUBMITTED", "OBSERVED", "PAID", "BANK_REJECTED"] as const)("%s: DETAIL y colecciones conservan un GET propio por recurso", async (status) => {
  fetchMock.mockImplementation(async (url) => {
    const path = String(url);
    if (path.includes("view=detail")) return response(makeDetail({ status: status === "BANK_REJECTED" ? "APPROVED" : status,
      payment: status === "BANK_REJECTED" ? makeDetailPayment({ status: "BANK_REJECTED" }) : null, request_type: "ADVANCE_SETTLEMENT" }));
    if (path.endsWith("/rendition-report")) return response(null);
    return response([]);
  });
  const resources = renderHook(() => ({
    detail: useRequestDetail("editor-1"), docs: useRequestDocuments("editor-1"),
    receipts: useRequestReceiptReviews("editor-1"), report: useRequestRenditionReport("editor-1", true),
  }));
  await waitFor(() => expect(resources.result.current.detail.request?.status).toBe(status === "BANK_REJECTED" ? "APPROVED" : status));
  if (status === "BANK_REJECTED") expect(resources.result.current.detail.request?.payment?.status).toBe("BANK_REJECTED");
  await waitFor(() => expect(resources.result.current.docs.isInitialLoading || resources.result.current.receipts.isInitialLoading || resources.result.current.report.isInitialLoading).toBe(false));
  expect(fetchMock).toHaveBeenCalledTimes(4);
  for (const suffix of ["?view=detail", "/documents", "/receipts", "/rendition-report"]) {
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix))).toHaveLength(1);
  }
});

it.each([undefined, "full"] as const)("response %s mantiene helpers FULL existentes sin query receipt", async (mode) => {
  const mutation = renderHook(() => ({ observe: useObserveRequest(mode), approve: useApproveRequest(mode), reject: useRejectRequest(mode) }));
  const full = { id: "editor-1", status: "APPROVED", documents: [{ id: "document" }], allocations: [{ id: "allocation" }] };
  fetchMock.mockImplementation(async () => response(full));
  await act(async () => {
    expect(await mutation.result.current.observe.observeRequest("editor-1", { comment: "Review" })).toEqual(full);
    expect(await mutation.result.current.approve.approveRequest("editor-1")).toEqual(full);
    expect(await mutation.result.current.reject.rejectRequest("editor-1", { reason: "Review" })).toEqual(full);
  });
  expect(fetchMock.mock.calls.map(([url]) => String(url).split("/requests/")[1])).toEqual(["editor-1/observe", "editor-1/approve", "editor-1/reject"]);
});

it.each(["observe", "approve", "reject"])("%s: receipt POST único conserva GET DETAIL forzado único sin FULL", async (action) => {
  const detail = renderHook(() => useRequestDetail("editor-1"));
  await waitFor(() => expect(detail.result.current.request?.view).toBe("detail"));
  const mutation = renderHook(() => ({ observe: useObserveRequest("receipt"), approve: useApproveRequest("receipt"), reject: useRejectRequest("receipt") }));
  fetchMock.mockClear();
  fetchMock.mockResolvedValueOnce(response({ id: "editor-1", status: "APPROVED", response: "receipt" }));
  await act(async () => {
    if (action === "observe") await mutation.result.current.observe.observeRequest("editor-1", { comment: "Review" });
    else if (action === "reject") await mutation.result.current.reject.rejectRequest("editor-1", { reason: "Review" });
    else await mutation.result.current.approve.approveRequest("editor-1");
  });
  await act(async () => detail.result.current.refetch({ background: true, force: true }));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(String(fetchMock.mock.calls[0][0])).toMatch(new RegExp(`/requests/editor-1/${action}\\?response=receipt$`));
  expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
  expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/requests\/editor-1\?view=detail$/);
});

it("POST real confirmado seguido por GET fallido no repite mutación ni publica lectura vieja", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  const mutation = renderHook(() => useApproveRequest("receipt"));
  fetchMock.mockResolvedValueOnce(response({ id: "editor-1", status: "APPROVED", response: "receipt" }));
  await act(async () => mutation.result.current.approveRequest("editor-1"));
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: "Read unavailable" }), { status: 503 }));
  await act(async () => detail.result.current.refetch({ background: true, force: true }));
  await act(async () => finish(response(makeDetail({ bank_account: "stale-bank" }))));
  expect(detail.result.current.error).not.toBeNull();
  expect(detail.result.current.request).toBeNull();
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  expect(readCachedQuery(editorKey(getQueryCacheAuthNamespace(), "editor-1"))).toBeNull();
});
