import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AuthLayout from "@/app/(auth)/layout";
import AuthLoading from "@/app/(auth)/loading";

vi.mock("@/components/auth/auth-hydration-provider", () => ({
  AuthHydrationProvider: ({ children }: { children: ReactNode }) => children,
}));

describe("AuthLoading layout", () => {
  it("uses the same content slot as the form without a nested viewport height", () => {
    const { container, rerender } = render(
      <AuthLayout>
        <AuthLoading />
      </AuthLayout>,
    );

    const shell = container.firstElementChild!;
    const content = shell.firstElementChild!;
    const loading = content.lastElementChild!;

    expect(shell).toHaveClass("min-h-screen", "py-12");
    expect(content).toHaveClass("w-full", "max-w-md");
    expect(screen.getByRole("heading", { name: "SIG-EPE" })).toBeInTheDocument();
    expect(loading).toHaveClass("w-full", "space-y-4", "p-6");
    expect(loading.querySelectorAll(".animate-pulse")).toHaveLength(5);

    // Solo el shell define la altura de viewport; el fallback ocupa su contenido.
    for (const element of content.querySelectorAll("*")) {
      expect(element.className).not.toMatch(/(?:min-h-|h-)(?:screen|dvh|svh|lvh)/);
    }

    rerender(
      <AuthLayout>
        <form aria-label="Login placeholder" />
      </AuthLayout>,
    );

    expect(screen.getByRole("form").parentElement).toBe(content);
  });

  it("keeps natural height and overflow available for short viewports", () => {
    const { container } = render(
      <AuthLayout>
        <AuthLoading />
      </AuthLayout>,
    );

    // Contrato estructural: no altura fija ni recorte al reducir el viewport/teclado.
    for (const element of container.querySelectorAll("*")) {
      expect(element.className).not.toMatch(
        /(?:^|\s)(?:overflow(?:-y)?-(?:hidden|clip)|h-(?:screen|dvh|svh|lvh))(?:\s|$)/,
      );
    }
  });
});
