import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GeneratedReportWorkbookPreview } from "@/components/requests/generated-report-workbook-preview";
import { api, ApiRequestError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
import { parseBusinessWorkbookPreview, type BusinessWorkbookPreviewDto, type WorkbookCell } from "@/types/workbook-preview";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), workbookBlob: vi.fn(), post: vi.fn(), patch: vi.fn() } };
});
const props = { requestId: "request-current", documentId: "document-current", filename: "Original.xlsx", business: true, artifactVersion: "export-1" };
const revision = "a".repeat(64);
function cell(column: number, displayText: string): WorkbookCell {
  return { column, kind: "text", rawValue: displayText, displayText, numberFormat: null, hasFormula: false, warning: null,
    style: { bold: false, italic: false, alignment: "left", color: null, backgroundColor: null } };
}
function workbook(documentId = props.documentId): BusinessWorkbookPreviewDto {
  return { kind: "business-workbook", version: 1, projectionVersion: 1, sourceRevision: revision, warnings: ["NO_ORIGIN_LABELS"], documentId, filename: props.filename,
    sheets: ["Resumen", "Filas", "Totales POA", "Devoluciones"].map((name, i) => ({ id: String(i), name, rowCount: 1,
      columns: [{ index: 1, width: 32 }, { index: 2, width: 20 }], merges: [], rows: [{ index: 1, cells: [cell(1, ["Filas de gasto", "Sustento.pdf", "Gasto de destino", "Justificación del origen"][i]), cell(2, i === 0 ? "1" : "S/ 300.00")] }] })) };
}
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function open() { fireEvent.click(screen.getByRole("button", { name: "Ver informe" })); }
function close() { fireEvent.click(screen.getByText("Cerrar", { exact: true })); }
const filename = "copia-de-lectura-2026-11-01_15-04-05.xlsx";
beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.setState({ user: { id: "owner", firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic",
    role: { code: "GIOF_GESTOR", name: "GIOF" }, onboardingCompleted: true, authSource: "LOCAL" }, isLoading: false });
  vi.mocked(api.get).mockResolvedValue(workbook());
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:copy") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("business stored-workbook view and private lazy memory", () => {
  it("requests exact current business ID lazily, shows four human tabs and stored integer, reuses completed read", async () => {
    render(<GeneratedReportWorkbookPreview {...props} />);
    expect(api.get).not.toHaveBeenCalled(); open();
    await screen.findByText("Filas de gasto");
    expect(screen.getByRole("heading", { name: "Informe de rendición" })).toBeInTheDocument();
    expect(screen.getByText("Vista de lectura del informe generado")).toBeInTheDocument();
    expect(screen.getByText("Copia de lectura")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.queryByText("1.00")).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["Resumen", "Filas", "Totales POA", "Devoluciones"]);
    expect(screen.queryByRole("columnheader", { name: "A" })).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledExactlyOnceWith("/requests/request-current/documents/document-current/preview?format=business-workbook", { signal: expect.any(AbortSignal), cache: "no-store" });
    fireEvent.click(screen.getByRole("tab", { name: "Filas" })); expect(screen.getByText("Sustento.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Devoluciones" })); expect(screen.getByText("Justificación del origen")).toBeInTheDocument();
    close(); open(); expect(screen.queryByRole("status", { name: "Cargando informe" })).not.toBeInTheDocument();
    expect(screen.getByText("Filas de gasto")).toBeInTheDocument(); expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
  });
  it("expires five minutes from completion without sliding on reopen", async () => {
    let now = 1000; vi.spyOn(Date, "now").mockImplementation(() => now);
    render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto"); close();
    now += 240000; open(); close(); expect(api.get).toHaveBeenCalledTimes(1);
    now += 60001; open(); await screen.findByText("Filas de gasto"); expect(api.get).toHaveBeenCalledTimes(2);
  });
  it("does not retain completed DTO larger than the single-entry 8MiB cap", async () => {
    const dto = workbook(); const first = dto.sheets[0];
    const large = { ...dto, sheets: [{ ...first, rowCount: 25000, rows: Array.from({ length: 25000 }, (_, i) => ({ index: i + 1, cells: first.rows[0].cells })) }, ...dto.sheets.slice(1)] };
    expect(new TextEncoder().encode(JSON.stringify(large)).length).toBeGreaterThan(8 * 1024 * 1024);
    vi.mocked(api.get).mockResolvedValue(large);
    render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findAllByText("Filas de gasto");
    expect(screen.getAllByRole("row")).toHaveLength(100); close(); open();
    await screen.findAllByText("Filas de gasto"); expect(api.get).toHaveBeenCalledTimes(2);
  });
  it("deduplicates pending click and keeps literal cells/cached-result warnings inert", async () => {
    const pending = deferred<BusinessWorkbookPreviewDto>(); vi.mocked(api.get).mockReturnValue(pending.promise);
    render(<GeneratedReportWorkbookPreview {...props} />); open(); open(); expect(api.get).toHaveBeenCalledTimes(1);
    const dto = workbook(); const first = dto.sheets[0];
    await act(async () => pending.resolve({ ...dto, sheets: [{ ...first, rows: [{ index: 1, cells: [cell(1, '<img src=x onerror=alert(1)> https://example.test'), { ...cell(2, ""), hasFormula: true, warning: "FORMULA_RESULT_MISSING", rawValue: null }] }] }, ...dto.sheets.slice(1)] }));
    expect(screen.getByText('<img src=x onerror=alert(1)> https://example.test')).toBeInTheDocument();
    expect(screen.getByText("No se pudo calcular")).toBeInTheDocument(); expect(screen.getByRole("dialog").querySelector("img, a, iframe, script")).toBeNull();
  });
  it.each(["document", "artifact", "request", "session", "role", "logout"])("discards cached private data after %s changes even closed", async change => {
    const view = render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto"); close();
    const altered = { ...props, ...(change === "document" ? { documentId: "new-doc" } : change === "artifact" ? { artifactVersion: "export-2" } : change === "request" ? { requestId: "request-B" } : {}) };
    if (change === "session") act(() => { bumpQueryCacheSessionGeneration(); useAuthStore.setState({ isLoading: false }); });
    if (change === "role") act(() => { const user = useAuthStore.getState().user!; useAuthStore.setState({ user: { ...user, role: { code: "ADMIN_SISTEMA", name: "Admin" } } }); });
    if (change === "logout") { const user = useAuthStore.getState().user; act(() => useAuthStore.setState({ user: null })); act(() => useAuthStore.setState({ user })); }
    view.rerender(<GeneratedReportWorkbookPreview {...altered} />);
    vi.mocked(api.get).mockResolvedValue(workbook(altered.documentId));
    open(); await screen.findByText("Filas de gasto"); expect(api.get).toHaveBeenCalledTimes(2);
  });
  it("aborts unfinished close and ignores late completion before a new read", async () => {
    const old = deferred<BusinessWorkbookPreviewDto>(); vi.mocked(api.get).mockReturnValueOnce(old.promise);
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    const signal = vi.mocked(api.get).mock.calls[0][1]?.signal; close(); expect(signal?.aborted).toBe(true);
    open(); await screen.findByText("Filas de gasto"); await act(async () => old.resolve(workbook()));
    close(); open(); expect(api.get).toHaveBeenCalledTimes(2);
  });
  it("never resurrects completed cache on request A→B→A", async () => {
    const view = render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto"); close();
    view.rerender(<GeneratedReportWorkbookPreview {...props} requestId="B" />);
    view.rerender(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto"); expect(api.get).toHaveBeenCalledTimes(2);
  });
  it("rejects old technical responses without raw fallback or external navigation", async () => {
    vi.mocked(api.get).mockResolvedValue({ ...workbook(), kind: "workbook" });
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Se requiere actualizar");
    expect(screen.queryByRole("tab")).not.toBeInTheDocument(); expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Descargar copia de lectura" })).not.toBeInTheDocument();
  });
  it("rejects metadata/file hash mismatch", async () => {
    render(<GeneratedReportWorkbookPreview {...props} expectedSourceRevision={"b".repeat(64)} />); open();
    expect(await screen.findByRole("alert")).toHaveTextContent("El informe cambió");
  });
  it("downloads fresh authorized bytes on every explicit click and uses only server filename", async () => {
    vi.mocked(api.workbookBlob).mockResolvedValue({ blob: new Blob(["copy"]), filename });
    render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto");
    fireEvent.click(screen.getByRole("button", { name: "Descargar copia de lectura" }));
    await act(async () => {});
    expect(api.workbookBlob).toHaveBeenCalledWith("/requests/request-current/documents/document-current/preview?format=business-workbook-download", revision, { signal: expect.any(AbortSignal) });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Descargar copia de lectura" })); await act(async () => {});
    expect(api.workbookBlob).toHaveBeenCalledTimes(2); expect(api.get).toHaveBeenCalledTimes(1);
    close(); expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:copy");
  });
  it.each(["close", "document", "session"])("never creates a URL for stale download after %s", async change => {
    const pending = deferred<{ blob: Blob; filename: string }>(); vi.mocked(api.workbookBlob).mockReturnValue(pending.promise);
    const view = render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto");
    fireEvent.click(screen.getByRole("button", { name: "Descargar copia de lectura" }));
    const signal = vi.mocked(api.workbookBlob).mock.calls[0][2]?.signal;
    if (change === "close") close();
    else if (change === "document") view.rerender(<GeneratedReportWorkbookPreview {...props} documentId="new" />);
    else act(() => { bumpQueryCacheSessionGeneration(); useAuthStore.setState({ isLoading: true }); });
    await act(async () => pending.resolve({ blob: new Blob(["stale"]), filename }));
    expect(signal?.aborted).toBe(true); expect(URL.createObjectURL).not.toHaveBeenCalled(); expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });
  it("forgets private preview after download authorization denial", async () => {
    vi.mocked(api.workbookBlob).mockRejectedValue(new ApiRequestError(403, { statusCode: 403, message: "private", error: "Forbidden", path: "", timestamp: "" }));
    render(<GeneratedReportWorkbookPreview {...props} />); open(); await screen.findByText("Filas de gasto");
    fireEvent.click(screen.getByRole("button", { name: "Descargar copia de lectura" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no está disponible");
    expect(screen.queryByText("Filas de gasto")).not.toBeInTheDocument(); close(); open(); await screen.findByText("Filas de gasto"); expect(api.get).toHaveBeenCalledTimes(2);
  });
  it("validates exact business schema, four names, revision, identity and retained raw style defenses", () => {
    expect(parseBusinessWorkbookPreview(workbook(), props.documentId)).toEqual(workbook());
    for (const invalid of [{ ...workbook(), projectionVersion: 2 }, { ...workbook(), sourceRevision: "private-id" }, { ...workbook(), warnings: ["unknown"] },
      { ...workbook(), sheets: workbook().sheets.slice(0, 3) }, { ...workbook(), documentId: "wrong" }, { ...workbook(), sheets: workbook().sheets.map(s => ({ ...s, rowCount: 2 })) }]) {
      expect(() => parseBusinessWorkbookPreview(invalid, props.documentId)).toThrow();
    }
  });
});
