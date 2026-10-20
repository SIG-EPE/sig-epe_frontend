import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api-client";
import { clearQueryCache, getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import { beginPoaMutation, beginPoaFundingBatch, rememberPoaLine } from "@/hooks/use-poa-mutation-version";
import { useBalance, usePlanningLine, useLineFundingSources, useFundingSourceAllocations, useCreateFundingSourceAllocation, useUpdateFundingSourceAllocation, useDeleteFundingSourceAllocation, useAddLineFundingSource, useUpsertMonthly } from "@/hooks/use-budget";
import { useApprovedAmendment } from "@/hooks/use-approved-amendment";
import { useBudgetExecutionDashboard, useOrgUnitExecutionDashboard, useOrgUnitExecutionDashboardOptions } from "@/hooks/use-dashboard";
import type { AuthUser } from "@/types/auth";

vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } };
});
let identity = 0;
beforeEach(() => {
  vi.clearAllMocks(); clearQueryCache();
  useAuthStore.getState().setAuth({ id: `active-${++identity}`, role: { code: "GIOF_GESTOR" } } as AuthUser, `token-${identity}`);
});

function views(year: string, calendar: number) {
  return {
    balance: useBalance(year),
    dashboard: useBudgetExecutionDashboard({ fiscal_year_id: year }),
    unit: useOrgUnitExecutionDashboard({ fiscal_year: calendar, selected_month: 6, org_unit_id: "unit" }),
    options: useOrgUnitExecutionDashboardOptions({ fiscal_year: calendar, selected_month: 6, org_unit_id: "unit" }),
  };
}

it("refreshes each mounted active resource once for the affected year, zero for the other year or disabled views", async () => {
  vi.mocked(api.get).mockResolvedValue({ value: 1 });
  rememberPoaLine({ id: "line", fiscal_year_id: "fy-1", fiscalYear: { year: 2026 } }, getQueryCacheAuthNamespace());
  const view = renderHook(() => ({ first: views("fy-1", 2026), other: views("fy-2", 2025), disabled: useBudgetExecutionDashboard(null) }));
  await waitFor(() => expect(view.result.current.first.options.data).not.toBeNull());
  expect(api.get).toHaveBeenCalledTimes(8);
  const initialPaths = vi.mocked(api.get).mock.calls.map(([path]) => path);
  await act(async () => { beginPoaMutation("line")(); });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(12));
  for (const path of initialPaths) {
    const relevant = path.includes("fy-1") || path.includes("fiscal_year=2026");
    expect(vi.mocked(api.get).mock.calls.filter(([called]) => called === path)).toHaveLength(relevant ? 2 : 1);
  }
  view.unmount();
});

it("ignores every old-session active response when logout transport ignores abort", async () => {
  const pending: Array<(value: unknown) => void> = [];
  vi.mocked(api.get).mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
  const view = renderHook(() => views("fy-1", 2026));
  await waitFor(() => expect(pending).toHaveLength(4));
  act(() => useAuthStore.getState().clearAuth());
  await act(async () => { pending.forEach((resolve) => resolve({ private: true })); });
  Object.values(view.result.current).forEach((resource) => expect(resource.data).toBeNull());
  view.unmount();
});

it("refreshes mounted funding child after an amendment but not a different line", async () => {
  let amount = 1;
  vi.mocked(api.get).mockImplementation(async () => [{ allocated_amount: amount }]);
  const view = renderHook(() => ({ child: useLineFundingSources("line"), other: useLineFundingSources("other") }));
  await waitFor(() => expect(view.result.current.child.data?.[0].allocated_amount).toBe(1));
  amount = 2;
  await act(async () => { beginPoaMutation("line")({ id: "line", fiscal_year_id: "fy-1" }); });
  await waitFor(() => expect(view.result.current.child.data?.[0].allocated_amount).toBe(2));
  expect(api.get).toHaveBeenCalledTimes(3);
  view.unmount();
});

