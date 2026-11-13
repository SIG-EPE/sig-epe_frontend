import { describe, expect, it } from "vitest";

import { canAccessRoute } from "@/lib/auth/route-access";
import { ROLE_CODE, ROLE_MENU_MAP, type RoleCode } from "@/lib/constants";
import {
  canManageRequestDocuments,
  canReviewRequest,
} from "@/lib/requests";
import {
  ROLE_CAPABILITY,
  canManageGiofAssignments,
  canRetryGiofWork,
  getReportPresentationContext,
  hasRoleCapability,
  isGiofManagerRole,
} from "@/lib/role-capabilities";
import { REQUEST_STATUS, REQUEST_TYPE, type PaymentRequest } from "@/types/requests";

const ALL_ROLES = Object.values(ROLE_CODE);

/** Generated-report audience: only GIOF manages, oversight roles only read, owners keep their preview. */
const GIOF_REPORT_ROLES: readonly RoleCode[] = [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER];
const READ_ONLY_REPORT_ROLES: readonly RoleCode[] = [ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION];
const URL_CONTEXTS = [
  { label: "sin contexto", context: null, mode: null },
  { label: "context=operational", context: "operational", mode: null },
  { label: "mode=process", context: null, mode: "process" },
  { label: "context=personal", context: "personal", mode: null },
] as const;
function expectedReportAudience(role: RoleCode, isOwner: boolean, url: typeof URL_CONTEXTS[number]) {
  const personal = url.context === "personal";
  const operational = !personal && (url.context === "operational" || url.mode === "process");
  if (GIOF_REPORT_ROLES.includes(role) && !personal && (operational || !isOwner)) return "giof";
  if (isOwner) return "requester";
  return READ_ONLY_REPORT_ROLES.includes(role) ? "reader" : undefined;
}

