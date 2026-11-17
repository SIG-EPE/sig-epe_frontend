import type { ApiResponse, ApiError } from "@/types/api";
import { useAuthStore } from "@/stores/auth-store";
import { REFRESH_OUTCOME, type RefreshResult } from "@/lib/auth/refresh-outcome";
import { refreshSession } from "@/lib/auth/refresh-session";
import {
  getSessionErrorCode,
  settleRefreshAfterUnauthorized,
  toRefreshResult,
} from "@/lib/auth/session-end";
import { getGiofMutationHeaders } from "@/lib/giof-work-lease-session";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";

// -------------------------------------------------------
// API Client — SIG-EPE
// Fetch wrapper with auth headers + 401 refresh logic
// -------------------------------------------------------

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

const XLSX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XLSX_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;
const READINESS_CSV_HEADER =
  '"sequence","stable_id","relative_path","item_type","disposition","reason_code","reference_status","reference_details","manifest_hash"';

const AUTH_HEADER_EXCLUDED_PATHS = [
  "/auth/login",
  "/auth/logout",
  "/auth/refresh",
  "/auth/sso",
] as const;

export interface ApiDownloadResult {
  blob: Blob;
  filename: string | null;
}

function shouldAttachAuthHeader(path: string): boolean {
  return !AUTH_HEADER_EXCLUDED_PATHS.some((excludedPath) =>
    path.startsWith(excludedPath),
  );
}

/** Thrown on API errors so callers can inspect status + body */
export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public body: ApiError,
    public headers: Headers = new Headers(),
  ) {
    super(typeof body.message === "string" ? body.message : body.message[0]);
    this.name = "ApiRequestError";
  }
}

// Un solo ciclo de renovación para todos los 401: refreshSession comparte el pedido en curso.
async function renewAfterUnauthorized(): Promise<RefreshResult> {
  const [settled] = await Promise.allSettled([refreshSession({ reason: "api-401" })]);
  const result = toRefreshResult(settled);
  settleRefreshAfterUnauthorized(result);
  return result;
}

// El código dice si el refresh fue rechazado o no estuvo disponible, para quien hidrata.
function sessionExpiredError(path: string, refreshResult: RefreshResult): ApiRequestError {
  return new ApiRequestError(401, {
    statusCode: 401,
    code: getSessionErrorCode(refreshResult),
    message: "Session expired",
    error: "Unauthorized",
    timestamp: new Date().toISOString(),
    path,
  });
}

/**
 * Core fetch function with auth + refresh logic.
 */
async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  readResponse?: (response: Response) => Promise<T>,
  retryUnauthorized = true,
): Promise<T> {
  const { accessToken } = useAuthStore.getState();
  const authNamespace = getQueryCacheAuthNamespace();
  function checkActiveRequest(): void {
    options.signal?.throwIfAborted();
    // El lector binario no debe entregar bytes ni reintentar tras logout/cambio de sesión.
    if (readResponse && getQueryCacheAuthNamespace() !== authNamespace) {
      throw new DOMException("Session changed", "AbortError");
    }
  }

  const headers = new Headers(options.headers);
  const giofHeaders = getGiofMutationHeaders(path, options.method);
  if (giofHeaders) {
    new Headers(giofHeaders).forEach((value, key) => {
      if (!headers.has(key)) headers.set(key, value);
    });
  }
  if (!headers.has("Content-Type") && typeof options.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  if (
    accessToken &&
    shouldAttachAuthHeader(path) &&
    !headers.has("Authorization")
  ) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: "include", // always send cookies (for refresh)
  });
  // Un 401 puede terminar después de que el consumidor ya canceló el detalle.
  checkActiveRequest();

  // --- 401: attempt token refresh + retry ---
  if (res.status === 401 && retryUnauthorized && shouldAttachAuthHeader(path)) {
    // La política se aplica aunque este pedido ya se haya cancelado: un rechazo
    // termina la sesión para todos.
    const refreshResult = await renewAfterUnauthorized();
    checkActiveRequest();
    const newToken =
      refreshResult.outcome === REFRESH_OUTCOME.RENEWED ? refreshResult.data.accessToken : null;

    if (newToken) {
      // Retry original request with new token
      headers.set("Authorization", `Bearer ${newToken}`);
      const retryRes = await fetch(`${API_URL}${path}`, {
        ...options,
        headers,
        credentials: "include",
      });
      checkActiveRequest();

      if (!retryRes.ok) {
        const errorBody = (await retryRes.json().catch(() => ({
          statusCode: retryRes.status,
          message: retryRes.statusText,
          error: "Error",
          timestamp: new Date().toISOString(),
          path,
        }))) as ApiError;
        throw new ApiRequestError(retryRes.status, errorBody, retryRes.headers);
      }

      if (readResponse) {
        const result = await readResponse(retryRes);
        checkActiveRequest();
        return result;
      }
      if (retryRes.status === 204) return undefined as T;

      const retryJson = (await retryRes.json()) as ApiResponse<T>;
      return retryJson.data;
    }

    // Sin recarga: el final suave ya quedó marcado y la página lo muestra.
    throw sessionExpiredError(path, refreshResult);
  }

  // --- Non-401 errors ---
  if (!res.ok) {
    const errorBody = (await res.json().catch(() => ({
      statusCode: res.status,
      message: res.statusText,
      error: "Error",
      timestamp: new Date().toISOString(),
      path,
    }))) as ApiError;
    throw new ApiRequestError(res.status, errorBody, res.headers);
  }

  if (readResponse) {
    const result = await readResponse(res);
    checkActiveRequest();
    return result;
  }

  // 204 No Content
  if (res.status === 204) {
    return undefined as T;
  }

  const json = (await res.json()) as ApiResponse<T>;
  return json.data;
}

