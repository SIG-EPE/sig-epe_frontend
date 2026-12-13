import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPaymentQueuePath,
  getRequestReviewPath,
  getRequestReviewQueryKey,
  getRenditionCountsPath,
  getRenditionsPath,
  getRequestsPath,
  getSettlementContextPath,
  getStartAdvanceSettlementPath,
  invalidateRequestCaches,
  useRejectApprovedPayment,
  useBulkMarkPaid,
  useCompletePaymentDetails,
  useHydrateRequestPlanningLines,
  useRegisterPayment,
  useRequestReview,
  usePaymentQueue,
  useRequestDocuments,
  useRequestPlanningLineFacets,
  useRequestPlanningLineSearch,
  useRequestReceiptReviews,
  useUpdateRequestReceiptReview,
  useRetryRequestReceiptOcr,
  useRequestRenditionReport,
  useRequestRenditionReportActions,
  useUploadRequestDocument,
  RENDITION_ACTION_TIMEOUT_MS,
  useRenditionsInbox,
  useSettlementContext,
  useStartAdvanceSettlement,
  useSubmitRequest,
} from "@/hooks/use-requests";
import { api, ApiRequestError } from "@/lib/api-client";
import { useRequestDetail } from "@/hooks/use-request-detail";
import { makeDetail } from "@/components/requests/__tests__/fixtures/detail-fixtures";
import * as queryTags from "@/lib/query-tags";
import { clearQueryCache } from "@/lib/query-cache";
import { parseRenditionsQueueUrl } from "@/lib/queue-filters/renditions";
import { GIOF_WORK_POOL, type GiofWorkLease } from "@/types/giof-work";
import {
  RENDITION_BUCKET,
  RENDITION_SORT_DIRECTION,
  RENDITION_SORT_FIELD,
  RENDITION_STATUS,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type PaymentQueueFilters,
  type RequestPlanningLineFacetsResponse,
  type RequestPlanningLineHydrateResponse,
  type RequestPlanningLineSearchResponse,
  type RequestReviewResponse,
  type PaymentQueueResponse,
  type RenditionsInboxResponse,
  type RenditionStatus,
  type RequestStatus,
  type RequestReceiptReview,
  type UpdateRequestReceiptReviewInput,
} from "@/types/requests";

