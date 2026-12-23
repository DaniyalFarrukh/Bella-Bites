import type { StaffRole } from "@/types/database";

export const ROLE_DEFAULT_ROUTE: Record<StaffRole, string> = {
  admin: "/",
  manager: "/",
  cashier: "/orders",
  waiter: "/tables",
  kitchen: "/kitchen",
  rider: "/deliveries",
};

const ROLE_ALLOWED_PREFIXES: Record<StaffRole, string[]> = {
  admin: ["*"],
  manager: [
    "/",
    "/orders",
    "/tables",
    "/reservations",
    "/kitchen",
    "/deliveries",
    "/riders",
    "/payments",
    "/inventory",
    "/recipes",
    "/menu",
    "/purchases",
    "/suppliers",
    "/reports",
    "/shifts",
  ],
  cashier: [
    "/",
    "/orders",
    "/tables",
    "/reservations",
    "/deliveries",
    "/payments",
    "/riders/settlements",
    "/shifts",
  ],
  waiter: ["/tables", "/reservations", "/orders"],
  kitchen: ["/kitchen", "/inventory/wastage"],
  rider: ["/deliveries", "/orders/"],
};

export function getDefaultRouteForRole(role: StaffRole | null | undefined): string {
  if (!role) return "/";
  return ROLE_DEFAULT_ROUTE[role] || "/";
}

export function canAccessRoute(
  role: StaffRole | null | undefined,
  pathname: string
): boolean {
  if (!role) return false;
  if (role === "admin") return true;

  const allowed = ROLE_ALLOWED_PREFIXES[role] || [];
  if (allowed.includes("*")) return true;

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
  return role === "admin" || role === "manager" || role === "cashier" || role === "waiter";
}

export function getRoleDisplayLabel(role: StaffRole | null | undefined): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "manager":
      return "Manager";
    case "cashier":
      return "Cashier";
    case "waiter":
      return "Waiter";
    case "kitchen":
      return "Kitchen staff";
    case "rider":
      return "Rider";
    default:
      return "Staff";
  }
}
