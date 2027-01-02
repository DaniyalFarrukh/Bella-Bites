import { STAFF_ROLES, type StaffRole } from "@/types/database";
import { INVENTORY_ENABLED } from "@/lib/features";

const INVENTORY_ROUTE_PREFIXES = ["/inventory", "/recipes", "/purchases", "/suppliers"];

export function isStaffRole(role: unknown): role is StaffRole {
  return STAFF_ROLES.some((staffRole) => staffRole === role);
}

export const ROLE_DEFAULT_ROUTE: Record<StaffRole, string> = {
  admin: "/dashboard",
  cashier: "/orders",
  kitchen: "/kitchen",
  rider: "/deliveries",
};

const ROLE_ALLOWED_PREFIXES: Record<StaffRole, string[]> = {
  admin: ["*"],
  cashier: [
    "/dashboard",
    "/orders",
    "/tables",
    "/reservations",
    "/deliveries",
    "/payments",
    "/riders/settlements",
    "/shifts",
  ],
  kitchen: ["/kitchen", "/inventory/wastage"],
  rider: ["/deliveries", "/orders/"],
};

export function getDefaultRouteForRole(role: StaffRole | null | undefined): string {
  if (!role) return "/dashboard";
  return ROLE_DEFAULT_ROUTE[role] || "/dashboard";
}

export function getStaffSignInDestination(role: StaffRole, next?: string | null): string {
  const fallback = getDefaultRouteForRole(role);
  if (!next?.startsWith("/") || next.startsWith("//") || /[\\\r\n\t]/.test(next)) {
    return fallback;
  }

  try {
    const origin = "https://kodine.invalid";
    const destination = new URL(next, origin);
    const pathname = decodeURIComponent(destination.pathname);
    if (
      destination.origin !== origin ||
      pathname.startsWith("//") ||
      /[\\\r\n\t]/.test(pathname) ||
      /^\/(?:login|api|_next)(?:\/|$)/.test(pathname) ||
      !canAccessRoute(role, pathname)
    ) {
      return fallback;
    }
    return destination.pathname + destination.search;
  } catch {
    return fallback;
  }
}

export function canAccessRoute(
  role: StaffRole | null | undefined,
  pathname: string
): boolean {
  if (!role) return false;

  // Hide inventory/stock routes from direct URL access while Inventory module is disabled
  if (
    !INVENTORY_ENABLED &&
    INVENTORY_ROUTE_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  ) {
    return false;
  }

  if (role === "admin") return true;

  const allowed = ROLE_ALLOWED_PREFIXES[role] || [];
  if (allowed.includes("*")) return true;

  // Special case: kitchen staff may open /orders/[id]/kot to print thermal kitchen slips
  if (role === "kitchen") {
    if (/^\/orders\/[^/]+\/kot\/?$/.test(pathname)) {
      return true;
    }
  }

  // Special case: riders may view /orders/[id] for their own assigned orders, NOT /orders list or /orders/new
  if (role === "rider") {
    if (pathname === "/deliveries" || pathname.startsWith("/deliveries/")) {
      return true;
    }
    if (
      pathname.startsWith("/orders/") &&
      !pathname.startsWith("/orders/new")
    ) {
      return true;
    }
    return false;
  }

  return allowed.some((prefix) => {
    if (prefix === "/") return pathname === "/";
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  });
}

export function canCreateOrders(role: StaffRole | null | undefined): boolean {
  return role === "admin" || role === "cashier";
}

export function getRoleDisplayLabel(role: StaffRole | null | undefined): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "cashier":
      return "Cashier";
    case "kitchen":
      return "Kitchen staff";
    case "rider":
      return "Rider";
    default:
      return "Staff";
  }
}
