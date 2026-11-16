import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePlanningLineCeiling } from "@/hooks/use-planning-line-ceiling";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  api: { get: vi.fn() },
}));

const MANAGER = { id: "manager-1", role: { code: "GIOF_MANAGER", name: "GIOF Manager" } } as AuthUser;
const SNAPSHOT = { ceiling: 100, used: 20, available: 80, warning: false };

async function renderReadyCeiling() {
  vi.mocked(api.get).mockResolvedValue(SNAPSHOT);
  const view = renderHook(() => usePlanningLineCeiling("uo-a", "2026"));
  await waitFor(() => expect(view.result.current.status).toBe("ready"));
  return view;
}

describe("tope de la línea POA ante cambios de sesión", () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    useAuthStore.getState().clearAuth();
    useAuthStore.getState().setAuth(MANAGER, "token-login", { sessionExpiresAt: "2026-11-23T10:00:00.000Z" });
  });

  it("una renovación del token con vencimiento deslizado conserva el tope y no lo vuelve a pedir", async () => {
    const { result } = await renderReadyCeiling();

    act(() => {
      useAuthStore.getState().setAuth({ ...MANAGER }, "token-renovado", { sessionExpiresAt: "2026-11-23T10:15:00.000Z" });
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.data).toEqual(SNAPSHOT);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("un nuevo login del mismo usuario oculta el tope anterior y lo vuelve a pedir", async () => {
    const { result } = await renderReadyCeiling();

    act(() => {
      useAuthStore.getState().clearAuth();
      useAuthStore.getState().setAuth(MANAGER, "token-nuevo-login", { sessionExpiresAt: "2026-11-23T11:00:00.000Z" });
    });

    expect(result.current.data).toBeNull();
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it("otro usuario oculta el tope anterior y lo vuelve a pedir", async () => {
    const { result } = await renderReadyCeiling();

    act(() => {
      useAuthStore.getState().setAuth({ ...MANAGER, id: "manager-2" }, "token-otro", { sessionExpiresAt: "2026-11-23T10:00:00.000Z" });
    });

    expect(result.current.data).toBeNull();
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it("el logout deja el tope no disponible sin pedirlo otra vez", async () => {
    const { result } = await renderReadyCeiling();

    act(() => useAuthStore.getState().clearAuth());

    expect(result.current.status).toBe("unavailable");
    expect(result.current.data).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
  });
});
