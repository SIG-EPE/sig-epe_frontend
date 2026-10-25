import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LineDetailPage } from "../line-detail-page";
import type { PlanningLine } from "@/types/budget";
import type { usePoaDetailResources } from "@/hooks/use-poa-detail-resources";

const mocks = vi.hoisted(() => ({
  line: { id: "line-1", resource_description: "Recurso", status: "SUBMITTED", total_cost: 120, unit_price: 120, quantity: 1, monthlyDistribution: [{ id: "month-1", planning_line_id: "line-1", month: 1, planned_amount: 120, executed_amount: 0 }] } as PlanningLine,
  refetch: vi.fn(),
  role: "GIOF_MANAGER",
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "line-1" }), useRouter: () => ({ back: vi.fn() }) }));
vi.mock("@/stores/auth-store", () => ({ useAuthStore: () => ({ user: { id: "manager", role: { code: mocks.role } } }) }));
vi.mock("@/hooks/use-poa-detail-resources", () => ({ usePoaDetailResources: () => ({
  base: { data: { ...mocks.line, currency: "PEN", unit_price_decimal: "120", quantity_decimal: "1", total_cost_decimal: "120", fundingSources: [] }, error: null },
  summary: { data: { approved_amendment_warnings: [] }, error: null },
  financialReady: true, denied: false, refetch: mocks.refetch,
}) }));
vi.mock("../line-actions", () => ({ LineActions: ({ onApproved, roleCode }: { onApproved: (line: PlanningLine) => void; roleCode?: string }) => <div data-testid="detail-review-role">{roleCode}<button onClick={() => onApproved({ ...mocks.line, status: "APPROVED", approved_at: "2026-09-27T12:00:00Z" })}>Aprobar prueba</button></div> }));
vi.mock("../monthly-table", () => ({ MonthlyTable: ({ lineStatus, entries, editable }: { lineStatus: string; entries: unknown[]; editable: boolean }) => <div data-testid="monthly-state">{lineStatus}:{entries.length}:{editable ? "editable" : "read-only"}</div> }));
vi.mock("../progressive-monthly-table", () => ({
  ProgressiveMonthlyTable: ({ resources }: { resources: ReturnType<typeof usePoaDetailResources> }) => <div data-testid="monthly-state">{resources.base.data?.status}:{resources.base.data?.monthlyDistribution.length}</div>,
  formatPlanDecimal: (value: string | null) => value ?? "Sin dato",
}));
vi.mock("../funding-source-distribution", () => ({ FundingSourceDistribution: () => null }));
vi.mock("../status-timeline", () => ({ StatusTimeline: () => null }));
vi.mock("../approved-amendment-modal", () => ({ ApprovedAmendmentWarnings: () => null, ApprovedAmendmentModal: () => null }));

describe("POA detail approval response", () => {
  it("invalidates progressive resources after approval instead of publishing the FULL mutation response", () => {
    mocks.refetch.mockClear();
    mocks.role = "GIOF_MANAGER";
    mocks.line = { ...mocks.line, status: "SUBMITTED" };
    const { rerender } = render(<LineDetailPage />);
    expect(screen.getByText("Enviado")).toBeInTheDocument();
    expect(screen.getByTestId("monthly-state")).toHaveTextContent("SUBMITTED:1");
    fireEvent.click(screen.getByRole("button", { name: "Aprobar prueba" }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Enviado")).toBeInTheDocument();
    mocks.line = { ...mocks.line, status: "APPROVED" };
    rerender(<LineDetailPage />);
    expect(screen.getByText("Aprobado")).toBeInTheDocument();
    expect(screen.getByTestId("monthly-state")).toHaveTextContent("APPROVED:1");
  });

  it.each(["GIOF_MANAGER", "ADMIN_SISTEMA", "GIOF_GESTOR", "SOLICITANTE_EPE"])(
    "passes the exact %s role to review controls without removing admin draft editing",
    (role) => {
      mocks.role = role;
      mocks.line = { ...mocks.line, status: "DRAFT" };
      render(<LineDetailPage />);
      expect(screen.getByTestId("detail-review-role")).toHaveTextContent(role);
      if (role === "ADMIN_SISTEMA") {
        expect(screen.getByRole("button", { name: "Editar programación mensual" })).toBeEnabled();
        expect(screen.getByRole("button", { name: "Editar costo" })).toBeInTheDocument();
      }
    },
  );
});
