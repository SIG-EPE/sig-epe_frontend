import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useRequestEditor, useEditorDraftMutations } from "@/hooks/use-request-editor";
import { clearQueryCache, setQueryCacheAuthNamespace } from "@/lib/query-cache";
import { createDraftEditor, getRequestEditor, updateDraftEditor } from "@/lib/request-editor";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { RequestEditor } from "@/types/requests";

vi.mock("@/lib/api-client", () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));

export function editorFixture(): RequestEditor {
  return {
    view: "editor", id: "editor-1", request_code: "SOL-1", sequential_number: null,
    request_type: "ADVANCE", status: "DRAFT", fiscal_year: 2026, requested_amount: "120.00",
    currency: "PEN", budget_month: 10, budget_planning_line_id: null, organizational_unit_id: null,
    concept: "Borrador editor", scheduled_rendition_at: null, related_request_id: null,
    supplier_ruc: null, supplier_name: null, supplier_document_type: null, supplier_document_number: null,
    declares_rus: null, declares_casa_de_retiro: null, uit_year_applied: null, uit_amount_applied: null,
    document_type: null, has_associated_contract: false, beneficiary_name: null,
    beneficiary_document_type: null, beneficiary_document_number: null, bank_code: null, bank_name: null,
    account_type: null, bank_account: null, bank_cci: null, notes: null, requester_id: "owner",
    requester: null, created_at: "2026-10-19T00:00:00Z", updated_at: "2026-10-19T00:00:00Z",
    fx_policy_version: null, allocations: [], planning_line: null, relatedRequest: null, observations: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearQueryCache();
  useAuthStore.setState({ accessToken: "editor-token", isLoading: false });
  vi.mocked(api.get).mockResolvedValue(editorFixture());
  vi.mocked(api.post).mockResolvedValue(editorFixture());
  vi.mocked(api.patch).mockResolvedValue(editorFixture());
});

it("cold editor usa un GET opt-in sin colecciones FULL", async () => {
  const { result } = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(result.current.request?.view).toBe("editor"));
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith("/requests/editor-1?view=editor", { signal: expect.any(AbortSignal) });
  expect(result.current.request).not.toHaveProperty("documents");
  expect(result.current.request).not.toHaveProperty("payment");
});

it("helpers opt-in conservan cuerpo y hacen una escritura cada uno", async () => {
  await getRequestEditor("editor-1");
  const dto = { request_type: "ADVANCE" as const, currency: "PEN" as const, concept: "Borrador" };
  await createDraftEditor(dto);
  await updateDraftEditor("editor-1", { concept: "Corregido" });
  expect(api.post).toHaveBeenCalledExactlyOnceWith("/requests?view=editor", dto);
  expect(api.patch).toHaveBeenCalledExactlyOnceWith("/requests/editor-1?view=editor", { concept: "Corregido" });
});

it("mutaciones activas del editor usan el selector compacto", async () => {
  const { result } = renderHook(() => useEditorDraftMutations());
  await act(async () => {
    await result.current.createRequest({ request_type: "ADVANCE", currency: "PEN", concept: "Editor" });
    await result.current.updateRequest("editor-1", { concept: "Editor" });
  });
  expect(api.get).not.toHaveBeenCalled();
  expect(api.post).toHaveBeenCalledWith("/requests?view=editor", { request_type: "ADVANCE", currency: "PEN", concept: "Editor" });
  expect(api.patch).toHaveBeenCalledWith("/requests/editor-1?view=editor", { concept: "Editor" });
});

it("descarta resultados tardíos después de logout", async () => {
  let resolve!: (value: RequestEditor) => void;
  vi.mocked(api.get).mockReturnValueOnce(new Promise<RequestEditor>((done) => { resolve = done; }));
  const { result } = renderHook(() => useRequestEditor("editor-1"));
  const staleRefetch = result.current.refetch;
  act(() => useAuthStore.getState().clearAuth());
  await act(async () => resolve(editorFixture()));
  await act(async () => staleRefetch());
  expect(result.current.request).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(1);
});

