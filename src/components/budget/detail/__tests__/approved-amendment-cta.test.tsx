import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LineDetailPage } from "../line-detail-page";
import { api, ApiRequestError } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { PlanningLine } from "@/types/budget";
import type { BasePlanningLine, PlanningLineFinancialSummary } from "@/types/poa-detail";
import { editorBaseFixture } from "@/test-utils/editor-planning";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "line-1" }), useRouter: () => ({ back: vi.fn() }),
}));
vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), patch: vi.fn(), post: vi.fn() } };
});
// Los catálogos quedan fuera del contrato de lectura de la página/modal.
vi.mock("@/hooks/use-catalogs", () => ({ useCreateBudgetCategory: () => ({ create: vi.fn() }) }));
vi.mock("../planning-hierarchy-editor", () => ({ PlanningHierarchyEditor: ({ onCatalogRenamed }: { onCatalogRenamed: () => Promise<void> }) => <button onClick={() => void onCatalogRenamed()}>Simular nombre actualizado</button> }));

const root = "/budget/planning-lines/line-1";
const revisionPath = `${root}/approved-amendment/revision`;
const baseRef = "a".repeat(64), financialRef = "b".repeat(64);
const base: BasePlanningLine = {
  view: "detail", id: "line-1", base_ref: baseRef, observed_at: "2026-10-24", amendment_revision: "4",
  line_code: "POA-1", fiscal_year_id: "fy", organizational_unit_id: "ou", budget_category_id: "cat",
  territory_id: null, program_id: null, resource_id: null, operative_action_id: null,
  planning_type: "GESTION", status: "APPROVED", resource_description: "Recurso base",
  importance: "Actividad estratégica", frequency: "Actividad Rutinaria", currency: "USD",
  unit_price_decimal: "17400", quantity_decimal: "1", total_cost_decimal: "17400",
  created_by: "manager", approved_by: null, rejection_reason: null,
  created_at: "2026-01-01", updated_at: "2026-01-01", submitted_at: null, approved_at: null,
  fiscalYear: { id: "fy", year: 2026, status: "ACTIVE" },
  organizationalUnit: { id: "ou", code: "U1", name: "Unidad sintética" },
  budgetCategory: { id: "cat", code: null, name: "Categoría" }, territory: null, program: null,
  monthlyDistribution: Array.from({ length: 12 }, (_, i) => ({ id: null, month: i + 1, planned_amount_decimal: "0" })),
  fundingSources: [],
};
const summary: PlanningLineFinancialSummary = {
  view: "summary", id: base.id, line_id: base.id, fiscal_year_id: "fy", currency: "USD", accounting_currency: "PEN",
  base_ref: baseRef, financial_ref: financialRef, observed_at: "2026-10-24", as_of: "2026-10-24",
  months: Array.from({ length: 12 }, (_, i) => ({
    month: i + 1, executed_amount_decimal: i === 8 ? "900" : "0", unresolved_count: 0, totals_complete: true,
    execution_provenance: { imported: "0", manual: i === 8 ? "900" : "0", system_rendition: "0", system_paid_allocation: "0", system_paid_legacy: "0", total: i === 8 ? "900" : "0", system_lineages: [], totals_complete: true, unresolved_count: 0 },
  })), totals_complete: true, approved_amendment_warnings: [],
};
const full: PlanningLine = {
  id: base.id, fiscal_year_id: "fy", organizational_unit_id: "ou", budget_category_id: "cat", program_id: null,
  planning_type: "GESTION", status: "APPROVED", resource_id: null, resource_description: "Recurso FULL vigente",
  importance: base.importance, frequency: base.frequency, currency: "USD",
  unit_price: 17500, quantity: 1, total_cost: 17500, unit_price_decimal: "17500.00", quantity_decimal: "1.00",
  created_by: "manager", created_at: "2026-01-01", updated_at: "2026-01-01",
  monthlyDistribution: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, planning_line_id: base.id, month: i + 1, planned_amount: i ? 0 : 17500, executed_amount: 0, monthly_programmed_decimal: i ? "0.00" : "17500.00" })),
};
const editorBase = editorBaseFixture(full);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}
const get = vi.mocked(api.get), patch = vi.mocked(api.patch);
let currentBase: BasePlanningLine;
let currentSummary: PlanningLineFinancialSummary;
function unavailable(status: number, code: string) {
  return new ApiRequestError(status, { statusCode: status, message: "Lectura no disponible", code, error: "Unavailable", path: root, timestamp: "2026-10-24" });
}
async function ready() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Editar presupuesto aprobado" })).toBeEnabled());
}
async function openAmendment() {
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Editar presupuesto aprobado" }));
  return screen.findByRole("dialog");
}
function changeDescription() {
  fireEvent.change(screen.getByLabelText("Descripción libre del recurso"), { target: { value: "Recurso corregido" } });
}
beforeEach(() => {
  vi.resetAllMocks();
  currentBase = base; currentSummary = summary;
  useAuthStore.setState({ user: { id: "manager", role: { code: "GIOF_MANAGER" } } as AuthUser, accessToken: "synthetic", isLoading: false });
  get.mockImplementation(async (path, options) => {
    if (path.includes("view=detail") && options?.cache === "no-store") return editorBase;
    if (path.includes("view=detail")) return currentBase;
    if (path.includes("view=summary")) return currentSummary;
    if (path === revisionPath) return { line_id: base.id, revision: "4" };
    if (path.includes("/movements")) return { ...currentSummary, month: 9, movements: [], resolvedAmountDecimal: "900", unresolvedCount: 0, totalsComplete: true, truncated: false };
    throw new Error(`GET inesperado: ${path}`);
  });
});

