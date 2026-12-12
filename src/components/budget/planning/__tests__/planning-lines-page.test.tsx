import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PlanningLinesPage } from "../planning-lines-page";

const replaceMock = vi.fn((href: string) => {
  currentQuery = href.includes("?") ? href.slice(href.indexOf("?") + 1) : "";
});
const pushMock = vi.fn();
const refetchMock = vi.fn();
const usePlanningLinesMock = vi.fn();
const statsMock = vi.hoisted(() => ({ data: null as unknown, isLoading: false, error: null as Error | null, refetch: vi.fn() }));
const auth = vi.hoisted(() => ({ role: "GIOF_GESTOR" }));
let currentQuery = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
  useSearchParams: () => new URLSearchParams(currentQuery),
}));

vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (
    selector?: (state: { user: { role: { code: string } } }) => unknown,
  ) =>
    selector
      ? selector({ user: { role: { code: auth.role } } })
      : { user: { role: { code: auth.role } } },
}));

vi.mock("@/hooks/use-budget", () => ({
  useFiscalYears: () => ({ data: [] }),
  useOrganizationalUnits: () => ({ data: [] }),
  usePlanningLineStats: () => statsMock,
  usePlanningLines: (filters: unknown) => usePlanningLinesMock(filters),
}));
const downloadMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api-client", () => ({ api: { download: downloadMock } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const readiness = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/hooks/use-catalogs", () => ({
  usePoaHierarchyCapability: () => ({ enabled: readiness.enabled }),
}));

function planningLinesResult(overrides: Record<string, unknown> = {}) {
  return {
    lines: [],
    total: 0,
    limit: 20,
    isLoading: false,
    isRefreshing: false,
    error: null,
    refetch: refetchMock,
    ...overrides,
  };
}

