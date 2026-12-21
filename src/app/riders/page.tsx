"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Wallet } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { RIDER_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import type { Rider } from "@/types/database";

export default function RidersPage() {
  const { isConfigured } = getSupabaseEnv();
  const [riders, setRiders] = useState<Rider[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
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
      const { data, error: err } = await supabase.from("riders").select("*").order("full_name");
      if (err) throw err;
      setRiders((data || []) as Rider[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load riders");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setError(e instanceof Error ? e.message : "Failed to add rider");
    }
  };

  return (
    <AppShell
      title="Rider Directory"
      subtitle="Manage delivery riders, availability, and jump to cash settlement summaries"
      actions={
        <div className="flex gap-2">
          <Link href="/riders/settlements" className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]">
            <Wallet className="h-3.5 w-3.5" /> Settlements
          </Link>
          <button type="button" onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3.5 py-2 text-xs font-semibold text-white">
            <Plus className="h-4 w-4" /> Add Rider
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={RIDER_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {riders.map((r) => (
            <div key={r.id} className="rounded-2xl border border-black/[0.08] bg-white p-5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#181817]">{r.full_name}</h3>
                  <p className="text-xs text-[#84817B]">{r.phone}</p>
                </div>
                <StatusBadge status={r.availability} />
              </div>
              <p className="mt-2 text-xs text-[#595753]">{r.vehicle_info || "Bike details not set"}</p>
            </div>
          ))}
        </div>
      )}

      <Modal open={addOpen} title="Add Delivery Rider" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAdd} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Full Name *</label>
            <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Phone *</label>
            <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 3xx..." className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Vehicle Info</label>
            <input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="Honda CD 70 (LEA-...)" className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white">Save Rider</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
