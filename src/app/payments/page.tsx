"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Download, MessageSquare, ShieldAlert, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { PAYMENT_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { formatPKR } from "@/lib/domain/calculations";
import { buildCsvContent, downloadCsvFile, generatePaymentReminderMessage } from "@/lib/domain/workflows";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Payment, PaymentMethod, PaymentStatus } from "@/types/database";

export default function PaymentsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [methodFilter, setMethodFilter] = useState<"all" | PaymentMethod>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | PaymentStatus>("all");

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const { data, error: err } = await supabase
        .from("payments")
        .select("*, orders(order_number, order_type, customer_name, customer_phone, total_amount, balance_due)")
        .order("paid_at", { ascending: false })
        .limit(300);
      if (err) throw err;
      setPayments((data || []) as Payment[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load payments");
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["payments", "orders"], loadData, { enabled: isConfigured });

  const verifyPayment = async (p: Payment, newStatus: "verified" | "failed") => {
    try {
      setError(null);
      setNotice(null);
      const supabase = createClient();
      const { error: err } = await supabase.rpc("verify_payment_record", {
        p_payment_id: p.id,
        p_new_status: newStatus,
        p_verification_notes:
          newStatus === "verified"
            ? "Manually verified against provider merchant portal"
            : "Payment not found in provider portal — marked failed",
      });
      if (err) throw err;
      setNotice(
        `Payment ${p.transaction_reference || p.id.slice(0, 8)} marked ${newStatus.toUpperCase()}.`
      );
      loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed (Manager/Admin role required)");
    }
  };

  const createFollowup = async (p: Payment) => {
    try {
      setError(null);
      const supabase = createClient();
      const orderNum = p.orders?.order_number || "ORDER";
      const message = generatePaymentReminderMessage({
        orderNumber: orderNum,
        pendingAmount: Number(p.orders?.balance_due || p.amount),
      });
      const { error: err } = await supabase.from("payment_followups").insert({
        payment_id: p.id,
        order_id: p.order_id,
        status: "open",
        contact_name: p.orders?.customer_name || p.sender_account_name || "Customer",
        contact_phone: p.orders?.customer_phone || p.sender_phone || null,
        contact_type: "customer",
        channel: "whatsapp",
        message_text: message,
        next_followup_date: new Date().toISOString().slice(0, 10),
      });
      if (err) throw err;
      setNotice(`Follow-up task added for order #${orderNum}. Open Follow-ups to copy reminder.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create follow-up");
    }
  };

  const filtered = payments.filter((p) => {
    if (methodFilter !== "all" && p.payment_method !== methodFilter) return false;
    if (statusFilter !== "all" && p.status !== statusFilter) return false;
    return true;
  });

  const pendingEP = payments.filter((p) => p.payment_method === "easypaisa" && p.status === "pending_verification");
  const pendingJC = payments.filter((p) => p.payment_method === "jazzcash" && p.status === "pending_verification");
  const verifiedSum = payments.filter((p) => p.status === "verified").reduce((s, p) => s + Number(p.amount), 0);

  const exportCsv = () => {
    const csv = buildCsvContent(
      ["Date", "Order #", "Method", "Reference", "Amount (PKR)", "Status", "Customer"],
      filtered.map((p) => [
        p.paid_at,
        p.orders?.order_number || "",
        p.payment_method,
        p.transaction_reference || "",
        p.amount,
        p.status,
        p.orders?.customer_name || "",
      ])
    );
    downloadCsvFile("bella-bites-payments.csv", csv);
  };

  return (
    <AppShell
      title="Payment Reconciliation"
      subtitle="Manual verification queue for Easypaisa, JazzCash & bank transfers — no automatic fake approvals"
      actions={
        <div className="flex gap-2">
          <Link href="/payments/followups" className="inline-flex items-center gap-1.5 rounded-xl bg-[#181817] px-3 py-2 text-xs font-semibold text-[#181817]">
            <MessageSquare className="h-3.5 w-3.5" /> Follow-up Queue
          </Link>
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={PAYMENT_TABS} />
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{notice}</div>}

      <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <p>
          <strong>Manual Verification Policy:</strong> Official Easypaisa/JazzCash APIs are not connected.
          A transaction reference or screenshot alone never auto-verifies a payment. Managers must check the
          provider merchant app directly before clicking <strong>Verify</strong>.
        </p>
      </div>

      {/* Summary Cards */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-green-200 bg-white p-4">
          <div className="text-xs font-semibold text-green-800">Pending Easypaisa</div>
          <div className="mt-1 text-2xl font-semibold text-green-950">{pendingEP.length}</div>
          <div className="text-xs text-[#84817B]">{formatPKR(pendingEP.reduce((s, p) => s + Number(p.amount), 0))}</div>
        </div>
        <div className="rounded-2xl border border-red-200 bg-white p-4">
          <div className="text-xs font-semibold text-red-800">Pending JazzCash</div>
          <div className="mt-1 text-2xl font-semibold text-red-950">{pendingJC.length}</div>
          <div className="text-xs text-[#84817B]">{formatPKR(pendingJC.reduce((s, p) => s + Number(p.amount), 0))}</div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-white p-4">
          <div className="text-xs font-semibold text-emerald-800">Verified Received</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-950">{formatPKR(verifiedSum)}</div>
          <div className="text-xs text-[#84817B]">Confirmed funds only</div>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-wrap gap-2">
        <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value as "all" | PaymentMethod)} className="rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-medium">
          <option value="all">All Methods</option>
          <option value="easypaisa">Easypaisa</option>
          <option value="jazzcash">JazzCash</option>
          <option value="cash">Cash</option>
          <option value="bank_transfer">Bank Transfer</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | PaymentStatus)} className="rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-medium">
          <option value="all">All Statuses</option>
          <option value="pending_verification">Pending Verification</option>
          <option value="verified">Verified</option>
          <option value="failed">Failed</option>
          <option value="partially_paid">Partially Paid</option>
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : filtered.length === 0 ? (
        <EmptyState title="No payments match filters" description="Digital and cash payment records will appear here." />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/[0.08] bg-[#F7F7F5] text-[#84817B]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Order #</th>
                  <th className="px-4 py-3 font-semibold">Method</th>
                  <th className="px-4 py-3 font-semibold">Reference</th>
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 text-right font-semibold">Amount</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-semibold text-[#C9331A]">
                      <Link href={`/orders/${p.order_id}`} className="hover:underline">
                        #{p.orders?.order_number || p.order_id.slice(0, 6)}
                      </Link>
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={p.payment_method} /></td>
                    <td className="px-4 py-3 font-mono text-[11px]">{p.transaction_reference || "—"}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{p.orders?.customer_name || p.sender_account_name || "—"}</div>
                      <div className="text-[11px] text-[#84817B]">{p.orders?.customer_phone || p.sender_phone || ""}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold">{formatPKR(p.amount)}</td>
                    <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {p.status === "pending_verification" && (
                          <>
                            <button
                              type="button"
                              onClick={() => verifyPayment(p, "verified")}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => verifyPayment(p, "failed")}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2 py-1 text-[11px] font-semibold text-rose-700"
                            >
                              <XCircle className="h-3 w-3" /> Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => createFollowup(p)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-[#595753]"
                            >
                              Follow-up
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
