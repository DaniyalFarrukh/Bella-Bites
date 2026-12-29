"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Phone, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import type { Supplier } from "@/types/database";

export default function SuppliersPage() {
  const { isConfigured } = getSupabaseEnv();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase.from("suppliers").select("*").order("name");
      if (err) throw err;
      setSuppliers((data || []) as Supplier[]);
    } catch (e) {
      setError(getErrorMessage(e, "Failed to load suppliers"));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditingSupplier(null);
    setName("");
    setContact("");
    setPhone("");
    setAddress("");
    setNotes("");
    setAddOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditingSupplier(s);
    setName(s.name);
    setContact(s.contact_person || "");
    setPhone(s.phone);
    setAddress(s.address || "");
    setNotes(s.notes || "");
    setAddOpen(true);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const supabase = createClient();
      const payload = {
        name: name.trim(),
        contact_person: contact.trim() || null,
        phone: phone.trim(),
        address: address.trim() || null,
        notes: notes.trim() || null,
      };
      const { error: err } = editingSupplier
        ? await supabase.from("suppliers").update(payload).eq("id", editingSupplier.id)
        : await supabase.from("suppliers").insert(payload);
      if (err) throw err;
      setAddOpen(false);
      setEditingSupplier(null);
      setName("");
      setContact("");
      setPhone("");
      setAddress("");
      setNotes("");
      loadData();
    } catch (e) {
      setError(getErrorMessage(e, "Failed to save supplier"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Suppliers Directory"
      subtitle="Manage Bella Bite vendors, poultry farms, dairy, and wholesale contacts"
      actions={
        <button type="button" onClick={openCreate} className="inline-flex items-center gap-1.5 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-white">
          <Plus className="h-4 w-4" /> Add Supplier
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {suppliers.map((s) => (
            <div key={s.id} className="rounded-2xl border border-black/[0.08] bg-white p-5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">{s.name}</h3>
                <button
                  type="button"
                  onClick={() => openEdit(s)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/[0.1] px-2 text-[11px] font-medium text-ink-secondary hover:bg-subtle hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" /> Edit
                </button>
              </div>
              <p className="mt-1.5 text-ink-muted"><strong>Contact:</strong> {s.contact_person || "—"}</p>
              <p className="mt-0.5 text-ink-muted">
                <strong>Phone:</strong>{" "}
                <a
                  href={`tel:${s.phone.replace(/\s+/g, "")}`}
                  className="inline-flex items-center gap-1 text-brand hover:underline"
                >
                  <Phone className="h-3 w-3" />
                  {s.phone}
                </a>
              </p>
              <p className="mt-0.5 text-ink-muted"><strong>Address:</strong> {s.address || "—"}</p>
              {s.notes && <p className="mt-2 rounded-lg bg-background p-2 text-[11px] text-ink-secondary">{s.notes}</p>}
            </div>
          ))}
        </div>
      )}

      <Modal open={addOpen} title={editingSupplier ? "Edit Supplier" : "Add Supplier"} onClose={() => setAddOpen(false)}>
        <form onSubmit={handleAdd} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Supplier Name *</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block font-semibold">Contact Person</label>
              <input value={contact} onChange={(e) => setContact(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Phone *</label>
              <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+92 3xx..." className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Address</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={submitting} className="rounded-xl bg-brand px-4 py-2 font-semibold text-white disabled:opacity-50">{submitting ? "Saving..." : "Save Supplier"}</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
