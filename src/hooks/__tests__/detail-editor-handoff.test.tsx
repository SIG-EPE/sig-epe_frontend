import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { useRequestDetail } from "@/hooks/use-request-detail";
import { useRequestEditor, useEditorDraftMutations } from "@/hooks/use-request-editor";
import { projectDetailRequestToEditor } from "@/lib/request-editor-projection";
import { clearQueryCache, setQueryCacheAuthNamespace, invalidateQueryTag, readCachedQuery, getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { editorKey } from "@/lib/request-editor-cache";
import { QUERY_TAGS } from "@/lib/query-tags";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { makeEditor } from "@/components/requests/__tests__/fixtures/editor-fixtures";
import { makeDetail, makeDetailPayment } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import type { RequestDetail, RequestEditor } from "@/types/requests";

function detailFixture(editor = makeEditor()): RequestDetail {
  return makeDetail({ ...editor, view: "detail", payment: makeDetailPayment(),
    allocations: editor.allocations.map(row => ({ ...row, amount: Number(row.amount), currency: row.currency ?? "PEN", org_unit: null, payment_execution: null,
      planning_line: row.planning_line ? { ...row.planning_line, monthly_summary: [] } : null })) });
}
const response = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "Content-Type": "application/json" } });
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  clearQueryCache();
  setQueryCacheAuthNamespace("handoff-owner:SOLICITANTE_EPE");
  useAuthStore.setState({ accessToken: "handoff-token", isLoading: false });
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url) => response(String(url).includes("view=editor") ? makeEditor() : detailFixture()));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); clearQueryCache(); });

it.each(["ADVANCE", "REIMBURSEMENT", "SUPPLIER_PAYMENT", "ADVANCE_SETTLEMENT"] as const)("%s: GET DETAIL real → editor sin otro GET, conserva detalle", async (request_type) => {
  const editor = makeEditor({ request_type, status: "OBSERVED", currency: request_type === "REIMBURSEMENT" ? "USD" : request_type === "ADVANCE_SETTLEMENT" ? null : "PEN" });
  const full = detailFixture(editor);
  fetchMock.mockResolvedValueOnce(response(full));
  const detail = renderHook(() => useRequestDetail(editor.id));
  await waitFor(() => expect(detail.result.current.request?.id).toBe(editor.id));
  expect(detail.result.current.request?.statusHistory).toEqual(full.statusHistory);
  expect(detail.result.current.request?.payment).toEqual(full.payment);
  const next = renderHook(() => useRequestEditor(editor.id));
  await waitFor(() => expect(next.result.current.request?.id).toBe(editor.id));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/requests\/editor-1\?view=detail$/);
  expect(next.result.current.request).toEqual({ ...editor,
    allocations: editor.allocations.map(row => ({ ...row, amount: String(Number(row.amount)) })) });
});

it("rechaza filas parciales tipadas y observaciones ausentes; null explícito sí es dato", () => {
  expect(projectDetailRequestToEditor({ id: "editor-1" } as RequestDetail)).toBeNull();
  const full = detailFixture();
  expect(projectDetailRequestToEditor({ ...full, observations: undefined } as unknown as RequestDetail)).toBeNull();
  expect(projectDetailRequestToEditor(full)?.notes).toBeNull();
});

it("lista parcial servida al detalle exige un GET EDITOR frío", async () => {
  fetchMock.mockResolvedValueOnce(response({ id: "editor-1", request_type: "ADVANCE", status: "DRAFT" }));
  const full = renderHook(() => useRequestDetail("editor-1"));
  await waitFor(() => expect(full.result.current.error).not.toBeNull());
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request?.view).toBe("editor"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("allowlist anidada no retiene passwords, documentos, URLs ni payloads", () => {
  const full = detailFixture();
  const source = { ...full, password_hash: "secret", requester: { ...full.requester, password: "secret" },
    allocations: full.allocations.map((row) => ({ ...row, metadata: "secret", planning_line: { ...row.planning_line,
      documents: ["secret"], org_unit: { id: "unit-1", name: "Unidad", password: "secret" } } })),
    relatedRequest: { id: "related", request_code: null, sequential_number: null, request_type: "ADVANCE", status: "PAID",
      requested_amount: "120.00", currency: "PEN", concept: "Origen", requester_id: "owner", created_at: full.created_at, documents: ["secret"] },
    observations: [{ id: "ob-1", payment_request_id: "editor-1", observer_id: "owner", field_reference: null,
      comment: "Corregir", is_resolved: false, resolved_at: null, created_at: full.created_at, updated_at: full.updated_at, observer: { password: "secret" } }] };
  const projected = projectDetailRequestToEditor(source as unknown as RequestDetail);
  expect(projected).not.toBeNull();
  expect(projected?.observations[0].comment).toBe("Corregir");
  expect(projected?.relatedRequest?.requested_amount).toBe("120.00");
  expect(JSON.stringify(projected)).not.toMatch(/secret|private-url|password|documents|statusHistory/);
});

it("sin allocations usa la raíz DETAIL canónica", () => {
  const full = detailFixture();
  const line = makeEditor().allocations[0].planning_line!;
  const source = { ...full, allocations: [], planning_line: line };
  const projected = projectDetailRequestToEditor(source);
  expect(projected?.allocations).toEqual([{ ...makeEditor().allocations[0], id: null, planning_line: line }]);
  expect(projected?.planning_line).toEqual(line);
});

it("prefiere alias canónico completo y rechaza omisiones de cualquier campo raíz", () => {
  const full = detailFixture();
  const projected = projectDetailRequestToEditor({ ...full, allocations: full.allocations.map((row) => ({ ...row, budgetPlanningLine: { id: "partial-alias" } })) });
  expect(projected?.allocations[0].planning_line).toEqual(makeEditor().allocations[0].planning_line);
  for (const field of ["notes", "bank_cci", "declares_rus", "fx_policy_version", "requester", "relatedRequest", "allocations", "updated_at"]) {
    expect(projectDetailRequestToEditor({ ...full, [field]: undefined } as unknown as RequestDetail), field).toBeNull();
  }
});

it("GET directo y lista de dirección no siembran aunque contengan datos completos", async () => {
  await api.get("/requests/editor-1");
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).not.toBeNull());
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("view=editor"))).toHaveLength(1);
});

