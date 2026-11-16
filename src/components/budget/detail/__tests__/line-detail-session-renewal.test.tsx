import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LineDetailPage } from "../line-detail-page";
import { api } from "@/lib/api-client";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "line-1" }), useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn() } };
});
vi.mock("../draft-cost-modal", () => ({ DraftCostModal: () => <div>Formulario</div> }));

const MANAGER = { id: "actor", role: { code: "GIOF_MANAGER", name: "GIOF Manager" } } as AuthUser;
const baseRef = "a".repeat(64);
const financeRef = "b".repeat(64);
const base = {
  view: "detail", id: "line-1", base_ref: baseRef, observed_at: "2026-10-24", amendment_revision: "1",
  line_code: "POA-1", fiscal_year_id: "year-1", organizational_unit_id: "unit-1", budget_category_id: "category-1",
  territory_id: null, program_id: null, operative_action_id: null, resource_id: null,
  planning_type: "GESTION", resource_description: "Recurso de prueba", importance: null, frequency: null,
  status: "APPROVED", created_by: "actor", approved_by: null, rejection_reason: null, created_at: "2026-01-01", updated_at: "2026-01-01", submitted_at: null, approved_at: null,
  currency: "USD", unit_price_decimal: "17400", quantity_decimal: "1", total_cost_decimal: "17400",
  fiscalYear: { id: "year-1", year: 2026, status: "ACTIVE" }, organizationalUnit: { id: "unit-1", code: "U1", name: "Unidad visible" },
  budgetCategory: { id: "category-1", code: null, name: "Categoría" }, territory: null, program: null,
  monthlyDistribution: Array.from({ length: 12 }, (_, i) => ({ id: null, month: i + 1, planned_amount_decimal: "0" })), fundingSources: [],
};
const provenance = { imported: "0", manual: "0", system_rendition: "0", system_paid_allocation: "0", system_paid_legacy: "0", total: "0", system_lineages: [], totals_complete: true, unresolved_count: 0 };
// Junio está confirmado vacío: abrir su panel no pide movimientos.
const summary = {
  view: "summary", id: base.id, line_id: base.id, fiscal_year_id: base.fiscal_year_id, currency: base.currency, accounting_currency: "PEN",
  base_ref: baseRef, financial_ref: financeRef, observed_at: "2026-10-24", as_of: "2026-10-24",
  months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, executed_amount_decimal: "0", execution_provenance: provenance, unresolved_count: 0, totals_complete: true, movements_known_empty: i + 1 === 6 })),
  totals_complete: true, approved_amendment_warnings: [],
};
const get = vi.mocked(api.get);

async function openJunePanel(): Promise<void> {
  render(<LineDetailPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Abrir movimientos de Junio" }));
  expect(await screen.findByText("Sin movimientos registrados en este mes")).toBeVisible();
}

describe("detalle de línea POA ante cambios de sesión", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearQueryCache();
    useAuthStore.getState().clearAuth();
    useAuthStore.getState().setAuth(MANAGER, "token-login", { sessionExpiresAt: "2026-11-23T10:00:00.000Z" });
    get.mockImplementation(async (path: string) => (path.includes("view=detail") ? base : summary));
  });

  it("una renovación del token con vencimiento deslizado no remonta el detalle ni lo vuelve a pedir", async () => {
    await openJunePanel();
    const reads = get.mock.calls.length;

    act(() => {
      useAuthStore.getState().setAuth({ ...MANAGER }, "token-renovado", { sessionExpiresAt: "2026-11-23T10:15:00.000Z" });
    });

    expect(screen.getByText("Sin movimientos registrados en este mes")).toBeVisible();
    expect(screen.getByRole("button", { name: "Cerrar movimientos de Junio" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(reads);
  });

  it.each([
    ["un nuevo login del mismo usuario", () => {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(MANAGER, "token-nuevo-login", { sessionExpiresAt: "2026-11-23T11:00:00.000Z" });
    }],
    ["otro usuario", () => {
      useAuthStore.getState().setAuth({ ...MANAGER, id: "actor-2" }, "token-otro", { sessionExpiresAt: "2026-11-23T10:00:00.000Z" });
    }],
  ])("%s remonta el detalle y cierra el panel abierto", async (_label, change) => {
    await openJunePanel();

    act(() => change());

    expect(screen.queryByRole("button", { name: "Cerrar movimientos de Junio" })).not.toBeInTheDocument();
  });
});
