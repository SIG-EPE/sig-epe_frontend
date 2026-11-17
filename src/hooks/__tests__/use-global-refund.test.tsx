import { act, renderHook, waitFor, render, screen, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError } from "@/lib/api-client";
import { parseGlobalRefundRead } from "@/lib/global-refund";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { GlobalRefundCurrentRead } from "@/types/global-refund";
import { refundReadFacts } from "@/test-utils/global-refund";

vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn() } };
});

function snapshot(): GlobalRefundCurrentRead {
  return { ...refundReadFacts(), refund_id: "refund-hidden", revision: "1", report_revision: "a".repeat(64), currency: "PEN", required: "100.00",
    registered: "60.00", pending: "40.00", status: "PENDING", blockers: [], legacy_blocked: false, legacy_count: 0,
    can_finalize: false, accepted_rows_coherent: true, coherence: { state: "COHERENT", accepted_rows_coherent: true, rows: [] },
    can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY",
    movements: [{ id: "movement-hidden", operation_reference: "000031", actual_amount: "60.00", justification: "Saldo no utilizado", document_ids: ["proof-hidden", "proof2-hidden"],
      splits: [{ source_allocation_id: "source-hidden", origin_execution_id: "execution-hidden", amount: "60.00", amount_pen: "60.00" }] }] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("C2a global refund read boundary", () => {
  beforeEach(() => { vi.mocked(api.get).mockReset(); });

  it("reads the real endpoint NO_STORE and deduplicates explicit reads, never writes", async () => {
    const pending = deferred<GlobalRefundCurrentRead>();
    vi.mocked(api.get).mockReturnValue(pending.promise);
    const { result, unmount } = renderHook(() => useGlobalRefund("request", true, "source"));
    let first!: Promise<unknown>; let second!: Promise<unknown>;
    act(() => { first = result.current.refetch(); second = result.current.refetch(); });
    expect(first).toBe(second);
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith("/requests/request/rendition-report/refunds", expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }));
    await act(async () => pending.resolve(snapshot()));
    expect(result.current.data?.required).toBe("100.00");
    const options = vi.mocked(api.get).mock.calls[0][1];
    unmount();
    expect(options?.signal?.aborted).toBe(true);
    expect(api.patch).not.toHaveBeenCalled(); expect(api.post).not.toHaveBeenCalled();
  });

  it("rejects late A after request changes and releases previous state immediately", async () => {
    const a = deferred<GlobalRefundCurrentRead>(); const b = deferred<GlobalRefundCurrentRead>();
    vi.mocked(api.get).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const { result, rerender } = renderHook(({ id }) => useGlobalRefund(id, true, "source"), { initialProps: { id: "A" } });
    const aSignal = vi.mocked(api.get).mock.calls[0][1]?.signal;
    rerender({ id: "B" });
    expect(aSignal?.aborted).toBe(true); expect(result.current.data).toBeNull();
    await act(async () => b.resolve({ ...snapshot(), required: "20.00" }));
    await act(async () => a.resolve(snapshot()));
    expect(result.current.data?.required).toBe("20.00");
  });

  it("post-write read never joins a GET that started before the write receipt", async () => {
    const beforeWrite = deferred<GlobalRefundCurrentRead>();
    const afterWrite = deferred<GlobalRefundCurrentRead>();
    vi.mocked(api.get).mockReturnValueOnce(beforeWrite.promise).mockReturnValueOnce(afterWrite.promise);
    const { result } = renderHook(() => useGlobalRefund("request", true, "source"));
    let fresh!: Promise<unknown>;
    act(() => { fresh = result.current.refetchAfterWrite(); });
    expect(api.get).toHaveBeenCalledTimes(1);
    await act(async () => { beforeWrite.resolve(snapshot()); });
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(true);
    expect(result.current.hasGlobalHistory).toBe(false);
    await act(async () => { afterWrite.resolve({ ...snapshot(), revision: "2" }); await fresh; });
    expect(api.get).toHaveBeenCalledTimes(2); expect(result.current.data?.revision).toBe("2");
  });

  it("ignores previous-session callbacks but token rotation keeps a same-namespace read alive", async () => {
    const pending = deferred<GlobalRefundCurrentRead>();
    const nextSession = deferred<GlobalRefundCurrentRead>();
    vi.mocked(api.get).mockReturnValueOnce(pending.promise).mockReturnValueOnce(nextSession.promise);
    const { result } = renderHook(() => useGlobalRefund("request", true, "source"));
    const signal = vi.mocked(api.get).mock.calls[0][1]?.signal;
    act(() => useAuthStore.setState({ accessToken: "rotated-synthetic-token" }));
    expect(signal?.aborted).toBe(false); expect(api.get).toHaveBeenCalledTimes(1);
    act(() => { bumpQueryCacheSessionGeneration(); useAuthStore.setState({ accessToken: null }); });
    await act(async () => pending.resolve(snapshot()));
    expect(signal?.aborted).toBe(true);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBeNull();
    expect(result.current.hasGlobalHistory).toBe(false);
    await act(async () => nextSession.resolve({ ...snapshot(), required: "20.00" }));
    expect(result.current.data?.required).toBe("20.00");
    expect(result.current.error).toBeNull();
  });

  it("503 is setup pending without fake zero and manual retry is read-only", async () => {
    vi.mocked(api.get).mockRejectedValue(new ApiRequestError(503, { statusCode: 503, code: "GLOBAL_REFUND_NOT_READY", message: "GLOBAL_REFUND_NOT_READY", error: "Unavailable", timestamp: "", path: "" }));
    const { result } = renderHook(() => useGlobalRefund("request", true, "source"));
    await waitFor(() => expect(result.current.error).toMatch(/Configuración.*pendiente/));
    render(<GlobalRefundSummary {...result.current} onRefresh={result.current.refetch} />);
    expect(screen.getAllByText("Pendiente de lectura")).toHaveLength(3);
    expect(screen.queryByText(/S\/.*0\.00/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Consultar estado de devolución" }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("404 remains a scoped read error without parent lookup or navigation", async () => {
    vi.mocked(api.get).mockRejectedValue(new ApiRequestError(404, { statusCode: 404, message: "Request not found", error: "NotFound", timestamp: "", path: "" }));
    const { result } = renderHook(() => useGlobalRefund("missing", true, "source"));
    await waitFor(() => expect(result.current.error).toMatch(/anticipo relacionado.*ámbito/));
    expect(api.get).toHaveBeenCalledTimes(1); expect(result.current.data).toBeNull();
  });

  it("legacy branch has unknown registered/pending and no automatic adoption", () => {
    const data = parseGlobalRefundRead({ ...refundReadFacts(), sources: [], refund_id: null, revision: "0", report_revision: "a".repeat(64), currency: "USD", required: "10.00", legacy_blocked: true, legacy_count: 2, legacy_references: [{ id: "legacy-hidden" }], movements: [], can_finalize: false });
    render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("devoluciones registradas con el sistema anterior");
    expect(screen.getByRole("alert")).not.toHaveTextContent("GLOBAL_REFUND_LEGACY_REVIEW_REQUIRED");
    expect(screen.getAllByText("Pendiente de lectura")).toHaveLength(2);
    expect(document.body).not.toHaveTextContent("legacy-hidden");
    expect(screen.queryByRole("button", { name: /Guardar|Conciliar|Usar este registro/ })).not.toBeInTheDocument();
  });

  it("counts bank money once across proofs/splits, exposes no technical IDs, retains conflict", () => {
    const data = { ...snapshot(), status: "CONFLICT", coherence: { state: "DIFF", accepted_rows_coherent: false, rows: [] }, accepted_rows_coherent: false };
    render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={vi.fn()} />);
    expect(screen.getByText(/Operación 1:/)).toHaveTextContent(/60/);
    expect(screen.getByText(/2 constancia/)).toBeInTheDocument();
    expect(screen.getByText(/Hay diferencias/)).toBeInTheDocument();
    expect(screen.getByText(/no se descartan ni se reducen/)).toBeInTheDocument();
    for (const value of ["refund-hidden", "movement-hidden", "source-hidden", "execution-hidden", "proof-hidden"]) expect(document.body).not.toHaveTextContent(value);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("fails incomplete current DTO instead of filling money or assuming coherence", () => {
    expect(() => parseGlobalRefundRead({ ...snapshot(), pending: undefined })).toThrow("GLOBAL_REFUND_READ_INCOMPLETE");
    expect(() => parseGlobalRefundRead({ ...snapshot(), coherence: undefined })).toThrow("GLOBAL_REFUND_READ_INCOMPLETE");
    expect(() => parseGlobalRefundRead({ ...snapshot(), movements: Array(51).fill(snapshot().movements[0]) })).toThrow();
  });

  it("reloads changed source and clears a previously authoritative total on read error", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(snapshot()).mockRejectedValueOnce(new Error("offline"));
    const { result, rerender } = renderHook(({ version }) => useGlobalRefund("request", true, version), { initialProps: { version: "one" } });
    await waitFor(() => expect(result.current.data).not.toBeNull());
    rerender({ version: "two" });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.data).toBeNull(); expect(api.get).toHaveBeenCalledTimes(2);
    expect(result.current.hasGlobalHistory).toBe(true);
  });
});
