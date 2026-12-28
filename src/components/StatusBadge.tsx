import React from "react";

const DOT_COLOR: Record<string, string> = {
  // Neutral / inactive
  draft: "bg-ink-muted",
  not_applicable: "bg-field-border",
  awaiting_preparation: "bg-ink-muted",
  offline: "bg-ink-muted",
  no_show: "bg-ink-muted",

  // Positive / complete
  available: "bg-emerald-600",
  ready: "bg-emerald-600",
  completed: "bg-emerald-600",
  delivered: "bg-emerald-600",
  verified: "bg-emerald-600",
  settled: "bg-emerald-600",
  in_stock: "bg-emerald-600",
  resolved: "bg-emerald-600",
  received: "bg-emerald-600",
  approved: "bg-emerald-600",
  cash: "bg-emerald-600",

  // Attention / in progress
  pending: "bg-amber-600",
  pending_verification: "bg-amber-600",
  partially_paid: "bg-amber-600",
  partially_received: "bg-amber-600",
  partial: "bg-amber-600",
  reserved: "bg-amber-600",
  ready_for_dispatch: "bg-amber-600",
  open: "bg-amber-600",
  busy: "bg-amber-600",
  confirmed: "bg-amber-600",

  // Brand / active preparation
  preparing: "bg-brand",
  occupied: "bg-brand",
  seated: "bg-brand",
  jazzcash: "bg-brand",
  dine_in: "bg-brand",

  // Informational
  new: "bg-sky-600",
  cleaning: "bg-sky-600",
  rider_assigned: "bg-sky-600",
  dispatched: "bg-sky-600",
  contacted: "bg-sky-600",
  ordered: "bg-sky-600",
  delivery: "bg-sky-600",
  bank_transfer: "bg-sky-600",
  easypaisa: "bg-emerald-700",
  takeaway: "bg-ink-secondary",
  mixed: "bg-ink-secondary",

  // Error / shortage
  cancelled: "bg-rose-600",
  failed: "bg-rose-600",
  failed_delivery: "bg-rose-600",
  unpaid: "bg-rose-600",
  discrepancy: "bg-rose-600",
  low_stock: "bg-rose-600",
  escalated: "bg-rose-600",
  rejected: "bg-rose-600",
  refunded: "bg-ink-secondary",
};

const LABEL_MAP: Record<string, string> = {
  dine_in: "Dine-in",
  easypaisa: "Easypaisa",
  jazzcash: "JazzCash",
  bank_transfer: "Bank transfer",
  pending_verification: "Pending verification",
  partially_paid: "Partially paid",
  ready_for_dispatch: "Ready for dispatch",
  rider_assigned: "Rider assigned",
  dispatched: "Out for delivery",
  awaiting_preparation: "Awaiting prep",
  failed_delivery: "Failed delivery",
  not_applicable: "N/A",
  no_show: "No show",
  low_stock: "Low stock",
  in_stock: "In stock",
  partially_received: "Partially received",
  recipe_consumption: "Recipe usage",
  addon_consumption: "Add-on usage",
  manual_adjustment: "Adjustment",
  stock_count: "Stock count",
  prepared_item: "Prepared item",
};

interface StatusBadgeProps {
  status: string;
  label?: string;
  className?: string;
}

export function StatusBadge({ status, label, className = "" }: StatusBadgeProps) {
  const dot = DOT_COLOR[status] || "bg-ink-muted";
  const sentenceCase = status
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
  const text = label || LABEL_MAP[status] || sentenceCase;

  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-black/[0.07] bg-background px-2 py-0.5 text-[12px] font-medium text-ink-secondary ${className}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {text}
    </span>
  );
}
