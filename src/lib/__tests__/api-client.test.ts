import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiRequestError } from "@/lib/api-client";
import { REFRESH_OUTCOME, RefreshSessionError } from "@/lib/auth/refresh-outcome";
import { SESSION_ERROR_CODE } from "@/lib/auth/session-end";
import { SESSION_END_REASON, useSessionStatus } from "@/lib/auth/session-status";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

const { mockRefreshSession, mockBuildCurrentLoginPath } = vi.hoisted(() => ({
  mockRefreshSession: vi.fn(),
  mockBuildCurrentLoginPath: vi.fn(() => "/login?returnTo=%2Frequests%2Fabc%3Fmode%3Dprocess"),
}));

vi.mock("@/lib/auth/refresh-session", () => ({ refreshSession: mockRefreshSession }));
vi.mock("@/lib/auth/return-to", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/return-to")>(
    "@/lib/auth/return-to",
  );
  return { ...actual, buildLoginPathForCurrentLocation: mockBuildCurrentLoginPath };
});

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const XLSX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const VALID_XLSX_BYTES = new Uint8Array([
  0x50, 0x4b, 0x03, 0x04, 0x78, 0x6c, 0x73, 0x78,
]);

function mockXlsxResponse(
  bytes: Uint8Array = VALID_XLSX_BYTES,
  contentType = XLSX_MEDIA_TYPE,
): Response {
  return new Response(new Uint8Array(bytes).buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": 'attachment; filename="report.xlsx"',
    },
  });
}

function getLastRequestHeaders(): Headers {
  const fetchMock = vi.mocked(fetch);
  const [, init] = fetchMock.mock.calls.at(-1) ?? [];
  return new Headers(init?.headers);
}

