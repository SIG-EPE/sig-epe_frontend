import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApprovedAmendment } from "../use-approved-amendment";
import { useAuthStore } from "@/stores/auth-store";
import { editorBaseFixture } from "@/test-utils/editor-planning";
import type { PlanningLine } from "@/types/budget";

const line: PlanningLine = {
  id: "synthetic-line", fiscal_year_id: "fy", organizational_unit_id: "ou", budget_category_id: "cat",
  planning_type: "GESTION", status: "APPROVED", resource_description: "Recurso sintético", currency: "USD",
  unit_price: 100, quantity: 1, total_cost: 100, unit_price_decimal: "100.00", quantity_decimal: "1.00",
  created_by: "synthetic-actor", created_at: "2026-01-01", updated_at: "2026-01-01",
};
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ data: editorBaseFixture(line) }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.setState({ accessToken: "synthetic-editor-test-token" });
});
afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ accessToken: null }); });

describe("approved editor real HTTP client", () => {
  it.each([false, true])("uses one authenticated fresh detail request with source authority=%s", async (source) => {
    const { result } = renderHook(() => useApprovedAmendment(line.id, source));
    const controller = new AbortController();
    const snapshot = await result.current.readEditorSnapshot(controller.signal);
    expect(snapshot).toMatchObject({ id: line.id, currency: "USD", unit_price_decimal: "100.00", amendment_revision: "4" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(url).pathname + new URL(url).search).toBe(`/budget/planning-lines/synthetic-line?view=detail${source ? "&measure_authority=source" : ""}`);
    expect(options).toMatchObject({ cache: "no-store", credentials: "include", signal: controller.signal });
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer synthetic-editor-test-token");
    expect(snapshot).not.toHaveProperty("unit_price");
  });

  it("keeps the existing default FULL reader contract for other consumers", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: line }), { status: 200 }));
    const { result } = renderHook(() => useApprovedAmendment(line.id));
    expect(await result.current.readDetail()).toEqual(line);
    expect(new URL(fetchMock.mock.calls[0][0]).search).toBe("");
  });

  it("forwards cancellation to the real HTTP client and rejects a late response", async () => {
    const { result } = renderHook(() => useApprovedAmendment(line.id));
    const controller = new AbortController();
    controller.abort();
    await expect(result.current.readEditorSnapshot(controller.signal)).rejects.toThrow();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });
});
