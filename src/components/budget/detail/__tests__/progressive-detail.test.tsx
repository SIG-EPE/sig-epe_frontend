import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LineDetailPage } from "../line-detail-page";
import { api, ApiRequestError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import { beginPoaMutation } from "@/hooks/use-poa-mutation-version";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "line-1" }), useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn() } };
});
vi.mock("../draft-cost-modal", () => ({ DraftCostModal: ({ line }: { line: { unit_price: number } }) => <div>Formulario FULL {line.unit_price}</div> }));

const baseRef = "a".repeat(64);
const financeRef = "b".repeat(64);
const base = {
  view: "detail", id: "line-1", base_ref: baseRef, observed_at: "2026-10-24", amendment_revision: "1",
  line_code: "POA-1", fiscal_year_id: "year-1", organizational_unit_id: "unit-1", budget_category_id: "category-1",
  territory_id: null, program_id: null, operative_action_id: null, resource_id: null,
  planning_type: "GESTION", resource_description: "Recurso progresivo", importance: null, frequency: null,
  status: "APPROVED", created_by: "actor", approved_by: null, rejection_reason: null, created_at: "2026-01-01", updated_at: "2026-01-01", submitted_at: null, approved_at: null,
  currency: "USD", unit_price_decimal: "17400", quantity_decimal: "1", total_cost_decimal: "17400",
  fiscalYear: { id: "year-1", year: 2026, status: "ACTIVE" }, organizationalUnit: { id: "unit-1", code: "U1", name: "Unidad visible" },
  budgetCategory: { id: "category-1", code: null, name: "Categoría" }, territory: null, program: null,
  monthlyDistribution: Array.from({ length: 12 }, (_, i) => ({ id: null, month: i + 1, planned_amount_decimal: "0" })), fundingSources: [],
};
const provenance = { imported: "0", manual: "900", system_rendition: "0", system_paid_allocation: "0", system_paid_legacy: "0", total: "900", system_lineages: [], totals_complete: true, unresolved_count: 0 };
const summary = { view: "summary", id: base.id, line_id: base.id, fiscal_year_id: base.fiscal_year_id, currency: base.currency, accounting_currency: "PEN", base_ref: baseRef, financial_ref: financeRef, observed_at: "2026-10-24", as_of: "2026-10-24", months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, executed_amount_decimal: i === 8 ? "900" : "0", execution_provenance: provenance, unresolved_count: 0, totals_complete: true })), totals_complete: true, approved_amendment_warnings: [] };
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const get = vi.mocked(api.get);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: "actor", role: { code: "GIOF_MANAGER" } } as AuthUser, accessToken: "synthetic", isLoading: false });
});
describe("detalle POA progresivo con HTTP sintético", () => {
  it("decodifica el resumen nativo con rendición en Setiembre y omite GET de Mayo y Junio", async () => {
    const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
    get.mockImplementation(actual.api.get);
    const nativeSummary = { ...summary, months: summary.months.map((m) => ({ ...m,
      movements_known_empty: m.month !== 9,
      execution_provenance: { ...provenance, manual: "0", system_rendition: m.month === 9 ? "900" : "0",
        system_lineages: m.month === 9 ? [{ lineage_key: "native-september", winner: "RENDITION", amount: "900" }] : [] },
    })) };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      const data = path.includes("view=detail") ? base : path.includes("view=summary") ? nativeSummary :
        { ...summary, month: 9, movements: [], totalsComplete: true, unresolvedCount: 0, truncated: false, resolvedAmountDecimal: "0" };
      return new Response(JSON.stringify({ data }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<LineDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Mayo" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Junio" }));
    expect(await screen.findAllByText("Sin movimientos registrados en este mes")).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    await screen.findByText("Sin movimientos en este mes");
    expect(fetchMock.mock.calls.filter(([path]) => String(path).includes("/movements"))).toHaveLength(1);
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("/monthly/9/movements");
  });
  it("abre Junio confirmado vacío sin GET, conserva el panel y carga Setiembre normalmente", async () => {
    const finance = deferred<typeof summary>();
    const verified = { ...summary, months: summary.months.map((m) => ({ ...m, movements_known_empty: m.month === 6 })) };
    get.mockImplementation(async (path) => path.includes("view=detail") ? base : path.includes("view=summary") ? finance.promise : { ...summary, month: 9, movements: [], totalsComplete: true, unresolvedCount: 0, truncated: false, resolvedAmountDecimal: "0" });
    render(<LineDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir movimientos de Junio" }));
    expect(screen.getByLabelText("Cargando movimientos de Junio")).toBeVisible();
    expect(screen.queryByText("Sin movimientos registrados en este mes")).not.toBeInTheDocument();
    await act(async () => finance.resolve(verified));
    expect(await screen.findByText("Sin movimientos registrados en este mes")).toBeVisible();
    expect(screen.getByText("Ejecución reconciliada")).toBeVisible();
    expect(screen.getByText("Pagos sin desglose por línea: S/ 0.00")).toHaveAttribute("title", expect.stringContaining("sin desglose"));
    expect(get).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar movimientos de Junio" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Junio" }));
    expect(get).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    await screen.findByText("Sin movimientos en este mes");
    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls[2][0]).toContain("/monthly/9/movements");
  });

  it.each([undefined, false, true])("no deduce vacío de un total cero sin prueba completa (%s)", async (proof) => {
    const zeroSummary = { ...summary, months: summary.months.map((m) => ({ ...m, executed_amount_decimal: "0", movements_known_empty: proof, totals_complete: proof !== true, unresolved_count: proof === true ? 1 : 0 })) };
    get.mockImplementation(async (path) => path.includes("view=detail") ? base : path.includes("view=summary") ? zeroSummary : { ...summary, month: 6, movements: [], totalsComplete: true, unresolvedCount: 0, truncated: false, resolvedAmountDecimal: "0" });
    render(<LineDetailPage />);
    await waitFor(() => expect(screen.queryAllByLabelText("Cargando ejecución")).toHaveLength(0));
    fireEvent.click(await screen.findByRole("button", { name: "Abrir movimientos de Junio" }));
    await screen.findByText("Sin movimientos en este mes");
    expect(get.mock.calls.filter(([path]) => path.includes("/movements"))).toHaveLength(1);
    expect(screen.queryByText("Sin movimientos registrados en este mes")).not.toBeInTheDocument();
  });

  it("invalida la confirmación vacía al actualizar después de una mutación propia", async () => {
    let summaries = 0;
    const currentFinance = deferred<object>();
    get.mockImplementation(async (path) => {
      if (path.includes("view=detail")) return base;
      if (path.includes("view=summary")) return ++summaries === 1 ? { ...summary, months: summary.months.map((m) => ({ ...m, movements_known_empty: m.month === 6 })) } : currentFinance.promise;
      return { ...summary, financial_ref: "c".repeat(64), month: 6, movements: [], totalsComplete: true, unresolvedCount: 0, truncated: false, resolvedAmountDecimal: "0" };
    });
    render(<LineDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Junio" }));
    await screen.findByText("Sin movimientos registrados en este mes");
    act(() => beginPoaMutation(base.id, base.fiscal_year_id, true)());
    await waitFor(() => expect(summaries).toBe(2));
    expect(screen.queryByText("Sin movimientos registrados en este mes")).not.toBeInTheDocument();
    await act(async () => currentFinance.resolve({ ...summary, financial_ref: "c".repeat(64) }));
    await screen.findByText("Sin movimientos en este mes");
    expect(get.mock.calls.filter(([path]) => path.includes("/movements"))).toHaveLength(1);
    expect(get.mock.calls.at(-1)?.[0]).toContain(`financial_ref=${"c".repeat(64)}`);
  });
  it("restaura la presentación mensual y conserva el resumen al reintentar movimientos", async () => {
    const finance = deferred<typeof summary>();
    const movements = deferred<object>();
    const penSummary = { ...summary, currency: "PEN" };
    let monthReads = 0;
    get.mockImplementation(async (path) => {
      if (path.includes("view=detail")) return { ...base, currency: "PEN" };
      if (path.includes("view=summary")) return finance.promise;
      if (++monthReads === 1) return movements.promise;
      return {
        ...penSummary, month: 9, resolvedAmountDecimal: "900", unresolvedCount: 0, totalsComplete: true, truncated: false,
        movements: [{ id: "movement-source-id", source: "REQUEST", origin: "PAID_ALLOCATION", requestId: "request-1", requestCode: "SOL-1", concept: "Compra", amount: 900, amountDecimal: "900", currency: "PEN", eventAt: "2026-09-17" }],
      };
    });
    render(<LineDetailPage />);
    const expand = await screen.findByRole("button", { name: "Abrir movimientos de Setiembre" });
    const row = expand.closest("tr")!;
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand.querySelector("svg")).not.toBeNull();
    expect(within(row).getByText("Setiembre")).toBeVisible();
    expect(within(row).getByText("S/ 0.00")).toBeVisible();
    expect(within(row).getByText("Por verificar")).not.toHaveClass("text-destructive");
    fireEvent.click(expand);
    expect(screen.getByLabelText("Cargando ejecución reconciliada")).toBeVisible();
    expect(screen.getByLabelText("Cargando movimientos de Setiembre")).toBeVisible();
    expect(monthReads).toBe(0);
    await act(async () => finance.resolve(penSummary));
    const balance = within(row).getByText("-S/ 900.00");
    expect(balance).toHaveClass("text-right", "font-mono", "text-destructive");
    const total = screen.getByText("Total", { selector: "td" }).closest("tr")!;
    expect(within(total).getByText("-S/ 900.00")).toHaveClass("text-destructive");
    expect(within(screen.getByRole("button", { name: "Abrir movimientos de Enero" }).closest("tr")!).getAllByText("S/ 0.00").every((cell) => !cell.classList.contains("text-destructive"))).toBe(true);
    const panel = screen.getByText("Ejecución reconciliada").parentElement!;
    expect(within(panel).getByText("Manual: S/ 900.00")).toBeVisible();
    expect(within(panel).getByText("Total: S/ 900.00").parentElement).toHaveClass("sm:grid-cols-2", "lg:grid-cols-3");
    expect(screen.getByRole("button", { name: "Registrar ejecución manual" })).toHaveClass("w-fit", "text-xs");
    expect(screen.getByRole("button", { name: "Registrar ejecución manual" }).querySelector("svg")).not.toBeNull();
    await act(async () => movements.reject(new Error("movements unavailable")));
    expect(await screen.findByRole("button", { name: "Actualizar movimientos" })).toBeVisible();
    expect(balance).toHaveTextContent("-S/ 900.00");
    fireEvent.click(screen.getByRole("button", { name: "Actualizar movimientos" }));
    const requestLink = await screen.findByRole("link", { name: "Ver Solicitud SOL-1" });
    expect(requestLink).toHaveAttribute("href", "/requests/request-1");
    expect(requestLink).toHaveClass("text-primary", "hover:underline", "focus-visible:ring-2");
    expect(screen.getByText("17/09/26")).toBeVisible();
    expect(within(screen.getByRole("table", { name: "Movimientos de Setiembre" })).getByText("S/ 900.00")).toHaveClass("text-right", "font-mono");
    expect(get.mock.calls.filter(([path]) => path.includes("view=summary"))).toHaveLength(1);
  });
  it("publica base sin FULL ni ceros financieros; abre solo Setiembre y conserva el mes cerrado", async () => {
    const finance = deferred<typeof summary>();
    get.mockImplementation(async (path) => {
      if (path.includes("/movements")) return { ...summary, month: 9, movements: [], resolvedAmountDecimal: "0", unresolvedCount: 0, totalsComplete: true, truncated: false };
      if (path.includes("view=summary")) return finance.promise;
      if (path.includes("view=detail")) return base;
      throw new Error(`GET inesperado: ${path}`);
    });
    const { rerender } = render(<LineDetailPage />);
    expect(await screen.findByText("Recurso progresivo", { selector: "h1" })).toBeVisible();
    expect(screen.getByText(/Revisando avisos/)).toBeVisible();
    expect(screen.getAllByLabelText("Cargando ejecución")).toHaveLength(12);
    expect(get.mock.calls.every(([path]) => path.includes("view="))).toBe(true);
    expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeDisabled();
    await act(async () => finance.resolve(summary));
    const row = screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }).closest("tr")!;
    expect(within(row).getByText(/900/)).toBeVisible();
    expect(get).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    expect(await screen.findByText("Sin movimientos en este mes")).toBeVisible();
    expect(get.mock.calls[2][0]).toContain(`/monthly/9/movements?base_ref=${baseRef}&financial_ref=${financeRef}`);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar movimientos de Setiembre" }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    rerender(<LineDetailPage />);
    expect(get).toHaveBeenCalledTimes(3);
  });
  it("503 financiero conserva base; 403 financiero oculta toda la página", async () => {
    get.mockImplementation(async (path) => { if (path.includes("view=detail")) return base; throw new ApiRequestError(503, { statusCode: 503, error: "Unavailable", timestamp: "2026-10-24", path, message: "unavailable", code: "POA_FINANCIAL_READ_UNAVAILABLE" }); });
    render(<LineDetailPage />);
    expect(await screen.findByText(/No se pudo comprobar la ejecución/)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Recurso progresivo" })).toBeVisible();
    get.mockRejectedValue(new ApiRequestError(403, { statusCode: 403, error: "Forbidden", timestamp: "2026-10-24", path: "/synthetic", message: "Forbidden" }));
    fireEvent.click(screen.getByRole("button", { name: "Reintentar resumen" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Recurso progresivo" })).not.toBeInTheDocument());
    expect(screen.getByText(/No tienes acceso/)).toBeVisible();
  });
  it("no monta editor hasta FULL fresco y rotar JWT no pierde su sesión", async () => {
    const full = deferred<object>();
    get.mockImplementation(async (path) => path.includes("view=detail") ? { ...base, status: "DRAFT" } : path.includes("view=summary") ? summary : full.promise);
    render(<LineDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar costo" }));
    expect(await screen.findByText("Cargando detalle para editar")).toBeVisible();
    expect(screen.queryByText(/Formulario FULL/)).not.toBeInTheDocument();
    await act(async () => full.resolve({ ...base, status: "DRAFT", unit_price: 73, quantity: 1, total_cost: 73 }));
    expect(await screen.findByText("Formulario FULL 73")).toBeVisible();
    act(() => useAuthStore.setState({ accessToken: "rotated-synthetic" }));
    expect(screen.getByText("Formulario FULL 73")).toBeVisible();
    expect(get.mock.calls.filter(([path]) => !path.includes("view="))).toHaveLength(1);
  });
  it("412 retira importes anteriores, no reintenta solo y actualiza dependencias con una acción", async () => {
    let monthReads = 0, summaryReads = 0;
    const currentRef = "c".repeat(64);
    get.mockImplementation(async (path) => {
      if (path.includes("view=detail")) return base;
      if (path.includes("view=summary")) return { ...summary, financial_ref: ++summaryReads === 1 ? financeRef : currentRef };
      if (++monthReads === 1) throw new ApiRequestError(412, { statusCode: 412, message: "stale", code: "POA_FINANCIAL_READ_STALE", path, error: "Precondition Failed", timestamp: "2026-10-24" });
      return { ...summary, financial_ref: currentRef, month: 9, movements: [], resolvedAmountDecimal: "0", unresolvedCount: 0, totalsComplete: true, truncated: false };
    });
    render(<LineDetailPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    expect(await screen.findByRole("button", { name: "Reintentar resumen" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Recurso progresivo" })).toBeVisible();
    expect(screen.queryByText("S/ 900.00")).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar resumen" }));
    expect(await screen.findByText("Sin movimientos en este mes")).toBeVisible();
    expect(get).toHaveBeenCalledTimes(6);
    expect(get.mock.calls[5][0]).toContain(`financial_ref=${currentRef}`);
  });
  it("propaga autoridad source a los tres GET y nunca inventa moneda ni ejecución desconocida", async () => {
    vi.stubEnv("NEXT_PUBLIC_POA_SOURCE_MONTHS_ENABLED", "true");
    const unknown = { ...summary, currency: null, totals_complete: false, months: summary.months.map((m) => ({ ...m, totals_complete: false, executed_amount_decimal: null, unresolved_count: 1 })) };
    get.mockImplementation(async (path) => path.includes("view=detail") ? { ...base, currency: null } : path.includes("view=summary") ? unknown : { ...unknown, month: 9, movements: [], resolvedAmountDecimal: "0", unresolvedCount: 1, totalsComplete: false, truncated: false });
    render(<LineDetailPage />);
    expect(await screen.findByText(/Moneda por verificar 17400/, { selector: "span.text-xl" })).toBeVisible();
    await waitFor(() => expect(screen.getAllByText("Valoración incompleta; no equivale a cero")).toHaveLength(12));
    expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    await screen.findByText("Sin movimientos en este mes");
    expect(get.mock.calls.every(([path]) => path.includes("measure_authority=source"))).toBe(true);
    expect(get).toHaveBeenCalledTimes(3);
  });
  it("ignora finance y FULL tardíos al cambiar el actor", async () => {
    const oldFinance = deferred<typeof summary>(), oldFull = deferred<object>();
    let bases = 0;
    get.mockImplementation(async (path) => {
      if (path.includes("view=detail")) return ++bases === 1 ? { ...base, status: "DRAFT" } : { ...base, resource_description: "Otro actor" };
      if (path.includes("view=summary")) return bases === 1 ? oldFinance.promise : summary;
      return oldFull.promise;
    });
    render(<LineDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar costo" }));
    await screen.findByText("Cargando detalle para editar");
    act(() => useAuthStore.setState({ user: { id: "different", role: { code: "GIOF_MANAGER" } } as AuthUser }));
    expect(await screen.findByRole("heading", { name: "Otro actor" })).toBeVisible();
    await act(async () => { oldFinance.resolve({ ...summary, currency: "EUR" }); oldFull.resolve({ ...base, unit_price: 99, total_cost: 99 }); });
    expect(screen.queryByText(/Formulario FULL/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Otro actor" })).toBeVisible();
  });
});