function getFilenameFromContentDisposition(
  value: string | null,
): string | null {
  if (!value) {
    return null;
  }

  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(value);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].replace(/"/g, ""));
    } catch {
      return null;
    }
  }

  const filenameMatch = /filename="?([^";]+)"?/i.exec(value);
  return filenameMatch?.[1] ?? null;
}

async function apiDownload(
  path: string,
  options: RequestInit = {},
  expectedMediaType: typeof XLSX_MEDIA_TYPE | "text/csv" = XLSX_MEDIA_TYPE,
): Promise<ApiDownloadResult> {
  const { accessToken } = useAuthStore.getState();

  const headers = new Headers(options.headers);
  if (
    accessToken &&
    shouldAttachAuthHeader(path) &&
    !headers.has("Authorization")
  ) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }

  const requestOptions: RequestInit = {
    ...options,
    headers,
    credentials: "include",
  };

  let res = await fetch(`${API_URL}${path}`, requestOptions);

  if (res.status === 401 && shouldAttachAuthHeader(path)) {
    const refreshResult = await renewAfterUnauthorized();

    if (refreshResult.outcome !== REFRESH_OUTCOME.RENEWED) {
      throw sessionExpiredError(path, refreshResult);
    }
    headers.set("Authorization", `Bearer ${refreshResult.data.accessToken}`);
    res = await fetch(`${API_URL}${path}`, requestOptions);
  }

  if (!res.ok) {
    const errorBody = (await res.json().catch(() => ({
      statusCode: res.status,
      message: res.statusText,
      error: "Error",
      timestamp: new Date().toISOString(),
      path,
    }))) as ApiError;
    throw new ApiRequestError(res.status, errorBody, res.headers);
  }

  const mediaType = res.headers
    .get("Content-Type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  const blob = await res.blob();
  const signature = new Uint8Array(
    await blob.slice(0, XLSX_SIGNATURE.length).arrayBuffer(),
  );
  const hasValidSignature =
    expectedMediaType === "text/csv"
      ? (await blob.text()).split(/\r?\n/, 1)[0] === READINESS_CSV_HEADER
      : signature.length === XLSX_SIGNATURE.length &&
        XLSX_SIGNATURE.every((byte, index) => signature[index] === byte);

  if (mediaType !== expectedMediaType || !hasValidSignature) {
    throw new ApiRequestError(
      200,
      {
        statusCode: 200,
        code: "INVALID_DOWNLOAD_RESPONSE",
        message: "Invalid download response",
        error: "Invalid Download Response",
        timestamp: new Date().toISOString(),
        path,
      },
      res.headers,
    );
  }

  return {
    blob,
    filename: getFilenameFromContentDisposition(
      res.headers.get("Content-Disposition"),
    ),
  };
}

// -------------------------------------------------------
// Public API methods
// -------------------------------------------------------

