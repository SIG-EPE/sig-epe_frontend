import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUpdateDraftPlanningLineCost } from "../use-budget";

const mocks = vi.hoisted(() => ({
  patch: vi.fn(),
  invalidate: vi.fn(),
  invalidatePrefix: vi.fn(),
  namespace: "draft-cost:user-1:GIOF_GESTOR",
}));
vi.mock("@/lib/api-client", () => ({
  api: { patch: mocks.patch },
  ApiRequestError: class extends Error {},
}));
vi.mock("@/lib/query-cache", () => ({
  invalidateQueryTag: mocks.invalidate,
  invalidateQueryPrefix: mocks.invalidatePrefix,
  getQueryCacheAuthNamespace: () => mocks.namespace,
}));

describe("draft cost PATCH", () => {
  beforeEach(() => {
    mocks.patch.mockReset();
    mocks.invalidate.mockReset();
    mocks.invalidatePrefix.mockReset();
    mocks.namespace = "draft-cost:user-1:GIOF_GESTOR";
  });

  it("uses ordinary line PATCH with numeric bases, not approved amendment", async () => {
    mocks.patch.mockResolvedValue({ id: "line-1" });
    const { result } = renderHook(() =>
      useUpdateDraftPlanningLineCost("line-1"),
    );
    await act(async () => {
      await result.current.update({ unit_price: 12.5, quantity: 3 });
    });
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith(
      "/budget/planning-lines/line-1",
      { unit_price: 12.5, quantity: 3 },
    );
    expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith("poa");
    expect(mocks.invalidatePrefix.mock.calls).toEqual([
      [["budget", "balance"]],
      [["budget", "funding-source-allocations"]],
      [["dashboard", "budget-execution"]],
      [["dashboard", "org-unit-execution"]],
      [["dashboard", "org-unit-execution-options"]],
    ]);
  });

  it.each(["draft-cost:user-2:GIOF_GESTOR", "draft-cost:user-1:ADMIN_SISTEMA"])(
    "does not publish a completed PATCH into changed session %s",
    async (nextNamespace) => {
      let finish!: (value: { id: string }) => void;
      mocks.patch.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      const { result } = renderHook(() => useUpdateDraftPlanningLineCost("line-1"));
      let pending!: ReturnType<typeof result.current.update>;
      act(() => {
        pending = result.current.update({ unit_price: 12.5, quantity: 3 });
      });
      mocks.namespace = nextNamespace;
      await act(async () => {
        finish({ id: "line-1" });
        await pending;
      });
      expect(mocks.patch).toHaveBeenCalledTimes(1);
      expect(mocks.invalidate).not.toHaveBeenCalled();
      expect(mocks.invalidatePrefix).not.toHaveBeenCalled();
      expect(result.current.isLoading).toBe(false);
    },
  );
});