it("deduplica dos montajes fríos y reutiliza el DTO sin GET al remontar", async () => {
  const first = renderHook(() => useRequestEditor("editor-1"));
  const second = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(second.result.current.request?.id).toBe("editor-1"));
  first.unmount(); second.unmount();
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request?.id).toBe("editor-1"));
  expect(api.get).toHaveBeenCalledTimes(1);
});

it.each(["create", "update"])("%s publica respuesta antes de navegar sin GET adicional", async (operation) => {
  const dto = { ...editorFixture(), concept: "Servidor", allocations: [{ id: "allocation-server" }] } as RequestEditor;
  vi.mocked(api.post).mockResolvedValue(dto);
  vi.mocked(api.patch).mockResolvedValue(dto);
  const mutations = renderHook(() => useEditorDraftMutations());
  await act(async () => {
    const response = operation === "create"
      ? await mutations.result.current.createRequest({ request_type: "ADVANCE", currency: "PEN", concept: "Entrada" })
      : await mutations.result.current.updateRequest("editor-1", { concept: "Entrada" });
    expect(response).toBe(dto);
  });
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).toBe(dto));
  expect(api.get).not.toHaveBeenCalled();
});

it("rotar credencial conserva el hit; refetch fuerza GET y usa el loader vigente", async () => {
  const hook = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(hook.result.current.request).not.toBeNull());
  act(() => useAuthStore.setState({ accessToken: "token-rotado" }));
  await waitFor(() => expect(hook.result.current.request).not.toBeNull());
  expect(api.get).toHaveBeenCalledTimes(1);
  await act(async () => hook.result.current.refetch());
  expect(api.get).toHaveBeenCalledTimes(2);
});

it("una escritura cerca GET viejo e hidrata el siguiente montaje con los IDs del servidor", async () => {
  let resolve!: (value: RequestEditor) => void;
  vi.mocked(api.get).mockReturnValueOnce(new Promise<RequestEditor>((done) => { resolve = done; }));
  const old = renderHook(() => useRequestEditor("editor-1"));
  const mutations = renderHook(() => useEditorDraftMutations());
  const saved = { ...editorFixture(), concept: "Guardado nuevo" };
  vi.mocked(api.patch).mockResolvedValueOnce(saved);
  await act(async () => { await mutations.result.current.updateRequest("editor-1", { concept: "Entrada" }); });
  await act(async () => resolve(editorFixture()));
  old.unmount();
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).toBe(saved));
  expect(api.get).toHaveBeenCalledTimes(1);
});

it("una respuesta POST de otra sesión no publica ni reintenta la escritura", async () => {
  let resolve!: (value: RequestEditor) => void;
  vi.mocked(api.post).mockReturnValueOnce(new Promise<RequestEditor>((done) => { resolve = done; }));
  const mutations = renderHook(() => useEditorDraftMutations());
  let pending!: Promise<RequestEditor>;
  act(() => { pending = mutations.result.current.createRequest({ request_type: "ADVANCE", currency: "PEN", concept: "Entrada" }); });
  act(() => setQueryCacheAuthNamespace("otro-usuario:otro-rol"));
  await act(async () => { resolve(editorFixture()); await pending; });
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).not.toBeNull());
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledTimes(1);
});

it("POST fallido no publica ni reintenta automáticamente", async () => {
  vi.mocked(api.post).mockRejectedValueOnce(new Error("Respuesta desconocida"));
  const mutations = renderHook(() => useEditorDraftMutations());
  await act(async () => {
    await expect(mutations.result.current.createRequest({ request_type: "ADVANCE", currency: "PEN", concept: "Entrada" })).rejects.toThrow("Respuesta desconocida");
  });
  const next = renderHook(() => useRequestEditor("editor-1"));
  await waitFor(() => expect(next.result.current.request).not.toBeNull());
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledTimes(1);
});
