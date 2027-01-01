"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ChefHat, CheckCircle2, ChevronDown, ChevronUp, Printer, RefreshCw, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import { INVENTORY_ENABLED } from "@/lib/features";
import type { Order, OrderItem } from "@/types/database";

type KitchenOrder = Order & { order_items?: OrderItem[] };

// Reuses the app's existing late rule from Orders (mins >= 35)
const LATE_MINUTES_THRESHOLD = 35;

function getOrderTitle(order: KitchenOrder): string {
  if (order.order_type === "dine_in") {
    return order.restaurant_tables?.table_number
      ? `Table ${order.restaurant_tables.table_number}`
      : "Dine-in";
  }
  if (order.order_type === "takeaway") return "Takeaway";
  return "Delivery";
}

function formatVariantLabel(raw: string): string {
  return raw
    .replace(/\s*\(\s*/g, " ")
    .replace(/\s*\)\s*/g, "")
    .replace(/"/g, "″")
    .replace(/\s+/g, " ")
    .trim();
}

function formatElapsed(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getItemStation(item: OrderItem): string {
  const mi = (item as unknown as { menu_items?: { kitchen_station?: string } | null }).menu_items;
  return mi?.kitchen_station || "fast_food";
}

function getItemCount(order: KitchenOrder): number {
  return (order.order_items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
}

export default function KitchenPage() {
  const { isConfigured } = getSupabaseEnv();
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedReadyIds, setExpandedReadyIds] = useState<Record<string, boolean>>({});
  const [dismissedReadyIds, setDismissedReadyIds] = useState<string[]>([]);
  const [stationFilter, setStationFilter] = useState<"all" | "fast_food" | "chinese" | "drinks" | "desserts">("all");
  const [nowMs, setNowMs] = useState<number | null>(null);

  const printKot = (order: KitchenOrder) => {
    const itemsToPrint =
      stationFilter === "all"
        ? order.order_items || []
        : (order.order_items || []).filter((i) => getItemStation(i) === stationFilter);
    const rows = itemsToPrint
      .map((i) => {
        const variant = i.variant_name_snapshot
          ? ` (${escapeHtml(formatVariantLabel(i.variant_name_snapshot))})`
          : "";
        const addons = (i.order_item_addons || [])
          .map(
            (a) =>
              `<div style="padding-left:14px;font-size:12px;">+ ${Number(a.quantity)}x ${escapeHtml(a.addon_name_snapshot)}</div>`
          )
          .join("");
        const itemNote = i.special_instructions
          ? `<div style="padding-left:14px;font-size:12px;font-weight:bold;">Note: ${escapeHtml(i.special_instructions)}</div>`
          : "";
        return `<div style="margin:6px 0;font-size:14px;"><strong>${Number(i.quantity)}x</strong> ${escapeHtml(i.item_name_snapshot)}${variant}${addons}${itemNote}</div>`;
      })
      .join("");

    const html = `<!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>KOT #${escapeHtml(order.order_number)}</title>
          <style>
            @page { margin: 4mm; size: auto; }
            body {
              margin: 0;
              padding: 12px;
              font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
              color: #000;
              background: #fff;
              width: 100%;
              max-width: 300px;
              font-size: 13px;
              line-height: 1.35;
            }
          </style>
        </head>
        <body>
          <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:8px;">
            <div style="font-size:15px;font-weight:bold;">BELLA BITE — KOT</div>
            <div style="margin:6px 0;padding:5px 8px;background:#000;color:#fff;font-size:16px;font-weight:bold;">${escapeHtml(getOrderTitle(order))}</div>
            <div>#${escapeHtml(order.order_number)} · ${escapeHtml(new Date(order.created_at).toLocaleTimeString("en-PK"))}</div>
          </div>
          <div style="padding:8px 0;">${rows}</div>
          ${order.special_instructions ? `<div style="border-top:1px dashed #000;padding-top:6px;"><strong>Note:</strong> ${escapeHtml(order.special_instructions)}</div>` : ""}
        </body>
      </html>`;

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    const cleanup = () => {
      window.setTimeout(() => iframe.remove(), 1000);
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        cleanup();
      }
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      cleanup();
      setError("Could not open print preview for this ticket.");
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
  };

  const dismissReadyOrder = async (order: KitchenOrder) => {
    if (dismissedReadyIds.includes(order.id)) return;
    // Optimistically hide immediately
    setDismissedReadyIds((prev) => [...prev, order.id]);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const { error: err } = await supabase.from("order_status_history").insert({
        order_id: order.id,
        field_changed: "kitchen_board",
        old_value: "visible",
        new_value: "cleared",
        notes: "Cleared from Kitchen Ready column",
        changed_by: user?.id || null,
      });
      if (err) throw err;
      setNotice(`Cleared #${order.order_number} from Kitchen board on all devices.`);
    } catch (e) {
      // Roll back if Supabase insert failed
      setDismissedReadyIds((prev) => prev.filter((id) => id !== order.id));
      setError(getErrorMessage(e, "Could not clear order from board."));
    }
  };

  const restoreAllDismissed = async () => {
    const toRestore = [...dismissedReadyIds];
    if (toRestore.length === 0) return;
    setDismissedReadyIds([]);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const rows = toRestore.map((orderId) => ({
        order_id: orderId,
        field_changed: "kitchen_board",
        old_value: "cleared",
        new_value: "visible",
        notes: "Restored to Kitchen Ready column",
        changed_by: user?.id || null,
      }));
      const { error: err } = await supabase.from("order_status_history").insert(rows);
      if (err) throw err;
      setNotice("Restored cleared orders on all devices.");
    } catch (e) {
      setDismissedReadyIds(toRestore);
      setError(getErrorMessage(e, "Could not restore cleared orders."));
    }
  };

  useEffect(() => {
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);

  const loadBoard = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [oRes, hRes] = await Promise.all([
        supabase
          .from("orders")
          .select("*, restaurant_tables(table_number, section), order_items(*, order_item_addons(*), menu_items(kitchen_station))")
          .not("status", "in", "(completed,cancelled)")
          .order("created_at", { ascending: true }),
        supabase
          .from("order_status_history")
          .select("order_id, new_value, created_at")
          .eq("field_changed", "kitchen_board")
          .order("created_at", { ascending: false })
          .limit(500),
      ]);
      if (oRes.error) throw oRes.error;
      const liveOrders = ((oRes.data || []) as KitchenOrder[]).filter(
        (o) => !(o.order_type === "delivery" && o.delivery_status === "delivered")
      );
      setOrders(liveOrders);

      if (!hRes.error && hRes.data) {
        // Take the latest kitchen_board event per order_id (sorted newest first)
        const latestByOrder = new Map<string, string>();
        for (const row of hRes.data as Array<{ order_id: string; new_value: string }>) {
          if (!latestByOrder.has(row.order_id)) {
            latestByOrder.set(row.order_id, row.new_value);
          }
        }
        const clearedIds: string[] = [];
        latestByOrder.forEach((val, orderId) => {
          if (val === "cleared") clearedIds.push(orderId);
        });
        setDismissedReadyIds(clearedIds);
      }
    } catch (e) {
      setError(getErrorMessage(e, "Could not load kitchen board. Try refreshing."));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  const rtState = useRealtimeRefresh(
    ["orders", "order_items", "kitchen_preparation_events", "order_status_history"],
    loadBoard,
    { enabled: isConfigured, fallbackIntervalMs: 10000 }
  );

  const startPreparing = async (order: KitchenOrder) => {
    try {
      setBusyId(order.id);
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { error: err } = await supabase.rpc("record_kitchen_preparation", {
        p_order_id: order.id,
        p_order_item_ids: null,
        p_notes: "Started on Kitchen Display",
      });
      if (err) throw err;
      setNotice(`Started cooking #${order.order_number}.`);
      await loadBoard();
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
          ? String((e as { message?: unknown }).message || "")
          : "";
      setError(msg || "Could not start cooking. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const markReady = async (order: KitchenOrder) => {
    try {
      setBusyId(order.id);
      setError(null);
      setNotice(null);
      const supabase = createClient();
      await supabase
        .from("order_items")
        .update({ kitchen_status: "ready", ready_at: new Date().toISOString() })
        .eq("order_id", order.id);

      const patch: Record<string, unknown> = {
        kitchen_status: "ready",
        status: "ready",
        ready_at: new Date().toISOString(),
      };
      if (order.order_type === "delivery" && order.delivery_status === "awaiting_preparation") {
        patch.delivery_status = "ready_for_dispatch";
      }
      const { error: err } = await supabase.from("orders").update(patch).eq("id", order.id);
      if (err) throw err;
      setNotice(`Order #${order.order_number} marked ready.`);
      await loadBoard();
    } catch (e) {
      setError(getErrorMessage(e, "Could not mark order ready. Please try again."));
    } finally {
      setBusyId(null);
    }
  };

  const toggleReadyExpand = (orderId: string) => {
    setExpandedReadyIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const matchesStation = (order: KitchenOrder) => {
    if (stationFilter === "all") return true;
    return (order.order_items || []).some((it) => getItemStation(it) === stationFilter);
  };

  const stationFiltered = orders.filter(matchesStation);
  const newOrders = stationFiltered.filter((o) => ["pending", "new"].includes(o.kitchen_status));
  const preparingOrders = stationFiltered.filter((o) => o.kitchen_status === "preparing");
  const allReadyOrders = stationFiltered.filter((o) => o.kitchen_status === "ready");
  const readyOrders = allReadyOrders.filter((o) => !dismissedReadyIds.includes(o.id));
  const clearedReadyCount = allReadyOrders.length - readyOrders.length;

  const columns = [
    { key: "new" as const, title: "New", items: newOrders },
    { key: "preparing" as const, title: "Preparing", items: preparingOrders },
    { key: "ready" as const, title: "Ready", items: readyOrders },
  ];

  const elapsedMinutes = (iso: string) =>
    nowMs ? Math.max(1, Math.floor((nowMs - new Date(iso).getTime()) / 60000)) : 0;

  const isNewEmpty = newOrders.length === 0;

  const renderOrderItems = (order: KitchenOrder) => {
    const visibleItems =
      stationFilter === "all"
        ? order.order_items || []
        : (order.order_items || []).filter((item) => getItemStation(item) === stationFilter);
    return (
      <div className="mt-3 space-y-2 border-t border-black/[0.06] pt-3">
        {visibleItems.map((item) => (
          <div key={item.id}>
            <div className="text-[15px] leading-snug text-foreground">
              <span className="font-bold tabular-nums">{item.quantity}×</span>{" "}
              <span>{item.item_name_snapshot}</span>
              {item.variant_name_snapshot && (
                <span className="ml-1.5 text-[14px] text-ink-secondary">
                  {formatVariantLabel(item.variant_name_snapshot)}
                </span>
              )}
            </div>
            {(item.order_item_addons || []).map((a) => (
              <div key={a.id} className="mt-0.5 pl-6 text-[13px] text-ink-secondary">
                + <span className="font-semibold">{a.quantity}×</span> {a.addon_name_snapshot}
              </div>
            ))}
          </div>
        ))}
        {order.special_instructions && (
          <div className="mt-2.5 rounded-lg bg-amber-50 px-3 py-2 text-[13px] font-medium text-amber-950">
            Note: {order.special_instructions}
          </div>
        )}
      </div>
    );
  };

  return (
    <AppShell
      title="Kitchen"
      defaultSidebarCollapsed
      actions={
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary">
            <span
              className={`h-2 w-2 rounded-full ${
                rtState === "live" ? "bg-emerald-500" : "bg-amber-500"
              }`}
            />
            {rtState === "live" ? "Live" : "Refreshing automatically"}
          </span>
          <button
            type="button"
            onClick={loadBoard}
            aria-label="Refresh kitchen board"
            title="Refresh"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-black/[0.1] bg-white text-ink-secondary transition-colors hover:bg-subtle hover:text-foreground"
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      {/* Kitchen Station Routing Filter */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {([
          { key: "all", label: "All stations" },
          { key: "fast_food", label: "Fast Food" },
          { key: "chinese", label: "Chinese & Korean" },
          { key: "drinks", label: "Drinks" },
          { key: "desserts", label: "Desserts" },
        ] as const).map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setStationFilter(s.key)}
            className={`h-8 rounded-lg px-3 text-[12px] font-medium transition-colors ${
              stationFilter === s.key
                ? "bg-foreground text-white"
                : "border border-black/[0.08] bg-white text-ink-secondary hover:bg-subtle"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadBoard} />
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-lg bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading kitchen board..." />
      ) : (
        <div
          className={`grid grid-cols-1 gap-6 ${
            isNewEmpty
              ? "md:grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[140px_minmax(0,1fr)_minmax(0,1fr)]"
              : "md:grid-cols-2 lg:grid-cols-3"
          }`}
        >
          {columns.map((col) => {
            const narrowNew = col.key === "new" && isNewEmpty;
            const headerStyle =
              col.key === "preparing"
                ? {
                    bar: "border-b-2 border-amber-500 bg-amber-50/80 px-3 py-2.5 rounded-t-lg",
                    title: "text-[16px] font-bold text-amber-950",
                    iconWrap: "flex h-7 w-7 items-center justify-center rounded-lg bg-amber-200/80 text-amber-900",
                    badge: "min-w-[26px] rounded-full bg-amber-500 px-2 py-0.5 text-center text-[13px] font-bold text-white",
                    cardStripe: "border-l-4 border-l-amber-500",
                  }
                : col.key === "ready"
                ? {
                    bar: "border-b-2 border-emerald-600 bg-emerald-50/80 px-3 py-2.5 rounded-t-lg",
                    title: "text-[16px] font-bold text-emerald-950",
                    iconWrap: "flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-200/80 text-emerald-900",
                    badge: "min-w-[26px] rounded-full bg-emerald-600 px-2 py-0.5 text-center text-[13px] font-bold text-white",
                    cardStripe: "border-l-4 border-l-emerald-600",
                  }
                : {
                    bar: "border-b-2 border-sky-400 bg-sky-50/70 px-2.5 py-2.5 rounded-t-lg",
                    title: "text-[15px] font-semibold text-sky-950",
                    iconWrap: "flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-800",
                    badge: "min-w-[24px] rounded-full bg-sky-500 px-2 py-0.5 text-center text-[12px] font-bold text-white",
                    cardStripe: "border-l-4 border-l-sky-500",
                  };

            return (
              <section key={col.key} className="min-w-0">
                <div className={`mb-3 flex items-center justify-between gap-2 ${headerStyle.bar}`}>
                  <div className="flex min-w-0 items-center gap-2">
                    {!narrowNew && (
                      <span className={headerStyle.iconWrap}>
                        {col.key === "preparing" ? (
                          <ChefHat className="h-4 w-4" strokeWidth={2} />
                        ) : col.key === "ready" ? (
                          <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                        ) : (
                          <span className="h-2.5 w-2.5 rounded-full bg-sky-600" />
                        )}
                      </span>
                    )}
                    <h2 className={`truncate ${headerStyle.title}`}>{col.title}</h2>
                  </div>
                  <span className={`shrink-0 tabular-nums ${headerStyle.badge}`}>
                    {col.items.length}
                  </span>
                </div>

                {col.items.length === 0 ? (
                  <p className="py-4 text-[13px] text-ink-muted">
                    {narrowNew ? "None" : "No orders"}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {col.items.map((order) => {
                      const mins = elapsedMinutes(order.created_at);
                      const isLate = mins >= LATE_MINUTES_THRESHOLD;
                      const missingStock =
                        INVENTORY_ENABLED &&
                        (col.key === "preparing" || col.key === "ready") &&
                        (order.order_items || []).some((item) => !item.inventory_deducted);
                      const isReadyExpanded = Boolean(expandedReadyIds[order.id]);
                      const itemCount = getItemCount(order);
                      const isBusy = busyId === order.id;

                      if (col.key === "ready") {
                        return (
                          <div
                            key={order.id}
                            className={`rounded-xl border border-black/[0.08] bg-white ${headerStyle.cardStripe}`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleReadyExpand(order.id)}
                              aria-expanded={isReadyExpanded}
                              className="flex w-full items-start justify-between gap-3 p-4 text-left"
                            >
                              <div className="min-w-0">
                                <div className="text-[18px] font-semibold leading-tight text-foreground">
                                  {getOrderTitle(order)}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-muted">
                                  <span>#{order.order_number}</span>
                                  <span>·</span>
                                  <span>
                                    {itemCount} item{itemCount === 1 ? "" : "s"}
                                  </span>
                                  {missingStock && (
                                    <span className="rounded bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-800">
                                      Stock not updated
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span
                                  className={`text-[14px] font-medium tabular-nums ${
                                    isLate ? "text-rose-700" : "text-ink-secondary"
                                  }`}
                                >
                                  {mins > 0 ? formatElapsed(mins) : "—"}
                                </span>
                                {isReadyExpanded ? (
                                  <ChevronUp className="h-4 w-4 text-ink-muted" />
                                ) : (
                                  <ChevronDown className="h-4 w-4 text-ink-muted" />
                                )}
                              </div>
                            </button>

                            {isReadyExpanded && (
                              <div className="px-4 pb-4">
                                {renderOrderItems(order)}
                                <button
                                  type="button"
                                  onClick={() => dismissReadyOrder(order)}
                                  className="mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-black/[0.12] bg-background text-[13px] font-medium text-foreground transition-colors hover:bg-subtle"
                                >
                                  <X className="h-4 w-4 text-ink-secondary" strokeWidth={1.75} />
                                  Remove from board
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      }

                      return (
                        <div
                          key={order.id}
                          className={`rounded-xl border border-black/[0.08] bg-white p-4 ${headerStyle.cardStripe}`}
                        >
                          {/* Card header */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-[20px] font-semibold leading-tight text-foreground">
                                {getOrderTitle(order)}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
                                <span>#{order.order_number}</span>
                                {missingStock && (
                                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-800">
                                    Stock not updated
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={() => printKot(order)}
                                title="Print KOT"
                                aria-label="Print KOT"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.1] bg-background text-ink-secondary hover:bg-subtle hover:text-foreground"
                              >
                                <Printer className="h-3.5 w-3.5" strokeWidth={1.7} />
                              </button>
                              <span
                                className={`shrink-0 text-[15px] font-semibold tabular-nums ${
                                  isLate ? "text-rose-700" : "text-ink-secondary"
                                }`}
                              >
                                {mins > 0 ? formatElapsed(mins) : "—"}
                              </span>
                            </div>
                          </div>

                          {/* Items, add-ons, notes */}
                          {renderOrderItems(order)}

                          {/* Large tap-friendly action button */}
                          <div className="mt-4">
                            {col.key === "new" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => startPreparing(order)}
                                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand text-[15px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
                              >
                                <ChefHat className="h-5 w-5" strokeWidth={1.75} />
                                {isBusy ? "Starting..." : "Start cooking"}
                              </button>
                            )}
                            {col.key === "preparing" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => markReady(order)}
                                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 text-[15px] font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-60"
                              >
                                <CheckCircle2 className="h-5 w-5" strokeWidth={1.75} />
                                {isBusy ? "Updating..." : "Mark ready"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {col.key === "ready" && clearedReadyCount > 0 && (
                  <button
                    type="button"
                    onClick={restoreAllDismissed}
                    className="mt-3 flex h-9 w-full items-center justify-center rounded-lg border border-dashed border-black/[0.15] text-[12px] font-medium text-ink-secondary transition-colors hover:bg-white hover:text-foreground"
                  >
                    Show {clearedReadyCount} cleared order{clearedReadyCount === 1 ? "" : "s"}
                  </button>
                )}
              </section>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
