"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Save, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import type { RestaurantSettings } from "@/types/database";

export default function SettingsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [form, setForm] = useState<Partial<RestaurantSettings>>({
    restaurant_name: "Bella Bite",
    tagline: "Enjoy our deliciously diverse menu",
    phone: "+92-329-8698197 / 0997-441152",
    address: "Mall of Mansehra, Near Shell Pump, Pakhwal Chowk",
    default_delivery_fee: 150,
    receipt_footer: "Thank you for dining with Bella Bite Mansehra",
    easypaisa_account_title: "Bella Bite Restaurant",
    easypaisa_account_number: "0329-8698197",
    jazzcash_account_title: "Bella Bite Restaurant",
    jazzcash_account_number: "0329-8698197",
    allow_negative_stock: false,
  });
  const [loadedFromDb, setLoadedFromDb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmNegOpen, setConfirmNegOpen] = useState(false);

  const loadSettings = useCallback(async () => {
    if (!isConfigured) return;
    try {
      setError(null);
      const supabase = createClient();
      const { data, error: loadErr } = await supabase
        .from("restaurant_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      if (loadErr) throw loadErr;
      if (!data) {
        setLoadedFromDb(false);
        setError("Restaurant settings record was not found. Reload or contact support before saving.");
        return;
      }
      setForm(data as RestaurantSettings);
      setLoadedFromDb(true);
    } catch (e) {
      setLoadedFromDb(false);
      setError(getErrorMessage(e, "Could not load current settings. Saving is disabled until settings load."));
    }
  }, [isConfigured]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConfigured) {
      setError("Connect Supabase first to save settings.");
      return;
    }
    if (!loadedFromDb) {
      setError("Current settings have not loaded yet. Reload before saving to avoid overwriting saved values.");
      return;
    }
    setSaving(true);
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { data: updated, error: err } = await supabase
        .from("restaurant_settings")
        .update({
          restaurant_name: form.restaurant_name,
          tagline: form.tagline,
          phone: form.phone,
          address: form.address,
          tax_rate_percent: 0,
          tax_label: "",
          default_delivery_fee: Number(form.default_delivery_fee || 0),
          receipt_footer: form.receipt_footer,
          easypaisa_account_title: form.easypaisa_account_title,
          easypaisa_account_number: form.easypaisa_account_number,
          jazzcash_account_title: form.jazzcash_account_title,
          jazzcash_account_number: form.jazzcash_account_number,
          allow_negative_stock: Boolean(form.allow_negative_stock),
        })
        .eq("id", 1)
        .select("*")
        .maybeSingle();
      if (err) throw err;
      if (!updated) {
        throw new Error("Settings row was not updated (Admin role required).");
      }
      setForm(updated as RestaurantSettings);
      setNotice("Bella Bite settings updated.");
    } catch (e) {
      setError(getErrorMessage(e, "Failed to save settings (Admin role required)"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell
      title="Settings & Payment Configuration"
      subtitle="Restaurant branding, delivery charges, and Easypaisa/JazzCash account labels"
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{notice}</div>}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <form onSubmit={handleSave} className="space-y-4 rounded-2xl border border-black/[0.08] bg-white p-6 text-xs lg:col-span-2">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold">Restaurant Name</label>
              <input value={form.restaurant_name || ""} onChange={(e) => setForm({ ...form, restaurant_name: e.target.value })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">Phone</label>
              <input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Address</label>
            <input value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Default Delivery Fee (PKR)</label>
            <input type="number" min="0" value={form.default_delivery_fee ?? 150} onChange={(e) => setForm({ ...form, default_delivery_fee: Number(e.target.value) })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold">Easypaisa Account #</label>
              <input value={form.easypaisa_account_number || ""} onChange={(e) => setForm({ ...form, easypaisa_account_number: e.target.value })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block font-semibold">JazzCash Account #</label>
              <input value={form.jazzcash_account_number || ""} onChange={(e) => setForm({ ...form, jazzcash_account_number: e.target.value })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Receipt Footer</label>
            <input value={form.receipt_footer || ""} onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })} className="w-full rounded-xl border border-black/[0.08] px-3 py-2" />
          </div>
          <label className="flex items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={Boolean(form.allow_negative_stock)}
              onChange={(e) => {
                if (e.target.checked) {
                  setConfirmNegOpen(true);
                } else {
                  setForm({ ...form, allow_negative_stock: false });
                }
              }}
            />
            Allow negative stock deduction (not recommended — keep unchecked to block shortages)
          </label>
          <button
            type="submit"
            disabled={!loadedFromDb || saving}
            className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {saving ? "Saving..." : "Save Settings"}
          </button>
        </form>

        <div className="space-y-4 rounded-2xl border border-black/[0.08] bg-white p-5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <ShieldCheck className="h-4 w-4 text-foreground" />
            Payment Verification Status
          </div>
          <p className="text-ink-secondary">
            <strong>Mode:</strong> Manual Verification Active. Official Easypaisa and JazzCash APIs are not connected.
          </p>
          <p className="text-ink-secondary">
            When official merchant credentials become available, implement the adapter interface in{" "}
            <code className="rounded bg-background px-1 py-0.5 font-mono text-[11px]">src/lib/payments/gateway.ts</code>{" "}
            and add server-side environment variables documented in <code className="font-mono">.env.example</code>.
          </p>
        </div>
      </div>

      <Modal
        open={confirmNegOpen}
        title="Allow negative stock?"
        onClose={() => setConfirmNegOpen(false)}
      >
        <div className="space-y-4 text-[13px]">
          <p className="text-ink-secondary">
            Enabling negative stock lets kitchen staff prepare orders even when ingredients are out
            of stock in the system. Are you sure you want to enable this?
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmNegOpen(false)}
              className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
            >
              Keep blocked
            </button>
            <button
              type="button"
              onClick={() => {
                setForm({ ...form, allow_negative_stock: true });
                setConfirmNegOpen(false);
              }}
              className="h-9 rounded-lg bg-brand px-4 font-medium text-white hover:bg-brand-hover"
            >
              Yes, allow negative stock
            </button>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}
