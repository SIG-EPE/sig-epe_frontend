import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { FundingSourceDistribution } from "../funding-source-distribution";
import { MonthlyTable } from "../monthly-table";
import { usePlanningLine } from "@/hooks/use-budget";
import { api } from "@/lib/api-client";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import { toast } from "sonner";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/lib/api-client", async (original) => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn(), delete: vi.fn() } };
});
vi.mock("@/hooks/use-catalogs", () => ({ useCatalogFundingSources: () => ({ data: [
  { id: "one", code: "1", name: "Fuente uno" }, { id: "two", code: "2", name: "Fuente dos" },
], isLoading: false }) }));
vi.mock("@/hooks/use-budget", async (original) => {
  const actual = await original<typeof import("@/hooks/use-budget")>();
  return { ...actual, useManualExecutions: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }) };
});

function Parent() {
  const { line, isLoading } = usePlanningLine("line");
  if (!line && isLoading) return null;
  if (!line) return null;
  return <>
    <output aria-label="Resumen padre">{line.fundingSources?.map((source) => source.fundingSource?.name).join(", ")}</output>
    <MonthlyTable lineId={line.id} fiscalYearId={line.fiscal_year_id} entries={line.monthlyDistribution} editable />
    <FundingSourceDistribution lineId={line.id} fiscalYearId={line.fiscal_year_id} totalCost={100} status="DRAFT" />
  </>;
}

let identity = 0;
beforeEach(() => {
  vi.clearAllMocks(); clearQueryCache();
  useAuthStore.getState().setAuth({ id: `funding-${++identity}`, role: { code: "GIOF_MANAGER" } } as AuthUser, `token-${identity}`);
});

it.each([false, true])("actual source dialog batches writes, refreshes parent and child once, preserves dirty draft; partial commit=%s", async (partial) => {
  const assigned: string[] = [];
  const sources = () => assigned.map((id) => ({ id, funding_source_id: id, planning_line_id: "line", fundingSource: { id, code: id, name: id === "one" ? "Fuente uno" : "Fuente dos" } }));
  vi.mocked(api.get).mockImplementation(async (path) => path.endsWith("/funding-sources") ? sources() : {
    id: "line", fiscal_year_id: "fy-1", fiscalYear: { year: 2026 }, status: "DRAFT", total_cost: 100,
    fundingSources: sources(), monthlyDistribution: [{ id: "month", planning_line_id: "line", month: 1, planned_amount: assigned.length ? 20 : 10, executed_amount: 0 }],
  });
  vi.mocked(api.post).mockImplementation(async (_path, body) => {
    if (partial && assigned.length === 1) throw new Error("Segunda fuente rechazada");
    assigned.push((body as { funding_source_id: string }).funding_source_id);
    return sources().at(-1);
  });
  const user = userEvent.setup();
  render(<Parent />);
  await screen.findByRole("button", { name: /Configurar/ });
  const january = screen.getAllByRole("spinbutton")[0];
  await user.clear(january); await user.type(january, "77");
  await user.click(screen.getByRole("button", { name: /Configurar/ }));
  await user.click(screen.getByRole("checkbox", { name: /Fuente uno/ }));
  await user.click(screen.getByRole("checkbox", { name: /Fuente dos/ }));
  await user.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(screen.getByLabelText("Resumen padre")).toHaveTextContent(partial ? "Fuente uno" : "Fuente uno, Fuente dos"));
  if (partial) {
    expect(screen.getByLabelText("Resumen padre")).not.toHaveTextContent("Fuente dos");
    expect(toast.error).toHaveBeenCalledWith("Segunda fuente rechazada");
    expect(toast.success).not.toHaveBeenCalled();
  } else {
    expect(toast.success).toHaveBeenCalledWith("Fuentes de financiamiento actualizadas");
    expect(toast.error).not.toHaveBeenCalled();
  }
  await screen.findByRole("button", { name: "Reconfigurar" });
  expect(screen.getAllByRole("spinbutton")[0]).toHaveValue(77);
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.get).mock.calls.filter(([path]) => path === "/budget/planning-lines/line")).toHaveLength(2);
  expect(vi.mocked(api.get).mock.calls.filter(([path]) => path.endsWith("/funding-sources"))).toHaveLength(2);
});
