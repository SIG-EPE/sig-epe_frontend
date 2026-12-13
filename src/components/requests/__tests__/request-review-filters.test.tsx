import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { RequestReviewFilters } from "@/components/requests/request-review-filters";
import { GIOF_WORK_SCOPE } from "@/types/giof-work";
import {
  REQUEST_CURRENCY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type RequestReviewFilters as ReviewFilters,
} from "@/types/requests";

vi.mock("@/hooks/use-budget", () => ({
  useOrganizationalUnits: () => ({
    data: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        code: "OP",
        name: "Operaciones",
        is_active: true,
      },
    ],
    isLoading: false,
    error: null,
  }),
}));

vi.mock("@/components/giof-work/giof-work-controls", () => ({
  GiofWorkScopeFilter: ({
    isManager,
    value,
    onChange,
  }: {
    isManager: boolean;
    value: string;
    onChange: (scope: string, assigneeId?: string) => void;
  }) => (
    <div data-testid="authorized-assignee-lookup">
      <label>
        Alcance de trabajo GIOF
        <select value={value} onChange={() => undefined}>
          <option value={GIOF_WORK_SCOPE.MINE}>Mi trabajo</option>
          <option value={GIOF_WORK_SCOPE.ALL}>Todos</option>
          {isManager && (
            <option value={GIOF_WORK_SCOPE.UNASSIGNED}>Sin asignar</option>
          )}
          {isManager && (
            <option value={GIOF_WORK_SCOPE.ASSIGNEE}>Por responsable</option>
          )}
        </select>
      </label>
      {isManager && (
        <button
          type="button"
          onClick={() =>
            onChange(
              GIOF_WORK_SCOPE.ASSIGNEE,
              "22222222-2222-4222-8222-222222222222",
            )
          }
        >
          Filtrar por responsable autorizado
        </button>
      )}
    </div>
  ),
}));

