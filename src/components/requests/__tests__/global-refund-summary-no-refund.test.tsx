import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { formatRequestCurrency } from "@/lib/requests";
import { emptyRefund, noRefundRead, registeredRefundRead } from "@/test-utils/global-refund";
import type { GlobalRefundRead } from "@/types/global-refund";

afterEach(cleanup);

const REFUND_WORDING = /depósito|operación bancaria|constancia|Total (requerido|por devolver)|registrar|vincul|habilitada para generar|Consultar estado/i;

function renderSummary(data: GlobalRefundRead) {
  render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={vi.fn()} />);
  return screen.getByRole("region", { name: "Devolución general del anticipo" });
}

describe("GlobalRefundSummary accessible name", () => {
  it("names the region by its visible heading", () => {
    render(<GlobalRefundSummary data={emptyRefund()} error={null} loading={false} onRefresh={vi.fn()} />);
    const region = screen.getByRole("region", { name: "Devolución general del anticipo" });
    const heading = within(region).getByRole("heading", { name: "Devolución general del anticipo" });
    expect(region).toHaveAttribute("aria-labelledby", heading.id);
    expect(screen.queryByRole("region", { name: "Devolución global" })).not.toBeInTheDocument();
  });
});

describe("GlobalRefundSummary sin dinero por devolver", () => {
  it.each(["EXACT", "EXCESS"] as const)("%s muestra solo «No tienes que devolver dinero.»", (outcome) => {
    const region = renderSummary(noRefundRead(outcome));
    expect(screen.getByText("No tienes que devolver dinero.")).toBeInTheDocument();
    expect(region).not.toHaveTextContent(REFUND_WORDING);
  });

  it("también con gastos todavía por revisar, sin hablar de registrar la devolución", () => {
    const region = renderSummary({ ...noRefundRead("EXACT"), accepted_rows_coherent: false, blockers: ["ACCEPTED_ROWS_COHERENCE_REQUIRED"],
      coherence: { state: "UNKNOWN", accepted_rows_coherent: false, rows: [] } });
    expect(screen.getByText("No tienes que devolver dinero.")).toBeInTheDocument();
    expect(region).not.toHaveTextContent(REFUND_WORDING);
  });

  it("una devolución pendiente sigue mostrando montos y el estado para generar", () => {
    const region = renderSummary(emptyRefund());
    expect(region).toHaveTextContent("Total pendiente");
    expect(region).toHaveTextContent("La devolución todavía no está habilitada para generar el informe.");
    expect(screen.queryByText("No tienes que devolver dinero.")).not.toBeInTheDocument();
  });
});

describe("GlobalRefundSummary in plain language", () => {
  it("labels the amount to return and the ready state without system jargon", () => {
    const region = renderSummary(registeredRefundRead());
    expect(screen.getByText("Total por devolver")).toBeInTheDocument();
    expect(screen.getByText("Ya puedes generar el informe.")).toBeInTheDocument();
    expect(region).not.toHaveTextContent(/servidor/);
  });

  it("shows the PEN valuation only for a USD request, formatted", () => {
    // Intl uses a non-breaking space; jest-dom normalizes only the element text.
    const money = (amount: number, currency: "PEN" | "USD") => formatRequestCurrency(amount, currency).replace(/\s/g, " ");
    const pen = renderSummary(registeredRefundRead());
    expect(pen).toHaveTextContent(`C · Recurso C: ${money(100, "PEN")}`);
    expect(pen).not.toHaveTextContent(/valoración|equivale/);
    cleanup();

    const usd = registeredRefundRead();
    usd.currency = "USD";
    usd.movements[0].splits[0].amount_pen = "452.31";
    const region = renderSummary(usd);
    expect(region).toHaveTextContent(`${money(100, "USD")} (equivale a ${money(452.31, "PEN")})`);
    expect(region).not.toHaveTextContent(/valoración PEN|PEN 452/);
  });
});
