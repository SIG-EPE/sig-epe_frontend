import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGiofWorkLeaseSet } from "@/hooks/use-giof-work";
import { useRejectApprovedPayment } from "@/hooks/use-requests";
import { api, ApiRequestError } from "@/lib/api-client";
import { clearGiofLeaseCredentials, getGiofMutationHeaders } from "@/lib/giof-work-lease-session";
import { rejectApprovedPayment } from "@/lib/requests";
import type { GiofWorkLease, GiofWorkMetadata } from "@/types/giof-work";
import type { ReviewActionReceipt } from "@/types/requests";

vi.mock("@/lib/api-client", async (importActual) => ({
  ...await importActual<typeof import("@/lib/api-client")>(), api: { post: vi.fn() },
}));
vi.mock("@/lib/query-tags", async (importActual) => ({
  ...await importActual<typeof import("@/lib/query-tags")>(), invalidateRequestDomain: vi.fn(),
}));
const lease: GiofWorkLease = {
  requestId: "request-1", pool: "PAYMENT", ownerId: "actor", assignmentVersion: "7", token: "token",
  expiresAt: "2099-01-01T00:00:00Z", heartbeatAt: "2026-01-01T00:00:00Z", ttlSeconds: 300, heartbeatIntervalSeconds: 60,
};
const work: GiofWorkMetadata = { pool: "PAYMENT", assigneeId: "actor", assignmentVersion: "7", lease: null, canAcquire: true, canEdit: true, readOnly: false };
const receipt: ReviewActionReceipt = { id: "request-1", status: "REJECTED", response: "receipt" };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("prepayment rejection receipt transport and committed lease", () => {
  beforeEach(() => { vi.mocked(api.post).mockReset(); clearGiofLeaseCredentials(); });
  afterEach(() => vi.useRealTimers());

  it.each([undefined, "full", "receipt"] as const)("preserves the helper's %s transport", async (response) => {
    vi.mocked(api.post).mockResolvedValue(receipt);
    await rejectApprovedPayment(lease.requestId, { reason: "  Reason  " }, lease, response);
    expect(api.post).toHaveBeenCalledExactlyOnceWith(`/requests/request-1/reject-payment${response ? `?response=${response}` : ""}`, { reason: "Reason" }, { headers: { "x-giof-assignment-version": "7", "x-giof-lease-token": "token" } });
  });

  it("the action hook requests only the receipt and deduplicates the pending POST", async () => {
    const pending = deferred<ReviewActionReceipt>();
    vi.mocked(api.post).mockReturnValue(pending.promise);
    const { result } = renderHook(() => useRejectApprovedPayment());
    let first!: Promise<ReviewActionReceipt>;
    act(() => {
      first = result.current.rejectApprovedPayment("request-1", { reason: "Reason" }, lease);
      expect(result.current.rejectApprovedPayment("request-1", { reason: "Reason" }, lease)).toBe(first);
    });
    await act(async () => { pending.resolve(receipt); expect(await first).toEqual(receipt); });
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.post).mock.calls[0][0]).toBe("/requests/request-1/reject-payment?response=receipt");
  });

  it("consumes the confirmed PAYMENT lease once, fences a late heartbeat and does no release on close/unmount", async () => {
    vi.useFakeTimers();
    const heartbeat = deferred<GiofWorkLease>();
    const lost = vi.fn();
    vi.mocked(api.post).mockResolvedValueOnce(lease).mockReturnValueOnce(heartbeat.promise);
    const { result, unmount } = renderHook(() => useGiofWorkLeaseSet(lost));
    await act(async () => { await result.current.acquire("request-1", work, ["payment-1"]); });
    const complete = result.current.captureCommittedActionCompletion("request-1");
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    let consumed: boolean[] = [];
    act(() => { consumed = [complete(receipt), complete(receipt)]; });
    expect(consumed).toEqual([true, false]);
    heartbeat.resolve({ ...lease, token: "late" });
    await act(async () => { await heartbeat.promise; await result.current.release("request-1"); });
    expect(result.current.leases).toEqual([]);
    expect(getGiofMutationHeaders("/request-payments/payment-1/details", "PATCH")).toBeUndefined();
    unmount();
    expect(lost).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.post).mock.calls.some(([path]) => path === "/giof-work/leases/release")).toBe(false);
  });

  it.each(["auth", "same-token-pending", "id", "status", "pool"])("does not consume another lease or unproven command: %s", async (change) => {
    vi.mocked(api.post).mockResolvedValue(lease);
    const { result } = renderHook(() => useGiofWorkLeaseSet());
    await act(async () => { await result.current.acquire("request-1", work); });
    const complete = result.current.captureCommittedActionCompletion("request-1");
    if (change === "auth") clearGiofLeaseCredentials();
    if (change === "same-token-pending") {
      act(() => result.current.clearLocal());
      const pending = deferred<GiofWorkLease>();
      vi.mocked(api.post).mockReturnValueOnce(pending.promise);
      let acquired!: Promise<GiofWorkLease>;
      act(() => { acquired = result.current.acquire("request-1", work); complete(receipt); });
      await act(async () => { pending.resolve(lease); await acquired; });
    }
    if (change === "pool") {
      act(() => result.current.clearLocal());
      vi.mocked(api.post).mockResolvedValue({ ...lease, pool: "REQUEST" });
      await act(async () => { await result.current.acquire("request-1", { ...work, pool: "REQUEST" }); });
    }
    let consumed: boolean | undefined;
    act(() => { consumed = complete({ ...receipt, ...(change === "id" ? { id: "other" } : {}), ...(change === "status" ? { status: "APPROVED" as const } : {}) }); });
    expect(consumed).toBe(false);
    expect(result.current.leases).toHaveLength(1);
  });

  it("does not swallow an unacknowledged foreign 409", async () => {
    vi.useFakeTimers();
    const lost = vi.fn();
    vi.mocked(api.post).mockResolvedValueOnce(lease).mockRejectedValueOnce(new ApiRequestError(409, { statusCode: 409, code: "GIOF_LEASE_FOREIGN", message: "Foreign", error: "Conflict", timestamp: "2026-01-01", path: "/giof-work/leases/heartbeat" })).mockResolvedValue({ released: true });
    const { result } = renderHook(() => useGiofWorkLeaseSet(lost));
    await act(async () => { await result.current.acquire("request-1", work); });
    result.current.captureCommittedActionCompletion("request-1");
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(result.current.leases).toEqual([]);
  });
});