it("updates mounted annual contributions and balance once; no hidden annual GET", async () => {
  vi.mocked(api.get).mockResolvedValue([]);
  vi.mocked(api.post).mockResolvedValue({ id: "allocation", fiscal_year_id: "fy-1", total_contribution: 20 });
  const view = renderHook(() => ({ annual: useFundingSourceAllocations("fy-1"), balance: useBalance("fy-1"), create: useCreateFundingSourceAllocation() }));
  await waitFor(() => expect(view.result.current.annual.data).toEqual([]));
  await act(async () => { await view.result.current.create.create({ fiscal_year_id: "fy-1", funding_source_id: "source", total_contribution: 20 }); });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
  view.unmount();
  const mutation = renderHook(() => useCreateFundingSourceAllocation());
  await act(async () => { await mutation.result.current.create({ fiscal_year_id: "fy-1", funding_source_id: "source", total_contribution: 20 }); });
  expect(api.get).toHaveBeenCalledTimes(4);
  mutation.unmount();
});

it.each([false, true])("one source batch refreshes parent summary and child once, including partial commit=%s", async (partial) => {
  let count = 0;
  vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/funding-sources")
    ? Array.from({ length: count }, (_, id) => ({ id: String(id), funding_source_id: String(id) }))
    : { id: "line", fiscal_year_id: "fy-1", fundingSources: Array.from({ length: count }, (_, id) => ({ id: String(id) })) });
  vi.mocked(api.post).mockImplementation(async () => {
    if (partial && count === 1) throw new Error("second rejected");
    count += 1;
    return { id: String(count) };
  });
  const view = renderHook(() => ({ parent: usePlanningLine("line"), child: useLineFundingSources("line"), add: useAddLineFundingSource() }));
  await waitFor(() => expect(view.result.current.parent.line?.fundingSources).toHaveLength(0));
  await act(async () => {
    const finish = beginPoaFundingBatch("line");
    await view.result.current.add.add("line", "first");
    try { await view.result.current.add.add("line", "second"); } catch { /* Commit parcial esperado. */ }
    expect(api.get).toHaveBeenCalledTimes(2);
    finish();
  });
  await waitFor(() => expect(view.result.current.parent.line?.fundingSources).toHaveLength(partial ? 1 : 2));
  await waitFor(() => expect(view.result.current.child.data).toHaveLength(partial ? 1 : 2));
  expect(api.get).toHaveBeenCalledTimes(4);
  view.unmount();
});

it("monthly explicit awaited readback remains the sole detail GET owner", async () => {
  vi.mocked(api.get).mockResolvedValue({ id: "line", fiscal_year_id: "fy-1", total_cost: 1 });
  vi.mocked(api.put).mockResolvedValue([]);
  const view = renderHook(() => ({ detail: usePlanningLine("line"), mutation: useUpsertMonthly() }));
  await waitFor(() => expect(view.result.current.detail.line?.total_cost).toBe(1));
  let finish!: (value: unknown) => void;
  vi.mocked(api.get).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  let saved = false;
  let pending!: Promise<void>;
  await act(async () => {
    await view.result.current.mutation.upsert("line", { distribution: [] });
    pending = view.result.current.detail.refetch().then(() => { saved = true; });
  });
  expect(saved).toBe(false);
  expect(api.get).toHaveBeenCalledTimes(2);
  await act(async () => { finish({ id: "line", fiscal_year_id: "fy-1", total_cost: 2 }); await pending; });
  expect(saved).toBe(true);
  expect(view.result.current.detail.line?.total_cost).toBe(2);
  expect(api.get).toHaveBeenCalledTimes(2);
  view.unmount();
});