describe("approved POA amendment CTA — recursos actuales", () => {
  it.each(["id", "status", "year", "currency", "missing-month", "null-month", "revision"])("blocks unsafe fresh editor snapshot: %s", async (condition) => {
    const invalid = structuredClone(editorBase);
    if (condition === "id") invalid.id = "other-line";
    if (condition === "status") invalid.status = "DRAFT";
    if (condition === "year") invalid.fiscal_year_id = "other-year";
    if (condition === "currency") invalid.currency = null;
    if (condition === "missing-month") invalid.monthlyDistribution.pop();
    if (condition === "null-month") invalid.monthlyDistribution[0].planned_amount_decimal = null;
    if (condition === "revision") invalid.amendment_revision = "5";
    get.mockImplementation(async (path, options) => {
      if (path.includes("view=detail")) return options?.cache === "no-store" ? invalid : base;
      if (path.includes("view=summary")) return summary;
      if (path === revisionPath) return { line_id: base.id, revision: "4" };
      throw new Error(`GET inesperado: ${path}`);
    });
    render(<LineDetailPage />);
    await openAmendment();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByLabelText("Precio unitario (S/)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
    expect(get.mock.calls.filter(([path]) => path === root)).toHaveLength(0);
    expect(patch).not.toHaveBeenCalled();
    if (condition === "currency") expect(screen.getByRole("alert")).toHaveTextContent("Regulariza la moneda");
    if (condition === "revision") {
      expect(get.mock.calls.filter(([path]) => path === revisionPath)).toHaveLength(4);
      expect(get.mock.calls.filter(([path, options]) => path.includes("view=detail") && options?.cache === "no-store")).toHaveLength(2);
    }
  });

  it("retries a revision race using a second fresh snapshot, never the cached page base", async () => {
    let revisionReads = 0;
    get.mockImplementation(async (path, options) => {
      if (path === revisionPath) return { line_id: base.id, revision: ++revisionReads === 1 ? "4" : "5" };
      if (path.includes("view=detail")) return options?.cache === "no-store" ? { ...editorBase, amendment_revision: revisionReads < 2 ? "4" : "5" } : base;
      if (path.includes("view=summary")) return summary;
      throw new Error(`GET inesperado: ${path}`);
    });
    render(<LineDetailPage />);
    await openAmendment();
    expect(await screen.findByLabelText("Precio unitario (S/)")).toHaveValue("17500.00");
    expect(screen.getByText(/Revisión 5/)).toBeVisible();
    expect(revisionReads).toBe(4);
    expect(get.mock.calls.filter(([path, options]) => path.includes("view=detail") && options?.cache === "no-store")).toHaveLength(2);
    expect(get.mock.calls.filter(([path]) => path === root)).toHaveLength(0);
  });

  it("after catalog rename uses fresh detail, preserves dirty fields and refreshes parent resources once", async () => {
    render(<LineDetailPage />);
    await openAmendment();
    await screen.findByLabelText("Descripción libre del recurso");
    changeDescription();
    const before = get.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Simular nombre actualizado" }));
    await waitFor(() => expect(get.mock.calls.slice(before).filter(([path]) => path.includes("view=summary"))).toHaveLength(1));
    expect(get.mock.calls.slice(before).map(([path]) => path)).toEqual([
      `${root}?view=detail`, `${root}?view=detail`, `${root}/monthly?view=summary&base_ref=${baseRef}`,
    ]);
    expect(get.mock.calls[before][1]?.cache).toBe("no-store");
    expect(get.mock.calls[before][1]?.signal).toBeInstanceOf(AbortSignal);
    expect(screen.getByLabelText("Descripción libre del recurso")).toHaveValue("Recurso corregido");
    expect(get.mock.calls.filter(([path]) => path === root)).toHaveLength(0);
    expect(patch).not.toHaveBeenCalled();
  });

  it("espera resumen vigente y el modal hace revisión/BASE fresco/revisión sin FULL ni movimientos", async () => {
    const finance = deferred<PlanningLineFinancialSummary>(), detail = deferred<BasePlanningLine>();
    get.mockImplementation(async (path, options) => {
      if (path.includes("view=detail") && options?.cache === "no-store") return detail.promise;
      if (path.includes("view=detail")) return base;
      if (path.includes("view=summary")) return finance.promise;
      if (path === revisionPath) return { line_id: base.id, revision: "4" };
      throw new Error(`GET inesperado: ${path}`);
    });
    render(<LineDetailPage />);
    expect(await screen.findByRole("heading", { name: "Recurso base" })).toBeVisible();
    expect(screen.getByText(/17400/, { selector: "span.text-xl" })).toBeVisible();
    expect(screen.getAllByLabelText("Cargando ejecución")).toHaveLength(12);
    expect(screen.getByRole("button", { name: "Editar presupuesto aprobado" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeDisabled();
    expect(get.mock.calls.map(([path]) => path)).toEqual([`${root}?view=detail`, `${root}/monthly?view=summary&base_ref=${baseRef}`]);
    await act(async () => finance.resolve(summary));
    const row = screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }).closest("tr")!;
    expect(within(row).getByText(/900/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeEnabled();
    await openAmendment();
    await screen.findByText("Cargando detalle y revisión aprobada…");
    expect(screen.queryByLabelText("Precio unitario (S/)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
    await act(async () => detail.resolve(editorBase));
    expect(await screen.findByLabelText("Precio unitario (S/)")).toHaveValue("17500.00");
    const planningCalls = get.mock.calls.filter(([path]) => path.startsWith(root));
    expect(planningCalls.map(([path]) => path)).toEqual([`${root}?view=detail`, `${root}/monthly?view=summary&base_ref=${baseRef}`, revisionPath, `${root}?view=detail`, revisionPath]);
    expect(planningCalls.slice(2).every(([, options]) => options?.cache === "no-store" && options.signal instanceof AbortSignal)).toBe(true);
  });

  it.each(["GIOF_GESTOR", "ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("no ofrece enmienda a %s después de cargar base", async (role) => {
    useAuthStore.setState({ user: { id: "manager", role: { code: role } } as AuthUser });
    render(<LineDetailPage />);
    await screen.findByRole("heading", { name: "Recurso base" });
    await waitFor(() => expect(screen.queryByLabelText("Cargando ejecución")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Editar presupuesto aprobado" })).not.toBeInTheDocument();
    expect(get.mock.calls.filter(([path]) => path === root || path === revisionPath)).toHaveLength(0);
  });

  it("no ofrece enmienda en borrador cargado", async () => {
    currentBase = { ...base, status: "DRAFT" };
    render(<LineDetailPage />);
    await screen.findByRole("heading", { name: "Recurso base" });
    expect(screen.queryByRole("button", { name: "Editar presupuesto aprobado" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar costo" })).toBeEnabled();
    expect(get.mock.calls.filter(([path]) => path === root)).toHaveLength(0);
  });

  it.each(["unknown", "503", "incompatible"])("conserva base pero protege modales con resumen %s", async (condition) => {
    if (condition === "unknown") currentSummary = { ...summary, totals_complete: false, months: summary.months.map((month) => ({ ...month, executed_amount_decimal: null, totals_complete: false, unresolved_count: 1 })) };
    if (condition === "incompatible") currentSummary = { ...summary, base_ref: "c".repeat(64) };
    if (condition === "503") get.mockImplementation(async (path) => { if (path.includes("view=detail")) return base; throw unavailable(503, "POA_FINANCIAL_READ_UNAVAILABLE"); });
    render(<LineDetailPage />);
    await screen.findByRole("heading", { name: "Recurso base" });
    await waitFor(() => expect(screen.queryByLabelText("Cargando ejecución")).not.toBeInTheDocument());
    const amend = screen.getByRole("button", { name: "Editar presupuesto aprobado" });
    expect(amend).toBeDisabled();
    expect(screen.getByRole("button", { name: "Registrar ejecución directa del POA" })).toBeDisabled();
    fireEvent.click(amend);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("412 con modal sucio bloquea guardado hasta base/resumen vigentes y conserva borrador al rotar JWT", async () => {
    render(<LineDetailPage />);
    await openAmendment();
    await screen.findByLabelText("Descripción libre del recurso");
    changeDescription();
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeEnabled();
    act(() => useAuthStore.setState({ accessToken: "rotated-synthetic" }));
    expect(screen.getByLabelText("Descripción libre del recurso")).toHaveValue("Recurso corregido");
    get.mockImplementation(async (path) => {
      if (path.includes("/movements")) throw unavailable(412, "POA_FINANCIAL_READ_STALE");
      if (path.includes("view=detail")) return currentBase;
      if (path.includes("view=summary")) return currentSummary;
      throw new Error(`GET inesperado: ${path}`);
    });
    // El portal no impide que cambie el recurso financiero mientras existe un borrador.
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre", hidden: true }));
    expect(await screen.findAllByText(/Los datos cambiaron/)).toHaveLength(2);
    const save = screen.getByRole("button", { name: "Guardar cambios" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(patch).not.toHaveBeenCalled();
    const finance = deferred<PlanningLineFinancialSummary>();
    currentBase = { ...base, base_ref: "d".repeat(64) };
    get.mockImplementation(async (path) => {
      if (path.includes("view=detail")) return currentBase;
      if (path.includes("view=summary")) return finance.promise;
      return { ...summary, base_ref: currentBase.base_ref, financial_ref: "e".repeat(64), month: 9, movements: [], resolvedAmountDecimal: "900", unresolvedCount: 0, totalsComplete: true, truncated: false };
    });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar resumen", hidden: true }));
    await waitFor(() => expect(get.mock.calls.filter(([path]) => path.includes("view=detail"))).toHaveLength(3));
    expect(save).toBeDisabled();
    await act(async () => finance.resolve({ ...summary, base_ref: currentBase.base_ref, financial_ref: "e".repeat(64) }));
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByLabelText("Descripción libre del recurso")).toHaveValue("Recurso corregido");
    expect(get.mock.calls.filter(([path]) => path === root)).toHaveLength(0);
    expect(get.mock.calls.filter(([path]) => path === revisionPath)).toHaveLength(2);
  });

  it.each(["close", "actor", "logout"])("descarta BASE fresco tardío después de %s y no publica inputs obsoletos", async (end) => {
    const detail = deferred<BasePlanningLine>();
    get.mockImplementation(async (path, options) => {
      if (path.includes("view=detail") && options?.cache === "no-store") return detail.promise;
      if (path.includes("view=detail")) return base;
      if (path.includes("view=summary")) return summary;
      if (path === revisionPath) return { line_id: base.id, revision: "4" };
      return detail.promise;
    });
    render(<LineDetailPage />);
    await openAmendment();
    await waitFor(() => expect(get.mock.calls.filter(([path, options]) => path.includes("view=detail") && options?.cache === "no-store")).toHaveLength(1));
    const signal = get.mock.calls.find(([path, options]) => path.includes("view=detail") && options?.cache === "no-store")![1]!.signal!;
    if (end === "close") fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    else if (end === "logout") act(() => useAuthStore.setState({ user: null, accessToken: null }));
    else act(() => useAuthStore.setState({ user: { id: "another-manager", role: { code: "GIOF_MANAGER" } } as AuthUser }));
    await waitFor(() => expect(signal.aborted).toBe(true));
    await act(async () => detail.resolve(editorBase));
    expect(screen.queryByLabelText("Precio unitario (S/)")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(get.mock.calls.filter(([path]) => path === revisionPath)).toHaveLength(1);
    expect(patch).not.toHaveBeenCalled();
  });

  it("enmienda exitosa invalida base → resumen → solo mes abierto sin FULL duplicado", async () => {
    patch.mockResolvedValue({ line: { id: base.id, status: "APPROVED" }, revision: "5", valuationComplete: true, warnings: [] });
    render(<LineDetailPage />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Abrir movimientos de Setiembre" }));
    await screen.findByText("Sin movimientos en este mes");
    await openAmendment();
    await screen.findByLabelText("Descripción libre del recurso");
    changeDescription();
    currentBase = { ...base, resource_description: "Recurso corregido", base_ref: "c".repeat(64) };
    currentSummary = { ...summary, base_ref: currentBase.base_ref, financial_ref: "d".repeat(64) };
    const beforeSave = get.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByRole("heading", { name: "Recurso corregido" })).toBeVisible();
    await waitFor(() => expect(get.mock.calls.filter(([path]) => path.includes("/movements"))).toHaveLength(2));
    expect(get.mock.calls.slice(beforeSave).map(([path]) => path)).toEqual([
      `${root}?view=detail`, `${root}/monthly?view=summary&base_ref=${currentBase.base_ref}`,
      `${root}/monthly/9/movements?base_ref=${currentBase.base_ref}&financial_ref=${currentSummary.financial_ref}`,
    ]);
    expect(get.mock.calls.filter(([path]) => path === root)).toHaveLength(0);
    expect(api.post).not.toHaveBeenCalled();
  });
});
