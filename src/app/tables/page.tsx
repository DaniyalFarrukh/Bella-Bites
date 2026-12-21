"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, RefreshCw, Sparkles, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, RestaurantTable, TableStatus } from "@/types/database";

const TABLE_CARD_STYLE: Record<TableStatus, string> = {
  available: "border-emerald-200 bg-emerald-50/50",
  reserved: "border-amber-200 bg-amber-50/60",
  occupied: "border-[#C9331A]/30 bg-[#C9331A]/5",
  cleaning: "border-sky-200 bg-sky-50/60",
};

export default function TablesPage() {
  const { isConfigured } = getSupabaseEnv();
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [tableNumber, setTableNumber] = useState("");
  const [section, setSection] = useState("Main Hall");
  const [capacity, setCapacity] = useState(4);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [tRes, oRes] = await Promise.all([
        supabase.from("restaurant_tables").select("*").eq("is_active", true).order("table_number"),
        supabase
          .from("orders")
          .select("*")
          .eq("order_type", "dine_in")
          .not("status", "in", "(completed,cancelled)"),
      ]);
      if (tRes.error) throw tRes.error;
      setTables((tRes.data || []) as RestaurantTable[]);
      setActiveOrders((oRes.data || []) as Order[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load tables");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["restaurant_tables", "orders"], loadData, { enabled: isConfigured });

  const setStatus = async (id: string, status: TableStatus) => {
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("restaurant_tables")
        .update({ status })
        .eq("id", id);
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update table");
    }
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from("restaurant_tables").insert({
        table_number: tableNumber.trim().toUpperCase(),
        section,
        capacity,
        status: "available",
      });
      if (err) throw err;
      setAddOpen(false);
      setTableNumber("");
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add table");
    }
  };

  return (
    <AppShell
      title="Tables"
      subtitle={`Available tables ${tables.filter((t) => t.status === "available").length} / ${tables.length}`}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" /> Add Table
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={loadData} /></div>}

      {/* Legend */}
      <div className="mb-4 flex flex-wrap gap-3 text-xs">
        {(["available", "reserved", "occupied", "cleaning"] as const).map((st) => (
          <div key={st} className="flex items-center gap-2 rounded-xl border border-black/[0.08] bg-white px-3 py-1.5">
            <StatusBadge status={st} />
            <span className="font-semibold text-[#181817]">
              {tables.filter((t) => t.status === st).length}
            </span>
          </div>
        ))}
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tables.map((table) => {
            const activeOrder = activeOrders.find((o) => o.table_id === table.id);
            return (
              <div
                key={table.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${TABLE_CARD_STYLE[table.status]}`}
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-lg font-semibold text-[#181817]">{table.table_number}</div>
                      <div className="text-xs text-[#84817B]">{table.section}</div>
                    </div>
                    <StatusBadge status={table.status} />
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-xs text-[#595753]">
                    <Users className="h-3.5 w-3.5" /> {table.capacity} seats
                  </div>
                  {activeOrder && (
                    <div className="mt-2 rounded-xl bg-white/80 p-2 text-xs">
                      <Link
                        href={`/orders/${activeOrder.id}`}
                        className="font-semibold text-[#C9331A] hover:underline"
                      >
                        Order #{activeOrder.order_number}
                      </Link>
                      <div className="text-[11px] text-[#84817B]">
                        Status: {activeOrder.status}
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  {table.status === "available" || table.status === "reserved" ? (
                    <Link
                      href={`/orders/new?type=dine_in&tableId=${table.id}`}
                      className="rounded-lg bg-[#C9331A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#AE2912]"
                    >
                      Take order
                    </Link>
                  ) : null}
                  {table.status === "occupied" && (
                    <button
                      type="button"
                      onClick={() => setStatus(table.id, "cleaning")}
                      className="rounded-lg border border-sky-300 bg-white px-3 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-50"
                    >
                      Mark for cleaning
                    </button>
                  )}
                  {table.status === "cleaning" && (
                    <button
                      type="button"
                      onClick={() => setStatus(table.id, "available")}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Mark as free
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={addOpen} title="Add Restaurant Table" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAddTable} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Table Number *</label>
            <input
              required
              value={tableNumber}
              onChange={(e) => setTableNumber(e.target.value)}
              placeholder="e.g. T7 or VIP2"
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Section</label>
            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            >
              <option>Main Hall</option>
              <option>Family Hall</option>
              <option>Outdoor Patio</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Seating Capacity</label>
            <input
              type="number"
              min="1"
              max="30"
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white">Create Table</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
