import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GeneratedReportWorkbookPreview } from "@/components/requests/generated-report-workbook-preview";
import { api, ApiRequestError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { bumpQueryCacheSessionGeneration } from "@/lib/query-cache";
import { parseWorkbookPreview, type WorkbookCell, type WorkbookPreviewDto, type WorkbookSheet } from "@/types/workbook-preview";

vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn(), patch: vi.fn() } };
});
const props = { requestId: "request-current", documentId: "document-current", filename: "Informe actual.xlsx", generatedDate: "01/11/2026" };
function cell(column: number, displayText: string): WorkbookCell {
  return { column, kind: "text", rawValue: displayText, displayText, numberFormat: null, hasFormula: false, warning: null,
    style: { bold: false, italic: false, alignment: "left", color: null, backgroundColor: null } };
}
function sheet(name = "Resumen", id = "1", count = 101): WorkbookSheet {
  return { id, name, rowCount: count, columns: [{ index: 1, width: 20 }, { index: 2, width: 16 }],
    rows: Array.from({ length: count }, (_, i) => ({ index: i + 1, cells: [cell(1, `${name} fila ${i + 1}`), cell(2, "S/ 300.00")] })), merges: [] };
}
function workbook(documentId = props.documentId): WorkbookPreviewDto {
  return { kind: "workbook", version: 1, documentId, filename: props.filename,
    sheets: [sheet(), ...["Filas", "TotalesPOA", "Devoluciones", "Distribución origen", "Saldos origen"].map((name, i) => sheet(name, String(i + 2), 1))] };
}
function deferred() {
  let resolve!: (v: WorkbookPreviewDto) => void;
  const promise = new Promise<WorkbookPreviewDto>(r => { resolve = r; });
  return { promise, resolve };
}
function open() { fireEvent.click(screen.getByRole("button", { name: "Ver informe" })); }
function close() { fireEvent.keyDown(document, { key: "Escape" }); }
function apiError(status: number, code?: string) {
  return new ApiRequestError(status, { statusCode: status, code, message: "PRIVATE driver path", error: "Error", timestamp: "", path: "" });
}
beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.setState({ user: { id: "actor-1", firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic",
    role: { code: "SOLICITANTE_EPE", name: "Solicitante" }, onboardingCompleted: true, authSource: "LOCAL" }, isLoading: false });
});