describe("api client auth headers", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal("fetch", vi.fn());
    mockRefreshSession.mockReset();
    mockBuildCurrentLoginPath.mockClear();
    useSessionStatus.getState().reset();
    useAuthStore.setState({
      user: null,
      accessToken: "stale-admin-token",
      isLoading: false,
    });
  });

  it.each([
    [REFRESH_OUTCOME.REJECTED, SESSION_ERROR_CODE.REJECTED, SESSION_END_REASON.REJECTED],
    [REFRESH_OUTCOME.UNAVAILABLE, SESSION_ERROR_CODE.UNAVAILABLE, SESSION_END_REASON.UNAVAILABLE],
  ] as const)("un refresh %s tras un 401 termina la sesión en forma suave, sin recargar la página", async (outcome, code, reason) => {
    useAuthStore.setState({ user: { id: "user-1" } as AuthUser });
    vi.mocked(fetch).mockResolvedValue(mockJsonResponse({ message: "Unauthorized" }, 401));
    mockRefreshSession.mockRejectedValue(new RefreshSessionError(outcome));

    await expect(api.get("/requests/abc")).rejects.toMatchObject({ status: 401, body: { code } });

    expect(mockBuildCurrentLoginPath).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/");
    expect(useAuthStore.getState()).toMatchObject({ user: null, accessToken: null });
    expect(useSessionStatus.getState().ended).toEqual({ reason, wasActive: true });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("la descarga sigue la misma política: sin recarga y con final suave", async () => {
    useAuthStore.setState({ user: { id: "user-1" } as AuthUser });
    vi.mocked(fetch).mockResolvedValue(mockJsonResponse({ message: "Unauthorized" }, 401));
    mockRefreshSession.mockRejectedValue(new RefreshSessionError(REFRESH_OUTCOME.REJECTED));

    await expect(api.download("/reports/requests-by-status/export.xlsx")).rejects.toMatchObject({ status: 401 });

    expect(mockBuildCurrentLoginPath).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toBeNull();
    expect(useSessionStatus.getState().ended).toEqual({ reason: SESSION_END_REASON.REJECTED, wasActive: true });
  });

  it("la descarga reintenta una vez con el token renovado", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockJsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(mockXlsxResponse());
    mockRefreshSession.mockResolvedValue({ accessToken: "new-token" });

    await expect(api.download("/reports/requests-by-status/export.xlsx")).resolves.toMatchObject({ filename: "report.xlsx" });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(getLastRequestHeaders().get("Authorization")).toBe("Bearer new-token");
  });

  it("sin sesión activa (al entrar) la API no termina la sesión: decide quien hidrata", async () => {
    vi.mocked(fetch).mockResolvedValue(mockJsonResponse({ message: "Unauthorized" }, 401));
    mockRefreshSession.mockRejectedValue(new RefreshSessionError(REFRESH_OUTCOME.UNAVAILABLE));

    await expect(api.get("/auth/me")).rejects.toMatchObject({ status: 401, body: { code: SESSION_ERROR_CODE.UNAVAILABLE } });

    expect(useSessionStatus.getState().ended).toBeNull();
  });

  it("no reintenta ni cierra la sesión si se aborta el GET mientras espera el refresh 401", async () => {
    let finishRefresh!: (value: unknown) => void;
    mockRefreshSession.mockReturnValue(
      new Promise((resolve) => {
        finishRefresh = resolve;
      }),
    );
    vi.mocked(fetch).mockResolvedValue(
      mockJsonResponse({ message: "Unauthorized" }, 401),
    );
    const controller = new AbortController();
    const pending = api.get("/requests/abc", { signal: controller.signal });
    await vi.waitFor(() => expect(mockRefreshSession).toHaveBeenCalledOnce());
    controller.abort();
    finishRefresh({ accessToken: "new-token" });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(mockBuildCurrentLoginPath).not.toHaveBeenCalled();
  });

  it("conserva la señal en el reintento del GET tras refresh válido", async () => {
    mockRefreshSession.mockResolvedValue({ accessToken: "new-token" });
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockJsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(mockJsonResponse({ data: { id: "abc" } }));
    const signal = new AbortController().signal;
    await expect(api.get("/requests/abc", { signal })).resolves.toEqual({
      id: "abc",
    });
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.signal).toBe(signal);
    expect(vi.mocked(fetch).mock.calls[1]?.[1]?.signal).toBe(signal);
    expect(getLastRequestHeaders().get("Authorization")).toBe(
      "Bearer new-token",
    );
  });

  it("accepts an empty 204 after refreshing an extra-document deletion", async () => {
    mockRefreshSession.mockResolvedValue({ accessToken: "new-token" });
    const completed = new Response(null, { status: 204 });
    const parseJson = vi.spyOn(completed, "json");
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockJsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(completed);
    const signal = new AbortController().signal;

    await expect(
      api.delete<void>("/requests/abc/documents/extra/document-1", { signal }),
    ).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(mockRefreshSession).toHaveBeenCalledOnce();
    expect(parseJson).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls[1]?.[1]?.signal).toBe(signal);
    expect(getLastRequestHeaders().get("Authorization")).toBe("Bearer new-token");
  });

  it("does not send stale Authorization headers to the SSO exchange", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockJsonResponse({ data: { accessToken: "sso-token" } }),
    );

    await api.get("/auth/sso?token=handoff-token");

    expect(getLastRequestHeaders().has("Authorization")).toBe(false);
    expect(getLastRequestHeaders().has("Content-Type")).toBe(false);
  });

  it("expone Retry-After de SSO_BUSY al coordinador de reintentos", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 409,
          code: "SSO_BUSY",
          message: "Intercambio SSO en proceso",
          error: "Conflict",
          timestamp: new Date().toISOString(),
          path: "/auth/sso",
        }),
        { status: 409, headers: { "Retry-After": "2" } },
      ),
    );

    const error = await api
      .get("/auth/sso?token=handoff-token")
      .catch((caught) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as ApiRequestError).body.code).toBe("SSO_BUSY");
    expect((error as ApiRequestError).headers.get("Retry-After")).toBe("2");
  });

  it("does not add Content-Type when a request has no JSON body", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockJsonResponse({ data: { ok: true } }),
    );

    await api.post("/auth/logout");

    expect(getLastRequestHeaders().has("Content-Type")).toBe(false);
  });

  it("adds Content-Type for a JSON body and preserves an explicit value", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockJsonResponse({ data: { ok: true } }))
      .mockResolvedValueOnce(mockJsonResponse({ data: { ok: true } }));

    await api.post("/requests", { concept: "Test" });
    expect(getLastRequestHeaders().get("Content-Type")).toBe(
      "application/json",
    );

    await api.post(
      "/requests",
      { concept: "Test" },
      { headers: { "Content-Type": "application/problem+json" } },
    );
    expect(getLastRequestHeaders().get("Content-Type")).toBe(
      "application/problem+json",
    );
  });

  it("does not send stale Authorization headers to logout", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockJsonResponse({ data: { message: "ok" } }),
    );

    await api.post("/auth/logout");

    expect(getLastRequestHeaders().has("Authorization")).toBe(false);
  });

  it("preserves an explicit Authorization header supplied by the caller", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockJsonResponse({ data: { id: "user-1" } }),
    );

    await api.get("/auth/me", {
      headers: { Authorization: "Bearer cookie-token" },
    });

    expect(getLastRequestHeaders().get("Authorization")).toBe(
      "Bearer cookie-token",
    );
  });

  it("sends the access token when loading reports", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockJsonResponse({ data: { groups: [], totals: {} } }),
    );

    await api.get("/reports/requests-by-status");

    expect(getLastRequestHeaders().get("Authorization")).toBe(
      "Bearer stale-admin-token",
    );
  });

  it("preserves the access token when exporting reports", async () => {
    vi.mocked(fetch).mockResolvedValue(mockXlsxResponse());

    await api.download("/reports/requests-by-status/export.xlsx");

    expect(getLastRequestHeaders().get("Authorization")).toBe(
      "Bearer stale-admin-token",
    );
  });

  it("reads an exposed business filename and returns null when Content-Disposition is not readable", async () => {
    const filename = "pagos_2026-09-30_23-59.xlsx";
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(VALID_XLSX_BYTES).buffer, {
      status: 200,
      headers: { "Content-Type": XLSX_MEDIA_TYPE, "Content-Disposition": `attachment; filename="${filename}"` },
    }));
    await expect(api.download("/request-payments/export-business.xlsx")).resolves.toMatchObject({ filename });
    vi.mocked(fetch).mockResolvedValueOnce(new Response(new Uint8Array(VALID_XLSX_BYTES).buffer, {
      status: 200,
      headers: { "Content-Type": XLSX_MEDIA_TYPE },
    }));
    await expect(api.download("/request-payments/export-business.xlsx")).resolves.toMatchObject({ filename: null });
  });

  it("posts an authenticated JSON review payload and accepts the exact CSV header", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        '"sequence","stable_id","relative_path","item_type","disposition","reason_code","reference_status","reference_details","manifest_hash"\n"1","item","path","FOLDER","DELETE","CLIENT_REVIEWED","CLEAR","","hash"',
        {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition":
              'attachment; filename="drive-b1-readiness.csv"',
          },
        },
      ),
    );
    const payload = {
      expectedHash: "c".repeat(64),
      decisions: [{ stableId: "legacy-item-01", disposition: "DELETE" }],
    };

    const result = await api.downloadCsv(
      "/drive-hierarchy/readiness/manifest.csv",
      payload,
    );

    const [, init] = vi.mocked(fetch).mock.calls.at(-1) ?? [];
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify(payload));
    expect(getLastRequestHeaders().get("Content-Type")).toBe(
      "application/json",
    );
    expect(getLastRequestHeaders().get("Authorization")).toBe(
      "Bearer stale-admin-token",
    );
    expect(result.filename).toBe("drive-b1-readiness.csv");
  });

  it.each([
    [
      "JSON envelope",
      JSON.stringify({ data: '"sequence","stable_id"', meta: {} }),
    ],
    ["malformed CSV", '"sequence","disposition"\n"1","DELETE"'],
    [
      "renamed reference details column",
      '"sequence","stable_id","relative_path","item_type","disposition","reason_code","reference_status","referenceDetails","manifest_hash"',
    ],
    [
      "reordered columns",
      '"sequence","stable_id","relative_path","item_type","disposition","reason_code","reference_details","reference_status","manifest_hash"',
    ],
    [
      "duplicate column",
      '"sequence","stable_id","relative_path","item_type","disposition","reason_code","reference_status","reference_details","reference_details","manifest_hash"',
    ],
    [
      "extra column",
      '"sequence","stable_id","relative_path","item_type","disposition","reason_code","reference_status","reference_details","manifest_hash","extra"',
    ],
  ])(
    "rejects a successful text/csv response containing %s",
    async (_name, body) => {
      vi.mocked(fetch).mockResolvedValue(
        new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        }),
      );

      const error = await api
        .downloadCsv("/drive-hierarchy/readiness/manifest.csv", {
          expectedHash: "c".repeat(64),
          decisions: [],
        })
        .catch((caught) => caught);

      expect(error).toBeInstanceOf(ApiRequestError);
      expect(error).toMatchObject({
        status: 200,
        body: { code: "INVALID_DOWNLOAD_RESPONSE" },
      });
    },
  );

  it("accepts case-insensitive XLSX media type parameters and a PK signature", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockXlsxResponse(
        VALID_XLSX_BYTES,
        `${XLSX_MEDIA_TYPE.toUpperCase()}; Charset=binary`,
      ),
    );

    const result = await api.download(
      "/reports/requests-by-status/export.xlsx",
    );

    expect(result.filename).toBe("report.xlsx");
    expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(
      VALID_XLSX_BYTES,
    );
  });

  it("rejects a successful response with a non-XLSX media type", async () => {
    vi.mocked(fetch).mockResolvedValue(
      mockXlsxResponse(VALID_XLSX_BYTES, "application/json"),
    );

    const error = await api
      .download("/reports/requests-by-status/export.xlsx")
      .catch((caught) => caught);

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 200,
      body: { code: "INVALID_DOWNLOAD_RESPONSE" },
    });
  });

  it.each([
    ["wrong", new Uint8Array([0x7b, 0x22, 0x6f, 0x6b])],
    ["truncated", new Uint8Array([0x50, 0x4b, 0x03])],
  ])(
    "rejects a successful XLSX response with a %s signature",
    async (_caseName, bytes) => {
      vi.mocked(fetch).mockResolvedValue(mockXlsxResponse(bytes));

      const error = await api
        .download("/reports/requests-by-status/export.xlsx")
        .catch((caught) => caught);

      expect(error).toBeInstanceOf(ApiRequestError);
      expect(error).toMatchObject({
        status: 200,
        body: { code: "INVALID_DOWNLOAD_RESPONSE" },
      });
    },
  );
});