describe("PlanningLinesPage code search", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    currentQuery = "";
    auth.role = "GIOF_GESTOR";
    readiness.enabled = true;
    usePlanningLinesMock.mockReturnValue(planningLinesResult());
    statsMock.data = null; statsMock.isLoading = false; statsMock.error = null;
  });

  afterEach(() => vi.useRealTimers());

  it("phase6 shows unavailable statistics independently of the list, keeps real zero and partial fields", () => {
    statsMock.error = new Error("offline");
    const { rerender } = render(<PlanningLinesPage />);
    expect(screen.getByText("No se pudieron actualizar las estadísticas.")).toBeInTheDocument();
    expect(screen.queryByText(/S\/\s*0[.,]00/)).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Buscar por código" })).toBeInTheDocument();
    statsMock.error = null;
    statsMock.data = { DRAFT: { count: 0, total: 0 }, SUBMITTED: { count: 7, total: 123 }, APPROVED: {} };
    rerender(<PlanningLinesPage />);
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getAllByText("No disponible")).toHaveLength(2);
    statsMock.isLoading = true;
    rerender(<PlanningLinesPage />);
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("Actualizando estadísticas…")).toBeInTheDocument();
  });

  it("shows only the named custom clear control for a nonempty code, never a native search cancel control", () => {
    const { rerender } = render(<PlanningLinesPage />);
    const search = screen.getByRole("searchbox", { name: "Buscar por código" });
    expect(search).toHaveAttribute("type", "text");
    expect(
      screen.queryByRole("button", { name: "Limpiar búsqueda por código" }),
    ).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "POA-001" } });
    expect(
      screen.getAllByRole("button", { name: "Limpiar búsqueda por código" }),
    ).toHaveLength(1);
    expect(search).toHaveValue("POA-001");

    fireEvent.click(
      screen.getByRole("button", { name: "Limpiar búsqueda por código" }),
    );
    rerender(<PlanningLinesPage />);
    expect(search).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Limpiar búsqueda por código" }),
    ).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenLastCalledWith("/budget/planning", {
      scroll: false,
    });
    expect(usePlanningLinesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: undefined, page: 1 }),
    );
  });

  it("clears code with Escape while retaining the other URL filters", () => {
    currentQuery = "status=APPROVED&code=POA-002";
    render(<PlanningLinesPage />);
    const search = screen.getByRole("searchbox", { name: "Buscar por código" });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Limpiar búsqueda por código" }),
    ).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/budget/planning?status=APPROVED",
      { scroll: false },
    );
    expect(usePlanningLinesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: undefined, status: "APPROVED" }),
    );
  });

  it("offers Add only to the effective manager or admin role", () => {
    const { rerender } = render(<PlanningLinesPage />);
    expect(
      screen.queryByRole("button", { name: "Agregar línea" }),
    ).not.toBeInTheDocument();
    auth.role = "GIOF_MANAGER";
    rerender(<PlanningLinesPage />);
    fireEvent.click(screen.getByRole("button", { name: "Agregar línea" }));
    expect(pushMock).toHaveBeenCalledWith("/budget/planning/new");
    auth.role = "ADMIN_SISTEMA";
    rerender(<PlanningLinesPage />);
    expect(
      screen.getByRole("button", { name: "Agregar línea" }),
    ).toBeInTheDocument();
  });

  it("hides Add when catalog readiness is unready without hiding historical results", () => {
    auth.role = "GIOF_MANAGER";
    readiness.enabled = false;
    render(<PlanningLinesPage />);
    expect(
      screen.queryByRole("button", { name: "Agregar línea" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Planificación POA" }),
    ).toBeInTheDocument();
  });

  it("debounces 300 ms, trims code, composes current filters, and resets page", async () => {
    currentQuery = "fiscal_year_id=fy-1&org_unit_id=ou-1&status=APPROVED";
    usePlanningLinesMock.mockReturnValue(planningLinesResult({ total: 40 }));
    const { rerender } = render(<PlanningLinesPage />);

    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(usePlanningLinesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2 }),
    );

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar por código" }),
      {
        target: { value: "  PoA-17  " },
      },
    );

    act(() => vi.advanceTimersByTime(299));
    expect(replaceMock).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/budget/planning?fiscal_year_id=fy-1&org_unit_id=ou-1&status=APPROVED&code=PoA-17",
      { scroll: false },
    );
    expect(usePlanningLinesMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fiscal_year_id: "fy-1",
        org_unit_id: "ou-1",
        status: "APPROVED",
        code: "PoA-17",
        page: 1,
      }),
    );

    rerender(<PlanningLinesPage />);
    expect(
      screen.getByRole("searchbox", { name: "Buscar por código" }),
    ).toHaveValue("PoA-17");
  });

  it("exports the same code the list is filtered by", async () => {
    vi.useRealTimers();
    auth.role = "GIOF_MANAGER";
    currentQuery = "status=DRAFT&code=AGT-POA2026-041";
    downloadMock.mockResolvedValue({ blob: new Blob(["x"]), filename: "poa.xlsx" });
    URL.createObjectURL = vi.fn(() => "blob:poa");
    URL.revokeObjectURL = vi.fn();
    render(<PlanningLinesPage />);

    await userEvent.click(screen.getByRole("button", { name: "Exportar Excel (fuente + actual)" }));

    const url = new URL(downloadMock.mock.calls[0][0] as string, "http://local");
    expect(url.pathname).toBe("/budget/planning-lines/export.xlsx");
    expect(url.searchParams.get("code")).toBe("AGT-POA2026-041");
    expect(url.searchParams.get("status")).toBe("DRAFT");
  });

  it("restores code from URL and clear removes only code", async () => {
    vi.useRealTimers();
    currentQuery = "status=DRAFT&code=POA-009";
    const { rerender } = render(<PlanningLinesPage />);

    const search = screen.getByRole("searchbox", { name: "Buscar por código" });
    expect(search).toHaveValue("POA-009");

    await userEvent.click(
      screen.getByRole("button", { name: "Limpiar búsqueda por código" }),
    );
    expect(replaceMock).toHaveBeenLastCalledWith(
      "/budget/planning?status=DRAFT",
      { scroll: false },
    );

    rerender(<PlanningLinesPage />);
    expect(
      screen.getByRole("searchbox", { name: "Buscar por código" }),
    ).toHaveValue("");

    currentQuery = "status=DRAFT&code=POA-010";
    rerender(<PlanningLinesPage />);
    expect(
      screen.getByRole("searchbox", { name: "Buscar por código" }),
    ).toHaveValue("POA-010");
  });

  it("renders stable loading, code-only no-results, retryable error, and accessible controls", async () => {
    vi.useRealTimers();
    currentQuery = "code=ABC";
    usePlanningLinesMock.mockReturnValue(
      planningLinesResult({ isLoading: true }),
    );
    const { rerender } = render(<PlanningLinesPage />);

    expect(screen.getByLabelText("Buscar por código")).toHaveAttribute(
      "maxlength",
      "20",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Buscando líneas por código",
    );

    usePlanningLinesMock.mockReturnValue(planningLinesResult());
    rerender(<PlanningLinesPage />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "No se encontraron líneas con el código “ABC”",
    );
    expect(screen.queryByText(/descripci[oó]n/i)).not.toBeInTheDocument();

    usePlanningLinesMock.mockReturnValue(
      planningLinesResult({ error: "No se pudo cargar" }),
    );
    rerender(<PlanningLinesPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo cargar");
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(refetchMock).toHaveBeenCalledWith({ force: true });
  });
});
