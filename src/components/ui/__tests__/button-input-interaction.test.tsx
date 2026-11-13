import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "../button";
import { Input } from "../input";

afterEach(cleanup);

it("mantiene foco y click habilitado, y bloquea botones deshabilitados", async () => {
  const user = userEvent.setup(); const onClick = vi.fn();
  render(<><Button onClick={onClick}>Acción</Button><Button disabled onClick={onClick}>Pendiente</Button></>);
  const button = screen.getByRole("button", { name: "Acción" });
  expect(button).toHaveClass("cursor-pointer", "focus-visible:ring-[3px]");
  expect(screen.getByRole("button", { name: "Pendiente" })).toHaveClass("disabled:cursor-not-allowed", "disabled:pointer-events-none");
  await user.tab(); expect(button).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: "Pendiente" }));
  expect(onClick).toHaveBeenCalledTimes(1);
});

it("preserva enlaces asChild y estados aria-disabled", () => {
  render(<Button asChild><a href="/requests" aria-disabled="true">Solicitudes</a></Button>);
  expect(screen.getByRole("link", { name: "Solicitudes" })).toHaveAttribute("href", "/requests");
  // aria-disabled must keep pointer events so the not-allowed cursor and title still show on hover.
  expect(screen.getByRole("link")).toHaveClass("aria-disabled:cursor-not-allowed");
  expect(screen.getByRole("link")).not.toHaveClass("aria-disabled:pointer-events-none");
});

it("aplica cursor y hover al botón nativo de archivo sin alterar otros inputs", () => {
  render(<><Input type="file" aria-label="Archivo" /><Input type="file" aria-label="Bloqueado" disabled /><Input aria-label="Texto" /></>);
  expect(screen.getByLabelText("Archivo")).toHaveClass("enabled:file:cursor-pointer", "enabled:file:hover:bg-accent", "focus-visible:ring-1");
  expect(screen.getByLabelText("Bloqueado")).toBeDisabled();
  expect(screen.getByLabelText("Bloqueado")).toHaveClass("disabled:file:cursor-not-allowed");
  expect(screen.getByLabelText("Texto")).not.toHaveClass("enabled:cursor-pointer");
});
