import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { canAccessRoute } from "@/lib/auth/route-access";
import { ROLE_CODE, type RoleCode } from "@/lib/constants";
import { getActiveSidebarHref, getSidebarMenuItems } from "@/lib/navigation";
import { hasRoleCapability, ROLE_CAPABILITY } from "@/lib/role-capabilities";

const ROLES = Object.values(ROLE_CODE);
const OPERATORS = [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER];
const READERS = [...OPERATORS, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION];
const ADMINS = [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA];

// Expectativas independientes del menú: guard de página y contratos GET existentes.
const MENU_MATRIX: ReadonlyArray<{ label: string; href: string; roles: readonly RoleCode[] }> = [
  { label: "Mis Solicitudes", href: "/requests?scope=mine", roles: ROLES },
  { label: "Bandeja de Revisión", href: "/requests?scope=review", roles: OPERATORS },
  { label: "Cola de Pagos", href: "/payments", roles: OPERATORS },
  { label: "Bandeja de Rendiciones", href: "/renditions", roles: READERS },
  { label: "Dashboard GIOF", href: "/dashboard/giof", roles: READERS },
  { label: "Presupuesto", href: "/budget", roles: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] },
  { label: "Programado vs Ejecutado", href: "/budget/org-unit-execution", roles: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] },
  { label: "Años Fiscales", href: "/budget/fiscal-years", roles: ADMINS },
  { label: "Plan Operativo (POA)", href: "/budget/planning", roles: ADMINS },
  { label: "Aportes de Socios", href: "/budget/allocations", roles: ADMINS },
  { label: "Reportes", href: "/reports", roles: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] },
  { label: "Catálogos", href: "/catalogs", roles: ADMINS },
  { label: "Usuarios", href: "/admin/users", roles: ADMINS },
  { label: "Log de auditoría", href: "/admin/audit-logs", roles: [ROLE_CODE.ADMIN_SISTEMA] },
  { label: "Centro de ayuda", href: "/help", roles: ROLES },
];

describe("matriz de navegación por rol", () => {
  it.each(MENU_MATRIX)("visibilidad y destino de $label en los cinco roles", ({ label, href, roles }) => {
    for (const role of ROLES) {
      const item = getSidebarMenuItems(role).find((candidate) => candidate.label === label);
      expect(item?.href, `${role}: ${label}`).toBe(roles.includes(role) ? href : undefined);
    }
    const path = href.split("?")[0];
    expect(existsSync(resolve(process.cwd(), `src/app/(app)${path}/page.tsx`))).toBe(true);
  });

  it.each(ROLES)("cada enlace visible de %s tiene guard permitido e identidad única", (role) => {
    const items = getSidebarMenuItems(role);
    expect(new Set(items.map((item) => item.href)).size).toBe(items.length);
    expect(items).toHaveLength(MENU_MATRIX.filter((row) => row.roles.includes(role)).length);
    for (const item of items) {
      expect(canAccessRoute(item.href.split("?")[0], role).isAllowed).toBe(true);
    }
    expect(hasRoleCapability(role, ROLE_CAPABILITY.GIOF_OPERATIONAL_EXECUTE)).toBe(OPERATORS.includes(role as typeof OPERATORS[number]));
  });

  it.each([null, undefined, "", "UNKNOWN", "toString", "__proto__"])("sin menús para rol no resuelto %s", (role) => {
    expect(getSidebarMenuItems(role)).toEqual([]);
  });

  it("selecciona una sola hoja específica sin depender del orden del menú", () => {
    const items = [
      { label: "Solicitudes", href: "/requests", icon: "FileText" },
      { label: "Revisión", href: "/requests?scope=review", icon: "FileText" },
      { label: "Detalle", href: "/requests/review", icon: "FileText" },
    ];
    expect(getActiveSidebarHref(items, () => true)).toBe("/requests/review");
    expect(getActiveSidebarHref([...items].reverse(), () => true)).toBe("/requests/review");
    expect(getActiveSidebarHref(items.slice(0, 2), () => true)).toBe("/requests?scope=review");
    expect(getActiveSidebarHref(items, () => false)).toBeUndefined();
  });
});
