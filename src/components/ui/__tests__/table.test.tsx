import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";

function renderTable(containerClassName?: string) {
  render(
    <Table containerClassName={containerClassName} className="min-w-max">
      <TableBody>
        <TableRow>
          <TableCell>Celda</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
  return screen.getByRole("table");
}

it("keeps the default scroll container when no container class is given", () => {
  const table = renderTable();
  expect(table.parentElement).toHaveClass("relative", "w-full", "overflow-auto");
  expect(table.parentElement?.className).toBe("relative w-full overflow-auto");
  expect(table).toHaveClass("w-full", "caption-bottom", "text-sm", "min-w-max");
});

it("adds a container class so a table can scroll inside a bounded height", () => {
  const table = renderTable("max-h-[calc(100dvh-16rem)]");
  expect(table.parentElement).toHaveClass(
    "relative",
    "w-full",
    "overflow-auto",
    "max-h-[calc(100dvh-16rem)]",
  );
});
