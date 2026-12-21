import type { OrderStatus } from "@/types/database";
import { formatPKR } from "./calculations";

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  draft: ["confirmed", "cancelled"],
  confirmed: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  return ALLOWED_ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface TimeSlot {
  id?: string;
  tableId: string;
  startsAt: string | Date;
  endsAt: string | Date;
  status?: string;
}

export function hasOverlappingReservation(
  candidate: TimeSlot,
  existing: TimeSlot[]
): TimeSlot | null {
  const startA = new Date(candidate.startsAt).getTime();
  const endA = new Date(candidate.endsAt).getTime();
  if (!Number.isFinite(startA) || !Number.isFinite(endA) || endA <= startA) {
    throw new Error("Invalid reservation time range");
  }

  for (const row of existing) {
    if (row.tableId !== candidate.tableId) continue;
    if (candidate.id && row.id === candidate.id) continue;
    if (row.status && !["confirmed", "seated"].includes(row.status)) continue;

    const startB = new Date(row.startsAt).getTime();
    const endB = new Date(row.endsAt).getTime();
    // Standard half-open interval overlap [start, end)
    if (startA < endB && startB < endA) {
      return row;
    }
  }
  return null;
}

export function generatePaymentReminderMessage(params: {
  orderNumber: string;
  pendingAmount: number;
  restaurantName?: string;
}): string {
  const brand = params.restaurantName || "Bella Bites";
  const amountText = formatPKR(params.pendingAmount);
  return `Hello, this is ${brand}. We are following up on payment for order #${params.orderNumber}. Our records show ${amountText} is still pending. Please share the transaction reference if you have already paid. Thank you.`;
}

export function buildWhatsAppDraftUrl(phone: string, message: string): string {
  const digits = phone.replace(/[^\d]/g, "");
  const normalized = digits.startsWith("0") ? `92${digits.slice(1)}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function getKarachiDateKey(input: Date | string = new Date()): string {
  const d = typeof input === "string" ? new Date(input) : input;
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function buildCsvContent(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const escape = (val: string | number | boolean | null | undefined) => {
    let str = String(val ?? "");
    // Mitigate CSV formula injection (Excel / LibreOffice DDE)
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [headers.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\n");
}

export function downloadCsvFile(filename: string, csvContent: string) {
  const blob = new Blob([`\uFEFF${csvContent}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