beforeAll(() => {
  if (!HTMLElement.prototype.hasPointerCapture)
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  if (!HTMLElement.prototype.releasePointerCapture)
    HTMLElement.prototype.releasePointerCapture = vi.fn();
  if (!HTMLElement.prototype.scrollIntoView)
    HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderFilters(filters: ReviewFilters = {}, isManager = true) {
  const onChange = vi.fn();
  const onClear = vi.fn();
  render(
    <RequestReviewFilters
      filters={filters}
      isManager={isManager}
      total={7}
      summary={{
        count: 7,
        requested_amount_by_currency: { PEN: "1250.00" },
        status_counts: { SUBMITTED: 7 },
      }}
      isLoading={false}
      isRefreshing={false}
      onChange={onChange}
      onClear={onClear}
    />,
  );
  return { onChange, onClear };
}

function ControlledFilters() {
  const [filters, setFilters] = useState<ReviewFilters>({});

  return (
    <RequestReviewFilters
      filters={filters}
      isManager
      total={7}
      summary={null}
      isLoading={false}
      isRefreshing={false}
      onChange={(patch) =>
        setFilters((current) => ({ ...current, ...patch }))
      }
      onClear={() => setFilters({})}
    />
  );
}

describe("RequestReviewFilters", () => {
  it("muestra etiquetas legibles al seleccionar tipo y estado sin errores de React y permite limpiar", async () => {
    const user = userEvent.setup();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    render(<ControlledFilters />);

    const typeFilter = screen.getByLabelText("Tipo de solicitud");
    await user.click(typeFilter);
    await user.click(screen.getByRole("option", { name: "Reembolso" }));
    expect(typeFilter).toHaveTextContent("Reembolso");

    const statusFilter = screen.getByLabelText("Estado de solicitud");
    await user.click(statusFilter);
    await user.click(screen.getByRole("option", { name: "Pagada" }));
    expect(statusFilter).toHaveTextContent("Pagada");

    await user.click(
      screen.getByRole("button", { name: "Limpiar todos los filtros" }),
    );
    expect(typeFilter).toHaveTextContent("Todos los tipos");
    expect(statusFilter).toHaveTextContent("Todos los estados");
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("expone controles básicos etiquetados, usa el lookup autorizado solo para manager y no ofrece ordenamiento", async () => {
    const user = userEvent.setup();
    const { onChange } = renderFilters({ work_scope: GIOF_WORK_SCOPE.ALL });

    expect(screen.getByLabelText("Buscar solicitudes")).toBeInTheDocument();
    expect(screen.getByLabelText("Tipo de solicitud")).toBeInTheDocument();
    expect(screen.getByLabelText("Estado de solicitud")).toBeInTheDocument();
    expect(
      screen.getByTestId("authorized-assignee-lookup"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/orden/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Buscar solicitudes"), "viático");
    await user.click(screen.getByRole("button", { name: "Buscar" }));
    expect(onChange).toHaveBeenCalledWith({ search: "viático" });

    await user.click(
      screen.getByRole("button", {
        name: "Filtrar por responsable autorizado",
      }),
    );
    expect(onChange).toHaveBeenCalledWith({
      work_scope: GIOF_WORK_SCOPE.ASSIGNEE,
      assignee_id: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("muestra a Gestor Todos y Mi trabajo sin alcances de Manager", () => {
    renderFilters({ work_scope: GIOF_WORK_SCOPE.ALL }, false);

    expect(
      screen.getByRole("combobox", { name: "Alcance de trabajo GIOF" }),
    ).toHaveValue(GIOF_WORK_SCOPE.ALL);
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Mi trabajo", "Todos"]);
    expect(screen.queryByText("Sin asignar")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /responsable autorizado/i }),
    ).not.toBeInTheDocument();
  });

  it("valida intervalos y montos avanzados, enfoca el primer campo inválido y aplica campos permitidos", async () => {
    const user = userEvent.setup();
    const { onChange } = renderFilters();

    const disclosure = screen.getByRole("button", {
      name: "Más filtros",
    });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await user.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");

    fireEvent.change(screen.getByLabelText("Enviada desde"), {
      target: { value: "2026-08-28T10:00" },
    });
    fireEvent.change(screen.getByLabelText("Enviada hasta"), {
      target: { value: "2026-08-28T09:00" },
    });
    fireEvent.change(screen.getByLabelText("Monto mínimo solicitado"), {
      target: { value: "20.00" },
    });
    fireEvent.change(screen.getByLabelText("Monto máximo solicitado"), {
      target: { value: "10.00" },
    });
    await user.click(
      screen.getByRole("button", { name: "Aplicar filtros avanzados" }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Revisa los intervalos y montos",
    );
    expect(screen.getByLabelText("Enviada desde")).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("aplica intervalos Lima completos y el rango monetario solicitado sin campos arbitrarios", async () => {
    const user = userEvent.setup();
    const { onChange } = renderFilters({
      currency: REQUEST_CURRENCY.PEN,
      amount_min: "10.00",
      amount_max: "20.00",
      org_unit_id: "11111111-1111-4111-8111-111111111111",
    });

    fireEvent.change(screen.getByLabelText("Enviada desde"), {
      target: { value: "2026-08-27T08:00" },
    });
    fireEvent.change(screen.getByLabelText("Enviada hasta"), {
      target: { value: "2026-08-27T09:00" },
    });
    fireEvent.change(screen.getByLabelText("Asignada desde"), {
      target: { value: "2026-08-27T10:00" },
    });
    fireEvent.change(screen.getByLabelText("Asignada hasta"), {
      target: { value: "2026-08-27T11:00" },
    });
    await user.click(
      screen.getByRole("button", { name: "Aplicar filtros avanzados" }),
    );

    expect(onChange).toHaveBeenCalledWith({
      submitted_from: "2026-08-27T08:00",
      submitted_to: "2026-08-27T09:00",
      assigned_from: "2026-08-27T10:00",
      assigned_to: "2026-08-27T11:00",
      currency: REQUEST_CURRENCY.PEN,
      amount_min: "10.00",
      amount_max: "20.00",
      org_unit_id: "11111111-1111-4111-8111-111111111111",
    });
  });

  it("muestra resumen vivo y chips removibles con limpiar todos", async () => {
    const user = userEvent.setup();
    const { onChange, onClear } = renderFilters({
      work_scope: GIOF_WORK_SCOPE.UNASSIGNED,
      search: "viático",
      request_type: REQUEST_TYPE.ADVANCE,
      status: REQUEST_STATUS.SUBMITTED,
      currency: REQUEST_CURRENCY.PEN,
      amount_min: "10.00",
    });

    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("status")).toHaveTextContent("7 solicitudes");
    expect(
      screen.getByLabelText("Resumen de resultados filtrados"),
    ).toHaveTextContent("PEN 1250.00");
    expect(
      screen.getByLabelText("Resumen de resultados filtrados"),
    ).toHaveTextContent("Por revisar: 7");
    expect(
      screen.getByRole("button", {
        name: "Quitar filtro Trabajo: sin asignar",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Quitar filtro Búsqueda: viático" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Quitar filtro Búsqueda: viático" }),
    );
    expect(onChange).toHaveBeenCalledWith({ search: undefined });

    await user.click(
      screen.getByRole("button", { name: "Limpiar todos los filtros" }),
    );
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("offers only the reachable statuses that have no review tab", async () => {
    const user = userEvent.setup();
    const { onChange } = renderFilters();

    await user.click(screen.getByLabelText("Estado de solicitud"));

    const options = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Todos los estados", "Borrador", "Pagada"]);
    expect(screen.queryByText("En validación")).not.toBeInTheDocument();
    expect(screen.queryByText("Cerrada")).not.toBeInTheDocument();
    expect(screen.queryByText("Anulada")).not.toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: "Pagada" }));
    expect(onChange).toHaveBeenCalledWith({ status: REQUEST_STATUS.PAID });
  });

  it("still names a status chosen from the review tabs", () => {
    renderFilters({ status: REQUEST_STATUS.OBSERVED });

    expect(screen.getByLabelText("Estado de solicitud")).toHaveTextContent(
      "Observada",
    );
  });

  it("renderiza un filtro legacy reservado sin convertirlo en opción seleccionable", async () => {
    const user = userEvent.setup();
    renderFilters({ status: REQUEST_STATUS.IN_VALIDATION });

    expect(screen.getByLabelText("Estado de solicitud")).toHaveTextContent(
      "En validación",
    );
    expect(
      screen.getByRole("button", {
        name: "Quitar filtro Estado: En validación",
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByLabelText("Estado de solicitud"));

    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).not.toContain("En validación");
    expect(
      screen.queryByRole("option", { name: "Cerrada" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Anulada" }),
    ).not.toBeInTheDocument();
  });

  it("no reinicia borradores ni el panel durante un refresh con la misma URL", async () => {
    const user = userEvent.setup();
    const props = {
      filters: {} as ReviewFilters,
      isManager: false,
      total: 2,
      summary: null,
      isLoading: false,
      isRefreshing: false,
      onChange: vi.fn(),
      onClear: vi.fn(),
    };
    const { rerender } = render(<RequestReviewFilters {...props} />);

    await user.type(screen.getByLabelText("Buscar solicitudes"), "borrador");
    await user.click(screen.getByRole("button", { name: "Más filtros" }));
    rerender(<RequestReviewFilters {...props} filters={{}} isRefreshing />);

    expect(screen.getByLabelText("Buscar solicitudes")).toHaveValue("borrador");
    expect(
      screen.getByRole("button", { name: "Más filtros" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});