it("coalesces rapid events and discards an older funding response arriving last", async () => {
  vi.mocked(api.get).mockResolvedValueOnce([{ allocated_amount: 1 }]);
  const pending: Array<(value: unknown) => void> = [];
  const view = renderHook(() => useLineFundingSources("line"));
  await waitFor(() => expect(view.result.current.data?.[0].allocated_amount).toBe(1));
  vi.mocked(api.get).mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
  act(() => { beginPoaMutation("line")(); beginPoaMutation("line")(); });
  await waitFor(() => expect(pending).toHaveLength(1));
  act(() => beginPoaMutation("line")());
  await waitFor(() => expect(pending).toHaveLength(2));
  await act(async () => { pending[1]([{ allocated_amount: 3 }]); });
  await act(async () => { pending[0]([{ allocated_amount: 2 }]); });
  expect(view.result.current.data?.[0].allocated_amount).toBe(3);
  expect(api.get).toHaveBeenCalledTimes(3);
  view.unmount();
});

it.each(["identity", "role"] as const)("reloads active views for %s, never exposes old response", async (change) => {
  const pending: Array<(value: unknown) => void> = [];
  vi.mocked(api.get).mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
  const view = renderHook(() => views("fy-1", 2026));
  await waitFor(() => expect(pending).toHaveLength(4));
  act(() => {
    const current = useAuthStore.getState();
    current.setAuth({ ...current.user, id: change === "identity" ? "replacement" : current.user!.id,
      role: { code: change === "role" ? "ADMIN_SISTEMA" : "GIOF_GESTOR" } } as AuthUser, current.accessToken!);
  });
  await waitFor(() => expect(pending).toHaveLength(8));
  await act(async () => { pending.slice(4).forEach((resolve) => resolve({ current: true })); });
  await act(async () => { pending.slice(0, 4).forEach((resolve) => resolve({ private: true })); });
  Object.values(view.result.current).forEach((resource) => expect(resource.data).toEqual({ current: true }));
  view.unmount();
});

it.each(["update", "delete"] as const)("annual %s refreshes list and its total once, keeps other year untouched", async (kind) => {
  let amount = 10;
  vi.mocked(api.get).mockImplementation(async () => amount ? [{ id: "allocation", fiscal_year_id: "fy-1", total_contribution: amount }] : []);
  vi.mocked(api.patch).mockImplementation(async () => { amount = 20; return { id: "allocation", fiscal_year_id: "fy-1", total_contribution: amount }; });
  vi.mocked(api.delete).mockImplementation(async () => { amount = 0; });
  const view = renderHook(() => ({ list: useFundingSourceAllocations("fy-1"), other: useFundingSourceAllocations("fy-2"), update: useUpdateFundingSourceAllocation("allocation"), remove: useDeleteFundingSourceAllocation() }));
  await waitFor(() => expect(view.result.current.list.data?.[0].total_contribution).toBe(10));
  await act(async () => {
    if (kind === "update") await view.result.current.update.update({ total_contribution: 20 });
    else await view.result.current.remove.remove("allocation");
  });
  await waitFor(() => expect(view.result.current.list.data?.reduce((sum, item) => sum + item.total_contribution, 0)).toBe(kind === "update" ? 20 : 0));
  expect(api.get).toHaveBeenCalledTimes(3);
  expect(view.result.current.other.data?.[0].total_contribution).toBe(10);
  view.unmount();
});

it("actual approved amendment and parent readback refresh the funding child once each", async () => {
  let amount = 10;
  vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/funding-sources") ? [{ allocated_amount: amount }] : {
    id: "line", fiscal_year_id: "fy-1", fundingSources: [{ allocated_amount: amount }],
  });
  vi.mocked(api.patch).mockImplementation(async () => { amount = 20; return { line: { id: "line" } }; });
  const view = renderHook(() => ({ parent: usePlanningLine("line"), child: useLineFundingSources("line"), amend: useApprovedAmendment("line") }));
  await waitFor(() => expect(view.result.current.parent.line?.fundingSources?.[0].allocated_amount).toBe(10));
  await act(async () => {
    await view.result.current.amend.save({} as Parameters<typeof view.result.current.amend.save>[0]);
    await view.result.current.parent.refetch();
  });
  await waitFor(() => expect(view.result.current.child.data?.[0].allocated_amount).toBe(20));
  expect(view.result.current.parent.line?.fundingSources?.[0].allocated_amount).toBe(20);
  expect(api.get).toHaveBeenCalledTimes(4);
  view.unmount();
});
