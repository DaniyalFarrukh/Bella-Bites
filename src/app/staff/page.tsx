"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import type { Profile, StaffRole } from "@/types/database";

const ROLES: StaffRole[] = ["admin", "manager", "cashier", "waiter", "kitchen", "rider"];

export default function StaffPage() {
  const { isConfigured } = getSupabaseEnv();
  const [staff, setStaff] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.from("profiles").select("*").order("full_name");
      if (err) throw err;
      setStaff((data || []) as Profile[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load staff");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const changeRole = async (id: string, role: StaffRole) => {
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from("profiles").update({ role }).eq("id", id);
      if (err) throw err;
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Only admins can update staff roles");
    }
  };

  return (
    <AppShell
      title="Staff & Role Management"
      subtitle="Admin, Manager, Cashier, Waiter, Kitchen Staff, and Rider access powered by Supabase Auth & RLS"
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      {loading ? (
        <LoadingState />
      ) : staff.length === 0 ? (
        <EmptyState
          title="No staff profiles yet"
          description="Create users in Supabase Auth (Authentication → Users). The database trigger creates their profile automatically."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/[0.08] bg-[#F7F7F5]">
              <tr>
                <th className="px-4 py-3 font-semibold">Staff Name</th>
                <th className="px-4 py-3 font-semibold">Email</th>
                <th className="px-4 py-3 font-semibold">Phone</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {staff.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3 font-semibold">{p.full_name}</td>
                  <td className="px-4 py-3 text-[#84817B]">{p.email || "—"}</td>
                  <td className="px-4 py-3 text-[#84817B]">{p.phone || "—"}</td>
                  <td className="px-4 py-3">
                    <select
                      value={p.role}
                      onChange={(e) => changeRole(p.id, e.target.value as StaffRole)}
                      className="rounded-lg border border-black/[0.08] bg-white px-2 py-1 text-xs capitalize"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={p.is_active ? "available" : "cancelled"} label={p.is_active ? "Active" : "Disabled"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