describe("generated workbook READ viewer", () => {
  it("fetches only on click through authenticated JSON helper and paginates only selected sheet", async () => {
    const pending = deferred(); vi.mocked(api.get).mockReturnValue(pending.promise);
    render(<GeneratedReportWorkbookPreview {...props} />);
    expect(api.get).not.toHaveBeenCalled(); open();
    expect(screen.getByRole("status", { name: "Cargando informe" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("S/ 300.00")).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledExactlyOnceWith("/requests/request-current/documents/document-current/preview?format=workbook", { signal: expect.any(AbortSignal), cache: "no-store" });
    await act(async () => pending.resolve(workbook()));
    expect(screen.getByRole("heading", { name: props.filename })).toBeInTheDocument();
    expect(screen.getByText(/Generado: 01\/11\/2026/)).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(6);
    expect(screen.getAllByRole("row")).toHaveLength(101);
    expect(screen.queryByText("Resumen fila 101")).not.toBeInTheDocument();
    expect(screen.queryByText("Filas fila 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByText("Resumen fila 101")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
    fireEvent.keyDown(screen.getByRole("tab", { name: "Resumen" }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Filas" })).toHaveFocus();
    expect(screen.getByText("Filas fila 1")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1); expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
  });

  it("renders literal HTML and URLs, cached formula text, missing cache without zero, horizontal merges", async () => {
    const dto = workbook(); const s = sheet("Resumen", "1", 3);
    const first = cell(1, '<img src=x onerror=alert(1)> https://private.example');
    const missing: WorkbookCell = { ...cell(1, "No se pudo calcular"), kind: "error", rawValue: null, hasFormula: true, warning: "FORMULA_RESULT_MISSING" };
    vi.mocked(api.get).mockResolvedValue({ ...dto, sheets: [{ ...s, merges: [{ top: 1, bottom: 1, left: 1, right: 2 }], rows: [
      { index: 1, cells: [first, { ...cell(2, ""), kind: "empty", rawValue: null }] },
      { index: 2, cells: [missing, { ...cell(2, "S/ 300.00"), kind: "number", rawValue: 300, hasFormula: true }] }, s.rows[2],
    ] }] });
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    expect(await screen.findByText(first.displayText)).toHaveAttribute("colspan", "2");
    expect(screen.getByText("No se pudo calcular")).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("img, a, iframe, script")).toBeNull();
    expect(within(dialog).queryByText("0")).not.toBeInTheDocument();
  });

  it("does not duplicate an anchor when a merge crosses a page", async () => {
    const s = sheet(); vi.mocked(api.get).mockResolvedValue({ ...workbook(), sheets: [{ ...s, merges: [{ top: 100, bottom: 101, left: 1, right: 2 }] }] });
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    await screen.findByText("Resumen fila 100");
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.queryByText("Resumen fila 100")).not.toBeInTheDocument();
    expect(screen.getByText("Celda combinada continua").closest("td")).toHaveAttribute("colspan", "2");
  });

  it("aborts close and reopening ignores a prior successful response", async () => {
    const old = deferred(); const fresh = deferred();
    vi.mocked(api.get).mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    const options = vi.mocked(api.get).mock.calls[0][1]; close();
    expect(options?.signal?.aborted).toBe(true); open();
    await act(async () => old.resolve(workbook()));
    expect(screen.queryByText("Resumen fila 1")).not.toBeInTheDocument();
    await act(async () => fresh.resolve(workbook()));
    expect(screen.getByText("Resumen fila 1")).toBeInTheDocument();
  });

  it("retires A→B→A and relabels the active current document with no old cells", async () => {
    const a = deferred(); const b = deferred(); const a2 = deferred();
    vi.mocked(api.get).mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(a2.promise);
    const view = render(<GeneratedReportWorkbookPreview {...props} />); open();
    view.rerender(<GeneratedReportWorkbookPreview {...props} documentId="B" filename="Nuevo.xlsx" />);
    expect(screen.getByRole("heading", { name: "Nuevo.xlsx" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Cargando informe" })).toBeInTheDocument();
    view.rerender(<GeneratedReportWorkbookPreview {...props} />);
    await act(async () => { a.resolve(workbook()); b.resolve(workbook("B")); });
    expect(screen.queryByText("Resumen fila 1")).not.toBeInTheDocument();
    await act(async () => a2.resolve(workbook()));
    expect(screen.getByText("Resumen fila 1")).toBeInTheDocument();
  });

  it.each(["actor", "session", "loading"])("retires active read on %s change", async change => {
    const old = deferred(); vi.mocked(api.get).mockReturnValue(old.promise);
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    await act(async () => {
      if (change === "actor") useAuthStore.setState({ user: { ...useAuthStore.getState().user!, id: "actor-2" } });
      if (change === "session") { bumpQueryCacheSessionGeneration(); useAuthStore.setState({}); }
      if (change === "loading") useAuthStore.setState({ isLoading: true });
    });
    await act(async () => old.resolve(workbook()));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Resumen fila 1")).not.toBeInTheDocument();
  });

  it.each([
    [404, undefined, "El informe no está disponible para esta revisión."],
    [403, undefined, "El informe no está disponible para esta revisión."],
    [413, "WORKBOOK_PREVIEW_TOO_LARGE", "El informe supera el límite del visor."],
    [415, "WORKBOOK_PREVIEW_UNSUPPORTED", "El formato de este informe no es compatible con el visor."],
    [409, undefined, "El informe cambió. Cierra el visor y vuelve a abrir el informe actual."],
  ])("localizes permanent HTTP %s without server details or retry mutation", async (status, code, message) => {
    vi.mocked(api.get).mockRejectedValue(apiError(status as number, code));
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    expect(await screen.findByRole("alert")).toHaveTextContent(message!);
    expect(screen.queryByText(/PRIVATE/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reintentar lectura" })).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
  });

  it("generic error retries only the same GET; malformed/wrong identity never paints", async () => {
    vi.mocked(api.get).mockResolvedValueOnce(workbook("historical")).mockResolvedValueOnce(workbook());
    render(<GeneratedReportWorkbookPreview {...props} />); open();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo mostrar");
    expect(screen.queryByText("Resumen fila 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar lectura" }));
    expect(await screen.findByText("Resumen fila 1")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2); expect(api.post).not.toHaveBeenCalled();
  });

  it("rejects malformed dimensions, nonfinite numbers, CSS injection, overlap and unknown protocol", () => {
    const good = workbook(); expect(parseWorkbookPreview(good, props.documentId)).toBe(good);
    const s = good.sheets[0];
    for (const candidate of [
      { ...good, version: 2 }, { ...good, sheets: [{ ...s, rowCount: 50000 }] },
      { ...good, sheets: [{ ...s, columns: [{ index: 1, width: Infinity }] }] },
      { ...good, sheets: [{ ...s, rows: [{ index: 1, cells: [{ ...cell(1, "bad"), style: { ...cell(1, "").style, color: "url(https://third-party)" } }] }] }] },
      { ...good, sheets: [{ ...s, merges: [{ top: 1, bottom: 1, left: 1, right: 2 }, { top: 1, bottom: 1, left: 2, right: 2 }] }] },
    ]) expect(() => parseWorkbookPreview(candidate, props.documentId)).toThrow();
  });
});
