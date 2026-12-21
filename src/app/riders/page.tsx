"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Phone, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { RIDER_TABS, SectionTabs } from "@/components/SectionTabs";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Order, Rider } from "@/types/database";

function getShortArea(address: string | null): string {
  if (!address) return "";
  return address.split(",")[0].trim();
}

export default function RidersPage() {
  const { isConfigured } = getSupabaseEnv();
  const [riders, setRiders] = useState<Rider[]>([]);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [busyRiderId, setBusyRiderId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [vehicle, setVehicle] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const [rRes, oRes] = await Promise.all([
        supabase.from("riders").select("*").order("full_name"),
        supabase
          .from("orders")
          .select("id, rider_id, delivery_address, delivery_status, status")
          .eq("order_type", "delivery")
          .not("rider_id", "is", null)
          .not("delivery_status", "in", "(delivered,cancelled,failed_delivery)")
          .neq("status", "cancelled"),
      ]);
      if (rRes.error) throw rRes.error;
      setRiders((rRes.data || []) as Rider[]);
      setActiveOrders((oRes.data || []) as Order[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load riders. Try again.");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["riders", "orders", "rider_assignments"], loadData, {
    enabled: isConfigured,
  });

  const markBackAtShop = async (rider: Rider) => {
    setBusyRiderId(rider.id);
    setError(null);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.rpc("set_rider_availability_atomic", {
        p_rider_id: rider.id,
        p_availability: "available",
      });
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update rider status.");
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from("riders").insert({
        full_name: fullName.trim(),
        phone: phone.trim(),
        vehicle_info: vehicle.trim() || null,
        availability: "available",
      });
      if (err) throw err;
      setAddOpen(false);
      setFullName("");
      setPhone("");
      setVehicle("");
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add rider. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Riders"
      actions={
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white hover:bg-[#AE2912]"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} /> Add rider
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={RIDER_TABS} />
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading riders..." />
      ) : riders.length === 0 ? (
        <EmptyState
          title="No riders added yet"
          description="Tap Add rider to add your delivery riders."
        />
      ) : (
        <div className="bg-white">
          <div className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-4 border-b border-black/[0.08] px-4 py-2 text-[12px] font-medium text-[#84817B] sm:grid">
            <div>Rider</div>
            <div>Phone</div>
            <div>Status</div>
          </div>
          <div className="divide-y divide-black/[0.07]">
            {riders.map((r) => {
              const isOffline = r.availability === "offline";
              const assigned = activeOrders.filter((o) => o.rider_id === r.id);
              const dispatched = assigned.filter((o) => o.delivery_status === "dispatched");
              const areas = Array.from(
                new Set(dispatched.map((o) => getShortArea(o.delivery_address)).filter(Boolean))
              ).join(", ");
              const isReturning =
                !isOffline && dispatched.length === 0 && r.availability === "busy";
              const statusText = isOffline
                ? "Off duty"
                : dispatched.length > 0
                ? `Out for delivery (${dispatched.length})${areas ? ` · ${areas}` : ""}`
                : isReturning
                ? "Returning to shop"
                : assigned.length > 0
                ? `At shop · ${assigned.length} assigned`
                : "Free · at shop";

              return (
                <div
                  key={r.id}
                  className="grid min-h-[60px] grid-cols-1 items-center gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.2fr)] sm:gap-4"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium text-[#181817]">
                      {r.full_name}
                    </div>
                    <div className="truncate text-[12px] text-[#84817B]">
                      {r.vehicle_info || "No bike number"}
                    </div>
                  </div>
                  <div>
                    <a
                      href={`tel:${r.phone.replace(/\s+/g, "")}`}
                      className="inline-flex items-center gap-1.5 text-[13px] text-[#181817] hover:text-[#C9331A]"
                    >
                      <Phone className="h-3.5 w-3.5 text-[#84817B]" strokeWidth={1.6} />
                      {r.phone}
                    </a>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-[13px] font-medium ${
                        isOffline
                          ? "text-[#84817B]"
                          : dispatched.length > 0
                          ? "text-rose-700"
                          : isReturning
                          ? "text-amber-800"
                          : assigned.length > 0
                          ? "text-sky-700"
                          : "text-emerald-700"
                      }`}
                    >
                      {statusText}
                    </span>
                    {isReturning && (
                      <button
                        type="button"
                        disabled={busyRiderId === r.id}
                        onClick={() => markBackAtShop(r)}
                        className="inline-flex h-8 items-center rounded-lg bg-emerald-700 px-3 text-[12px] font-medium text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        Mark back
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <Modal open={addOpen} title="Add rider" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAdd} className="space-y-3 text-[13px]">
          <div>
            <label className="mb-1 block font-medium">Full name</label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-[#C9331A]"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Phone number</label>
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+92 3xx..."
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-[#C9331A]"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Bike number (optional)</label>
            <input
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
              placeholder="Honda CD 70 (MNS-...)"
              className="h-10 w-full rounded-lg border border-black/[0.1] px-3 outline-none focus:border-[#C9331A]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-lg bg-[#C9331A] px-4 font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save rider"}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
