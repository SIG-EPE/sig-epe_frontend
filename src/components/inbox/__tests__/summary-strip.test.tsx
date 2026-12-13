import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SummaryStrip } from "@/components/inbox/summary-strip";

describe("SummaryStrip", () => {
  it("shows each figure with its label and optional hint inside one summary region", () => {
    render(
      <SummaryStrip
        items={[
          { label: "Por pagar", value: "5", hint: "solicitudes aprobadas" },
          { label: "En soles", value: "PEN 9,480.00" },
        ]}
      />,
    );

    const region = screen.getByRole("region", { name: "Resumen" });
    expect(within(region).getByText("Por pagar")).toBeInTheDocument();
    expect(within(region).getByText("5")).toBeInTheDocument();
    expect(within(region).getByText("solicitudes aprobadas")).toBeInTheDocument();
    expect(within(region).getByText("PEN 9,480.00")).toBeInTheDocument();
  });

  it("adds a warning line when the totals are partial", () => {
    render(
      <SummaryStrip
        items={[{ label: "Equivalente en soles", value: "PEN 10,035.68" }]}
        warning="Faltan 2 tipos de cambio: el equivalente en soles es parcial."
      />,
    );

    expect(screen.getByText("Faltan 2 tipos de cambio: el equivalente en soles es parcial.")).toBeInTheDocument();
  });
});
