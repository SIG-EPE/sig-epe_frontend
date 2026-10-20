import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api-client";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import { usePlanningLines, usePlanningLineStats, useSubmitPlanningLine, useUpsertMonthly, useAddLineFundingSource } from "@/hooks/use-budget";
import { useApprovedAmendment } from "@/hooks/use-approved-amendment";
import type { AuthUser } from "@/types/auth";

vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn() } };
});

function login(id: string) {
  useAuthStore.getState().setAuth({ id, role: { code: "GIOF_GESTOR" } } as AuthUser, `token-${id}`);
}

let userSequence = 0;
describe("POA scoped mutation refresh", () => {
  beforeEach(() => { vi.clearAllMocks(); clearQueryCache(); login(`user-${++userSequence}`); });

  it("phase6 retains same-scope confirmed stats on refresh error, preserves unknown fields and clears on scope change", async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ stats: { DRAFT: { count: 0, total: 0 }, SUBMITTED: { count: 7 } } });
    const { result, rerender } = renderHook(({ year }) => usePlanningLineStats(year), { initialProps: { year: "fy-1" } });
    await waitFor(() => expect(result.current.data?.SUBMITTED.count).toBe(7));
    expect(result.current.data?.DRAFT.total).toBe(0);
    expect(result.current.data?.SUBMITTED.total).toBeUndefined();
    expect(result.current.data?.APPROVED.count).toBeUndefined();
    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"));
    await act(async () => { await result.current.refetch(); });
    expect(result.current.error?.message).toBe("offline");
    expect(result.current.data?.SUBMITTED.count).toBe(7);
    vi.mocked(api.get).mockReturnValue(new Promise(() => undefined));
    rerender({ year: "fy-2" });
    expect(result.current.data).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  it.each(["submit", "amend", "monthly", "funding"] as const)("refreshes mounted list and stats once after %s; leaves other year hot", async (kind) => {
    let changed = false;
    const line = () => ({ id: "line-1", fiscal_year_id: "fy-1", total_cost: changed ? 800 : 500, status: changed ? "SUBMITTED" : "DRAFT" });
    vi.mocked(api.get).mockImplementation(async (path) => path.includes("/stats?")
      ? { stats: { DRAFT: { count: changed ? 0 : 1, total: changed ? 0 : 500 }, SUBMITTED: { count: changed ? 1 : 0, total: changed ? 800 : 0 } } }
      : { lines: [line()], total: 1, page: 1, limit: 20 });
    const queries = renderHook(() => ({ list: usePlanningLines({ fiscal_year_id: "fy-1" }), stats: usePlanningLineStats("fy-1"), other: usePlanningLines({ fiscal_year_id: "fy-2" }) }));
    const mutations = renderHook(() => ({ submit: useSubmitPlanningLine("line-1"), amend: useApprovedAmendment("line-1"), monthly: useUpsertMonthly(), funding: useAddLineFundingSource() }));
    await waitFor(() => expect(queries.result.current.list.lines[0]?.total_cost).toBe(500));
    await waitFor(() => expect(queries.result.current.stats.data?.DRAFT.count).toBe(1));
    const mutate = async () => {
      if (kind === "submit") await mutations.result.current.submit.submit();
      if (kind === "amend") await mutations.result.current.amend.save({} as Parameters<typeof mutations.result.current.amend.save>[0]);
      if (kind === "monthly") await mutations.result.current.monthly.upsert("line-1", { distribution: [] });
      if (kind === "funding") await mutations.result.current.funding.add("line-1", "source-1");
    };
    changed = true;
    vi.mocked(api.post).mockResolvedValue(line());
    vi.mocked(api.patch).mockResolvedValue({ line: line() });
    vi.mocked(api.put).mockResolvedValue([]);
    await act(mutate);
    await waitFor(() => expect(queries.result.current.list.lines[0]?.total_cost).toBe(800));
    await waitFor(() => expect(queries.result.current.stats.data?.SUBMITTED.count).toBe(1));
    expect(api.get).toHaveBeenCalledTimes(5);
    queries.unmount(); mutations.unmount();
    const hot = renderHook(() => usePlanningLines({ fiscal_year_id: "fy-1" }));
    const otherHot = renderHook(() => usePlanningLines({ fiscal_year_id: "fy-2" }));
    await waitFor(() => expect(hot.result.current.lines[0]?.total_cost).toBe(800));
    await waitFor(() => expect(otherHot.result.current.lines[0]?.total_cost).toBe(500));
    expect(api.get).toHaveBeenCalledTimes(5);
    hot.unmount(); otherHot.unmount();
  });

  it.each(["identity", "role", "logout"] as const)("ignores a mutation completed after %s changed", async (change) => {
    vi.mocked(api.get).mockImplementation(async (path) => path.includes("/stats?") ? { stats: {} } : { lines: [], total: 0 });
    let finish!: (value: unknown) => void;
    vi.mocked(api.post).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const view = renderHook(() => ({ list: usePlanningLines({ fiscal_year_id: "fy-1" }), stats: usePlanningLineStats("fy-1"), mutation: useSubmitPlanningLine("line-1") }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    let pending!: Promise<void>;
    act(() => { pending = view.result.current.mutation.submit(); });
    act(() => {
      if (change === "role") {
        const current = useAuthStore.getState();
        useAuthStore.getState().setAuth({ ...current.user, role: { code: "ADMIN_SISTEMA" } } as AuthUser, current.accessToken!);
      } else {
        if (change === "logout") useAuthStore.getState().clearAuth();
        login("next-user");
      }
    });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
    await act(async () => { finish({ id: "line-1", fiscal_year_id: "fy-1" }); await pending; });
    expect(api.get).toHaveBeenCalledTimes(4);
    view.unmount();
  });

  it("discards list and stats responses from the logged-out session, even when the transport ignores abort", async () => {
    const pending: Array<(value: unknown) => void> = [];
    vi.mocked(api.get).mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
    const view = renderHook(() => ({ list: usePlanningLines({ fiscal_year_id: "fy-1" }), stats: usePlanningLineStats("fy-1") }));
    await waitFor(() => expect(pending).toHaveLength(2));
    act(() => { useAuthStore.getState().clearAuth(); });
    await act(async () => {
      pending[0]({ lines: [{ id: "private-old", total_cost: 999 }], total: 1 });
      pending[1]({ stats: { DRAFT: { count: 999, total: 999 } } });
    });
    expect(view.result.current.list.lines).toEqual([]);
    expect(view.result.current.stats.data).toBeNull();
    view.unmount();
  });

  it("does not notify mounted readers after a failed submit", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => path.includes("/stats?") ? { stats: {} } : { lines: [], total: 0 });
    vi.mocked(api.post).mockRejectedValue(new Error("denied"));
    const view = renderHook(() => ({ list: usePlanningLines({ fiscal_year_id: "fy-1" }), stats: usePlanningLineStats("fy-1"), mutation: useSubmitPlanningLine("line-1") }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await act(async () => { await expect(view.result.current.mutation.submit()).rejects.toThrow("denied"); });
    expect(api.get).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("keeps the old fiscal context and refreshes both years when the response supplies a different year", async () => {
    vi.mocked(api.get).mockImplementation(async (path) => ({ lines: [{ id: path.includes("fy-1") ? "moving-line" : "other-line", fiscal_year_id: path.includes("fy-1") ? "fy-1" : "fy-2" }], total: 1 }));
    vi.mocked(api.post).mockResolvedValue({ id: "moving-line", fiscal_year_id: "fy-2" });
    const view = renderHook(() => ({ first: usePlanningLines({ fiscal_year_id: "fy-1" }), second: usePlanningLines({ fiscal_year_id: "fy-2" }), mutation: useSubmitPlanningLine("moving-line") }));
    await waitFor(() => expect(view.result.current.first.lines[0]?.id).toBe("moving-line"));
    await act(async () => { await view.result.current.mutation.submit(); });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
    expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.includes("fy-1"))).toHaveLength(2);
    expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.includes("fy-2"))).toHaveLength(2);
    view.unmount();
  });
});
