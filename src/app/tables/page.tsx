"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightLeft, Plus, Printer, RefreshCw, Users, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { Modal } from "@/components/ui/DataTableStates";
import { DialogFrame } from "@/components/ui/DialogFrame";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, OrderItem, Reservation, RestaurantTable, StaffRole, TableStatus } from "@/types/database";

type FilterKey = "all" | "available" | "occupied" | "reserved" | "cleaning";
type RichOrder = Order & { order_items?: OrderItem[] };

const TIME_ZONE = "Asia/Karachi";
const AREA_ORDER = ["Main Hall", "Family Hall", "Outdoor Patio"];

function getDbErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  const code =
    typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code || "") : "";
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message || "")
      : "";
  if (code === "23505" || msg.toLowerCase().includes("duplicate key")) {
    return "A table with that name already exists. Choose a different table name or prefix.";
  }
  if (code === "42501" || msg.toLowerCase().includes("row-level security")) {
    return "Permission denied — please sign in with an active Admin account.";
  }
  return msg || fallback;
}

function toKarachiDateKey(input: Date | string): string {
  const d = typeof input === "string" ? new Date(input) : input;
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function formatTimeSeated(iso: string, nowMs: number | null): string {
  if (!nowMs) return "";
  const mins = Math.max(1, Math.floor((nowMs - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatReservationTime(timeStr: string): string {
  const parts = timeStr.split(":");
  const h = Number(parts[0] || 0);
  const m = String(parts[1] || "00").padStart(2, "0");
  const suffix = h >= 12 ? "PM" : "AM";
  const hr12 = h % 12 === 0 ? 12 : h % 12;
  return `${hr12}:${m} ${suffix}`;
}

function naturalCompareTable(a: RestaurantTable, b: RestaurantTable): number {
  return a.table_number.localeCompare(b.table_number, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function getOrderStateLabel(order: RichOrder): string {
  if (order.status === "completed" && Number(order.balance_due) > 0) return "Served · unpaid";
  if (order.status === "ready" || order.kitchen_status === "ready") return "Ready";
  if (order.status === "preparing" || order.kitchen_status === "preparing") return "Cooking";
  return "New";
}

function getActiveItems(order: RichOrder): OrderItem[] {
  return (order.order_items || []).filter((item) => item.kitchen_status !== "cancelled");
}

function getEffectiveOrderTotal(order: RichOrder): number {
  return order.status === "cancelled" ? 0 : Number(order.total_amount || 0);
}

export default function TablesPage() {
  const { isConfigured } = getSupabaseEnv();

  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [role, setRole] = useState<StaffRole | null>(null);
  const [orders, setOrders] = useState<RichOrder[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [filter, setFilter] = useState<FilterKey>("all");
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  // Add / Edit Table modal
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<"single" | "bulk">("single");
  const [editingTable, setEditingTable] = useState<RestaurantTable | null>(null);
  const [tableNumber, setTableNumber] = useState("");
  const [section, setSection] = useState("Main Hall");
  const [customSection, setCustomSection] = useState("");
  const [capacity, setCapacity] = useState(4);
  const [bulkPrefix, setBulkPrefix] = useState("T");
  const [bulkStart, setBulkStart] = useState(1);
  const [bulkCount, setBulkCount] = useState(4);
  const [showBulkNaming, setShowBulkNaming] = useState(false);

  // Move Table modal
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDestId, setMoveDestId] = useState("");

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const [tRes, oRes, rRes, pRes] = await Promise.all([
        supabase.from("restaurant_tables").select("*").eq("is_active", true),
        supabase
          .from("orders")
          .select("*, order_items(*, order_item_addons(*))")
          .eq("order_type", "dine_in")
          .neq("status", "cancelled")
          .order("created_at", { ascending: true }),
        supabase
          .from("reservations")
          .select("*")
          .eq("status", "confirmed")
          .order("starts_at", { ascending: true }),
        user
          ? supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (tRes.error) throw tRes.error;
      if (oRes.error) throw oRes.error;
      if (rRes.error) throw rRes.error;
      if (pRes.data?.role) setRole(pRes.data.role as StaffRole);

      setTables((tRes.data || []) as RestaurantTable[]);
      const activeDineIn = ((oRes.data || []) as RichOrder[]).filter(
        (o) => o.status !== "completed" || Number(o.balance_due) > 0
      );
      setOrders(activeDineIn);
      setReservations((rRes.data || []) as Reservation[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load tables.");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["restaurant_tables", "orders", "reservations"], loadData, {
    enabled: isConfigured,
  });

  const todayKey = nowMs ? toKarachiDateKey(new Date(nowMs)) : "";

  const getTableMeta = useCallback(
    (table: RestaurantTable) => {
      const tableOrders = orders.filter((o) => o.table_id === table.id);
      const hasUnpaidOrder = tableOrders.some((o) => Number(o.balance_due) > 0);
      const combinedTotal = tableOrders.reduce(
        (sum, o) => sum + getEffectiveOrderTotal(o),
        0
      );
      const combinedBalance = tableOrders.reduce(
        (sum, o) => sum + Math.max(0, Number(o.balance_due || 0)),
        0
      );

      const tableReservations = reservations.filter((r) => r.table_id === table.id);
      const imminentRes = tableReservations.find((r) => {
        if (!nowMs || !todayKey) return false;
        const startMs = new Date(r.starts_at).getTime();
        const endMs = new Date(r.ends_at).getTime();
        const resDayKey = toKarachiDateKey(r.starts_at);
        if (resDayKey !== todayKey) return false;
        const twoHoursMs = 2 * 60 * 60 * 1000;
        return startMs - nowMs <= twoHoursMs && nowMs <= endMs;
      });
      const laterRes = tableReservations.find((r) => r.id !== imminentRes?.id);

      let displayStatus: TableStatus = table.status;
      if (tableOrders.length > 0 || table.status === "occupied") {
        displayStatus = "occupied";
      } else if (table.status === "cleaning") {
        displayStatus = "cleaning";
      } else if (imminentRes) {
        displayStatus = "reserved";
      } else {
        displayStatus = "available";
      }

      return {
        tableOrders,
        hasUnpaidOrder,
        combinedTotal,
        combinedBalance,
        imminentRes,
        laterRes,
        displayStatus,
      };
    },
    [orders, reservations, nowMs, todayKey]
  );

  const counts = useMemo(() => {
    const c = { all: tables.length, available: 0, occupied: 0, reserved: 0, cleaning: 0 };
    for (const t of tables) {
      c[getTableMeta(t).displayStatus] += 1;
    }
    return c;
  }, [tables, getTableMeta]);

  const groupedAreas = useMemo(() => {
    const filtered = tables.filter((t) =>
      filter === "all" ? true : getTableMeta(t).displayStatus === filter
    );

    const map = new Map<string, RestaurantTable[]>();
    for (const t of tables) {
      const area = t.section || "Main Hall";
      if (!map.has(area)) map.set(area, []);
      map.get(area)!.push(t);
    }

    const allAreas = Array.from(map.keys()).sort((a, b) => {
      const ia = AREA_ORDER.indexOf(a);
      const ib = AREA_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

    return allAreas
      .map((area) => {
        const allInArea = (map.get(area) || []).sort(naturalCompareTable);
        const visibleInArea = filtered
          .filter((t) => (t.section || "Main Hall") === area)
          .sort(naturalCompareTable);
        const freeCount = allInArea.filter(
          (t) => getTableMeta(t).displayStatus === "available"
        ).length;
        return { area, total: allInArea.length, freeCount, tables: visibleInArea };
      })
      .filter((g) => g.tables.length > 0);
  }, [tables, filter, getTableMeta]);

  const selectedTable = tables.find((t) => t.id === selectedTableId) || null;
  const selectedMeta = selectedTable ? getTableMeta(selectedTable) : null;

  const freeDestinationTables = useMemo(
    () =>
      tables
        .filter(
          (t) =>
            t.id !== selectedTableId &&
            getTableMeta(t).displayStatus === "available" &&
            getTableMeta(t).tableOrders.length === 0
        )
        .sort(naturalCompareTable),
    [tables, selectedTableId, getTableMeta]
  );

  const handleSetStatus = async (table: RestaurantTable, status: TableStatus) => {
    const meta = getTableMeta(table);
    if (status === "cleaning" && meta.hasUnpaidOrder) {
      setError(`Cannot mark Table ${table.table_number} for cleaning while an order is unpaid.`);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("restaurant_tables")
        .update({ status })
        .eq("id", table.id);
      if (err) throw err;
      setNotice(
        status === "available"
          ? `Table ${table.table_number} marked as free.`
          : status === "cleaning"
          ? `Table ${table.table_number} marked for cleaning.`
          : `Table ${table.table_number} updated.`
      );
      await loadData();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "You do not have permission to update this table."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSeatGuests = async (table: RestaurantTable, reservation: Reservation) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: rErr } = await supabase
        .from("reservations")
        .update({ status: "seated" })
        .eq("id", reservation.id);
      if (rErr) throw rErr;

      const { error: tErr } = await supabase
        .from("restaurant_tables")
        .update({ status: "occupied" })
        .eq("id", table.id);
      if (tErr) {
        await supabase
          .from("reservations")
          .update({ status: "confirmed" })
          .eq("id", reservation.id);
        throw tErr;
      }

      setNotice(`Seated ${reservation.customer_name} at Table ${table.table_number}.`);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not seat guests.");
    } finally {
      setBusy(false);
    }
  };

  const availableHalls = useMemo(() => {
    const defaults = ["Main Hall", "Family Hall", "Outdoor Patio"];
    const set = new Set<string>(defaults);
    for (const t of tables) {
      if (t.section?.trim()) set.add(t.section.trim());
    }
    return Array.from(set);
  }, [tables]);

  const suggestBulkForHall = (hallName: string) => {
    const clean = hallName.trim();
    const inHall = tables.filter((t) => t.section.toLowerCase() === clean.toLowerCase());
    const prefix =
      clean.toLowerCase().includes("family")
        ? "F"
        : clean.toLowerCase().includes("outdoor") || clean.toLowerCase().includes("patio")
        ? "P"
        : clean.toLowerCase().includes("main")
        ? "T"
        : (clean[0] || "T").toUpperCase();
    let maxNum = 0;
    for (const t of inHall) {
      const m = t.table_number.match(/^([A-Za-z-]+)(\d+)$/);
      if (m && m[1].toUpperCase() === prefix.toUpperCase()) {
        maxNum = Math.max(maxNum, Number(m[2]));
      }
    }
    setBulkPrefix(prefix);
    setBulkStart(maxNum > 0 ? maxNum + 1 : inHall.length + 1);
  };

  const openAddTableModal = () => {
    const defaultHall = availableHalls[0] || "Main Hall";
    setEditingTable(null);
    setAddMode("single");
    setTableNumber("");
    setSection(defaultHall);
    setCustomSection("");
    setCapacity(4);
    setBulkCount(4);
    setShowBulkNaming(false);
    suggestBulkForHall(defaultHall);
    setAddOpen(true);
  };

  const openEditTableModal = (table: RestaurantTable) => {
    setEditingTable(table);
    setAddMode("single");
    setTableNumber(table.table_number);
    setSection(availableHalls.includes(table.section) ? table.section : "__custom__");
    setCustomSection(availableHalls.includes(table.section) ? "" : table.section);
    setCapacity(table.capacity);
    setAddOpen(true);
  };

  const handleSaveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSection =
      section === "__custom__" ? customSection.trim() : section.trim();
    if (!resolvedSection) {
      setError("Please enter a hall / area name.");
      return;
    }
    const safeCapacity = Math.max(1, Math.min(30, Number(capacity) || 4));

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();

      if (editingTable) {
        const cleanName = tableNumber.trim();
        if (!cleanName) throw new Error("Enter a table name.");
        const { error: err } = await supabase
          .from("restaurant_tables")
          .update({
            table_number: cleanName,
            section: resolvedSection,
            capacity: safeCapacity,
          })
          .eq("id", editingTable.id);
        if (err) throw err;
        setAddOpen(false);
        setEditingTable(null);
        setNotice(`Updated "${cleanName}" (${resolvedSection} · ${safeCapacity} seats).`);
        await loadData();
        return;
      }

      if (addMode === "bulk") {
        const count = Math.max(1, Math.min(30, Number(bulkCount) || 1));
        const start = Math.max(1, Number(bulkStart) || 1);
        const prefix = bulkPrefix.trim();
        const rows = Array.from({ length: count }, (_, idx) => ({
          table_number: `${prefix}${start + idx}`,
          section: resolvedSection,
          capacity: safeCapacity,
          status: "available",
          is_active: true,
        }));
        const { error: err } = await supabase.from("restaurant_tables").insert(rows);
        if (err) throw err;
        setAddOpen(false);
        setNotice(
          `Added ${count} table${count === 1 ? "" : "s"} (${rows[0].table_number}–${rows[rows.length - 1].table_number}) to ${resolvedSection}.`
        );
        await loadData();
        return;
      }

      const cleanName = tableNumber.trim();
      if (!cleanName) throw new Error("Enter a table name.");
      const { error: err } = await supabase.from("restaurant_tables").insert({
        table_number: cleanName,
        section: resolvedSection,
        capacity: safeCapacity,
        status: "available",
        is_active: true,
      });
      if (err) throw err;
      setAddOpen(false);
      setTableNumber("");
      setNotice(`Added "${cleanName}" to ${resolvedSection}.`);
      await loadData();
    } catch (e) {
      setError(getDbErrorMessage(e, "Could not save table. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveTable = async (table: RestaurantTable) => {
    const meta = getTableMeta(table);
    if (meta.tableOrders.length > 0) {
      setError(`Cannot remove Table ${table.table_number} while it has active orders.`);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("restaurant_tables")
        .update({ is_active: false })
        .eq("id", table.id);
      if (err) throw err;
      setAddOpen(false);
      setEditingTable(null);
      if (selectedTableId === table.id) setSelectedTableId(null);
      setNotice(`Removed Table ${table.table_number}.`);
      await loadData();
    } catch (e) {
      setError(getDbErrorMessage(e, "Could not remove table."));
    } finally {
      setBusy(false);
    }
  };

  const handleMoveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTable || !selectedMeta || !moveDestId) return;
    if (selectedMeta.tableOrders.length === 0) return;

    setBusy(true);
    setError(null);
    setNotice(null);

    const supabase = createClient();

    try {
      const { data, error: rpcErr } = await supabase.rpc("move_table_orders_atomic", {
        p_from_table_id: selectedTable.id,
        p_to_table_id: moveDestId,
      });
      if (rpcErr) throw rpcErr;

      setMoveOpen(false);
      setMoveDestId("");
      setSelectedTableId(moveDestId);
      setNotice(
        `Moved ${data?.moved_orders ?? selectedMeta.tableOrders.length} order${
          (data?.moved_orders ?? 1) === 1 ? "" : "s"
        } from Table ${data?.from_table || selectedTable.table_number} to Table ${
          data?.to_table || ""
        }.`
      );
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not move table.");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const openTable = (tableId: string) => {
    setSelectedTableId(tableId);
    setMobileSheetOpen(window.matchMedia("(max-width: 63.999rem)").matches);
  };

  const renderDetailPanel = (inSheet = false) => {
    if (!selectedTable || !selectedMeta) {
      return (
        <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-black/[0.14] bg-white/70 p-6 text-center">
          <p className="text-[15px] font-semibold text-foreground">Select a table</p>
          <p className="mt-1 text-[13px] text-ink-muted">
            Tap any table card to view its order, reservation, or actions.
          </p>
        </div>
      );
    }

    const {
      displayStatus,
      tableOrders,
      hasUnpaidOrder,
      combinedTotal,
      combinedBalance,
      imminentRes,
      laterRes,
    } = selectedMeta;
    const primaryOrder = tableOrders[0] || null;

    return (
      <div className="flex flex-col rounded-2xl border border-black/[0.08] bg-white p-5 text-foreground">
        <div className="flex items-start justify-between gap-3 border-b border-black/[0.08] pb-4">
          <div>
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-[28px] font-semibold leading-none text-foreground">
                {selectedTable.table_number}
              </h2>
              <span className="text-[13px] text-ink-muted">
                {selectedTable.section} · {selectedTable.capacity} seats
              </span>
            </div>
            <div className="mt-2 inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary">
              <span
                className={`h-2 w-2 rounded-full ${
                  displayStatus === "available"
                    ? "bg-emerald-600"
                    : displayStatus === "occupied"
                    ? "bg-brand"
                    : displayStatus === "reserved"
                    ? "bg-amber-500"
                    : "bg-sky-600"
                }`}
              />
              <span className="capitalize">
                {displayStatus === "available" ? "Free" : displayStatus}
              </span>
            </div>
          </div>
          {inSheet && (
            <button
              type="button"
              onClick={() => setMobileSheetOpen(false)}
              aria-label="Close table details"
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-subtle"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="mt-4 space-y-4">
          {displayStatus === "occupied" && tableOrders.length > 0 && (
            <>
              <div className="space-y-3">
                {tableOrders.map((order) => {
                  const activeItems = getActiveItems(order);
                  return (
                    <div
                      key={order.id}
                      className="rounded-xl border border-black/[0.07] bg-background p-3.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <Link
                          href={`/orders/${order.id}`}
                          className="font-semibold text-brand hover:underline"
                        >
                          #{order.order_number}
                        </Link>
                        <span className="text-[12px] text-ink-secondary">
                          {getOrderStateLabel(order)}
                          {nowMs ? ` · ${formatTimeSeated(order.created_at, nowMs)}` : ""}
                        </span>
                      </div>

                      {activeItems.length > 0 && (
                        <ul className="mt-2.5 space-y-1.5 border-t border-black/[0.07] pt-2.5 text-[13px]">
                          {activeItems.map((item) => (
                            <li key={item.id} className="flex justify-between gap-2">
                              <span className="text-foreground">
                                <span className="font-semibold tabular-nums">
                                  {item.quantity}×
                                </span>{" "}
                                {item.item_name_snapshot}
                                {item.variant_name_snapshot
                                  ? ` · ${item.variant_name_snapshot}`
                                  : ""}
                              </span>
                              <span className="shrink-0 tabular-nums text-ink-secondary">
                                {formatPKR(item.line_subtotal)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="mt-2 flex justify-between border-t border-black/[0.07] pt-2 text-[12px] text-ink-secondary">
                        <span>Balance due</span>
                        <span className="font-semibold tabular-nums text-foreground">
                          {formatPKR(order.balance_due)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-baseline justify-between border-t border-black/[0.08] pt-3">
                <span className="text-[13px] text-ink-secondary">
                  {tableOrders.length > 1 ? "Combined total" : "Total bill"}
                </span>
                <div className="text-right">
                  <div className="text-[22px] font-semibold tabular-nums text-foreground">
                    {formatPKR(combinedTotal)}
                  </div>
                  {combinedBalance > 0 && (
                    <div className="text-[12px] font-medium tabular-nums text-amber-800">
                      {formatPKR(combinedBalance)} unpaid
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {displayStatus === "occupied" && tableOrders.length === 0 && (
            <div className="rounded-xl border border-black/[0.07] bg-background p-4 text-[13px] text-ink-secondary">
              No active order linked to this table.
            </div>
          )}

          {displayStatus === "reserved" && imminentRes && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-[13px]">
              <div className="font-semibold text-amber-950">
                {imminentRes.customer_name}
              </div>
              <div className="mt-1 text-amber-900">
                {formatReservationTime(imminentRes.start_time)} · {imminentRes.guests_count} guests
              </div>
              <div className="mt-0.5 text-[12px] text-amber-800">
                {imminentRes.customer_phone}
              </div>
              {imminentRes.notes && (
                <div className="mt-2 text-[12px] text-amber-900">{imminentRes.notes}</div>
              )}
            </div>
          )}

          {laterRes && displayStatus !== "reserved" && (
            <div className="rounded-xl border border-black/[0.07] bg-background px-3.5 py-2.5 text-[12px] text-ink-secondary">
              Upcoming booking: {laterRes.reservation_date} at{" "}
              {formatReservationTime(laterRes.start_time)} ({laterRes.customer_name})
            </div>
          )}

          {displayStatus === "cleaning" && (
            <p className="text-[13px] text-ink-secondary">
              Mark this table free once it is wiped down and ready for guests.
            </p>
          )}
        </div>

        <div className="mt-5 space-y-2">
          {displayStatus === "available" && (
            <Link
              href={`/orders/new?type=dine_in&tableId=${selectedTable.id}`}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-brand px-4 text-[14px] font-semibold text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              Take order
            </Link>
          )}

          {displayStatus === "occupied" && tableOrders.length > 0 && primaryOrder && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href={`/orders/${primaryOrder.id}`}
                  className="flex min-h-[44px] items-center justify-center rounded-xl bg-brand px-3 text-[13px] font-semibold text-white hover:bg-brand-hover"
                >
                  Take payment
                </Link>
                <Link
                  href={`/orders/${primaryOrder.id}`}
                  className="flex min-h-[44px] items-center justify-center rounded-xl border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-background"
                >
                  Add items
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href={`/orders/${primaryOrder.id}/receipt`}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-background"
                >
                  <Printer className="h-4 w-4 text-ink-secondary" strokeWidth={1.6} />
                  Print bill
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setMoveDestId(freeDestinationTables[0]?.id || "");
                    setMoveOpen(true);
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-background"
                >
                  <ArrowRightLeft className="h-4 w-4 text-ink-secondary" strokeWidth={1.6} />
                  Move table
                </button>
              </div>

              <button
                type="button"
                disabled={busy || hasUnpaidOrder}
                onClick={() => handleSetStatus(selectedTable, "cleaning")}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-black/[0.1] bg-white px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-background disabled:cursor-not-allowed disabled:opacity-45"
              >
                Mark for cleaning
              </button>
              {hasUnpaidOrder && (
                <p className="text-center text-[12px] text-amber-800">
                  Unpaid order — settle payment before cleaning.
                </p>
              )}
            </>
          )}

          {displayStatus === "occupied" && tableOrders.length === 0 && (
            <>
              <Link
                href={`/orders/new?type=dine_in&tableId=${selectedTable.id}`}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-brand px-4 text-[14px] font-semibold text-white hover:bg-brand-hover"
              >
                Take order
              </Link>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSetStatus(selectedTable, "available")}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-black/[0.1] bg-white px-4 text-[13px] font-medium text-foreground hover:bg-background disabled:opacity-50"
              >
                Mark as free
              </button>
            </>
          )}

          {displayStatus === "reserved" && imminentRes && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSeatGuests(selectedTable, imminentRes)}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-brand px-4 text-[14px] font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              Seat guests
            </button>
          )}

          {displayStatus === "cleaning" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSetStatus(selectedTable, "available")}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-emerald-700 px-4 text-[14px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              Mark as free
            </button>
          )}

          {role === "admin" && (
            <button
              type="button"
              onClick={() => openEditTableModal(selectedTable)}
              className="flex min-h-[40px] w-full items-center justify-center rounded-xl border border-black/[0.1] bg-white px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-subtle"
            >
              Edit / rename table
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <AppShell
      title="Tables"
      subtitle={`${counts.available} of ${counts.all} free`}
      hideNewOrderButton
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3.5 text-[13px] font-medium text-foreground hover:bg-subtle"
          >
            <RefreshCw className="h-4 w-4 text-ink-secondary" strokeWidth={1.6} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {role === "admin" && (
            <button
              type="button"
              onClick={openAddTableModal}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-black/[0.1] bg-white px-3.5 text-[13px] font-medium text-foreground hover:bg-subtle"
            >
              <Plus className="h-4 w-4 text-ink-secondary" strokeWidth={1.7} />
              Add Table
            </button>
          )}
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}

      {error && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={loadData}
            className="min-h-[36px] rounded-lg border border-rose-300 bg-white px-3 text-[12px] font-medium text-rose-800 hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Filter chips with live counts */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {([
          { key: "all", label: "All", count: counts.all },
          { key: "available", label: "Free", count: counts.available },
          { key: "occupied", label: "Occupied", count: counts.occupied },
          { key: "reserved", label: "Reserved", count: counts.reserved },
          { key: "cleaning", label: "Cleaning", count: counts.cleaning },
        ] as const).map((chip) => {
          const active = filter === chip.key;
          return (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilter(chip.key)}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 ${
                active
                  ? "border-foreground bg-foreground text-white"
                  : "border-black/[0.08] bg-white text-ink-secondary hover:bg-subtle hover:text-foreground"
              }`}
            >
              <span>{chip.label}</span>
              <span
                className={`tabular-nums ${
                  active ? "text-white/75" : "text-ink-muted"
                }`}
              >
                {chip.count}
              </span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-[128px] animate-pulse rounded-2xl border border-black/[0.08] bg-white"
            />
          ))}
        </div>
      ) : groupedAreas.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/[0.15] bg-white p-10 text-center">
          <p className="text-[16px] font-semibold text-foreground">
            No tables match this filter
          </p>
          <p className="mt-1 text-[13px] text-ink-muted">
            Try switching back to All to see the full floor plan.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-7">
            {groupedAreas.map((group) => (
              <section key={group.area}>
                <div className="mb-3 flex items-baseline justify-between border-b border-black/[0.08] pb-2">
                  <h2 className="text-[18px] font-semibold text-foreground">
                    {group.area}
                  </h2>
                  <span className="text-[13px] text-ink-muted">
                    {group.freeCount} of {group.total} free
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                  {group.tables.map((table) => {
                    const meta = getTableMeta(table);
                    const isSelected = selectedTableId === table.id;
                    const primaryOrder = meta.tableOrders[0] || null;

                    const cardClass =
                      meta.displayStatus === "occupied"
                        ? "border-rose-200 bg-rose-50/60"
                        : meta.displayStatus === "reserved"
                        ? "border-amber-400 bg-amber-50/50"
                        : meta.displayStatus === "cleaning"
                        ? "border-sky-200 bg-sky-50/60"
                        : "border-black/[0.08] bg-white";

                    return (
                      <button
                        key={table.id}
                        type="button"
                        onClick={() => openTable(table.id)}
                        className={`flex min-h-[124px] w-full flex-col justify-between rounded-2xl border p-4 text-left transition-colors hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${cardClass} ${
                          isSelected ? "ring-2 ring-brand" : ""
                        }`}
                      >
                        <div className="flex w-full items-start justify-between gap-2">
                          <span className="text-[22px] font-semibold leading-none text-foreground">
                            {table.table_number}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[12px] text-ink-muted">
                            <Users className="h-3.5 w-3.5" strokeWidth={1.6} />
                            {table.capacity}
                          </span>
                        </div>

                        <div className="mt-3 space-y-1">
                          <div
                            className={`text-[12px] font-semibold ${
                              meta.displayStatus === "available"
                                ? "text-emerald-700"
                                : meta.displayStatus === "occupied"
                                ? "text-rose-700"
                                : meta.displayStatus === "reserved"
                                ? "text-amber-800"
                                : "text-sky-700"
                            }`}
                          >
                            {meta.displayStatus === "available"
                              ? "Free"
                              : meta.displayStatus === "occupied"
                              ? primaryOrder
                                ? `Occupied · ${getOrderStateLabel(primaryOrder)}`
                                : "Occupied · No active order"
                              : meta.displayStatus === "reserved"
                              ? `Reserved · ${
                                  meta.imminentRes
                                    ? formatReservationTime(meta.imminentRes.start_time)
                                    : ""
                                }`
                              : "Cleaning"}
                          </div>

                          {meta.displayStatus === "occupied" && primaryOrder && (
                            <div className="flex items-baseline justify-between gap-1 text-[12px] tabular-nums">
                              <span className="font-semibold text-foreground">
                                {formatPKR(meta.combinedTotal)}
                              </span>
                              {nowMs && (
                                <span className="text-ink-secondary">
                                  {formatTimeSeated(primaryOrder.created_at, nowMs)}
                                </span>
                              )}
                            </div>
                          )}

                          {meta.laterRes && meta.displayStatus !== "reserved" && (
                            <div className="truncate text-[11px] text-ink-muted">
                              Booked {meta.laterRes.reservation_date}{" "}
                              {formatReservationTime(meta.laterRes.start_time)}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          <aside className="hidden lg:block">
            <div className="sticky top-[84px]">{renderDetailPanel()}</div>
          </aside>
        </div>
      )}

      {/* Tablet / Phone bottom sheet */}
      <DialogFrame
        open={mobileSheetOpen && Boolean(selectedTable)}
        label="Table details"
        onClose={() => setMobileSheetOpen(false)}
        className="items-end justify-center pt-[max(1rem,var(--bb-safe-top))] pr-[var(--bb-safe-right)] pl-[var(--bb-safe-left)]"
      >
        <div className="max-h-full w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-3xl bg-white pb-[var(--bb-safe-bottom)] shadow-2xl">
          {renderDetailPanel(true)}
        </div>
      </DialogFrame>

      {/* Add / Edit Table Modal */}
      <Modal
        open={addOpen}
        onClose={() => {
          setAddOpen(false);
          setEditingTable(null);
        }}
        title={editingTable ? `Edit Table ${editingTable.table_number}` : "Add tables"}
        subtitle={
          editingTable
            ? "Update custom name, hall, or seat capacity."
            : "Add a single custom table or generate multiple tables in any hall."
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveTable} className="space-y-3.5 text-[13px]">
          {!editingTable && (
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-background p-1">
              <button
                type="button"
                onClick={() => setAddMode("single")}
                className={`h-9 rounded-lg text-[12px] font-medium transition-colors ${
                  addMode === "single"
                    ? "bg-white text-foreground shadow-xs"
                    : "text-ink-muted hover:text-foreground"
                }`}
              >
                Single table
              </button>
              <button
                type="button"
                onClick={() => setAddMode("bulk")}
                className={`h-9 rounded-lg text-[12px] font-medium transition-colors ${
                  addMode === "bulk"
                    ? "bg-white text-foreground shadow-xs"
                    : "text-ink-muted hover:text-foreground"
                }`}
              >
                Add multiple
              </button>
            </div>
          )}

          {/* 1. Hall chips (tap to pick or create a new hall) */}
          <div>
            <div className="mb-1.5 font-medium text-ink-secondary">Hall</div>
            <div className="flex flex-wrap gap-1.5">
              {availableHalls.map((h) => {
                const active = section === h;
                return (
                  <button
                    key={h}
                    type="button"
                    onClick={() => {
                      setSection(h);
                      if (!editingTable) suggestBulkForHall(h);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                      active
                        ? "border-brand bg-brand-soft text-brand-hover"
                        : "border-black/[0.1] bg-white text-ink-secondary hover:bg-subtle"
                    }`}
                  >
                    {h}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setSection("__custom__")}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  section === "__custom__"
                    ? "border-brand bg-brand-soft text-brand-hover"
                    : "border-dashed border-black/[0.18] bg-white text-ink-secondary hover:bg-subtle"
                }`}
              >
                + New hall
              </button>
            </div>
            {section === "__custom__" && (
              <input
                id="custom-hall"
                required
                autoFocus
                value={customSection}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomSection(val);
                  if (!editingTable && val.trim()) {
                    suggestBulkForHall(val);
                  }
                }}
                placeholder="Hall name (e.g. Rooftop, VIP)"
                className="mt-2 h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 text-foreground outline-none focus:border-brand"
              />
            )}
          </div>

          {/* 2. Simple inputs for Single vs Add multiple */}
          {addMode === "single" || editingTable ? (
            <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2.5">
              <div>
                <label htmlFor="table-number" className="mb-1 block font-medium text-ink-secondary">
                  Table name
                </label>
                <input
                  id="table-number"
                  required
                  value={tableNumber}
                  onChange={(e) => setTableNumber(e.target.value)}
                  placeholder="e.g. T7, Window 1"
                  className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 text-foreground outline-none focus:border-brand"
                />
              </div>
              <div>
                <label htmlFor="table-seats" className="mb-1 block font-medium text-ink-secondary">
                  Seats
                </label>
                <input
                  id="table-seats"
                  type="number"
                  min="1"
                  max="30"
                  value={capacity}
                  onChange={(e) => setCapacity(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 tabular-nums text-foreground outline-none focus:border-brand"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="bulk-count" className="mb-1 block font-medium text-ink-secondary">
                    How many tables?
                  </label>
                  <input
                    id="bulk-count"
                    type="number"
                    min="1"
                    max="30"
                    value={bulkCount}
                    onChange={(e) => setBulkCount(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 tabular-nums text-foreground outline-none focus:border-brand"
                  />
                </div>
                <div>
                  <label htmlFor="table-seats" className="mb-1 block font-medium text-ink-secondary">
                    Seats each
                  </label>
                  <input
                    id="table-seats"
                    type="number"
                    min="1"
                    max="30"
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-black/[0.1] bg-white px-3 tabular-nums text-foreground outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg bg-background px-3 py-2 text-[12px] text-ink-muted">
                <span className="truncate">
                  Names:{" "}
                  <strong className="text-foreground">
                    {Array.from(
                      { length: Math.min(Math.max(1, Number(bulkCount) || 1), 5) },
                      (_, idx) => `${bulkPrefix.trim()}${(Number(bulkStart) || 1) + idx}`
                    ).join(", ")}
                    {(Number(bulkCount) || 1) > 5 ? ", …" : ""}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setShowBulkNaming((p) => !p)}
                  className="shrink-0 font-medium text-brand hover:underline"
                >
                  {showBulkNaming ? "Done" : "Edit names"}
                </button>
              </div>

              {showBulkNaming && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="bulk-prefix" className="mb-1 block text-[12px] font-medium text-ink-secondary">
                      Prefix
                    </label>
                    <input
                      id="bulk-prefix"
                      value={bulkPrefix}
                      onChange={(e) => setBulkPrefix(e.target.value)}
                      placeholder="T"
                      className="h-9 w-full rounded-xl border border-black/[0.1] bg-white px-3 text-foreground outline-none focus:border-brand"
                    />
                  </div>
                  <div>
                    <label htmlFor="bulk-start" className="mb-1 block text-[12px] font-medium text-ink-secondary">
                      Start from #
                    </label>
                    <input
                      id="bulk-start"
                      type="number"
                      min="1"
                      max="999"
                      value={bulkStart}
                      onChange={(e) => setBulkStart(Number(e.target.value))}
                      className="h-9 w-full rounded-xl border border-black/[0.1] bg-white px-3 tabular-nums text-foreground outline-none focus:border-brand"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            {editingTable ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleRemoveTable(editingTable)}
                className="min-h-[44px] rounded-xl px-3 font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
              >
                Remove
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAddOpen(false);
                  setEditingTable(null);
                }}
                className="min-h-[44px] rounded-xl border border-black/[0.1] px-4 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] rounded-xl bg-brand px-5 font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
              >
                {busy
                  ? "Saving..."
                  : editingTable
                  ? "Save table"
                  : addMode === "bulk"
                  ? `Add ${Math.max(1, Math.min(30, Number(bulkCount) || 1))} tables`
                  : "Create table"}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Move Table Modal */}
      {moveOpen && selectedTable && (
        <Modal
          open={moveOpen}
          onClose={() => setMoveOpen(false)}
          title={`Move Table ${selectedTable.table_number}`}
          subtitle={`Choose a free table to move ${selectedMeta?.tableOrders.length || 0} active order(s).`}
          maxWidth="max-w-md"
        >
          {freeDestinationTables.length === 0 ? (
            <div className="space-y-4">
              <p className="rounded-xl border border-black/[0.08] bg-background p-4 text-[13px] text-ink-secondary">
                No free tables available right now.
              </p>
              <button
                type="button"
                onClick={() => setMoveOpen(false)}
                className="min-h-[44px] w-full rounded-xl border border-black/[0.1] font-medium"
              >
                Close
              </button>
            </div>
          ) : (
            <form onSubmit={handleMoveTable} className="space-y-3 text-[13px]">
              <select
                aria-label="Destination table"
                required
                value={moveDestId}
                onChange={(e) => setMoveDestId(e.target.value)}
                className="h-11 w-full rounded-xl border border-black/[0.1] bg-white px-3 text-foreground outline-none focus:border-brand"
              >
                {freeDestinationTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.table_number} · {t.section} ({t.capacity} seats)
                  </option>
                ))}
              </select>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMoveOpen(false)}
                  className="min-h-[44px] rounded-xl border border-black/[0.1] px-4 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !moveDestId}
                  className="min-h-[44px] rounded-xl bg-brand px-5 font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                >
                  {busy ? "Moving..." : "Move order"}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </AppShell>
  );
}
