import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { InboxTabs, inboxTabPanelProps } from "@/components/inbox/inbox-tabs";

const tabs = [
  { value: "approved", label: "Pendientes", count: 5 },
  { value: "paid", label: "Historial pagado", count: 36 },
  { value: "pending_data", label: "Datos pendientes", count: 10, tone: "warn" as const },
  { value: "rejected", label: "Pagos rechazados" },
];

describe("InboxTabs", () => {
  it("marks only the active view as selected and shows each count", () => {
    render(<InboxTabs label="Vista de pagos" tabs={tabs} value="paid" onChange={vi.fn()} />);

    expect(screen.getByRole("tablist", { name: "Vista de pagos" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Historial pagado 36" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Pendientes 5" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tab", { name: "Pagos rechazados" })).toBeInTheDocument();
  });

  it("ties every tab to the results panel, which the active tab labels", () => {
    render(
      <>
        <InboxTabs label="Vista de pagos" tabs={tabs} value="paid" onChange={vi.fn()} panelId="results" />
        <section {...inboxTabPanelProps("results", tabs, "paid")}>
          <p>Tabla</p>
        </section>
      </>,
    );

    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toHaveAttribute("aria-controls", "results");
    }
    expect(screen.getByRole("tabpanel", { name: "Historial pagado 36" })).toHaveTextContent("Tabla");
  });

  it("keeps the first tab reachable by keyboard when the value matches no tab", () => {
    render(<InboxTabs label="Vista de pagos" tabs={tabs} value="draft" onChange={vi.fn()} />);

    expect(screen.getByRole("tab", { name: "Pendientes 5" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Historial pagado 36" })).toHaveAttribute("tabindex", "-1");
  });

  it("does not name the panel after a tab when the value matches no tab", () => {
    expect(inboxTabPanelProps("results", tabs, "draft")).toEqual({ role: "tabpanel", id: "results" });
  });

  it("asks to change the view when another tab is clicked, and not for the active one", async () => {
    const onChange = vi.fn();
    render(<InboxTabs label="Vista de pagos" tabs={tabs} value="approved" onChange={onChange} />);

    await userEvent.click(screen.getByRole("tab", { name: "Datos pendientes 10" }));
    await userEvent.click(screen.getByRole("tab", { name: "Pendientes 5" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("pending_data");
  });

  it("moves between views with the arrow keys and wraps at the ends", async () => {
    const onChange = vi.fn();
    render(<InboxTabs label="Vista de pagos" tabs={tabs} value="approved" onChange={onChange} />);

    screen.getByRole("tab", { name: "Pendientes 5" }).focus();
    await userEvent.keyboard("{ArrowLeft}");

    expect(onChange).toHaveBeenCalledWith("rejected");
  });

  it("keeps focus on the selected view so the arrow keys keep moving", async () => {
    function Controlled() {
      const [value, setValue] = useState("approved");
      return <InboxTabs label="Vista de pagos" tabs={tabs} value={value} onChange={setValue} />;
    }
    render(<Controlled />);

    screen.getByRole("tab", { name: "Pendientes 5" }).focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");

    const current = screen.getByRole("tab", { name: "Datos pendientes 10" });
    expect(current).toHaveAttribute("aria-selected", "true");
    expect(current).toHaveFocus();
  });
});
