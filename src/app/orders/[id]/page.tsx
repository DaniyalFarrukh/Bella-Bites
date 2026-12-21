"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ChefHat, CreditCard, Plus, Printer, RotateCcw, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { formatPKR } from "@/lib/domain/calculations";
import { canTransitionOrderStatus } from "@/lib/domain/workflows";
import type {
  Addon,
  MenuItem,
  Order,
  OrderItem,
  OrderStatus,
  Payment,
  PaymentMethod,
  StaffRole,
} from "@/types/database";

function OrderDetailsContent() {
  const params = useParams();
  const orderId = String(params.id);

  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [role, setRole] = useState<StaffRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");

  const [addItemOpen, setAddItemOpen] = useState(false);
  const [selectedMenuId, setSelectedMenuId] = useState("");
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [addQty, setAddQty] = useState(1);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>("cash");
  const [refundReason, setRefundReason] = useState("");

  const canManageOrder = role === "admin" || role === "manager" || role === "cashier" || role === "waiter";
  const canPrep = canManageOrder || role === "kitchen";
  const canRefund = role === "admin" || role === "manager";

  const loadOrder = useCallback(async () => {
    try {
      setError(null);
      const supabase = createClient();
      const { data: authData } = await supabase.auth.getUser();
      if (authData.user) {
        const { data: prof } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", authData.user.id)
          .maybeSingle();
        if (prof?.role) setRole(prof.role as StaffRole);
      }
      const [orderRes, itemsRes, paymentsRes, menuRes, addonRes] = await Promise.all([
        supabase
          .from("orders")
          .select("*, restaurant_tables(table_number, section), riders(full_name, phone)")
          .eq("id", orderId)
          .single(),
        supabase
          .from("order_items")
          .select("*, order_item_addons(*)")
          .eq("order_id", orderId)
          .order("created_at"),
        supabase.from("payments").select("*").eq("order_id", orderId).order("paid_at", { ascending: false }),
        supabase
          .from("menu_items")
          .select("*, menu_variants(*)")
          .eq("is_available", true)
          .eq("is_active", true)
          .order("name"),
        supabase.from("addons").select("*").eq("is_active", true).eq("is_available", true).order("name"),
      ]);
      if (orderRes.error) throw orderRes.error;
      setOrder(orderRes.data as Order);
      setItems((itemsRes.data || []) as OrderItem[]);
      setPayments((paymentsRes.data || []) as Payment[]);
      setMenuItems((menuRes.data || []) as MenuItem[]);
      setAddons((addonRes.data || []) as Addon[]);
      setPayAmount(String(orderRes.data.balance_due || orderRes.data.total_amount));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load order details");
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const updateOrderStatus = async (next: OrderStatus) => {
    if (!order || !canTransitionOrderStatus(order.status, next) || next === "cancelled") return;
    setBusy(true);
    try {
      setError(null);
      const supabase = createClient();
      const patch: Record<string, unknown> = { status: next };
      if (next === "ready") {
        patch.ready_at = new Date().toISOString();
        patch.kitchen_status = "ready";
      }
      if (next === "completed") patch.completed_at = new Date().toISOString();
      const { error: err } = await supabase.from("orders").update(patch).eq("id", order.id);
      if (err) throw err;

      if (next === "completed" && order.table_id) {
        await supabase.from("restaurant_tables").update({ status: "cleaning" }).eq("id", order.table_id);
      }

      setNotice(`Order status updated to ${next.toUpperCase()}.`);
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update status");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setBusy(true);
    try {
      setError(null);
      const supabase = createClient();
      const { data, error: err } = await supabase.rpc("cancel_order_atomic", {
        p_order_id: order.id,
        p_reason: cancelReason.trim() || null,
      });
      if (err) throw err;
      setCancelOpen(false);
      setCancelReason("");
      const wastageCount = Number(data?.wastage_logged || 0);
      setNotice(
        wastageCount > 0
          ? `Order cancelled. Logged ${wastageCount} prepared item(s) as wastage without duplicating stock deduction.`
          : "Order cancelled."
      );
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to cancel order");
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareInventory = async () => {
    if (!order) return;
    setBusy(true);
    try {
      setError(null);
      const supabase = createClient();
      const { data, error: err } = await supabase.rpc("record_kitchen_preparation", {
        p_order_id: order.id,
        p_order_item_ids: null,
        p_notes: "Started from Order Details",
      });
      if (err) throw err;
      setNotice(
        `Prepared ${data?.items_processed ?? 0} item(s). Created ${data?.stock_movements_created ?? 0} stock ledger deduction(s).`
      );
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Stock deduction failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setBusy(true);
    try {
      setError(null);
      const supabase = createClient();
      const amt = Number(payAmount);
      if (!amt || amt <= 0) throw new Error("Amount must be greater than 0");

      const { data, error: err } = await supabase.rpc("record_order_payment_atomic", {
        p_order_id: order.id,
        p_payment_method: payMethod,
        p_amount: amt,
        p_tx_ref: payRef.trim() || null,
        p_notes: payNotes.trim() || null,
      });
      if (err) throw err;

      setPayOpen(false);
      setPayRef("");
      setPayNotes("");
      setNotice(
        data?.status === "verified"
          ? `Cash payment of ${formatPKR(amt)} recorded & verified.`
          : `${payMethod.toUpperCase()} payment of ${formatPKR(amt)} added to manual verification queue.`
      );
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRecordRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setBusy(true);
    try {
      setError(null);
      const amt = Number(refundAmount);
      if (!amt || amt <= 0) throw new Error("Refund amount must be greater than 0");
      if (!refundReason.trim()) throw new Error("Please enter a reason for this refund");

      const supabase = createClient();
      const { error: err } = await supabase.rpc("record_refund_atomic", {
        p_order_id: order.id,
        p_amount: amt,
        p_method: refundMethod,
        p_reason: refundReason.trim(),
      });
      if (err) throw err;

      setRefundOpen(false);
      setRefundAmount("");
      setRefundReason("");
      setNotice(`Refund of ${formatPKR(amt)} recorded.`);
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Refund failed");
    } finally {
      setBusy(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || !selectedMenuId) return;
    const menuItem = menuItems.find((m) => m.id === selectedMenuId);
    if (!menuItem) return;
    setBusy(true);
    try {
      setError(null);
      const supabase = createClient();
      const { error: err } = await supabase.rpc("add_order_item_atomic", {
        p_order_id: order.id,
        p_menu_item_id: menuItem.id,
        p_variant_id: selectedVariantId || null,
        p_quantity: addQty,
        p_addon_ids: selectedAddonIds.length > 0 ? selectedAddonIds : null,
        p_special_instructions: null,
      });
      if (err) throw err;

      setAddItemOpen(false);
      setAddQty(1);
      setSelectedVariantId("");
      setSelectedAddonIds([]);
      setNotice(`Added ${addQty}x ${menuItem.name} as a new kitchen batch.`);
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add item");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <AppShell title="Order Details">
        <LoadingState />
      </AppShell>
    );
  }

  if (!order) {
    return (
      <AppShell title="Order Not Found">
        <ErrorBanner message={error || "Order not found"} />
      </AppShell>
    );
  }

  return (
    <AppShell
      title={`Order #${order.order_number}`}
      subtitle={`Invoice ${order.invoice_number} • ${order.order_type.replace("_", " ").toUpperCase()}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/orders"
            className="inline-flex items-center gap-1 rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-xs font-semibold text-[#181817]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </Link>
          <Link
            href={`/orders/${order.id}/receipt`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#C9331A]/30 bg-white px-3 py-2 text-xs font-semibold text-[#C9331A] hover:bg-[#F1F0EC]"
          >
            <Printer className="h-3.5 w-3.5" /> Print / Reprint Receipt
          </Link>
          {canManageOrder && !["completed", "cancelled"].includes(order.status) && (
            <button
              type="button"
              onClick={() => setAddItemOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#181817] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2F2E2C]"
            >
              <Plus className="h-3.5 w-3.5" /> Add Item
            </button>
          )}
        </div>
      }
    >
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {/* Status Header */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-black/[0.08] bg-white p-4">
            <div>
              <div className="text-[10px] font-semibold uppercase text-[#84817B]">Order</div>
              <StatusBadge status={order.status} />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-[#84817B]">Kitchen</div>
              <StatusBadge status={order.kitchen_status} />
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase text-[#84817B]">Payment</div>
              <StatusBadge status={order.payment_status} />
            </div>
            {order.order_type === "delivery" && (
              <div>
                <div className="text-[10px] font-semibold uppercase text-[#84817B]">Delivery</div>
                <StatusBadge status={order.delivery_status} />
              </div>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {canPrep && items.some((i) => !i.inventory_deducted) && order.status !== "cancelled" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePrepareInventory}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  <ChefHat className="h-3.5 w-3.5" /> Start Prep &amp; Deduct Stock
                </button>
              )}
              {canPrep && order.status === "preparing" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => updateOrderStatus("ready")}
                  className="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Mark Ready
                </button>
              )}
              {canManageOrder && order.status === "ready" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => updateOrderStatus("completed")}
                  className="rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Complete Order
                </button>
              )}
              {canManageOrder && !["completed", "cancelled"].includes(order.status) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCancelOpen(true)}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
            </div>
          </div>

          {/* Items Table */}
          <div className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white">
            <div className="border-b border-black/[0.08] px-4 py-3 text-sm font-semibold text-[#181817]">
              Order Items
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F7F5] text-[#84817B]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Item</th>
                  <th className="px-4 py-2.5 font-semibold">Batch</th>
                  <th className="px-4 py-2.5 font-semibold">Qty</th>
                  <th className="px-4 py-2.5 font-semibold">Inventory</th>
                  <th className="px-4 py-2.5 font-semibold">Kitchen</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#181817]">
                        {item.item_name_snapshot}
                        {item.variant_name_snapshot ? ` — ${item.variant_name_snapshot}` : ""}
                      </div>
                      {(item.order_item_addons || []).map((a) => (
                        <div key={a.id} className="mt-0.5 text-[11px] text-[#84817B]">
                          + {a.quantity}x {a.addon_name_snapshot} ({formatPKR(a.line_total)})
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3 text-[#84817B]">#{item.kitchen_batch}</td>
                    <td className="px-4 py-3 font-semibold">{item.quantity}</td>
                    <td className="px-4 py-3">
                      {item.inventory_deducted ? (
                        <span className="text-[11px] font-semibold text-emerald-700">Deducted</span>
                      ) : (
                        <span className="text-[11px] font-semibold text-amber-700">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={item.kitchen_status} /></td>
                    <td className="px-4 py-3 text-right font-semibold">{formatPKR(item.line_subtotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Payment History */}
          <div className="rounded-2xl border border-black/[0.08] bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#181817]">Payments</h3>
              <div className="flex items-center gap-2">
                {canRefund && Number(order.paid_amount) > Number(order.refunded_amount || 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRefundAmount(
                        String(Math.max(0, Number(order.paid_amount) - Number(order.refunded_amount || 0)))
                      );
                      setRefundOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Issue Refund
                  </button>
                )}
                {canManageOrder && order.status !== "cancelled" && Number(order.balance_due) > 0 && (
                  <button
                    type="button"
                    onClick={() => setPayOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <CreditCard className="h-3.5 w-3.5" /> Record Payment
                  </button>
                )}
              </div>
            </div>
            {payments.length === 0 ? (
              <p className="py-4 text-xs text-[#84817B]">No payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-black/[0.05]">
                {payments.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={p.payment_method} />
                        <StatusBadge status={p.status} />
                        {p.transaction_reference && (
                          <span className="font-mono text-[11px] text-[#84817B]">
                            Ref: {p.transaction_reference}
                          </span>
                        )}
                      </div>
                      {p.notes && <p className="mt-1 text-[11px] text-[#84817B]">{p.notes}</p>}
                    </div>
                    <div className="font-semibold text-[#181817]">{formatPKR(p.amount)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Summary */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-black/[0.08] bg-white p-5">
            <h3 className="mb-3 text-sm font-semibold text-[#181817]">Bill Summary</h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#84817B]">Subtotal</span>
                <span className="font-semibold">{formatPKR(order.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#84817B]">Discount</span>
                <span className="font-semibold">-{formatPKR(order.discount_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#84817B]">Tax ({order.tax_rate_percent}%)</span>
                <span className="font-semibold">{formatPKR(order.tax_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#84817B]">Delivery Fee</span>
                <span className="font-semibold">{formatPKR(order.delivery_fee)}</span>
              </div>
              <div className="flex justify-between border-t border-black/[0.08] pt-2 text-sm font-semibold">
                <span>Total</span>
                <span>{formatPKR(order.total_amount)}</span>
              </div>
              <div className="flex justify-between text-emerald-700">
                <span>Verified Paid</span>
                <span className="font-semibold">{formatPKR(order.paid_amount)}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-rose-700">
                <span>Outstanding Balance</span>
                <span>{formatPKR(order.balance_due)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-black/[0.08] bg-white p-5 text-xs">
            <h3 className="mb-2 text-sm font-semibold text-[#181817]">Customer &amp; Fulfillment</h3>
            <div className="space-y-1.5 text-[#595753]">
              <p><strong>Customer:</strong> {order.customer_name || "Walk-in"}</p>
              <p><strong>Phone:</strong> {order.customer_phone || "—"}</p>
              {order.restaurant_tables?.table_number && (
                <p><strong>Table:</strong> {order.restaurant_tables.table_number} ({order.restaurant_tables.section})</p>
              )}
              {order.delivery_address && (
                <p><strong>Address:</strong> {order.delivery_address}</p>
              )}
              {order.riders?.full_name && (
                <p><strong>Rider:</strong> {order.riders.full_name} ({order.riders.phone})</p>
              )}
              {order.special_instructions && (
                <p><strong>Notes:</strong> {order.special_instructions}</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Record Payment Modal */}
      <Modal
        open={payOpen}
        title="Record Payment"
        subtitle="Digital payments (Easypaisa / JazzCash / Bank) remain Pending Verification until a manager checks the provider records."
        onClose={() => setPayOpen(false)}
      >
        <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Payment Method</label>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            >
              <option value="cash">Cash (Verified immediately)</option>
              <option value="easypaisa">Easypaisa (Pending Verification)</option>
              <option value="jazzcash">JazzCash (Pending Verification)</option>
              <option value="bank_transfer">Bank Transfer (Pending Verification)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Amount (PKR)</label>
            <input
              type="number"
              required
              min="1"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Transaction Reference (if digital)</label>
            <input
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="EP-... or JC-..."
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Notes</label>
            <input
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPayOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : "Save Payment"}</button>
          </div>
        </form>
      </Modal>

      {/* Add Item to Open Order Modal */}
      <Modal
        open={addItemOpen}
        title="Add Item to Open Order"
        subtitle="New items are sent to the kitchen as a separate batch without duplicating previous stock deductions."
        onClose={() => setAddItemOpen(false)}
      >
        <form onSubmit={handleAddItem} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Menu Item</label>
            <select
              required
              value={selectedMenuId}
              onChange={(e) => {
                setSelectedMenuId(e.target.value);
                const found = menuItems.find((m) => m.id === e.target.value);
                const firstVar = found?.menu_variants?.find((v) => v.is_available);
                setSelectedVariantId(firstVar?.id || "");
              }}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            >
              <option value="">Select item...</option>
              {menuItems.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({formatPKR(m.base_price)})
                </option>
              ))}
            </select>
          </div>
          {(() => {
            const selected = menuItems.find((m) => m.id === selectedMenuId);
            const variants = selected?.menu_variants?.filter((v) => v.is_available) || [];
            if (variants.length === 0) return null;
            return (
              <div>
                <label className="mb-1 block font-semibold">Size / Variant</label>
                <select
                  required
                  value={selectedVariantId}
                  onChange={(e) => setSelectedVariantId(e.target.value)}
                  className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
                >
                  {variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({formatPKR(v.price)})
                    </option>
                  ))}
                </select>
              </div>
            );
          })()}
          <div>
            <label className="mb-1 block font-semibold">Quantity</label>
            <input
              type="number"
              min="1"
              value={addQty}
              onChange={(e) => setAddQty(Math.max(1, Number(e.target.value)))}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          {addons.length > 0 && (
            <div>
              <label className="mb-1 block font-semibold">Add-ons (optional)</label>
              <div className="flex flex-wrap gap-1.5">
                {addons.map((a) => {
                  const active = selectedAddonIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() =>
                        setSelectedAddonIds((prev) =>
                          prev.includes(a.id) ? prev.filter((id) => id !== a.id) : [...prev, a.id]
                        )
                      }
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                        active
                          ? "border-[#C9331A] bg-[#FDF2F0] text-[#A82712]"
                          : "border-black/[0.08] bg-[#F7F7F5] text-[#595753]"
                      }`}
                    >
                      + {a.name} ({formatPKR(a.price)})
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddItemOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Adding..." : "Add to Bill & Kitchen"}</button>
          </div>
        </form>
      </Modal>

      {/* Cancel Order Confirmation Modal */}
      <Modal
        open={cancelOpen}
        title={`Cancel order #${order.order_number}?`}
        subtitle={
          items.some((i) => i.inventory_deducted)
            ? "Some items were already prepared — cancelling will log them as wastage without deducting raw stock twice."
            : "No ingredients were deducted yet. Cancelling will release the table and close any rider assignment."
        }
        onClose={() => setCancelOpen(false)}
      >
        <form onSubmit={handleConfirmCancel} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Reason (optional)</label>
            <input
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Customer changed mind"
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCancelOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Keep Order</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-rose-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Cancelling..." : "Yes, Cancel Order"}</button>
          </div>
        </form>
      </Modal>

      {/* Issue Refund Modal (Admin / Manager only) */}
      <Modal
        open={refundOpen}
        title={`Issue refund — #${order.order_number}`}
        subtitle="Refunds preserve original payment history and adjust order balance."
        onClose={() => setRefundOpen(false)}
      >
        <form onSubmit={handleRecordRefund} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-semibold">Refund Amount (PKR)</label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={refundAmount}
              onChange={(e) => setRefundAmount(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold">Refund Method</label>
            <select
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            >
              <option value="cash">Cash</option>
              <option value="easypaisa">Easypaisa</option>
              <option value="jazzcash">JazzCash</option>
              <option value="bank_transfer">Bank Transfer</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Reason *</label>
            <input
              required
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Explain why the refund is issued"
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setRefundOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-rose-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : "Confirm Refund"}</button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}

export default function OrderDetailsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F7F5]" />}>
      <OrderDetailsContent />
    </Suspense>
  );
}
