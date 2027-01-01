"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarClock, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, Modal, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import { getKarachiDateKey, hasOverlappingReservation } from "@/lib/domain/workflows";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Reservation, ReservationStatus, RestaurantTable } from "@/types/database";

export default function ReservationsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"active" | "all" | "past">("active");

  const [createOpen, setCreateOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [reservationDate, setReservationDate] = useState("");
  const [startTime, setStartTime] = useState("19:30");

  useEffect(() => {
    setReservationDate(getKarachiDateKey());
  }, []);
  const [durationMinutes, setDurationMinutes] = useState(90);
  const [guestsCount, setGuestsCount] = useState(4);
  const [tableId, setTableId] = useState("");
  const [notes, setNotes] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const supabase = createClient();
      const [rRes, tRes] = await Promise.all([
        supabase
          .from("reservations")
          .select("*, restaurant_tables(table_number, section, capacity)")
          .order("starts_at", { ascending: true }),
        supabase.from("restaurant_tables").select("*").eq("is_active", true).order("table_number"),
      ]);
      if (rRes.error) throw rRes.error;
      if (tRes.error) throw tRes.error;
      setReservations((rRes.data || []) as Reservation[]);
      const sortedTables = ((tRes.data || []) as RestaurantTable[]).sort((a, b) =>
        a.table_number.localeCompare(b.table_number, undefined, { numeric: true, sensitivity: "base" })
      );
      setTables(sortedTables);
    } catch (e) {
      setError(getErrorMessage(e, "Failed to load reservations"));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["reservations", "restaurant_tables"], loadData, {
    enabled: isConfigured,
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const startsAt = new Date(`${reservationDate}T${startTime}:00+05:00`);
    const endsAt = new Date(startsAt.getTime() + durationMinutes * 60000);

    // Client-side overlap guard (DB trigger also enforces strictly!)
    const conflict = hasOverlappingReservation(
      { tableId, startsAt, endsAt },
      reservations.map((r) => ({
        id: r.id,
        tableId: r.table_id,
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        status: r.status,
      }))
    );
    if (conflict) {
      setError("Overlapping reservation detected! That table already has a confirmed booking during this time window.");
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
      const code = `RES-${Date.now().toString().slice(-6)}-${rand}`;
      const { error: err } = await supabase.from("reservations").insert({
        reservation_code: code,
        table_id: tableId,
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        reservation_date: reservationDate,
        start_time: startTime,
        duration_minutes: durationMinutes,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        guests_count: guestsCount,
        status: "confirmed",
        notes: notes.trim() || null,
        created_by: user?.id || null,
      });
      if (err) throw err;

      // Only mark table reserved if booking is within 2 hours today AND table is currently free
      const nowMs = Date.now();
      const withinTwoHours =
        reservationDate === getKarachiDateKey() &&
        startsAt.getTime() - nowMs <= 2 * 60 * 60 * 1000 &&
        nowMs <= endsAt.getTime();
      if (withinTwoHours) {
        await supabase
          .from("restaurant_tables")
          .update({ status: "reserved" })
          .eq("id", tableId)
          .eq("status", "available");
      }

      setCreateOpen(false);
      setCustomerName("");
      setCustomerPhone("");
      setNotes("");
      setNotice(`Reservation ${code} confirmed.`);
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to save reservation"));
    } finally {
      setBusy(false);
    }
  };

  const updateStatus = async (res: Reservation, status: ReservationStatus) => {
    setBusy(true);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from("reservations").update({ status }).eq("id", res.id);
      if (err) throw err;
      if (status === "seated") {
        const { error: tblErr } = await supabase
          .from("restaurant_tables")
          .update({ status: "occupied" })
          .eq("id", res.table_id);
        if (tblErr) throw tblErr;
      } else if (status === "completed") {
        // Release table only if it has no active/unpaid dine-in orders
        const { data: openOrders, error: openErr } = await supabase
          .from("orders")
          .select("id")
          .eq("table_id", res.table_id)
          .neq("status", "cancelled")
          .or("status.neq.completed,balance_due.gt.0")
          .limit(1);
        if (openErr) throw openErr;
        if (!openOrders || openOrders.length === 0) {
          const { error: tblErr } = await supabase
            .from("restaurant_tables")
            .update({ status: "available" })
            .eq("id", res.table_id)
            .in("status", ["reserved", "occupied"]);
          if (tblErr) throw tblErr;
        }
        setNotice(`Reservation ${res.reservation_code} marked completed.`);
      } else if (status === "cancelled" || status === "no_show") {
        // Only release if currently marked reserved (never overwrite occupied/cleaning!)
        const { error: tblErr } = await supabase
          .from("restaurant_tables")
          .update({ status: "available" })
          .eq("id", res.table_id)
          .eq("status", "reserved");
        if (tblErr) throw tblErr;
      }
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to update reservation"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Table Reservations"
      subtitle="Manage bookings with automatic overlap protection"
      actions={
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Plus className="h-4 w-4" /> New Reservation
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : reservations.length === 0 ? (
        <EmptyState
          title="No reservations scheduled"
          description="Book a table and Bella Bite will prevent overlapping confirmed bookings automatically."
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {([
              {
                key: "active",
                label: "Active",
                count: reservations.filter((r) => r.status === "confirmed" || r.status === "seated").length,
              },
              { key: "all", label: "All", count: reservations.length },
              {
                key: "past",
                label: "Completed / Cancelled",
                count: reservations.filter((r) => !["confirmed", "seated"].includes(r.status)).length,
              },
            ] as const).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`h-8 rounded-lg px-3 text-[12px] font-medium transition-colors ${
                  statusFilter === tab.key
                    ? "bg-foreground text-white"
                    : "border border-black/[0.08] bg-white text-ink-secondary hover:bg-subtle"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
          <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <TableScroll label="Reservations">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.08] bg-background text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Code</th>
                  <th className="px-4 py-3 font-semibold">Guest</th>
                  <th className="px-4 py-3 font-semibold">Table</th>
                  <th className="px-4 py-3 font-semibold">Date &amp; Time</th>
                  <th className="px-4 py-3 font-semibold">Guests</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {reservations
                  .filter((r) => {
                    if (statusFilter === "active") return r.status === "confirmed" || r.status === "seated";
                    if (statusFilter === "past") return !["confirmed", "seated"].includes(r.status);
                    return true;
                  })
                  .map((r) => (
                  <tr key={r.id} className="hover:bg-background/50">
                    <td className="px-4 py-3 font-semibold text-brand">{r.reservation_code}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-foreground">{r.customer_name}</div>
                      <div className="text-[11px] text-ink-muted">{r.customer_phone}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold">
                      {r.restaurant_tables?.table_number || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <CalendarClock className="h-3.5 w-3.5 text-foreground" />
                        {r.reservation_date} at {r.start_time.slice(0, 5)}
                      </div>
                      <div className="text-[11px] text-ink-muted">{r.duration_minutes} min</div>
                    </td>
                    <td className="px-4 py-3">{r.guests_count}</td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        {r.status === "seated" && (
                          <>
                            {r.table_id && (
                              <Link
                                href={`/orders/new?type=dine_in&tableId=${r.table_id}&name=${encodeURIComponent(r.customer_name)}&phone=${encodeURIComponent(r.customer_phone || "")}`}
                                className="inline-flex h-8 items-center rounded-lg bg-brand px-3 text-[12px] font-semibold text-white hover:bg-brand-hover"
                              >
                                Take order
                              </Link>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => updateStatus(r, "completed")}
                              className="inline-flex h-8 items-center rounded-lg border border-black/[0.12] bg-white px-2.5 text-[12px] font-medium text-foreground hover:bg-subtle disabled:opacity-50"
                            >
                              Complete
                            </button>
                          </>
                        )}
                        {r.status === "confirmed" && (
                          <>
                            <button
                              type="button"
                              onClick={() => updateStatus(r, "seated")}
                              className="rounded-lg bg-brand px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              Seat
                            </button>
                            <button
                              type="button"
                              onClick={() => updateStatus(r, "cancelled")}
                              className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-700"
                            >
                              Cancel
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          </div>
        </>
      )}

      <Modal
        open={createOpen}
        title="New Table Reservation"
        subtitle="Overlapping confirmed reservations for the same table are blocked."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Guest Name *</label>
              <input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Phone *</label>
              <input required value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="+92 3xx..." className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Date *</label>
              <input type="date" required value={reservationDate} onChange={(e) => setReservationDate(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Start Time *</label>
              <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Duration (min)</label>
              <input type="number" min="15" max="480" value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Table *</label>
              <select required value={tableId} onChange={(e) => setTableId(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2">
                <option value="">Select table...</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.table_number} — {t.section} ({t.capacity} seats)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold">Guests</label>
              <input type="number" min="1" value={guestsCount} onChange={(e) => setGuestsCount(Number(e.target.value))} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="High chair, birthday setup..." className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-brand px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : "Confirm Reservation"}</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
