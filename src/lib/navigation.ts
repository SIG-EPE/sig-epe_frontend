import { canAccessRoute } from "@/lib/auth/route-access";
import { ROLE_MENU_MAP, type MenuItem, type RoleCode } from "@/lib/constants";
import { hasRoleCapability, ROLE_CAPABILITY } from "@/lib/role-capabilities";

/** La visibilidad sigue el guard de lectura, sin sustituir la autorización. */
export function getSidebarMenuItems(role: string | null | undefined): MenuItem[] {
  if (!role || !Object.hasOwn(ROLE_MENU_MAP, role)) return [];

  return ROLE_MENU_MAP[role as RoleCode].filter((item) => {
    const [path, query] = item.href.split("?");
    if (!canAccessRoute(path, role).isAllowed) return false;
    return new URLSearchParams(query).get("scope") !== "review" ||
      hasRoleCapability(role, ROLE_CAPABILITY.GIOF_REVIEW);
  });
}

/** Una sola hoja activa: gana el destino más específico por segmentos/query. */
export function getActiveSidebarHref(
  items: readonly MenuItem[],
  matches: (href: string) => boolean,
): string | undefined {
  return items.filter((item) => matches(item.href))
    .sort((a, b) => b.href.split("?")[0].length - a.href.split("?")[0].length ||
      b.href.length - a.href.length)[0]?.href;
}
