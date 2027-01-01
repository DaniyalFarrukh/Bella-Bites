"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Download, MoreHorizontal, ShieldAlert, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { PAYMENT_TABS, SectionTabs } from "@/components/SectionTabs";
import { StatusBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorBanner, LoadingState, Modal, TableScroll } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { getErrorMessage } from "@/lib/supabase/errors";
import { fetchAllRows } from "@/lib/supabase/pagination";
import { formatPKR } from "@/lib/domain/calculations";
import { buildCsvContent, downloadCsvFile } from "@/lib/domain/workflows";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type { Payment, PaymentMethod } from "@/types/database";

const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Card",
  easypaisa: "Easypaisa",
  jazzcash: "JazzCash",
  bank_transfer: "Bank transfer",
  mixed: "Mixed",
};

const ORDER_TYPE_LABELS: Record<string, string> = {
  dine_in: "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
};

const STATUS_LABELS: Record<string, string> = {
  unpaid: "Unpaid",
  pending_verification: "Pending verification",
  partially_paid: "Partly paid",
  verified: "Paid",
  failed: "Not received",
  refunded: "Refunded",
};

interface PaymentWithItems extends Payment {
  orders?: (Payment["orders"] & {
    order_items?: Array<{
      quantity: number;
      item_name_snapshot: string;
      variant_name_snapshot?: string | null;
    }>;
  }) | null;
}

type ViewTab = "pending" | "all";