const ROUTE_MATRIX: ReadonlyArray<{
  path: string;
  allowed: readonly RoleCode[];
}> = [
  { path: "/requests", allowed: ALL_ROLES },
  { path: "/requests/new", allowed: ALL_ROLES },
  { path: "/requests/request-1", allowed: ALL_ROLES },
  { path: "/payments", allowed: [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER] },
  { path: "/renditions", allowed: [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION] },
  { path: "/dashboard/giof", allowed: [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/management", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget/org-unit-execution", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget/fiscal-years", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget/planning", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget/planning/new", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget/planning/line-1", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/budget/allocations", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/reports", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/catalogs", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/catalogs/poa-hierarchy", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/admin/users", allowed: [ROLE_CODE.GIOF_MANAGER, ROLE_CODE.ADMIN_SISTEMA] },
  { path: "/help", allowed: ALL_ROLES },
];

const GESTOR_MENU = [
  "Mis Solicitudes",
  "Bandeja de Revisión",
  "Cola de Pagos",
  "Bandeja de Rendiciones",
  "Dashboard GIOF",
  "Centro de ayuda",
] as const;

const MANAGER_ADMIN_MENU = [
  "Presupuesto",
  "Programado vs Ejecutado",
  "Años Fiscales",
  "Plan Operativo (POA)",
  "Aportes de Socios",
  "Reportes",
  "Catálogos",
  "Usuarios",
] as const;

describe("role permission matrix", () => {
  it.each(ROUTE_MATRIX)("enforces direct URL access for $path", ({ path, allowed }) => {
    for (const role of ALL_ROLES) {
      expect(canAccessRoute(path, role).isAllowed, `${role} at ${path}`).toBe(allowed.includes(role));
    }
  });

  it("keeps the Gestor sidebar restricted and gives Manager the administrative superset", () => {
    const gestorLabels = ROLE_MENU_MAP[ROLE_CODE.GIOF_GESTOR].map((item) => item.label);
    const managerLabels = ROLE_MENU_MAP[ROLE_CODE.GIOF_MANAGER].map((item) => item.label);

    expect(gestorLabels).toEqual(GESTOR_MENU);
    expect(managerLabels).toEqual([...GESTOR_MENU.slice(0, 5), ...MANAGER_ADMIN_MENU, "Centro de ayuda"]);
    for (const label of MANAGER_ADMIN_MENU) {
      expect(gestorLabels).not.toContain(label);
      expect(managerLabels).toContain(label);
    }
  });

  it.each([
    { role: ROLE_CODE.SOLICITANTE_EPE, operational: false, retry: false, assignment: false, membership: false, budgetAdmin: false },
    { role: ROLE_CODE.GIOF_GESTOR, operational: true, retry: true, assignment: true, membership: false, budgetAdmin: false },
    { role: ROLE_CODE.GIOF_MANAGER, operational: true, retry: true, assignment: true, membership: true, budgetAdmin: true },
    { role: ROLE_CODE.AUDITOR_DIRECCION, operational: false, retry: false, assignment: false, membership: false, budgetAdmin: false },
    { role: ROLE_CODE.ADMIN_SISTEMA, operational: false, retry: false, assignment: false, membership: false, budgetAdmin: true },
  ])("enforces named action capabilities for $role", ({ role, operational, retry, assignment, membership, budgetAdmin }) => {
    expect(hasRoleCapability(role, ROLE_CAPABILITY.GIOF_OPERATIONAL_EXECUTE)).toBe(operational);
    expect(canReviewRequest(role, REQUEST_STATUS.SUBMITTED)).toBe(operational);
    expect(canRetryGiofWork(role)).toBe(retry);
    expect(hasRoleCapability(role, ROLE_CAPABILITY.GIOF_ASSIGNMENT)).toBe(assignment);
    expect(canManageGiofAssignments(role)).toBe(assignment);
    expect(hasRoleCapability(role, ROLE_CAPABILITY.GIOF_MEMBERSHIP_MANAGE)).toBe(membership);
    expect(isGiofManagerRole(role)).toBe(membership);
    expect(hasRoleCapability(role, ROLE_CAPABILITY.BUDGET_ADMIN)).toBe(budgetAdmin);
  });

  it("keeps operational document actions lease-derived for Gestor and Manager", () => {
    const request = {
      requester_id: "requester-1",
      request_type: REQUEST_TYPE.REIMBURSEMENT,
      giof_work: { canEdit: true },
    } as Pick<PaymentRequest, "requester_id" | "request_type" | "giof_work">;
    const readOnlyRequest = {
      ...request,
      giof_work: { ...request.giof_work!, canEdit: false },
    };

    for (const role of [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER]) {
      expect(canManageRequestDocuments(role, REQUEST_STATUS.SUBMITTED, request, "operator-1")).toBe(true);
      expect(canManageRequestDocuments(role, REQUEST_STATUS.SUBMITTED, readOnlyRequest, "operator-1")).toBe(false);
    }
    expect(canManageRequestDocuments(ROLE_CODE.SOLICITANTE_EPE, REQUEST_STATUS.SUBMITTED, request, "operator-1")).toBe(false);
  });
});

describe("report audience invariants", () => {
  it.each(ALL_ROLES.flatMap(role => [true, false].flatMap(isOwner => URL_CONTEXTS.map(url => ({ role, isOwner, url })))))(
    "$role owner=$isOwner $url.label",
    ({ role, isOwner, url }) => {
      expect(getReportPresentationContext(role, { isOwner, context: url.context, mode: url.mode })).toBe(expectedReportAudience(role, isOwner, url));
    },
  );

  it("only GIOF_GESTOR and GIOF_MANAGER ever receive the GIOF management audience", () => {
    const giofRoles = ALL_ROLES.filter(role => [true, false].some(isOwner => URL_CONTEXTS.some(url =>
      getReportPresentationContext(role, { isOwner, context: url.context, mode: url.mode }) === "giof")));
    expect(giofRoles.sort()).toEqual([...GIOF_REPORT_ROLES].sort());
  });

  it.each(READ_ONLY_REPORT_ROLES)("%s non-owner arriving from History with context=operational only reads", role => {
    expect(getReportPresentationContext(role, { isOwner: false, context: "operational", mode: null })).toBe("reader");
    expect(getReportPresentationContext(role, { isOwner: false, context: null, mode: "process" })).toBe("reader");
  });
});
