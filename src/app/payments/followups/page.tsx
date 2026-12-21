"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, ExternalLink } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { PAYMENT_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { buildWhatsAppDraftUrl, generatePaymentReminderMessage } from "@/lib/domain/workflows";
import type { PaymentFollowup } from "@/types/database";

export default function PaymentFollowupsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [followups, setFollowups] = useState<PaymentFollowup[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("payment_followups")
        .select("*, orders(order_number, balance_due, total_amount, payment_status)")
        .order("created_at", { ascending: false });
      if (err) throw err;
      setFollowups((data || []) as PaymentFollowup[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load follow-ups");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const copyMessage = async (msg: string) => {
    await navigator.clipboard.writeText(msg);
    setNotice("Payment reminder copied to clipboard. (Messages are never sent automatically.)");
  };

  const updateStatus = async (id: string, status: "contacted" | "resolved") => {
    const supabase = createClient();
    await supabase
      .from("payment_followups")
      .update({
        status,
        resolved_at: status === "resolved" ? new Date().toISOString() : null,
      })
      .eq("id", id);
    loadData();
  };

  return (
    <AppShell
      title="Payment Follow-up Queue"
      subtitle="Ready-to-copy PKR reminders and WhatsApp draft links — manual send only"
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={PAYMENT_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{notice}</div>}

      {loading ? (
        <LoadingState />
      ) : followups.length === 0 ? (
        <EmptyState title="No pending payment follow-ups" description="Flagged unverified payments will appear here for customer or rider contact." />
      ) : (
        <div className="space-y-3">
          {followups.map((f) => {
            const message =
              f.message_text ||
              generatePaymentReminderMessage({
                orderNumber: f.orders?.order_number || "ORDER",
                pendingAmount: Number(f.orders?.balance_due || f.orders?.total_amount || 0),
              });
            return (
              <div key={f.id} className="rounded-2xl border border-black/[0.08] bg-white p-5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[#C9331A]">
                        Order #{f.orders?.order_number || "—"}
                      </span>
                      <StatusBadge status={f.status} />
                    </div>
                    <p className="mt-1 text-[#84817B]">
                      <strong>Contact:</strong> {f.contact_name || "Customer"} ({f.contact_phone || "No phone"}) • Next follow-up: {f.next_followup_date || "Today"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => copyMessage(message)}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-[#F7F7F5] px-2.5 py-1.5 font-semibold text-[#181817]"
                    >
                      <Copy className="h-3.5 w-3.5" /> Copy Message
                    </button>
                    {f.contact_phone && (
                      <a
                        href={buildWhatsAppDraftUrl(f.contact_phone, message)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 font-semibold text-white"
                      >
                        Open WhatsApp Draft <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {f.status !== "resolved" && (
                      <>
                        <button
                          type="button"
                          onClick={() => updateStatus(f.id, "contacted")}
                          className="rounded-lg border border-sky-300 px-2.5 py-1.5 font-semibold text-sky-800"
                        >
                          Mark Contacted
                        </button>
                        <button
                          type="button"
                          onClick={() => updateStatus(f.id, "resolved")}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#C9331A] px-2.5 py-1.5 font-semibold text-white"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Resolve
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-3 rounded-xl border border-[#ECEBE7] bg-[#F7F7F5] p-3 font-medium text-[#181817]">
                  {message}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}
