import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { PaymentRowActions } from "../payment-row-actions";

/** A row whose menu action opens a dialog that focuses its first field, as the rejection modals do. */
function RowWithDialog() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PaymentRowActions
        label="SOL-4"
        secondary={[
          { key: "receipt", label: "Ver constancia", href: "/receipt" },
          { key: "reject", label: "Rechazar por el banco", destructive: true, onSelect: () => setOpen(true) },
        ]}
      />
      {open ? <input aria-label="Motivo del rechazo" autoFocus /> : null}
    </>
  );
}

describe("PaymentRowActions", () => {
  it("keeps a single rare action as a visible button, without a menu", async () => {
    const reject = vi.fn();
    render(
      <PaymentRowActions
        label="SOL-1"
        primary={{ key: "register", label: "Registrar pago", onSelect: vi.fn() }}
        secondary={[{ key: "reject", label: "Rechazar pago", destructive: true, onSelect: reject }]}
      />,
    );

    expect(screen.getByRole("button", { name: "Registrar pago" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Más acciones de SOL-1" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Rechazar pago" }));
    expect(reject).toHaveBeenCalledTimes(1);
  });

  it("shows the words «Más acciones» on the menu button when the row has no main action", () => {
    const { rerender } = render(
      <PaymentRowActions
        label="SOL-5"
        secondary={[
          { key: "receipt", label: "Ver constancia", href: "/receipt" },
          { key: "reject", label: "Rechazar por el banco", destructive: true, onSelect: vi.fn() },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Más acciones de SOL-5" })).toHaveTextContent("Más acciones");

    rerender(
      <PaymentRowActions
        label="SOL-5"
        primary={{ key: "view", label: "Ver solicitud", href: "/requests/5" }}
        secondary={[
          { key: "receipt", label: "Ver constancia", href: "/receipt" },
          { key: "reject", label: "Rechazar por el banco", destructive: true, onSelect: vi.fn() },
        ]}
      />,
    );

    // Next to a main action only the icon fits the narrow column.
    expect(screen.getByRole("button", { name: "Más acciones de SOL-5" })).not.toHaveTextContent("Más acciones");
  });

  it("groups two or more rare actions in a menu, with rejections last", async () => {
    const user = userEvent.setup();
    const rejectBank = vi.fn();
    render(
      <PaymentRowActions
        label="SOL-2"
        primary={{ key: "view", label: "Ver solicitud", href: "/requests/2" }}
        secondary={[
          { key: "reject-bank", label: "Rechazar por el banco", destructive: true, onSelect: rejectBank },
          { key: "proof", label: "Ver constancia", href: "https://example.test/proof", external: true },
        ]}
      />,
    );

    expect(screen.getByRole("link", { name: "Ver solicitud" })).toHaveAttribute("href", "/requests/2");
    expect(screen.queryByRole("button", { name: "Rechazar por el banco" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Más acciones de SOL-2" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Ver constancia",
      "Rechazar por el banco",
    ]);
    await user.click(within(menu).getByRole("menuitem", { name: "Rechazar por el banco" }));
    expect(rejectBank).toHaveBeenCalledTimes(1);
  });

  it("leaves focus in the dialog a menu action opens, not on the menu trigger", async () => {
    const user = userEvent.setup();
    render(<RowWithDialog />);

    await user.click(screen.getByRole("button", { name: "Más acciones de SOL-4" }));
    await user.click(screen.getByRole("menuitem", { name: "Rechazar por el banco" }));

    const field = await screen.findByRole("textbox", { name: "Motivo del rechazo" });
    // Give the menu time to close and return focus, which used to steal it from the dialog.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => expect(field).toHaveFocus());
  });

  it("shows nothing extra when the row has no rare actions", () => {
    const { container } = render(<PaymentRowActions label="SOL-3" secondary={[]} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    // No empty wrapper either, so the actions cell keeps only the row status text.
    expect(container).toBeEmptyDOMElement();
  });
});
