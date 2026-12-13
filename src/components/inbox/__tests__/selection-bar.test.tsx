import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SelectionBar } from "@/components/inbox/selection-bar";
import { RENDITION_NOUN } from "@/components/inbox/selection-copy";

describe("SelectionBar", () => {
  it("warns with the inbox noun once the marked rows reach the maximum", () => {
    render(
      <SelectionBar markedCount={3} max={3} explanation="Texto" onClear={vi.fn()} noun={RENDITION_NOUN} />,
    );

    expect(screen.getByText("3 rendiciones marcadas")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Llegaste al máximo de 3 rendiciones marcadas. Para marcar otra, primero desmarca alguna.",
    );
  });

  it("shows no warning and no clear button while nothing is marked", () => {
    render(<SelectionBar markedCount={0} max={3} explanation="Marca una fila." onClear={vi.fn()} />);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar selección" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Selección" })).toHaveTextContent("Marca una fila.");
  });
});