vi.mock("@/lib/api-client", () => ({
  ApiRequestError: class ApiRequestError extends Error {
    constructor(
      public status: number,
      public body: Record<string, unknown>,
    ) {
      super(typeof body.message === "string" ? body.message : "API error");
    }
  },
  api: {
    get: vi.fn(),
    post: vi.fn(),
    postForm: vi.fn(),
    patchForm: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function makeRenditionsInboxResponse(total: number): RenditionsInboxResponse {
  return {
    renditions: [],
    total,
    page: 1,
    limit: 20,
    counts: {
      OBSERVED: 0,
      PENDING: 0,
      OVERDUE: 0,
      IN_REVIEW: 0,
      SETTLED: 0,
    },
    summary: { count: total },
    facets: {
      status: {
        excluded_filters: ["status"],
        counts: {
          OBSERVED: 0,
          PENDING: 0,
          OVERDUE: 0,
          IN_REVIEW: 0,
          SETTLED: 0,
        },
      },
      deadline_bucket: {
        excluded_filters: ["deadline_bucket"],
        counts: { none: 0, due_today: 0, due_soon: 0, overdue: 0 },
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearQueryCache();
  vi.useRealTimers();
});

describe("submit/start action receipts", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([undefined, "full", "receipt"] as const)("submit selector %s preserves public FULL default and invalidates on success", async response => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const payload = response === "receipt" ? { id: "submitted-id", status: REQUEST_STATUS.SUBMITTED, response: "receipt" } : makeRequest();
    vi.mocked(api.post).mockResolvedValueOnce(payload);
    const { result } = renderHook(() => useSubmitRequest(response));
    await act(async () => { expect(await result.current.submitRequest("request-1")).toEqual(payload); });
    expect(api.post).toHaveBeenCalledExactlyOnceWith(`/requests/request-1/submit${response === "receipt" ? "?response=receipt" : ""}`);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
  });

  it("start receipt returns new settlement identity and does not fetch FULL", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const receipt = { id: "new-settlement", status: REQUEST_STATUS.OBSERVED, response: "receipt" };
    vi.mocked(api.post).mockResolvedValueOnce(receipt);
    const { result } = renderHook(() => useStartAdvanceSettlement("receipt"));
    await act(async () => { expect(await result.current.startAdvanceSettlement("advance-1")).toEqual(receipt); });
    expect(api.post).toHaveBeenCalledExactlyOnceWith("/requests/advance-1/start-advance-settlement?response=receipt");
    expect(api.get).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
  });

  it.each(["submit", "start"] as const)("%s uncertain failure is propagated without retry or success invalidation", async action => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const failure = new Error("connection lost after POST");
    vi.mocked(api.post).mockRejectedValueOnce(failure);
    const { result } = renderHook(() => {
      const submit = useSubmitRequest("receipt");
      const start = useStartAdvanceSettlement("receipt");
      return action === "submit" ? { run: submit.submitRequest, isLoading: submit.isLoading } : { run: start.startAdvanceSettlement, isLoading: start.isLoading };
    });
    await act(async () => { await expect(result.current.run("source-1")).rejects.toBe(failure); });
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });
});

describe("receipt allocation PATCH", () => {
  beforeEach(() => {
    vi.mocked(api.patch).mockReset();
  });
  const review = {
    receipt: { id: "receipt-1", request_allocation_id: "settlement-poa" },
  } as RequestReceiptReview;

  it("forwards the settlement allocation and optional signal, invalidating request queries", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const controller = new AbortController();
    const input: UpdateRequestReceiptReviewInput = {
      request_allocation_id: "settlement-poa",
    };
    vi.mocked(api.patch).mockResolvedValueOnce(review);
    const { result } = renderHook(() => useUpdateRequestReceiptReview());
    await act(async () => {
      expect(
        await result.current.updateReceiptReview(
          "request-1", "receipt-1", input, controller.signal,
        ),
      ).toBe(review);
    });
    expect(api.patch).toHaveBeenCalledWith(
      "/requests/request-1/receipts/receipt-1", input,
      { signal: controller.signal },
    );
    expect(invalidate).toHaveBeenCalledOnce();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("preserves existing three-argument callers", async () => {
    vi.mocked(api.patch).mockResolvedValueOnce(review);
    const { result } = renderHook(() => useUpdateRequestReceiptReview());
    await act(async () => {
      await result.current.updateReceiptReview("request-1", "receipt-1", {
        amount: 42,
      });
    });
    expect(api.patch).toHaveBeenCalledWith(
      "/requests/request-1/receipts/receipt-1", { amount: 42 },
    );
  });

  it("does not dispatch an already aborted operation", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const { result } = renderHook(() => useUpdateRequestReceiptReview());
    await act(async () => {
      await expect(
        result.current.updateReceiptReview(
          "request-1", "receipt-1", {}, AbortSignal.abort(),
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
    });
    expect(api.patch).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it.each(["success", "failure"])("suppresses late canceled %s without touching newer loading state or cache", async (outcome) => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const old = deferred<RequestReceiptReview>();
    const current = deferred<RequestReceiptReview>();
    vi.mocked(api.patch)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const controller = new AbortController();
    const { result } = renderHook(() => useUpdateRequestReceiptReview());
    let first!: Promise<unknown>;
    act(() => {
      first = result.current
        .updateReceiptReview("request-1", "receipt-1", {}, controller.signal)
        .catch((error: unknown) => error);
    });
    act(() => controller.abort());
    expect(result.current.isLoading).toBe(false);
    let second!: Promise<RequestReceiptReview>;
    act(() => {
      second = result.current.updateReceiptReview("request-1", "receipt-2", {});
    });
    await act(async () => {
      if (outcome === "success") old.resolve(review);
      else old.reject(new Error("late failure"));
      expect(await first).toMatchObject({ name: "AbortError" });
    });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.error).toBeNull();
    expect(invalidate).not.toHaveBeenCalled();
    await act(async () => {
      current.resolve(review);
      await second;
    });
    expect(invalidate).toHaveBeenCalledOnce();
    expect(result.current.isLoading).toBe(false);
  });

  it("suppresses stale success after unmount", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const pending = deferred<RequestReceiptReview>();
    vi.mocked(api.patch).mockReturnValueOnce(pending.promise);
    const { result, unmount } = renderHook(() => useUpdateRequestReceiptReview());
    let operation!: Promise<unknown>;
    act(() => {
      operation = result.current
        .updateReceiptReview("request-1", "receipt-1", {})
        .catch((error: unknown) => error);
    });
    unmount();
    pending.resolve(review);
    expect(await operation).toMatchObject({ name: "AbortError" });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does not let a superseded operation publish success or clear newer loading", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const old = deferred<RequestReceiptReview>();
    const current = deferred<RequestReceiptReview>();
    vi.mocked(api.patch)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const { result } = renderHook(() => useUpdateRequestReceiptReview());
    let first!: Promise<unknown>;
    let second!: Promise<RequestReceiptReview>;
    act(() => {
      first = result.current
        .updateReceiptReview("request-1", "receipt-1", {})
        .catch((error: unknown) => error);
      second = result.current.updateReceiptReview("request-2", "receipt-2", {});
    });
    await act(async () => {
      old.resolve(review);
      expect(await first).toMatchObject({ name: "AbortError" });
    });
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(true);
    await act(async () => {
      current.resolve(review);
      await second;
    });
    expect(invalidate).toHaveBeenCalledOnce();
    expect(result.current.isLoading).toBe(false);
  });

  it("retains active failure reporting without refreshing successful queries", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const failure = new Error("allocation rejected");
    vi.mocked(api.patch).mockRejectedValueOnce(failure);
    const { result } = renderHook(() => useUpdateRequestReceiptReview());
    await act(async () => {
      await expect(
        result.current.updateReceiptReview("request-1", "receipt-1", {}),
      ).rejects.toBe(failure);
    });
    expect(result.current.error).toBe(failure);
    expect(result.current.isLoading).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("receipt OCR retry", () => {
  it("performs exactly one synchronous retry and exposes the terminal response", async () => {
    const terminal = {
      receipt: { id: "receipt-1", ocr_status: "REQUIRES_REVIEW" },
    };
    vi.mocked(api.post).mockResolvedValueOnce(terminal);
    const { result } = renderHook(() => useRetryRequestReceiptOcr());

    let response: unknown;
    await act(async () => {
      response = await result.current.retryReceiptOcr(
        "request-1",
        "receipt-1",
        "scan_too_blurry",
      );
    });

    expect(api.post).toHaveBeenCalledOnce();
    expect(api.post).toHaveBeenCalledWith(
      "/requests/request-1/receipts/receipt-1/retry-ocr",
      { reason: "scan_too_blurry" },
    );
    expect(response).toBe(terminal);
    expect(result.current.isLoading).toBe(false);
  });

  it("prevents duplicate submission while the synchronous retry is running", async () => {
    const request = deferred<never>();
    vi.mocked(api.post).mockReturnValueOnce(request.promise);
    const { result } = renderHook(() => useRetryRequestReceiptOcr());

    let first!: Promise<unknown>;
    act(() => {
      first = result.current.retryReceiptOcr("request-1", "receipt-1");
    });
    await waitFor(() => expect(result.current.isLoading).toBe(true));
    await expect(
      result.current.retryReceiptOcr("request-1", "receipt-1"),
    ).rejects.toThrow("OCR_RETRY_IN_PROGRESS");
    expect(api.post).toHaveBeenCalledOnce();
    request.reject(new Error("timeout"));
    await expect(first).rejects.toThrow("timeout");
  });
});

function makePlanningLineSearchResponse(
  id: string,
): RequestPlanningLineSearchResponse {
  return {
    items: [
      {
        id,
        line_code: `POA-${id}`,
        resource_description: id,
        planning_type: "PROGRAMA",
        fiscal_year: { id: "fy-1", year: 2026 },
        org_unit: { id: "org-1", name: "Operaciones", code: "OPS" },
        program: null,
        component: null,
        operative_action: null,
        category: null,
        territory: null,
      },
    ],
    total: 1,
    page: 1,
    limit: 25,
    has_more: false,
  };
}

describe("planning line lazy search", () => {
  it("does not fetch without intent or with one character", async () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(
      ({ search, enabled }) =>
        useRequestPlanningLineSearch({ search }, enabled),
      { initialProps: { search: "", enabled: false } },
    );

    rerender({ search: "p", enabled: false });
    await act(async () => vi.advanceTimersByTime(350));

    expect(api.get).not.toHaveBeenCalled();
  });

  it("debounces 300 ms and discards an obsolete response", async () => {
    vi.useFakeTimers();
    const oldRequest = deferred<RequestPlanningLineSearchResponse>();
    const currentRequest = deferred<RequestPlanningLineSearchResponse>();
    vi.mocked(api.get)
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(currentRequest.promise);
    const { result, rerender } = renderHook(
      ({ search, enabled }) =>
        useRequestPlanningLineSearch({ search }, enabled),
      { initialProps: { search: "old-term-4267", enabled: false } },
    );

    await act(async () => vi.advanceTimersByTime(300));
    rerender({ search: "old-term-4267", enabled: true });
    expect(api.get).toHaveBeenCalledTimes(1);
    rerender({ search: "new-term-4267", enabled: true });
    await act(async () => vi.advanceTimersByTime(300));
    expect(api.get).toHaveBeenCalledTimes(2);

    await act(async () => {
      currentRequest.resolve(makePlanningLineSearchResponse("current"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.items[0]?.id).toBe("current");
    await act(async () => {
      oldRequest.resolve(makePlanningLineSearchResponse("obsolete"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.items[0]?.id).toBe("current");
    expect(vi.mocked(api.get).mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("preserves prior results when load-more fails and retries only that page without duplicates", async () => {
    const firstPage = makePlanningLineSearchResponse("line-1");
    firstPage.total = 2;
    firstPage.has_more = true;
    const secondPage = makePlanningLineSearchResponse("line-1");
    secondPage.items.push(makePlanningLineSearchResponse("line-2").items[0]);
    secondPage.total = 2;
    secondPage.page = 2;

    vi.mocked(api.get)
      .mockResolvedValueOnce(firstPage)
      .mockRejectedValueOnce(new Error("No se pudo cargar la siguiente página"))
      .mockResolvedValueOnce(secondPage);

    const { result } = renderHook(() =>
      useRequestPlanningLineSearch({ search: "page-failure-4277" }, true),
    );
    await waitFor(() =>
      expect(result.current.items.map((item) => item.id)).toEqual(["line-1"]),
    );

    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.error?.message).toBe(
        "No se pudo cargar la siguiente página",
      ),
    );
    expect(result.current.items.map((item) => item.id)).toEqual(["line-1"]);

    act(() => result.current.retry());
    await waitFor(() =>
      expect(result.current.items.map((item) => item.id)).toEqual([
        "line-1",
        "line-2",
      ]),
    );
    expect(result.current.error).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(vi.mocked(api.get).mock.calls.map(([path]) => path)).toEqual([
      expect.stringContaining("page=1"),
      expect.stringContaining("page=2"),
      expect.stringContaining("page=2"),
    ]);
  });

  it("caches facets by ancestor filters and invalidates them with the POA domain", async () => {
    const first: RequestPlanningLineFacetsResponse = {
      org_units: [{ id: "org-parent", code: "P", name: "Parent" }],
      planning_types: ["PROGRAMA"],
      programs: [],
      components: [],
      operative_actions: [],
      categories: [],
      territories: [],
    };
    const second = { ...first, planning_types: ["PROYECTO"] };
    vi.mocked(api.get)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    const filters = { org_unit_id: "org-parent", scope: "hierarchy" as const };
    const firstRender = renderHook(() =>
      useRequestPlanningLineFacets(filters, true),
    );
    await waitFor(() =>
      expect(firstRender.result.current.data?.planning_types).toEqual([
        "PROGRAMA",
      ]),
    );
    firstRender.unmount();

    const cachedRender = renderHook(() =>
      useRequestPlanningLineFacets(filters, true),
    );
    await waitFor(() =>
      expect(cachedRender.result.current.data?.planning_types).toEqual([
        "PROGRAMA",
      ]),
    );
    expect(api.get).toHaveBeenCalledTimes(1);
    cachedRender.unmount();

    invalidateRequestCaches();
    const refreshedRender = renderHook(() =>
      useRequestPlanningLineFacets(filters, true),
    );
    await waitFor(() =>
      expect(refreshedRender.result.current.data?.planning_types).toEqual([
        "PROYECTO",
      ]),
    );
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("hydrates selected out-of-page lines, reports unavailable ids, and preserves selection across retry", async () => {
    const hydrated: RequestPlanningLineHydrateResponse = {
      items: makePlanningLineSearchResponse("selected-out-of-page").items,
      unavailable_ids: ["unavailable-id"],
    };
    vi.mocked(api.post)
      .mockResolvedValueOnce(hydrated)
      .mockRejectedValueOnce(new Error("temporary hydrate failure"))
      .mockResolvedValueOnce(hydrated);
    const { result } = renderHook(() =>
      useHydrateRequestPlanningLines([
        "selected-out-of-page",
        "unavailable-id",
      ]),
    );

    await waitFor(() =>
      expect(result.current.items[0]?.id).toBe("selected-out-of-page"),
    );
    expect(result.current.unavailableIds).toEqual(["unavailable-id"]);

    act(() => result.current.retry());
    await waitFor(() =>
      expect(result.current.error?.message).toBe("temporary hydrate failure"),
    );
    expect(result.current.items[0]?.id).toBe("selected-out-of-page");

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.items[0]?.id).toBe("selected-out-of-page");
    expect(api.post).toHaveBeenCalledTimes(3);
  });
});

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (
    selector: (state: {
      isLoading: boolean;
      accessToken: string | null;
    }) => unknown,
  ) => selector({ isLoading: false, accessToken: "token" }),
}));

function makeRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "settlement-1",
    request_code: "REXAN-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Rendición",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budget_month: 1,
    organizational_unit_id: null,
    scheduled_rendition_at: null,
    related_request_id: "advance-1",
    supplier_ruc: null,
    supplier_name: null,
    document_type: null,
    has_associated_contract: false,
    beneficiary_name: null,
    beneficiary_document_type: null,
    beneficiary_document_number: null,
    bank_code: null,
    bank_name: null,
    account_type: null,
    bank_account: null,
    bank_cci: null,
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-05-01T10:00:00.000Z",
    updated_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makePaymentLease(requestId: string): GiofWorkLease {
  return {
    pool: GIOF_WORK_POOL.PAYMENT,
    requestId,
    ownerId: "giof-user-1",
    token: "payment-lease-token",
    assignmentVersion: "7",
    heartbeatAt: "2026-08-27T10:00:00.000Z",
    expiresAt: "2099-12-31T23:59:59.999Z",
    ttlSeconds: 300,
    heartbeatIntervalSeconds: 60,
  };
}

describe("request hook URL helpers", () => {
  it("builds the additive review endpoint and a stable canonical query key", () => {
    const filters = {
      search: " SOL-2026 ",
      status: REQUEST_STATUS.SUBMITTED,
      page: 1,
      limit: 20,
    } as const;

    expect(getRequestReviewPath(filters)).toBe(
      "/requests/review?status=SUBMITTED&search=SOL-2026",
    );
    expect(getRequestReviewQueryKey(filters)).toEqual(
      getRequestReviewQueryKey({
        limit: 20,
        page: 1,
        status: REQUEST_STATUS.SUBMITTED,
        search: "SOL-2026",
      }),
    );
  });

  it("uses only GET /requests/review and aborts a stale filter request", async () => {
    const first = deferred<RequestReviewResponse>();
    const secondResponse: RequestReviewResponse = {
      requests: [],
      total: 0,
      page: 1,
      limit: 20,
      summary: {
        count: 0,
        requested_amount_by_currency: {},
        status_counts: {},
      },
    };
    vi.mocked(api.get)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(secondResponse);
    const { result, rerender } = renderHook(
      ({ status }: { status: RequestStatus }) => useRequestReview({ status }),
      { initialProps: { status: REQUEST_STATUS.SUBMITTED as RequestStatus } },
    );

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    const firstSignal = vi.mocked(api.get).mock.calls[0]?.[1]?.signal;
    rerender({ status: REQUEST_STATUS.OBSERVED });

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(firstSignal?.aborted).toBe(true);
    expect(vi.mocked(api.get).mock.calls.map(([path]) => path)).toEqual([
      "/requests/review?status=SUBMITTED",
      "/requests/review?status=OBSERVED",
    ]);
    await waitFor(() => expect(result.current.summary?.count).toBe(0));
  });

  it("does not retry the review route after a server filter rejection", async () => {
    vi.mocked(api.get).mockRejectedValueOnce(
      new Error("invalid review filter"),
    );
    const { result } = renderHook(() =>
      useRequestReview({
        work_scope: "assignee",
        assignee_id: "123e4567-e89b-12d3-a456-426614174001",
      }),
    );

    await waitFor(() =>
      expect(result.current.error?.message).toBe("invalid review filter"),
    );
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(
      "/requests/review?work_scope=assignee&assignee_id=123e4567-e89b-12d3-a456-426614174001",
      { signal: expect.any(AbortSignal) },
    );
  });

  it("serializa filtros multiestado para la bandeja de revisión", () => {
    expect(
      getRequestsPath({
        page: 2,
        limit: 10,
        statuses: [
          REQUEST_STATUS.SUBMITTED,
          REQUEST_STATUS.IN_VALIDATION,
          REQUEST_STATUS.OBSERVED,
        ],
        search: "SOL-2026",
      }),
    ).toBe(
      "/requests?page=2&limit=10&statuses=SUBMITTED%2CIN_VALIDATION%2COBSERVED&search=SOL-2026",
    );
  });

  it("pide los conteos por estado solo cuando se solicitan", () => {
    expect(getRequestsPath({ scope: "mine", with_status_counts: true })).toBe(
      "/requests?scope=mine&with_status_counts=true",
    );
    expect(getRequestsPath({ scope: "mine", with_status_counts: false })).toBe(
      "/requests?scope=mine",
    );
  });

  it("serializa fecha exacta de historial como rango inclusivo del mismo día", () => {
    expect(
      getRequestsPath({
        scope: "history",
        date_field: "updated_at",
        date_from: "2026-06-01",
        date_to: "2026-06-01",
      }),
    ).toBe(
      "/requests?date_from=2026-06-01&date_to=2026-06-01&date_field=updated_at&scope=history",
    );
  });

  it("serializa la cola de pagos explícita por estado", () => {
    expect(
      getPaymentQueuePath({ status: REQUEST_STATUS.PAID, page: 1, limit: 20 }),
    ).toBe("/requests/payment-queue?page=1&limit=20&status=PAID");
  });

  it("serializa el contrato allowlisted completo de Payment sin perder precisión", () => {
    expect(
      getPaymentQueuePath({
        page: 3,
        limit: 20,
        status: REQUEST_STATUS.PAID,
        search: "REXAN 2026",
        work_scope: "assignee",
        assignee_id: "123e4567-e89b-12d3-a456-426614174001",
        approved_from: "2026-08-01",
        approved_to: "2026-08-10",
        paid_from: "2026-08-11",
        paid_to: "2026-08-28",
        source_account_key: "BCP_PEN",
        completeness: "complete",
        drive_status: "SUCCEEDED",
        rexan_status: "CREATED",
        currency: REQUEST_CURRENCY.PEN,
        amount_min: "10.00",
        amount_max: "2500.50",
        sort: "payable_amount_desc",
      }),
    ).toBe(
      "/requests/payment-queue?page=3&limit=20&status=PAID&search=REXAN+2026&work_scope=assignee&assignee_id=123e4567-e89b-12d3-a456-426614174001&approved_from=2026-08-01&approved_to=2026-08-10&paid_from=2026-08-11&paid_to=2026-08-28&source_account_key=BCP_PEN&completeness=complete&drive_status=SUCCEEDED&rexan_status=CREATED&currency=PEN&amount_min=10.00&amount_max=2500.50&sort=payable_amount_desc",
    );
  });

  it("serializa el historial de pagos rechazados y sus fechas inclusivas", () => {
    expect(
      getPaymentQueuePath({
        status: REQUEST_STATUS.REJECTED,
        rejected_from: "2026-09-01",
        rejected_to: "2026-09-15",
        page: 2,
        limit: 50,
        sort: "queue_date_asc",
      }),
    ).toBe(
      "/requests/payment-queue?page=2&limit=50&status=REJECTED&rejected_from=2026-09-01&rejected_to=2026-09-15&sort=queue_date_asc",
    );
  });

  it("expone el summary exacto devuelto por Payment y no reintenta sin work filters", async () => {
    const response: PaymentQueueResponse = {
      requests: [],
      total: 2,
      page: 1,
      limit: 20,
      summary: {
        count: 2,
        payable_amount_by_currency: { PEN: "270.00" },
        status_counts: { PAID: 2 },
      },
    };
    vi.mocked(api.get).mockResolvedValueOnce(response);

    const { result } = renderHook(() =>
      usePaymentQueue({
        status: REQUEST_STATUS.PAID,
        completeness: "complete",
      }),
    );

    await waitFor(() => expect(result.current.summary?.count).toBe(2));
    expect(result.current.summary?.payable_amount_by_currency.PEN).toBe(
      "270.00",
    );
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("resuelve APPROVED al volver rápido desde PAID con api.get sensible al signal", async () => {
    const approved = deferred<PaymentQueueResponse>();
    const paid = deferred<PaymentQueueResponse>();
    const approvedSignals: AbortSignal[] = [];
    vi.mocked(api.get).mockImplementation(
      (path: string, options?: RequestInit) => {
        const signal = options?.signal as AbortSignal;
        const pending = path.includes("status=PAID") ? paid : approved;
        if (!path.includes("status=PAID")) approvedSignals.push(signal);
        return new Promise((resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
          pending.promise.then(resolve, reject);
        });
      },
    );
    const { result, rerender } = renderHook(
      ({ status }: { status: NonNullable<PaymentQueueFilters["status"]> }) =>
        usePaymentQueue({ status }),
      {
        initialProps: {
          status: REQUEST_STATUS.APPROVED as NonNullable<
            PaymentQueueFilters["status"]
          >,
        },
      },
    );

    rerender({ status: REQUEST_STATUS.PAID });
    expect(api.get).toHaveBeenCalledTimes(2);
    rerender({ status: REQUEST_STATUS.APPROVED });

    await act(async () => {
      approved.resolve({
        requests: [],
        total: 7,
        page: 1,
        limit: 20,
        summary: {
          count: 7,
          payable_amount_by_currency: {},
          status_counts: {},
        },
      });
      await approved.promise;
    });

    await waitFor(() => expect(result.current.total).toBe(7));
    expect(approvedSignals).toHaveLength(1);
    expect(approvedSignals[0]?.aborted).toBe(false);

    await act(async () => {
      paid.resolve({
        requests: [],
        total: 3,
        page: 1,
        limit: 20,
        summary: {
          count: 3,
          payable_amount_by_currency: {},
          status_counts: {},
        },
      });
      await paid.promise;
    });
  });

  it("serializa filtros de datos pendientes de pago", () => {
    expect(
      getPaymentQueuePath({
        status: REQUEST_STATUS.PAID,
        pending_proof: true,
        pending_details: false,
        page: 1,
        limit: 20,
      }),
    ).toBe(
      "/requests/payment-queue?page=1&limit=20&status=PAID&pending_proof=true&pending_details=false",
    );
  });

  it("serializa el predicado autoritativo de datos pendientes", () => {
    expect(
      getPaymentQueuePath({ pending_data: true, page: 2, limit: 20 }),
    ).toBe("/requests/payment-queue?page=2&limit=20&pending_data=true");
  });

  it("construye la ruta para iniciar una rendición de anticipo", () => {
    expect(getStartAdvanceSettlementPath("advance-1")).toBe(
      "/requests/advance-1/start-advance-settlement",
    );
  });

  it("construye la ruta para cargar contexto de rendición", () => {
    expect(getSettlementContextPath("settlement-1")).toBe(
      "/requests/settlement-1/settlement-context",
    );
  });

  it("serializa el contrato canónico S5 de bandeja de rendiciones y aliases compatibles", () => {
    expect(
      getRenditionsPath({
        page: 2,
        limit: 10,
        status: RENDITION_STATUS.OVERDUE,
        deadline_bucket: RENDITION_BUCKET.DUE_SOON,
        search: "REXAN",
        deadline_from: "2026-06-01",
        deadline_to: "2026-06-30",
        sort: RENDITION_SORT_FIELD.PAID_AT,
        direction: RENDITION_SORT_DIRECTION.DESC,
      }),
    ).toBe(
      "/requests/renditions?page=2&limit=10&status=OVERDUE&search=REXAN&deadline_from=2026-06-01&deadline_to=2026-06-30&deadline_bucket=due_soon&sort=paid_at&direction=desc",
    );
    expect(
      getRenditionCountsPath({
        search: "SOL-2026",
        sort: RENDITION_SORT_FIELD.DUE_DATE,
      }),
    ).toBe("/requests/renditions/counts?search=SOL-2026&sort=due_date");
    expect(
      getRenditionsPath({
        due_from: "2026-05-01",
        bucket: RENDITION_BUCKET.DUE_SOON,
      }),
    ).toBe("/requests/renditions?due_from=2026-05-01&bucket=due_soon");
  });

  it("expone summary exacto y facets explícitas desde la misma respuesta S5", async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      renditions: [],
      total: 1,
      page: 1,
      limit: 20,
      counts: {},
      summary: { count: 1 },
      facets: {
        status: { excluded_filters: ["status"], counts: { PENDING: 4 } },
        deadline_bucket: {
          excluded_filters: ["deadline_bucket"],
          counts: { due_soon: 3 },
        },
      },
    });

    const { result } = renderHook(() =>
      useRenditionsInbox({ status: RENDITION_STATUS.PENDING }),
    );

    await waitFor(() => expect(result.current.summary?.count).toBe(1));
    expect(result.current.facets?.status.excluded_filters).toEqual(["status"]);
    expect(result.current.facets?.deadline_bucket.counts.due_soon).toBe(3);
    expect(api.get).toHaveBeenCalledWith(
      "/requests/renditions?status=PENDING",
      expect.any(Object),
    );
  });

  it("mantiene la consulta Renditions al reemplazar aliases por la URL canónica equivalente", async () => {
    const pending = deferred<RenditionsInboxResponse>();
    let requestSignal: AbortSignal | undefined;
    vi.mocked(api.get).mockImplementation(
      (_path: string, options?: RequestInit) => {
        requestSignal = options?.signal as AbortSignal;
        return new Promise((resolve, reject) => {
          requestSignal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
          pending.promise.then(resolve, reject);
        });
      },
    );
    const aliasFilters = parseRenditionsQueueUrl(
      new URLSearchParams(
        "status=ALL&bucket=due_soon&due_from=2026-06-01&page=2",
      ),
    ).filters;
    const canonicalFilters = parseRenditionsQueueUrl(
      new URLSearchParams(
        "page=2&deadline_from=2026-06-01&deadline_bucket=due_soon",
      ),
    ).filters;
    const { result, rerender } = renderHook(
      ({ filters }) => useRenditionsInbox(filters),
      { initialProps: { filters: aliasFilters } },
    );

    rerender({ filters: canonicalFilters });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(requestSignal?.aborted).toBe(false);

    await act(async () => {
      pending.resolve({ ...makeRenditionsInboxResponse(4), page: 2 });
      await pending.promise;
    });

    await waitFor(() => expect(result.current.total).toBe(4));
  });

  it("resuelve PENDING al volver rápido desde OVERDUE con api.get sensible al signal", async () => {
    const pending = deferred<RenditionsInboxResponse>();
    const overdue = deferred<RenditionsInboxResponse>();
    const pendingSignals: AbortSignal[] = [];
    vi.mocked(api.get).mockImplementation(
      (path: string, options?: RequestInit) => {
        const signal = options?.signal as AbortSignal;
        const request = path.includes("status=OVERDUE") ? overdue : pending;
        if (!path.includes("status=OVERDUE")) pendingSignals.push(signal);
        return new Promise((resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
          request.promise.then(resolve, reject);
        });
      },
    );
    const { result, rerender } = renderHook(
      ({ status }: { status: RenditionStatus }) =>
        useRenditionsInbox({ status }),
      { initialProps: { status: RENDITION_STATUS.PENDING as RenditionStatus } },
    );

    rerender({ status: RENDITION_STATUS.OVERDUE });
    expect(api.get).toHaveBeenCalledTimes(2);
    rerender({ status: RENDITION_STATUS.PENDING });

    await act(async () => {
      pending.resolve(makeRenditionsInboxResponse(5));
      await pending.promise;
    });

    await waitFor(() => expect(result.current.total).toBe(5));
    expect(pendingSignals).toHaveLength(1);
    expect(pendingSignals[0]?.aborted).toBe(false);
  });

  it("ejecuta el hook de inicio de rendición contra el endpoint dedicado", async () => {
    vi.mocked(api.post).mockResolvedValueOnce(makeRequest());
    const { result } = renderHook(() => useStartAdvanceSettlement());

    await act(async () => {
      await expect(
        result.current.startAdvanceSettlement("advance-1"),
      ).resolves.toMatchObject({ id: "settlement-1" });
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(api.post).toHaveBeenCalledWith(
      "/requests/advance-1/start-advance-settlement",
    );
  });

  it("carga contexto de rendición solo cuando está habilitado", async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      settlement: { id: "settlement-1" },
    });
    const { result } = renderHook(() =>
      useSettlementContext("settlement-1", true),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(api.get).toHaveBeenCalledWith(
      "/requests/settlement-1/settlement-context",
    );
    expect(result.current.context).toMatchObject({
      settlement: { id: "settlement-1" },
    });
  });

  it("no carga contexto de rendición cuando el flujo no es REXAN", () => {
    renderHook(() => useSettlementContext("request-1", false));

    expect(api.get).not.toHaveBeenCalledWith(
      "/requests/request-1/settlement-context",
    );
  });

  it("registra comandos independientes sin recuperar el lote DAILY retirado", async () => {
    vi.mocked(api.post).mockResolvedValueOnce({
      batch_id: "batch-1",
      item_count: 2,
      success_count: 2,
      failed_count: 0,
      total_amount: 150,
      results: [],
    });
    const { result } = renderHook(() => useBulkMarkPaid());

    await act(async () => {
      await expect(
        result.current.bulkMarkPaid({
          items: [
            {
              request_id: "req-1",
              command_id: "command-1",
              expected_original_amount: "100.00",
              expected_original_currency: "USD",
              paid_at: "2026-05-30T10:00:00.000Z",
              assignment_version: 1,
              lease_token: "00000000-0000-4000-8000-000000000011",
              operation_reference: "OP-1",
            },
            {
              request_id: "req-2",
              command_id: "command-2",
              expected_original_amount: "50.00",
              expected_original_currency: "PEN",
              paid_at: "2026-05-30T10:00:00.000Z",
              assignment_version: 2,
              lease_token: "00000000-0000-4000-8000-000000000012",
            },
          ],
        }),
      ).resolves.toMatchObject({ batch_id: "batch-1" });
    });

    expect(api.post).toHaveBeenCalledWith("/requests/bulk/mark-paid", {
      items: [
        {
          request_id: "req-1",
          command_id: "command-1",
          expected_original_amount: "100.00",
          expected_original_currency: "USD",
          paid_at: "2026-05-30T10:00:00.000Z",
          assignment_version: 1,
          lease_token: "00000000-0000-4000-8000-000000000011",
          operation_reference: "OP-1",
        },
        {
          request_id: "req-2",
          command_id: "command-2",
          expected_original_amount: "50.00",
          expected_original_currency: "PEN",
          paid_at: "2026-05-30T10:00:00.000Z",
          assignment_version: 2,
          lease_token: "00000000-0000-4000-8000-000000000012",
        },
      ],
    });
    expect(api.post).not.toHaveBeenCalledWith(
      "/requests/bulk/register-payments",
      expect.anything(),
    );
  });

  it("envía los datos financieros y la constancia sin source_account_key en el pago individual", async () => {
    vi.mocked(api.postForm).mockResolvedValueOnce({ payment_id: "payment-1" });
    const { result } = renderHook(() => useRegisterPayment());
    const paymentLease = makePaymentLease("req-1");
    await act(async () => {
      await result.current.registerPayment(
        "req-1",
        {
          paid_at: "2026-05-30T10:00:00.001Z",
          operation_reference: "OP-1",
          amount_paid: 100,
          proof: new File(["proof"], "proof.pdf", {
            type: "application/pdf",
          }),
        },
        paymentLease,
      );
    });
    expect(api.postForm).toHaveBeenCalledWith(
      "/requests/req-1/register-payment",
      expect.any(FormData),
      {
        headers: {
          "x-giof-assignment-version": paymentLease.assignmentVersion,
          "x-giof-lease-token": paymentLease.token,
        },
      },
    );
    const formData = vi.mocked(api.postForm).mock.calls.at(-1)?.[1] as FormData;
    expect(formData.get("paid_at")).toBe("2026-05-30T10:00:00.001Z");
    expect(formData.get("operation_reference")).toBe("OP-1");
    expect(formData.get("amount_paid")).toBe("100");
    expect(formData.get("proof")).toBeInstanceOf(File);
    expect(formData.has("source_account_key")).toBe(false);
  });

  it("rechaza un pago con DTO recortado, lease PAYMENT e invalidación autoritativa", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const response = makeRequest({
      id: "req-1",
      status: REQUEST_STATUS.REJECTED,
      rejected_at: "2026-09-15T18:00:00.000Z",
    });
    vi.mocked(api.post).mockResolvedValueOnce(response);
    const { result } = renderHook(() => useRejectApprovedPayment());
    const lease = makePaymentLease("req-1");

    await act(async () => {
      await expect(
        result.current.rejectApprovedPayment(
          "req-1",
          { reason: "  Cuenta bloqueada  " },
          lease,
        ),
      ).resolves.toBe(response);
    });

    expect(api.post).toHaveBeenCalledWith(
      "/requests/req-1/reject-payment?response=receipt",
      { reason: "Cuenta bloqueada" },
      {
        headers: {
          "x-giof-assignment-version": lease.assignmentVersion,
          "x-giof-lease-token": lease.token,
        },
      },
    );
    expect(invalidate).toHaveBeenCalledWith("req-1");
  });

  it("conserva ApiRequestError y evita envíos duplicados mientras el rechazo está pendiente", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const pending = deferred<PaymentRequest>();
    vi.mocked(api.post).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useRejectApprovedPayment());
    const lease = makePaymentLease("req-1");

    let first!: ReturnType<ReturnType<typeof useRejectApprovedPayment>["rejectApprovedPayment"]>;
    let second!: ReturnType<ReturnType<typeof useRejectApprovedPayment>["rejectApprovedPayment"]>;
    act(() => {
      first = result.current.rejectApprovedPayment(
        "req-1",
        { reason: "No procesable" },
        lease,
      );
      second = result.current.rejectApprovedPayment(
        "req-1",
        { reason: "No procesable" },
        lease,
      );
    });
    expect(first).toBe(second);
    expect(api.post).toHaveBeenCalledTimes(1);

    const conflict = new ApiRequestError(409, {
      statusCode: 409,
      code: "PAYMENT_REJECTION_STATE_CONFLICT",
      message: "Conflict",
      error: "Conflict",
      timestamp: "2026-09-15T00:00:00.000Z",
      path: "/requests/req-1/reject-payment",
    });
    const rejection = expect(first).rejects.toBe(conflict);
    await act(async () => pending.reject(conflict));
    await rejection;
    expect(result.current.error).toBe(conflict);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("ejecuta un único PATCH multipart con referencia, comando y constancia directa", async () => {
    const invalidate = vi.spyOn(queryTags, "invalidateRequestDomain");
    const acknowledgement = {
      committed: true as const,
      request_id: "request-1",
      payment_id: "payment-1",
      proof_pending: false,
      details_pending: false,
      completeness: "COMPLETE" as const,
      missing_fields: [],
      completed_at: "2026-09-20T12:00:00.000Z",
      proof_document_id: "proof-1",
    };
    vi.mocked(api.patchForm).mockResolvedValueOnce(acknowledgement);
    const { result } = renderHook(() => useCompletePaymentDetails());
    const proof = new File(["proof"], "proof.pdf", {
      type: "application/pdf",
    });

    let response;
    await act(async () => {
      response = await result.current.completePaymentDetails("payment-1", {
        command_id: "command-1",
        proof,
        operation_reference: " OP-2 ",
        browser_hash_duration_ms: 12.7,
      });
    });

    expect(api.patchForm).toHaveBeenCalledWith(
      "/request-payments/payment-1/details",
      expect.any(FormData),
      {
        headers: {
          "x-payment-proof-hash-duration-ms": "13",
        },
      },
    );
    const formData = vi
      .mocked(api.patchForm)
      .mock.calls.at(-1)?.[1] as FormData;
    expect(formData.get("operation_reference")).toBe("OP-2");
    expect(formData.get("command_id")).toBe("command-1");
    expect(formData.get("proof")).toBe(proof);
    expect(formData.has("proof_document_id")).toBe(false);
    expect(formData.has("source_account_key")).toBe(false);
    expect(formData.has("amount_paid")).toBe(false);
    expect(formData.has("paid_at")).toBe(false);
    expect(response).toEqual(acknowledgement);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("mantiene la solicitud visible durante un refetch en segundo plano", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(
      makeDetail({ id: "request-1", concept: "Inicial" }),
    );
    const { result } = renderHook(() => useRequestDetail("request-1"));

    await waitFor(() =>
      expect(result.current.request?.concept).toBe("Inicial"),
    );
    expect(result.current.isInitialLoading).toBe(false);

    const background = deferred<ReturnType<typeof makeDetail>>();
    vi.mocked(api.get).mockReturnValueOnce(background.promise);

    let refetchPromise!: Promise<void>;
    act(() => {
      refetchPromise = result.current.refetch({ background: true });
    });
    await waitFor(() => expect(result.current.isRefreshing).toBe(true));
    expect(result.current.request?.concept).toBe("Inicial");

    await act(async () => {
      background.resolve(makeDetail({ id: "request-1", concept: "Actualizada" }));
      await refetchPromise;
    });

    expect(result.current.request?.concept).toBe("Actualizada");
    expect(result.current.isRefreshing).toBe(false);
    expect(result.current.isLoading).toBe(false);
  });

  it("parcha documentos y comprobantes sin marcar carga inicial", async () => {
    vi.mocked(api.get).mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const { result: documentsResult } = renderHook(() =>
      useRequestDocuments("request-1"),
    );
    const { result: receiptsResult } = renderHook(() =>
      useRequestReceiptReviews("request-1"),
    );

    await waitFor(() => expect(documentsResult.current.isLoading).toBe(false));
    await waitFor(() => expect(receiptsResult.current.isLoading).toBe(false));

    act(() => {
      documentsResult.current.upsertDocument({
        id: "doc-1",
        payment_request_id: "request-1",
        document_category: "REQUEST_SUPPORT",
        original_filename: "sustento.pdf",
        safe_filename: "sustento.pdf",
        mime_type: "application/pdf",
        size_bytes: 4,
        storage_provider: "DRIVE",
        upload_status: "PERMANENT",
        created_at: "2026-10-20T00:00:00Z",
      });
      receiptsResult.current.upsertReceipt({
        id: "receipt-review-1",
        receipt: { id: "receipt-1" },
      } as never);
    });

    expect(documentsResult.current.documents).toHaveLength(1);
    expect(receiptsResult.current.receipts).toHaveLength(1);
    expect(documentsResult.current.isLoading).toBe(false);
    expect(receiptsResult.current.isLoading).toBe(false);
  });

  it("envía una Idempotency-Key estable provista por el cargador de documentos", async () => {
    vi.mocked(api.postForm).mockResolvedValueOnce({ id: "doc-1" });
    const { result } = renderHook(() => useUploadRequestDocument());
    const file = new File(["document"], "factura.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadDocument("request-1", {
        file,
        document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
        idempotency_key: "stable-upload-key-1",
      });
    });

    expect(api.postForm).toHaveBeenCalledWith(
      "/requests/request-1/documents",
      expect.any(FormData),
      { headers: { "Idempotency-Key": "stable-upload-key-1" } },
    );
  });

  it("envía display_name solo para OTHER de SUPPLIER_PAYMENT y conserva títulos Unicode", async () => {
    vi.mocked(api.postForm).mockResolvedValue({ id: "doc-other" });
    const { result } = renderHook(() => useUploadRequestDocument());
    const otherFile = new File(["other"], "anexo.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    await act(async () => {
      await result.current.uploadDocument("request-1", {
        file: otherFile,
        document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        display_name: "Informe técnico - Área Ñandú",
      });
      await result.current.uploadDocument("request-1", {
        file: new File(["invoice"], "factura.pdf", {
          type: "application/pdf",
        }),
        document_category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
        request_type: REQUEST_TYPE.SUPPLIER_PAYMENT,
        display_name: "No debe enviarse",
      });
      await result.current.uploadDocument("request-2", {
        file: new File(["other"], "otro.pdf", {
          type: "application/pdf",
        }),
        document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
        request_type: REQUEST_TYPE.ADVANCE,
        display_name: "Tampoco debe enviarse",
      });
    });

    const otherFormData = vi.mocked(api.postForm).mock
      .calls[0]?.[1] as FormData;
    const invoiceFormData = vi.mocked(api.postForm).mock
      .calls[1]?.[1] as FormData;
    const nonSupplierOtherFormData = vi.mocked(api.postForm).mock
      .calls[2]?.[1] as FormData;
    expect(otherFormData.get("file")).toBe(otherFile);
    expect(otherFormData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.OTHER,
    );
    expect(otherFormData.get("display_name")).toBe(
      "Informe técnico - Área Ñandú",
    );
    expect(invoiceFormData.has("display_name")).toBe(false);
    expect(nonSupplierOtherFormData.get("document_category")).toBe(
      REQUEST_DOCUMENT_CATEGORY.OTHER,
    );
    expect(nonSupplierOtherFormData.get("display_name")).toBe("Tampoco debe enviarse");
  });

  it("actualiza filas del informe localmente y conserva el informe montado", async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      rows: [],
      totals: { missing_allocations: [] },
      allocation_coverage: [],
    });
    const { result } = renderHook(() => useRequestRenditionReport("request-1"));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      result.current.upsertReportRow({ id: "row-1", amount: 50 } as never);
    });

    expect(result.current.report?.rows).toHaveLength(1);
    expect(result.current.isLoading).toBe(false);

    act(() => {
      result.current.removeReportRow("row-1");
    });

    expect(result.current.report?.rows).toHaveLength(0);
  });

  it("expone un refetch rechazable para reconciliación sin cambiar el contrato tolerante de refetch", async () => {
    const initialReport = {
      rows: [],
      totals: { missing_allocations: [] },
      allocation_coverage: [],
    };
    const synchronizationError = new Error("No se pudo sincronizar");
    vi.mocked(api.get)
      .mockResolvedValueOnce(initialReport)
      .mockRejectedValueOnce(synchronizationError)
      .mockRejectedValueOnce(synchronizationError);
    const { result } = renderHook(() => useRequestRenditionReport("request-1"));

    await waitFor(() => expect(result.current.report).toBe(initialReport));

    await act(async () => {
      await expect(
        result.current.refetchOrThrow({ background: true }),
      ).rejects.toBe(synchronizationError);
    });
    expect(result.current.error).toBe(synchronizationError);

    await act(async () => {
      await expect(
        result.current.refetch({ background: true }),
      ).resolves.toBeUndefined();
    });
    expect(result.current.error).toBe(synchronizationError);
  });

  it("genera informe de rendición con respuesta de informe y documento", async () => {
    vi.mocked(api.post).mockResolvedValueOnce({
      report: { id: "report-1" },
      document: { id: "document-1" },
    });
    const { result } = renderHook(() => useRequestRenditionReportActions());

    await act(async () => {
      await expect(
        result.current.generateReport("settlement-1"),
      ).resolves.toMatchObject({
        report: { id: "report-1" },
        document: { id: "document-1" },
      });
    });

    expect(api.post).toHaveBeenCalledWith(
      "/requests/settlement-1/rendition-report/generate",
      undefined,
      { signal: expect.any(AbortSignal) },
    );
  });

  it("aborta generate al vencer el timeout y siempre libera loading sin reintento automático", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce((delay) => {
      const controller = new AbortController();
      setTimeout(
        () =>
          controller.abort(new DOMException("Tiempo agotado", "TimeoutError")),
        delay,
      );
      return controller.signal;
    });
    vi.mocked(api.post).mockImplementationOnce(
      (_path, _body, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(options.signal?.reason),
            { once: true },
          );
        }),
    );
    const { result } = renderHook(() => useRequestRenditionReportActions());

    let request!: Promise<unknown>;
    act(() => {
      request = result.current.generateReport("settlement-timeout");
    });
    expect(result.current.isLoading).toBe(true);
    const rejection = expect(request).rejects.toMatchObject({
      name: "RenditionActionTimeoutError",
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RENDITION_ACTION_TIMEOUT_MS);
      await rejection;
    });

    expect(result.current.isLoading).toBe(false);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("aplica timeout también a Agregar al informe y conserva el error definitivo", async () => {
    const normalError = new Error("Conflicto definitivo");
    vi.mocked(api.post).mockRejectedValueOnce(normalError);
    const { result } = renderHook(() => useRequestRenditionReportActions());

    await act(async () => {
      await expect(
        result.current.addReceiptRow("request-1", "receipt-1", "allocation-1"),
      ).rejects.toBe(normalError);
    });

    expect(api.post).toHaveBeenCalledWith(
      "/requests/request-1/rendition-report/rows/from-receipt/receipt-1",
      { request_allocation_id: "allocation-1" },
      { signal: expect.any(AbortSignal) },
    );
    expect(result.current.error).toBe(normalError);
    expect(result.current.isLoading).toBe(false);
  });

  it("aborta Agregar al informe al vencer el timeout sin reintentar la mutación", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementationOnce((delay) => {
      const controller = new AbortController();
      setTimeout(
        () =>
          controller.abort(new DOMException("Tiempo agotado", "TimeoutError")),
        delay,
      );
      return controller.signal;
    });
    vi.mocked(api.post).mockImplementationOnce(
      (_path, _body, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(options.signal?.reason),
            { once: true },
          );
        }),
    );
    const { result } = renderHook(() => useRequestRenditionReportActions());

    let request!: Promise<unknown>;
    act(() => {
      request = result.current.addReceiptRow(
        "settlement-timeout",
        "receipt-1",
        "allocation-1",
      );
    });
    expect(result.current.isLoading).toBe(true);
    const rejection = expect(request).rejects.toMatchObject({
      name: "RenditionActionTimeoutError",
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RENDITION_ACTION_TIMEOUT_MS);
      await rejection;
    });

    expect(result.current.isLoading).toBe(false);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("registra y elimina devolución de línea POA usando endpoints allocation-scoped", async () => {
    vi.mocked(api.patch).mockResolvedValueOnce({ id: "report-1" });
    vi.mocked(api.delete).mockResolvedValueOnce({ deleted: true });
    const { result } = renderHook(() => useRequestRenditionReportActions());

    await act(async () => {
      await expect(
        result.current.upsertLineReturn("settlement-1", "allocation-1", {
          returned_amount: 175,
          justification: "Saldo no utilizado.",
          return_proof_document_id: "document-1",
        }),
      ).resolves.toMatchObject({ id: "report-1" });
    });

    expect(api.patch).toHaveBeenCalledWith(
      "/requests/settlement-1/rendition-report/line-returns/allocation-1",
      {
        returned_amount: 175,
        justification: "Saldo no utilizado.",
        return_proof_document_id: "document-1",
      },
    );

    await act(async () => {
      await expect(
        result.current.deleteLineReturn("settlement-1", "allocation-1"),
      ).resolves.toMatchObject({ deleted: true });
    });

    expect(api.delete).toHaveBeenCalledWith(
      "/requests/settlement-1/rendition-report/line-returns/allocation-1",
    );
  });
});
