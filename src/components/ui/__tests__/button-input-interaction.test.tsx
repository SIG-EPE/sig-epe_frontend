import type React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

it("preserva enlaces asChild habilitados: el click sigue el enlace", () => {
  render(<Button asChild><a href="/requests">Solicitudes</a></Button>);
  const link = screen.getByRole("link", { name: "Solicitudes" });
  expect(link).toHaveAttribute("href", "/requests");
  expect(fireEvent.click(link)).toBe(true);
});

it("un enlace asChild con aria-disabled no navega con el mouse ni con Enter, y conserva su title", async () => {
  const user = userEvent.setup(); const childClick = vi.fn();
  render(<Button asChild><a href="/requests" aria-disabled="true" title="Primero guarda los cambios" onClick={childClick}>Solicitudes</a></Button>);
  const link = screen.getByRole("link", { name: "Solicitudes" });
  // fireEvent.click devuelve false cuando se evitó la navegación por defecto.
  expect(fireEvent.click(link)).toBe(false);
  const clicks: Event[] = []; const record = (event: Event) => clicks.push(event);
  document.addEventListener("click", record, true);
  link.focus(); await user.keyboard("{Enter}");
  document.removeEventListener("click", record, true);
  expect(clicks.length).toBeGreaterThan(0);
  expect(clicks.every(event => event.defaultPrevented)).toBe(true);
  expect(childClick).not.toHaveBeenCalled();
  await user.hover(link);
  expect(link).toHaveAttribute("title", "Primero guarda los cambios");
  // aria-disabled conserva los eventos del puntero para el cursor not-allowed y el tooltip.
  expect(link).not.toHaveClass("aria-disabled:pointer-events-none");
});

it("un botón con aria-disabled no ejecuta onClick con mouse, Enter ni Espacio, pero responde al hover", async () => {
  const user = userEvent.setup(); const onClick = vi.fn(); const onHover = vi.fn();
  render(<Button aria-disabled="true" title="Falta adjuntar el comprobante" onClick={onClick} onMouseEnter={onHover}>Enviar</Button>);
  const button = screen.getByRole("button", { name: "Enviar" });
  await user.hover(button);
  expect(onHover).toHaveBeenCalledTimes(1);
  expect(button).toHaveAttribute("title", "Falta adjuntar el comprobante");
  await user.click(button);
  button.focus(); await user.keyboard("{Enter}"); await user.keyboard(" ");
  expect(onClick).not.toHaveBeenCalled();
  expect(button).toHaveFocus();
});

it("un botón con aria-disabled no envía su formulario", async () => {
  const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  render(<form onSubmit={onSubmit}><Button type="submit" aria-disabled="true">Guardar</Button></form>);
  await userEvent.setup().click(screen.getByRole("button", { name: "Guardar" }));
  expect(onSubmit).not.toHaveBeenCalled();
});

it("aplica cursor y hover al botón nativo de archivo sin alterar otros inputs", () => {
  render(<><Input type="file" aria-label="Archivo" /><Input type="file" aria-label="Bloqueado" disabled /><Input aria-label="Texto" /></>);
  expect(screen.getByLabelText("Archivo")).toHaveClass("enabled:file:cursor-pointer", "enabled:file:hover:bg-accent", "focus-visible:ring-1");
  expect(screen.getByLabelText("Bloqueado")).toBeDisabled();
  expect(screen.getByLabelText("Bloqueado")).toHaveClass("disabled:file:cursor-not-allowed");
  expect(screen.getByLabelText("Texto")).not.toHaveClass("enabled:cursor-pointer");
});
