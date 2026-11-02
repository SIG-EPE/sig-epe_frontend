import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/auth/refresh-session", () => ({ refreshSession: refresh }));
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const filename = "copia-de-lectura-2026-11-01_14-30-00.xlsx";
const revision = "a".repeat(64);
function response(headers: Record<string, string> = {}, bytes = new Uint8Array([80, 75, 3, 4, 1])) {
  return new Response(bytes, { headers: { "Content-Type": mime, "Content-Disposition": `attachment; filename*=UTF-8''${filename}`, "X-Workbook-Source-Revision": revision, ...headers } });
}
beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); refresh.mockReset(); useAuthStore.setState({ accessToken: "synthetic-token" }); });
describe("fresh fenced business workbook download GET", () => {
  it("uses central authenticated no-store binary reader, exact server basename and revision", async () => {
    vi.mocked(fetch).mockResolvedValue(response()); const signal = new AbortController().signal;
    const result = await api.workbookBlob("/preview?format=business-workbook-download", revision, { signal });
    expect(result.filename).toBe(filename); expect(result.blob.type).toBe(mime); expect(result.blob.size).toBe(5);
    const init = vi.mocked(fetch).mock.calls[0][1];
    expect(init).toMatchObject({ method: "GET", signal, cache: "no-store", credentials: "include" });
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic-token");
  });
  it.each(["text/html", "application/json", "application/zip", ""])("rejects MIME %s", async type => {
    vi.mocked(fetch).mockResolvedValue(response({ "Content-Type": type }));
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status: 415 });
  });
  it.each(["", "b".repeat(64)])("rejects absent or changed source revision", async hash => {
    vi.mocked(fetch).mockResolvedValue(response({ "X-Workbook-Source-Revision": hash }));
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status: 409 });
  });
  it.each(["attachment; filename=../../private.xlsx", "attachment; filename=informe.xlsx", "attachment; filename*=UTF-8''%ZZ", ""])("rejects unsafe/noncanonical filename %s", async disposition => {
    vi.mocked(fetch).mockResolvedValue(response({ "Content-Disposition": disposition }));
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status: 415 });
  });
  it("rejects wrong signature and declared oversized output", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({}, new Uint8Array([1, 2, 3, 4]))).mockResolvedValueOnce(response({ "Content-Length": "10485761" }));
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status: 415 });
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status: 415 });
  });
  it("bounds actual streamed bytes without trusting Content-Length", async () => {
    vi.mocked(fetch).mockResolvedValue(response({}, new Uint8Array(10 * 1024 * 1024 + 1)));
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status: 413 });
  });
  it("refreshes authenticated GET once, preserving signal and binary validation", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(response());
    refresh.mockResolvedValue({ accessToken: "new-token" });
    const signal = new AbortController().signal;
    await expect(api.workbookBlob("/preview", revision, { signal })).resolves.toMatchObject({ filename });
    expect(vi.mocked(fetch).mock.calls[1][1]?.signal).toBe(signal);
  });
  it.each(["abort", "session"])("rejects delayed bytes after %s, no retry", async change => {
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController(); const pending = api.workbookBlob("/preview", revision, { signal: controller.signal });
    if (change === "abort") controller.abort(); else bumpQueryCacheSessionGeneration();
    finish(response()); await expect(pending).rejects.toMatchObject({ name: "AbortError" }); expect(refresh).not.toHaveBeenCalled();
  });
  it.each([403, 404])("preserves terminal HTTP %s", async status => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ statusCode: status, message: "unavailable" }), { status }));
    await expect(api.workbookBlob("/preview", revision)).rejects.toMatchObject({ status });
  });
});