export default function PaymentsPage() {
  const { isConfigured } = getSupabaseEnv();
  const [payments, setPayments] = useState<PaymentWithItems[]>([]);
  const [loading, setLoading] = useState(isConfigured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<ViewTab>("pending");
  const [methodFilter, setMethodFilter] = useState<"all" | PaymentMethod>("all");
  const [orderTypeFilter, setOrderTypeFilter] = useState<"all" | "delivery" | "dine_in" | "takeaway">("all");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    payment: Payment;
    newStatus: "verified" | "failed";
  } | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const selectCols =
        "*, orders(order_number, order_type, customer_name, customer_phone, total_amount, balance_due, order_items(quantity, item_name_snapshot, variant_name_snapshot))";

      // Always fetch ALL pending_verification rows directly in DB so older transfers are never hidden by newer payments
      const [pendingRows, recentRes] = await Promise.all([
        fetchAllRows<PaymentWithItems>((from, to) =>
          supabase
            .from("payments")
            .select(selectCols)
            .eq("status", "pending_verification")
            .order("paid_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to)
        ),
        supabase
          .from("payments")
          .select(selectCols)
          .neq("status", "pending_verification")
          .order("paid_at", { ascending: false })
          .limit(500),
      ]);
      if (recentRes.error) throw recentRes.error;

      const byId = new Map<string, PaymentWithItems>();
      for (const p of pendingRows) byId.set(p.id, p);
      for (const p of (recentRes.data || []) as PaymentWithItems[]) {
        if (!byId.has(p.id)) byId.set(p.id, p);
      }
      const merged = Array.from(byId.values()).sort(
        (a, b) => new Date(b.paid_at).getTime() - new Date(a.paid_at).getTime()
      );
      setPayments(merged);
    } catch (e) {
      setError(getErrorMessage(e, "Could not load payments. Try again."));
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRealtimeRefresh(["payments", "orders"], loadData, { enabled: isConfigured });

  useEffect(() => {
    if (!openMenuId) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [openMenuId]);

  const executeVerifyPayment = async () => {
    if (!confirmAction) return;
    const { payment: p, newStatus } = confirmAction;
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
        newStatus === "verified"
          ? `Marked ${p.transaction_reference || formatPKR(p.amount)} as payment received.`
          : `Marked ${p.transaction_reference || formatPKR(p.amount)} as not received — moved to the All tab as Failed.`
      );
      setConfirmAction(null);
      loadData();
    } catch (e) {
      setConfirmAction(null);
      setError(getErrorMessage(e, "Only admins can confirm payments."));
    }
  };

  const pendingPayments = payments.filter(
    (p) =>
      p.status === "pending_verification" &&
      p.orders?.order_type === "delivery" &&
      p.payment_method !== "cash"
  );
  const filtered = payments.filter((p) => {
    if (
      viewTab === "pending" &&
      (p.status !== "pending_verification" ||
        p.orders?.order_type !== "delivery" ||
        p.payment_method === "cash")
    ) {
      return false;
    }
    if (methodFilter !== "all" && p.payment_method !== methodFilter) return false;
    if (orderTypeFilter !== "all" && p.orders?.order_type !== orderTypeFilter) return false;
    return true;
  });

  const pendingEP = pendingPayments.filter((p) => p.payment_method === "easypaisa");
  const pendingJC = pendingPayments.filter((p) => p.payment_method === "jazzcash");
  const pendingCard = pendingPayments.filter((p) => p.payment_method === "card");
  const pendingBank = pendingPayments.filter((p) => p.payment_method === "bank_transfer");
  const verifiedSum = payments
    .filter((p) => p.status === "verified")
    .reduce((s, p) => s + Number(p.amount), 0);

  const exportCsv = () => {
    const csv = buildCsvContent(
      [
        "Date",
        "Order #",
        "Order Type",
        "Items Ordered",
        "Customer",
        "Phone",
        "Method",
        "Reference",
        "Amount (PKR)",
        "Status",
      ],
      filtered.map((p) => {
        const dt = new Date(p.paid_at);
        const dateStr = isNaN(dt.getTime())
          ? p.paid_at
          : dt.toLocaleString("en-PK", {
              year: "numeric",
              month: "short",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            });
        const itemsSummary = (p.orders?.order_items || [])
          .map((item) => {
            const variant = item.variant_name_snapshot
              ? ` (${item.variant_name_snapshot.replace(/"/g, "in")})`
              : "";
            return `${item.quantity}x ${item.item_name_snapshot}${variant}`;
          })
          .join("; ");
        const phone = p.orders?.customer_phone || p.sender_phone || "";
        return [
          dateStr,
          p.orders?.order_number || "",
          ORDER_TYPE_LABELS[p.orders?.order_type || ""] || p.orders?.order_type || "",
          itemsSummary || "—",
          p.orders?.customer_name || p.sender_account_name || "Walk-in",
          phone,
          METHOD_LABELS[p.payment_method] || p.payment_method,
          p.transaction_reference || "—",
          Number(p.amount || 0).toFixed(2),
          STATUS_LABELS[p.status] || p.status,
        ];
      })
    );
    downloadCsvFile("bella-bites-payments.csv", csv);
  };

  return (
    <AppShell
      title="Payments"
      actions={
        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-foreground hover:bg-subtle"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.6} /> Export CSV
        </button>
      }
    >
      {!isConfigured && <SetupBanner />}
      <SectionTabs tabs={PAYMENT_TABS} />
      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} onRetry={loadData} />
        </div>
      )}
      {notice && (
        <div className="mb-3 rounded-lg bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {/* Short warning */}
      <div className="mb-3 flex items-center gap-2 rounded-lg bg-amber-50 px-3.5 py-2 text-[13px] text-amber-950">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" strokeWidth={1.7} />
        <span>Check your Easypaisa, JazzCash or bank app before confirming.</span>
      </div>

      {/* One slim summary row */}
      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-black/[0.08] py-2.5 text-[13px]">
        <div>
          <span className="text-ink-muted">Pending Easypaisa: </span>
          <span className="font-semibold tabular-nums text-foreground">
            {pendingEP.length} ({formatPKR(pendingEP.reduce((s, p) => s + Number(p.amount), 0))})
          </span>
        </div>
        <div>
          <span className="text-ink-muted">Pending JazzCash: </span>
          <span className="font-semibold tabular-nums text-foreground">
            {pendingJC.length} ({formatPKR(pendingJC.reduce((s, p) => s + Number(p.amount), 0))})
          </span>
        </div>
        {(pendingCard.length > 0 || pendingBank.length > 0) && (
          <div>
            <span className="text-ink-muted">Pending Card / Bank: </span>
            <span className="font-semibold tabular-nums text-foreground">
              {pendingCard.length + pendingBank.length} (
              {formatPKR(
                [...pendingCard, ...pendingBank].reduce((s, p) => s + Number(p.amount), 0)
              )}
              )
            </span>
          </div>
        )}
        <div>
          <span className="text-ink-muted">Verified received: </span>
          <span className="font-semibold tabular-nums text-emerald-700">
            {formatPKR(verifiedSum)}
          </span>
        </div>
      </div>

      {/* Pending / All tabs + Method filter */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewTab("pending")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors ${
              viewTab === "pending"
                ? "bg-foreground text-white"
                : "text-ink-secondary hover:bg-subtle"
            }`}
          >
            Pending
            <span className={viewTab === "pending" ? "text-white/75" : "text-ink-muted"}>
              {pendingPayments.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setViewTab("all")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors ${
              viewTab === "all"
                ? "bg-foreground text-white"
                : "text-ink-secondary hover:bg-subtle"
            }`}
          >
            All
            <span className={viewTab === "all" ? "text-white/75" : "text-ink-muted"}>
              {payments.length}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={orderTypeFilter}
            onChange={(e) =>
              setOrderTypeFilter(e.target.value as "all" | "delivery" | "dine_in" | "takeaway")
            }
            aria-label="Filter by order type"
            className="h-9 rounded-lg border border-black/[0.08] bg-white px-3 text-[13px] text-foreground"
          >
            <option value="all">All order types</option>
            <option value="delivery">Delivery</option>
            <option value="dine_in">Dine-in</option>
            <option value="takeaway">Takeaway</option>
          </select>
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as "all" | PaymentMethod)}
            aria-label="Filter by payment method"
            className="h-9 rounded-lg border border-black/[0.08] bg-white px-3 text-[13px] text-foreground"
          >
            <option value="all">All methods</option>
            <option value="easypaisa">Easypaisa</option>
            <option value="jazzcash">JazzCash</option>
            <option value="card">Card</option>
            <option value="cash">Cash</option>
            <option value="bank_transfer">Bank transfer</option>
          </select>
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading payments..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={viewTab === "pending" ? "No pending payments" : "No payments found"}
          description={
            viewTab === "pending"
              ? "Switch to the All tab to review completed or failed payments."
              : "Payments recorded on orders will appear here."
          }
        />
      ) : (
        <div className="bg-white">
          <TableScroll label="Payments">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-black/[0.08] text-[12px] font-medium text-ink-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Order / Customer</th>
                  <th className="px-4 py-2.5 font-medium">Method</th>
                  <th className="px-4 py-2.5 font-medium">Reference</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.07]">
                {filtered.map((p) => {
                  const isMenuOpen = openMenuId === p.id;
                  return (
                    <tr key={p.id} className="min-h-[60px]">
                      <td className="px-4 py-3">
                        <Link
                          href={`/orders/${p.order_id}`}
                          className="font-medium text-foreground hover:text-brand"
                        >
                          #{p.orders?.order_number || p.order_id.slice(0, 6)} ·{" "}
                          {p.orders?.customer_name || p.sender_account_name || "Customer"}
                        </Link>
                        {(p.orders?.customer_phone || p.sender_phone) && (
                          <div className="mt-0.5 text-[12px] text-ink-muted">
                            {p.orders?.customer_phone || p.sender_phone}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        {METHOD_LABELS[p.payment_method] || p.payment_method}
                      </td>
                      <td className="px-4 py-3 font-mono text-[12px] text-ink-secondary">
                        {p.transaction_reference || "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums text-foreground">
                        {formatPKR(p.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {p.status === "pending_verification" &&
                        p.orders?.order_type === "delivery" &&
                        p.payment_method !== "cash" ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({ payment: p, newStatus: "verified" })
                              }
                              className="inline-flex h-8 items-center rounded-lg bg-brand px-3 text-[12px] font-medium text-white hover:bg-brand-hover"
                            >
                              Payment received
                            </button>
                            <div
                              className="relative"
                              ref={isMenuOpen ? menuContainerRef : undefined}
                            >
                              <button
                                type="button"
                                onClick={() => setOpenMenuId(isMenuOpen ? null : p.id)}
                                aria-label="More payment actions"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-secondary hover:bg-subtle"
                              >
                                <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                              </button>
                              {isMenuOpen && (
                                <div
                                  role="menu"
                                  className="absolute right-0 top-full z-30 mt-1 w-44 rounded-lg border border-black/[0.08] bg-white py-1 text-left shadow-lg"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setConfirmAction({ payment: p, newStatus: "failed" });
                                    }}
                                    className="flex h-10 w-full items-center gap-2 px-3 text-[13px] text-rose-700 hover:bg-background"
                                  >
                                    <XCircle className="h-4 w-4" strokeWidth={1.6} />
                                    Not received
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[12px] text-ink-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        </div>
      )}

      {/* Confirm Payment received / Not received */}
      <Modal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.newStatus === "verified"
            ? "Confirm payment received?"
            : "Mark payment as not received?"
        }
        onClose={() => setConfirmAction(null)}
      >
        {confirmAction && (
          <div className="space-y-4 text-[13px]">
            <p className="text-ink-secondary">
              {confirmAction.newStatus === "verified" ? (
                <>
                  Only confirm if you see{" "}
                  <strong>{formatPKR(confirmAction.payment.amount)}</strong>{" "}
                  {confirmAction.payment.transaction_reference
                    ? `(ref ${confirmAction.payment.transaction_reference}) `
                    : ""}
                  inside your {METHOD_LABELS[confirmAction.payment.payment_method]} or bank app.
                </>
              ) : (
                <>
                  This marks{" "}
                  <strong>{formatPKR(confirmAction.payment.amount)}</strong> for order #
                  {confirmAction.payment.orders?.order_number || ""} as not received.
                </>
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="h-9 rounded-lg border border-black/[0.1] px-4 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeVerifyPayment}
                className={`h-9 rounded-lg px-4 font-medium text-white ${
                  confirmAction.newStatus === "verified"
                    ? "bg-brand hover:bg-brand-hover"
                    : "bg-rose-700 hover:bg-rose-800"
                }`}
              >
                {confirmAction.newStatus === "verified"
                  ? "Yes, payment received"
                  : "Yes, not received"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