it("invalidación sin entrada cerca el DETAIL pendiente", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  act(() => invalidateQueryTag(QUERY_TAGS.REQUESTS));
  await act(async () => finish(response(detailFixture())));
  await waitFor(() => expect(detail.result.current.request).not.toBeNull());
  expect(readCachedQuery(editorKey(getQueryCacheAuthNamespace(), "editor-1"))).toBeNull();
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).not.toBeNull());
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("DETAIL anterior de la misma sesión no siembra después del refetch vigente", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  const current = makeEditor({ concept: "Generación vigente" });
  fetchMock.mockResolvedValueOnce(response(detailFixture(current)));
  await act(async () => detail.result.current.refetch({ force: true }));
  await act(async () => finish(response(detailFixture())));
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request?.concept).toBe("Generación vigente"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("DETAIL sin autenticación no ejecuta ni siembra", async () => {
  act(() => useAuthStore.setState({ accessToken: null, isLoading: false }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  expect(detail.result.current.request).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(readCachedQuery(editorKey(getQueryCacheAuthNamespace(), "editor-1"))).toBeNull();
});

it("lease absoluto limita el seed y token rotado conserva namespace", async () => {
  const now = Date.now();
  const full = { ...detailFixture(), giof_work: { pool: "REQUEST", assignmentVersion: "2", canAcquire: false,
    canEdit: true, readOnly: false, leaseState: "ACTIVE_SELF", lease: { ownerId: "owner", heartbeatAt: null,
      expiresAt: new Date(now + 5000).toISOString(), token: "secret-lease" } } };
  fetchMock.mockResolvedValueOnce(response(full));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  await waitFor(() => expect(detail.result.current.request).not.toBeNull());
  detail.unmount();
  act(() => useAuthStore.setState({ accessToken: "rotated" }));
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request?.giof_work?.canEdit).toBe(true));
  expect(JSON.stringify(next.result.current.request)).not.toContain("secret-lease");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  next.unmount();
  vi.spyOn(Date, "now").mockReturnValue(now + 5001);
  const expired = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(expired.result.current.request).not.toBeNull());
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("un DETAIL iniciado antes de PATCH no reemplaza IDs guardados aunque updated_at coincida", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  const mutations = renderHook(() => useEditorDraftMutations());
  const saved: RequestEditor = makeEditor({ allocations: [{ ...makeEditor().allocations[0], id: "server-new-id" }] });
  fetchMock.mockResolvedValueOnce(response(saved));
  await act(async () => { await mutations.result.current.updateRequest("editor-1", { concept: "Nuevo" }); });
  await act(async () => finish(response(detailFixture())));
  await waitFor(() => expect(detail.result.current.request).not.toBeNull());
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request?.allocations[0].id).toBe("server-new-id"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each(["logout", "role", "abort"])("DETAIL tardío tras %s no siembra", async (change) => {
  let finish!: (value: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const full = renderHook(() => useRequestDetail("editor-1"));
  // Un render de la nueva sesión puede iniciar otro DETAIL: no confundirlo con el tardío.
  fetchMock.mockImplementation(async (url) => response(String(url).includes("view=editor") ? makeEditor() : { id: "editor-1" }));
  act(() => {
    if (change === "logout") useAuthStore.getState().clearAuth();
    else if (change === "role") setQueryCacheAuthNamespace("handoff-owner:OTHER_ROLE");
    else full.unmount();
  });
  await act(async () => finish(response(detailFixture())));
  if (change !== "abort") full.unmount();
  act(() => useAuthStore.setState({ accessToken: "next-token", isLoading: false }));
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).not.toBeNull());
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("view=editor"))).toHaveLength(1);
});

it.each(["ttl", "lease", "capability", "oversized"])("%s obliga EDITOR frío", async (reason) => {
  const editor = makeEditor(reason === "oversized" ? { concept: "x".repeat(256 * 1024) } : {});
  const full = detailFixture(editor);
  if (reason === "lease" || reason === "capability") Object.assign(full, { giof_work: reason === "capability" ? null : {
    pool: "REQUEST", assignmentVersion: "1", canAcquire: false, canEdit: true, readOnly: false,
    lease: { ownerId: "owner", heartbeatAt: null, expiresAt: new Date(Date.now() - 1).toISOString() },
  } });
  fetchMock.mockResolvedValueOnce(response(full));
  const detail = renderHook(() => useRequestDetail("editor-1"));
  await waitFor(() => expect(detail.result.current.request).not.toBeNull());
  if (reason === "ttl") { const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 30_001); }
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request?.view).toBe("editor"));
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("view=editor"))).toHaveLength(1);
});
