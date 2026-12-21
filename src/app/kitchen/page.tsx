"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ChefHat, CheckCircle2, Clock, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, OrderItem } from "@/types/database";

type KitchenOrder = Order & { order_items?: OrderItem[] };

export default function KitchenPage() {
  const { isConfigured } = getSupabaseEnv();
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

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
      const { data, error: err } = await supabase
        .from("orders")
        .select("*, restaurant_tables(table_number, section), order_items(*, order_item_addons(*))")
        .not("status", "in", "(completed,cancelled)")
        .order("created_at", { ascending: true });
      if (err) throw err;
      setOrders((data || []) as KitchenOrder[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load kitchen board");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  const rtState = useRealtimeRefresh(
    ["orders", "order_items", "kitchen_preparation_events"],
    loadBoard,
    { enabled: isConfigured, fallbackIntervalMs: 15000 }
  );

  const startPreparing = async (order: KitchenOrder) => {
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { data, error: err } = await supabase.rpc("record_kitchen_preparation", {
        p_order_id: order.id,
        p_order_item_ids: null,
        p_notes: "Started on Kitchen Display",
      });
      if (err) throw err;
      setNotice(
        `Order #${order.order_number} started. ${data?.stock_movements_created ?? 0} inventory deduction(s) recorded exactly once.`
      );
      await loadBoard();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start preparation");
    }
  };

  const markReady = async (order: KitchenOrder) => {
    try {
      setError(null);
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
      setNotice(`Order #${order.order_number} marked READY! Staff notified.`);
      await loadBoard();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to mark ready");
    }
  };

  const columns = [
    { key: "new", title: "New Orders", items: orders.filter((o) => ["pending", "new"].includes(o.kitchen_status)) },
    { key: "preparing", title: "Preparing", items: orders.filter((o) => o.kitchen_status === "preparing") },
    { key: "ready", title: "Ready for Pickup / Dispatch", items: orders.filter((o) => o.kitchen_status === "ready") },
  ];

  const elapsedMinutes = (iso: string) =>
    nowMs ? Math.max(1, Math.floor((nowMs - new Date(iso).getTime()) / 60000)) : 0;

  return (
    <AppShell
      title="Kitchen Display Board"
      subtitle="Real-time preparation tickets with single-shot atomic stock deduction"
      actions={
        <div className="flex items-center gap-2">
          <span className="rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] font-semibold">
            {rtState === "live" ? "Realtime live" : "Polling fallback"}
          </span>
          <button
            type="button"
            onClick={loadBoard}
            className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-1.5 text-xs font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={loadBoard} /></div>}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {columns.map((col) => (
            <div key={col.key} className="rounded-2xl border border-black/[0.08] bg-[#F1F0EC]/60 p-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h2 className="text-sm font-semibold text-[#181817]">{col.title}</h2>
                <span className="rounded-full bg-[#181817] px-2 py-0.5 text-[11px] font-semibold text-[#F1F0EC]">
                  {col.items.length}
                </span>
              </div>

              <div className="space-y-3">
                {col.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#D4D2CC] p-6 text-center text-xs text-[#84817B]">
                    No orders in this column
                  </div>
                ) : (
                  col.items.map((order) => (
                    <div
                      key={order.id}
                      className="rounded-2xl border border-black/[0.08] bg-white p-4 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-base font-semibold text-[#C9331A]">
                            #{order.order_number}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <StatusBadge status={order.order_type} />
                            {order.restaurant_tables?.table_number && (
                              <span className="text-xs font-semibold text-[#181817]">
                                {order.restaurant_tables.table_number}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-lg bg-[#F7F7F5] px-2 py-1 text-[11px] font-semibold text-[#84817B]">
                          <Clock className="h-3 w-3" /> {elapsedMinutes(order.created_at)}m
                        </span>
                      </div>

                      <div className="mt-3 space-y-1.5 border-t border-[#F1F0EC] pt-2.5 text-xs">
                        {(order.order_items || []).map((item) => (
                          <div key={item.id}>
                            <div className="flex justify-between font-semibold text-[#181817]">
                              <span>
                                {item.quantity}x {item.item_name_snapshot}
                                {item.variant_name_snapshot ? ` (${item.variant_name_snapshot})` : ""}
                              </span>
                              {item.inventory_deducted && (
                                <span className="text-[10px] font-semibold text-emerald-700">✓ Stock</span>
                              )}
                            </div>
                            {(item.order_item_addons || []).map((a) => (
                              <div key={a.id} className="pl-3 text-[11px] text-[#84817B]">
                                + {a.quantity}x {a.addon_name_snapshot}
                              </div>
                            ))}
                          </div>
                        ))}
                        {order.special_instructions && (
                          <div className="mt-2 rounded-lg bg-amber-50 p-2 text-[11px] font-medium text-[#595753]">
                            Note: {order.special_instructions}
                          </div>
                        )}
                      </div>

                      <div className="mt-3 flex gap-2">
                        {col.key === "new" && (
                          <button
                            type="button"
                            onClick={() => startPreparing(order)}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#C9331A] py-2 text-xs font-semibold text-white hover:bg-[#AE2912]"
                          >
                            <ChefHat className="h-3.5 w-3.5" /> Start &amp; Deduct Stock
                          </button>
                        )}
                        {col.key === "preparing" && (
                          <button
                            type="button"
                            onClick={() => markReady(order)}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Mark Ready
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </AppShell>
  );
}
