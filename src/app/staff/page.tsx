"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import type { Profile, StaffRole } from "@/types/database";

const ROLES: StaffRole[] = ["admin", "manager", "cashier", "waiter", "kitchen", "rider"];

export default function StaffPage() {
  const { isConfigured } = getSupabaseEnv();
  const [staff, setStaff] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [busy, setBusy] = useState(false);
  const [pendingChange, setPendingChange] = useState<{
    member: Profile;
    nextRole: StaffRole;
  } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("cashier");
  const [newVehicle, setNewVehicle] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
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

  const confirmChangeRole = async () => {
    if (!pendingChange) return;
    setBusy(true);
    try {
      const supabase = createClient();
      const { error: err } = await supabase
        .from("profiles")
        .update({ role: pendingChange.nextRole })
        .eq("id", pendingChange.member.id);
      if (err) throw err;
      setPendingChange(null);
      loadData();
    } catch (e) {
      setPendingChange(null);
      setError(e instanceof Error ? e.message : "Only admins can update staff roles");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/staff/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          full_name: newName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          phone: newPhone.trim(),
          role: newRole,
          vehicle_info: newVehicle.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "Could not create staff login.");
      }
      setAddOpen(false);
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setNewPhone("");
      setNewVehicle("");
      setNotice(`Created ${newRole} account for ${newName.trim()} (${newEmail.trim()}).`);
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create staff account.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Staff & Role Management"
      subtitle="Admin, Manager, Cashier, Waiter, Kitchen Staff, and Rider access powered by Supabase Auth & RLS"
      actions={
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white hover:bg-[#AE2912]"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} /> Add staff / rider
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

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
                      onChange={(e) => {
                        const nextRole = e.target.value as StaffRole;
                        if (nextRole !== p.role) {
                          setPendingChange({ member: p, nextRole });
                        }
                      }}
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

      <Modal
        open={Boolean(pendingChange)}
        title="Confirm staff role change?"
        onClose={() => setPendingChange(null)}
      >
        {pendingChange && (
          <div className="space-y-4 text-[13px]">
            <p className="text-[#595753]">
              Change <strong>{pendingChange.member.full_name}</strong> from{" "}
              <strong className="capitalize">{pendingChange.member.role}</strong> to{" "}
              <strong className="capitalize">{pendingChange.nextRole}</strong>? This immediately
              changes what they can access and approve.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingChange(null)}
                className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={confirmChangeRole}
                className="h-9 rounded-lg bg-[#C9331A] px-4 font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
              >
                {busy ? "Updating..." : "Confirm role change"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={addOpen}
        title="Add staff or rider account"
        subtitle="Creates their login immediately — if role is Rider, links their rider profile automatically."
        onClose={() => setAddOpen(false)}
      >
        <form onSubmit={handleCreateStaff} className="space-y-3 text-[13px]">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">Full name *</label>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Role *</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as StaffRole)}
                className="h-10 w-full rounded-lg border border-black/[0.1] bg-white px-3 capitalize"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">Email *</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="name@bellabite.pk"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Temporary password *</label>
              <input
                type="password"
                minLength={8}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 characters"
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium">Phone</label>
              <input
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+92 3xx..."
                className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
              />
            </div>
            {newRole === "rider" && (
              <div>
                <label className="mb-1 block font-medium">Bike number</label>
                <input
                  value={newVehicle}
                  onChange={(e) => setNewVehicle(e.target.value)}
                  placeholder="Honda CD 70 (MNS-...)"
                  className="h-10 w-full rounded-lg border border-black/[0.1] px-3"
                />
              </div>
            )}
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
              disabled={busy}
              className="h-9 rounded-lg bg-[#C9331A] px-4 font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
            >
              {busy ? "Creating..." : "Create login"}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
