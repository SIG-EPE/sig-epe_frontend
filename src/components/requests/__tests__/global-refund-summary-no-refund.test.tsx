import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { emptyRefund, noRefundRead } from "@/test-utils/global-refund";
import type { GlobalRefundRead } from "@/types/global-refund";

afterEach(cleanup);

const REFUND_WORDING = /depósito|operación bancaria|constancia|Total requerido|registrar|vincul|habilitada para generar|Consultar estado/i;

function renderSummary(data: GlobalRefundRead) {
  render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={vi.fn()} />);
  return screen.getByRole("region", { name: "Devolución global" });
}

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
