"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  LayoutDashboard,
  FileText,
  FilePlus,
  DollarSign,
  Users,
  BarChart3,
  Settings,
  BookOpen,
  Receipt,
  ClipboardList,
  CreditCard,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  ListChecks,
  Handshake,
  CircleHelp,
  FolderTree,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useAuthStore } from "@/stores/auth-store";
import { ROUTES } from "@/lib/constants";
import { getActiveSidebarHref, getSidebarMenuItems } from "@/lib/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { NavUser } from "@/components/layout/nav-user";
import {
  isNavigationHrefCurrent,
  useNavigationFeedback,
} from "@/components/layout/navigation-feedback-provider";

// -------------------------------------------------------
// Icon map — maps icon name strings from constants to components
// -------------------------------------------------------

const ICON_MAP: Record<string, LucideIcon> = {
  LayoutDashboard,
  FileText,
  FilePlus,
  DollarSign,
  Users,
  BarChart3,
  Settings,
  BookOpen,
  Receipt,
  ClipboardList,
  CreditCard,
  CalendarDays,
  ListChecks,
  Handshake,
  CircleHelp,
  FolderTree,
};

const SIDEBAR_EXACT_ACTIVE_ROUTES = new Set<string>([
  ROUTES.DASHBOARD,
  ROUTES.BUDGET,
]);

function splitHref(href: string) {
  const [path, query = ""] = href.split("?");
  return { path, queryParams: new URLSearchParams(query) };
}

// A request detail opened from a GIOF tray carries an operational context;
// it does not belong to the personal "Mis Solicitudes" scope.
function isOperationalContext(searchParams: Pick<URLSearchParams, "get">) {
  return searchParams.get("context") === "operational" || searchParams.get("mode") === "process";
}

function queryParamMatches(
  key: string,
  expectedValue: string,
  currentValue: string | null,
  operationalContext: boolean,
) {
  if (key === "scope" && expectedValue === "mine") {
    if (operationalContext) return currentValue === "mine";
    return currentValue === null || currentValue === "mine";
  }

  return currentValue === expectedValue;
}

export function isSidebarHrefActive(
  href: string,
  pathname: string,
  searchParams: Pick<URLSearchParams, "get">,
) {
  const { path, queryParams } = splitHref(href);
  const isPathMatch = SIDEBAR_EXACT_ACTIVE_ROUTES.has(path)
    ? pathname === path
    : pathname === path || pathname.startsWith(`${path}/`);

  if (!isPathMatch) {
    return false;
  }

  if (queryParams.size === 0) {
    return true;
  }

  return Array.from(queryParams.entries()).every(([key, expectedValue]) =>
    queryParamMatches(
      key,
      expectedValue,
      searchParams.get(key),
      isOperationalContext(searchParams),
    ),
  );
}

// -------------------------------------------------------
// SidebarToggleButton — chevron positioned on the right edge of the sidebar
// -------------------------------------------------------

function SidebarToggleButton({
  sidebarState,
  onToggle,
}: {
  sidebarState: "expanded" | "collapsed";
  onToggle: () => void;
}) {
  const isExpanded = sidebarState === "expanded";
  const Icon = isExpanded ? ChevronLeft : ChevronRight;

  return (
    <button
      onClick={onToggle}
      aria-label={isExpanded ? "Colapsar sidebar" : "Expandir sidebar"}
      className={[
        "absolute -right-3 bottom-16 z-20",
        "flex h-6 w-6 items-center justify-center",
        "rounded-full border border-sidebar-border bg-sidebar text-sidebar-foreground",
        "shadow-sm transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
      ].join(" ")}
    >
      <Icon className="h-3 w-3" />
    </button>
  );
}



export function AppSidebar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const { setOpenMobile, toggleSidebar, state: sidebarState } = useSidebar();
  const { pendingHref, startNavigation, clearNavigation } = useNavigationFeedback();

  // Close mobile drawer on route change
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, searchParams, setOpenMobile]);

  // Skeleton while user data loads
  if (isLoading || !user) {
    return (
      <Sidebar collapsible="icon" variant="sidebar">
        <SidebarHeader>
          <div className="flex items-center gap-2 px-2 py-2 group-data-[state=collapsed]:justify-center group-data-[state=collapsed]:px-0">
            <Skeleton className="h-9 w-8 rounded group-data-[state=collapsed]:h-10 group-data-[state=collapsed]:w-10" />
            <Skeleton className="h-4 w-16 group-data-[collapsible=icon]:hidden" />
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Navegación</SidebarGroupLabel>
            <SidebarGroupContent>
              <div className="flex flex-col gap-2 px-2">
                <Skeleton className="h-8 w-full rounded-md" />
                <Skeleton className="h-8 w-3/4 rounded-md" />
                <Skeleton className="h-8 w-5/6 rounded-md" />
                <Skeleton className="h-8 w-full rounded-md" />
                <Skeleton className="h-8 w-4/5 rounded-md" />
              </div>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <div className="flex items-center gap-2 px-2 py-2">
            <Skeleton className="h-8 w-8 rounded-full" />
            <Skeleton className="h-4 w-24 group-data-[collapsible=icon]:hidden" />
          </div>
        </SidebarFooter>
        <SidebarToggleButton sidebarState={sidebarState} onToggle={toggleSidebar} />
      </Sidebar>
    );
  }

  const roleCode = user.role?.code;
  const menuItems = getSidebarMenuItems(roleCode);
  const activeHref = getActiveSidebarHref(menuItems, (href) =>
    isSidebarHrefActive(href, pathname, searchParams),
  );

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      {/* Header — logo + app name */}
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-2 group-data-[state=collapsed]:justify-center group-data-[state=collapsed]:px-0">
          <img
            src="/logo-ensena.svg"
            alt="Enseña Perú"
            width={32}
            height={36}
            className="h-9 w-8 object-contain group-data-[state=collapsed]:h-10 group-data-[state=collapsed]:w-10"
          />
          <span className="text-sm font-bold text-sidebar-foreground group-data-[collapsible=icon]:hidden">
            SIG-EPE
          </span>
        </div>
      </SidebarHeader>

      {/* Navigation */}
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Navegación</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {menuItems.map((item) => {
                const Icon = ICON_MAP[item.icon] ?? LayoutDashboard;
                const isActive = item.href === activeHref;
                const isCurrent = isNavigationHrefCurrent(item.href, pathname, searchParams);
                const isPending = pendingHref === item.href;

                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      asChild
                      isActive={isActive}
                      tooltip={item.label}
                      className={cn(
                        "border-l-2 border-l-transparent data-[active=true]:border-l-sidebar-primary",
                        isPending &&
                          "animate-pulse",
                      )}
                    >
                      <Link
                        href={item.href as never}
                        prefetch={false}
                        aria-current={isActive ? "page" : undefined}
                        aria-busy={isPending ? "true" : undefined}
                        data-pending={isPending ? "true" : undefined}
                        onClick={(event) => {
                          if (
                            event.defaultPrevented ||
                            event.metaKey ||
                            event.ctrlKey ||
                            event.shiftKey ||
                            event.altKey ||
                            event.button !== 0
                          ) {
                            return;
                          }

                          if (isCurrent) {
                            clearNavigation();
                          } else {
                            startNavigation(item.href);
                          }
                        }}
                      >
                        <Icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      {/* Footer — user */}
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>

      <SidebarToggleButton sidebarState={sidebarState} onToggle={toggleSidebar} />
    </Sidebar>
  );
}
