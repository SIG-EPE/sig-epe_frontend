import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SettlementExtras } from "../settlement-preparation/settlement-extras";
import { SettlementBudgetClassification } from "../settlement-preparation/settlement-budget-classification";
import type { RequestRenditionAllocationCoverage, RequestRenditionReport } from "@/types/requests";

function coverage(id: string, fields: Partial<RequestRenditionAllocationCoverage> = {}): RequestRenditionAllocationCoverage {
  return { request_allocation_id: id, request_allocation_label: `POA ${id}`, planned_amount: 400, row_total_amount: 200, row_count: 1, has_rows: true, ...fields };
}

function report(allocation_coverage: RequestRenditionAllocationCoverage[]): RequestRenditionReport {
  return {
    id: "report", request_id: "request", status: "DRAFT", total_amount: 200, currency: "PEN",
    settlement_report_document_id: null, drive_sync_status: "PENDING", drive_sync_error: null,
    submitted_at: null, exported_at: null, rows: [], allocation_coverage,
    totals: { total_amount: 200, by_allocation: allocation_coverage, missing_allocations: [] },
  };
}

describe("Detalle presupuestal", () => {
  it.each([null, "", "   "])("oculta toda referencia vacía (%s) y conserva el cierre inicial", async (reference) => {
    const user = userEvent.setup();
    render(<SettlementExtras reference={reference} optionalContent={<p>Datos POA</p>} />);
    const trigger = screen.getByRole("button", { name: /Detalle presupuestal/ });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(screen.getByText("Datos POA")).toBeVisible();
    expect(screen.queryByText("Referencia de operación")).not.toBeInTheDocument();
    expect(screen.queryByText(/Sin referencia/)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("muestra la referencia original al abrir", async () => {
    const user = userEvent.setup();
    render(<SettlementExtras reference=" OP-123 " />);
    await user.click(screen.getByRole("button", { name: /Detalle presupuestal/ }));
    expect(screen.getByText("Referencia de operación")).toBeVisible();
    expect(screen.getByText("OP-123").textContent).toBe(" OP-123 ");
  });

  it("presenta cuatro POA en filas únicas con nombres completos y pares iguales una sola vez", () => {
    const data = report([1, 2, 3, 4].map((id) => coverage(String(id), {
      classification_label: " STAFF ", budget_category_label: "STAFF", area_label: "Logística", org_unit_label: "Logística",
      line_code: `POA-00${id}`, line_name: `Nombre completo de la línea presupuestal ${id}`,
      cost_center_label: "Centro de costos institucional", program_label: "P01 Programa institucional completo",
      operative_action_label: "A02 Acción operativa completa", importance_label: "Alta", frequency_label: "Mensual",
      budget_month: 6, fiscal_year: 2026,
    })));
    const before = JSON.stringify(data);
    render(<SettlementBudgetClassification report={data} />);
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(5);
    rows.slice(1).forEach((row, index) => {
      expect(within(row).getAllByText("STAFF")).toHaveLength(1);
      expect(within(row).getAllByText("Logística")).toHaveLength(1);
      expect(row).toHaveTextContent(`POA-00${index + 1} · Nombre completo de la línea presupuestal ${index + 1}`);
      expect(row).toHaveTextContent("Programa: P01 Programa institucional completo / Acción: A02 Acción operativa completa");
      expect(row).toHaveTextContent("Importancia: Alta / Frecuencia: Mensual");
      expect(row).toHaveTextContent(/junio \/ 2026/i);
      expect(row).toHaveTextContent("Centro de costos institucional");
    });
    expect(screen.getByRole("region", { name: "Clasificación por línea POA" })).toHaveClass("overflow-x-auto", "max-w-full");
    expect(JSON.stringify(data)).toBe(before);
  });

  it("conserva diferencias de clasificación, categoría, área y unidad, incluso mayúsculas", () => {
    render(<SettlementBudgetClassification report={report([coverage("1", {
      classification_label: "STAFF", budget_category_label: "Staff", area_label: "Área académica", org_unit_label: "Unidad de apoyo",
    })])} />);
    expect(screen.getByRole("cell", { name: "Clasificación: STAFF / Categoría: Staff" })).toBeVisible();
    expect(screen.getByRole("cell", { name: "Área: Área académica / Unidad: Unidad de apoyo" })).toBeVisible();
  });

  it("no inventa clasificación para datos heredados y conserva su fila junto a POA informados", () => {
    const { rerender } = render(<SettlementBudgetClassification report={report([coverage("legacy")])} />);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    rerender(<SettlementBudgetClassification report={report([coverage("legacy"), coverage("2", { classification_label: "STAFF" })])} />);
    const row = screen.getByRole("rowheader", { name: "POA legacy" }).closest("tr")!;
    expect(within(row).getByRole("cell", { name: "—" })).toBeVisible();
    expect(within(row).queryByText("STAFF")).not.toBeInTheDocument();
  });
});