export const api = {
  workbookBlob(path: string, sourceRevision: string, options?: RequestInit): Promise<ApiDownloadResult> {
    return apiFetch(path, { ...options, method: "GET", body: undefined, cache: "no-store" }, async (res) => {
      const fail = (status: number) => { throw new ApiRequestError(status, {
        statusCode: status, code: "INVALID_WORKBOOK_DOWNLOAD", message: "No se pudo entregar la copia de lectura.",
        error: "Invalid Workbook Download", timestamp: new Date().toISOString(), path,
      }); };
      if (res.headers.get("X-Workbook-Source-Revision") !== sourceRevision) return fail(409);
      const mime = res.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
      const filename = getFilenameFromContentDisposition(res.headers.get("Content-Disposition"));
      const limit = 10 * 1024 * 1024;
      const length = res.headers.get("Content-Length");
      if (mime !== XLSX_MEDIA_TYPE || !filename || !/^copia-de-lectura-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.xlsx$/.test(filename)
        || (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) return fail(415);
      const reader = res.body?.getReader();
      if (!reader) return fail(415);
      const chunks: ArrayBuffer[] = [];
      let size = 0;
      try {
        for (;;) {
          options?.signal?.throwIfAborted();
          const { done, value } = await reader.read();
          options?.signal?.throwIfAborted();
          if (done) break;
          size += value.byteLength;
          if (size > limit) { await reader.cancel(); return fail(413); }
          chunks.push(value.slice().buffer as ArrayBuffer);
        }
      } finally { reader.releaseLock(); }
      const blob = new Blob(chunks, { type: XLSX_MEDIA_TYPE });
      if (blob.size < 4) return fail(415);
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (!XLSX_SIGNATURE.every((byte, i) => signature[i] === byte)) return fail(415);
      return { blob: blob.slice(0, blob.size, XLSX_MEDIA_TYPE), filename };
    });
  },

  documentBlob(path: string, options?: RequestInit): Promise<ApiDownloadResult> {
    return apiFetch(
      path,
      { ...options, method: "GET", body: undefined, cache: "no-store" },
      async (res) => {
        const mime = res.headers
          .get("Content-Type")
          ?.split(";", 1)[0]
          .trim()
          .toLowerCase();
        if (!mime || !["application/pdf", "image/jpeg", "image/png"].includes(mime)) {
          throw new ApiRequestError(
            res.status,
            {
              statusCode: res.status,
              code: "INVALID_DOCUMENT_RESPONSE",
              message: "Formato de comprobante no válido. Solo PDF, JPEG o PNG.",
              error: "Invalid Document Response",
              timestamp: new Date().toISOString(),
              path,
            },
            res.headers,
          );
        }
        const blob = await res.blob();
        const filename = getFilenameFromContentDisposition(
          res.headers.get("Content-Disposition"),
        );
        const safeFilename =
          filename &&
          filename.length <= 255 &&
          !/[\\/\x00-\x1f\x7f]/.test(filename) &&
          filename !== "." &&
          filename !== ".."
            ? filename
            : null;
        return { blob: blob.slice(0, blob.size, mime), filename: safeFilename };
      },
    );
  },

  get<T>(path: string, options?: RequestInit): Promise<T> {
    return apiFetch<T>(path, { ...options, method: "GET" });
  },

  download(path: string, options?: RequestInit): Promise<ApiDownloadResult> {
    return apiDownload(path, { ...options, method: "GET" });
  },

  downloadCsv(
    path: string,
    body: unknown,
    options?: RequestInit,
  ): Promise<ApiDownloadResult> {
    const headers = new Headers(options?.headers);
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return apiDownload(
      path,
      {
        ...options,
        method: "POST",
        body: JSON.stringify(body),
        headers,
      },
      "text/csv",
    );
  },

  post<T>(
    path: string,
    body?: unknown,
    options?: RequestInit & { retryUnauthorized?: boolean },
  ): Promise<T> {
    const { retryUnauthorized, ...requestOptions } = options ?? {};
    return apiFetch<T>(
      path,
      {
        ...requestOptions,
        method: "POST",
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      undefined,
      retryUnauthorized,
    );
  },

  postForm<T>(path: string, body: FormData, options?: RequestInit): Promise<T> {
    return apiFetch<T>(path, {
      ...options,
      method: "POST",
      body,
    });
  },

  patch<T>(path: string, body?: unknown, options?: RequestInit & { retryUnauthorized?: boolean }): Promise<T> {
    const { retryUnauthorized, ...requestOptions } = options ?? {};
    return apiFetch<T>(path, {
      ...requestOptions,
      method: "PATCH",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }, undefined, retryUnauthorized);
  },

  patchForm<T>(
    path: string,
    body: FormData,
    options?: RequestInit,
  ): Promise<T> {
    return apiFetch<T>(path, {
      ...options,
      method: "PATCH",
      body,
    });
  },

  put<T>(path: string, body?: unknown, options?: RequestInit): Promise<T> {
    return apiFetch<T>(path, {
      ...options,
      method: "PUT",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  },

  delete<T>(path: string, options?: RequestInit): Promise<T> {
    return apiFetch<T>(path, { ...options, method: "DELETE" });
  },
};
