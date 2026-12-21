"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ChefHat, CreditCard, Plus, Printer, XCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { formatPKR } from "@/lib/domain/calculations";
import { canTransitionOrderStatus } from "@/lib/domain/workflows";
import type {
  MenuItem,
  Order,
  OrderItem,
  OrderStatus,
  Payment,
  PaymentMethod,
} from "@/types/database";

function OrderDetailsContent() {
  const params = useParams();
  const orderId = String(params.id);

  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("cash");
  const [payRef, setPayRef] = useState("");
  const [payNotes, setPayNotes] = useState("");

  const [addItemOpen, setAddItemOpen] = useState(false);
  const [selectedMenuId, setSelectedMenuId] = useState("");
  const [addQty, setAddQty] = useState(1);

  const loadOrder = useCallback(async () => {
    try {
      setError(null);
      const supabase = createClient();
      const [orderRes, itemsRes, paymentsRes, menuRes] = await Promise.all([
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
        supabase.from("menu_items").select("*").eq("is_available", true).eq("is_active", true).order("name"),
      ]);
      if (orderRes.error) throw orderRes.error;
      setOrder(orderRes.data as Order);
      setItems((itemsRes.data || []) as OrderItem[]);
      setPayments((paymentsRes.data || []) as Payment[]);
      setMenuItems((menuRes.data || []) as MenuItem[]);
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
    if (!order || !canTransitionOrderStatus(order.status, next)) return;
    try {
      setError(null);
      const supabase = createClient();
      const patch: Record<string, unknown> = { status: next };
      if (next === "ready") patch.ready_at = new Date().toISOString();
      if (next === "completed") patch.completed_at = new Date().toISOString();
      if (next === "cancelled") {
        patch.cancelled_at = new Date().toISOString();
        patch.kitchen_status = "cancelled";
        if (order.order_type === "delivery") patch.delivery_status = "cancelled";
      }
      const { error: err } = await supabase.from("orders").update(patch).eq("id", order.id);
      if (err) throw err;

      // If dine-in completed, mark table for cleaning
      if (next === "completed" && order.table_id) {
        await supabase.from("restaurant_tables").update({ status: "cleaning" }).eq("id", order.table_id);
      }

      setNotice(`Order status updated to ${next.toUpperCase()}.`);
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update status");
    }
  };

  const handlePrepareInventory = async () => {
    if (!order) return;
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
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    try {
      setError(null);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const amt = Number(payAmount);
      if (!amt || amt <= 0) throw new Error("Amount must be greater than 0");

      const status =
        payMethod === "cash" ? "verified" : "pending_verification";

      const { error: err } = await supabase.from("payments").insert({
        order_id: order.id,
        payment_method: payMethod,
        amount: amt,
        transaction_reference: payRef.trim() || null,
        status,
        received_by_staff_id: user?.id || null,
        verified_by: status === "verified" ? user?.id || null : null,
        verified_at: status === "verified" ? new Date().toISOString() : null,
        notes: payNotes.trim() || null,
      });
      if (err) throw err;

      if (status === "verified") {
        const newPaid = Number(order.paid_amount) + amt;
        const newDue = Math.max(0, Number(order.total_amount) - newPaid);
        await supabase
          .from("orders")
          .update({
            paid_amount: newPaid,
            balance_due: newDue,
            payment_status: newDue === 0 ? "verified" : "partially_paid",
          })
          .eq("id", order.id);
      } else {
        await supabase
          .from("orders")
          .update({ payment_status: "pending_verification" })
          .eq("id", order.id);
      }

      setPayOpen(false);
      setPayRef("");
      setPayNotes("");
      setNotice(
        status === "verified"
          ? `Cash payment of ${formatPKR(amt)} recorded & verified.`
          : `${payMethod.toUpperCase()} payment of ${formatPKR(amt)} added to manual verification queue.`
      );
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Payment failed");
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || !selectedMenuId) return;
    const menuItem = menuItems.find((m) => m.id === selectedMenuId);
    if (!menuItem) return;
    try {
      setError(null);
      const supabase = createClient();
      const maxBatch = Math.max(0, ...items.map((i) => i.kitchen_batch || 1));
      const newSubtotal = Number(menuItem.base_price) * addQty;
      const { error: err } = await supabase.from("order_items").insert({
        order_id: order.id,
        menu_item_id: menuItem.id,
        item_name_snapshot: menuItem.name,
        unit_price_snapshot: menuItem.base_price,
        quantity: addQty,
        kitchen_status: "new",
        kitchen_batch: maxBatch + 1,
        line_subtotal: newSubtotal,
        sent_to_kitchen_at: new Date().toISOString(),
      });
      if (err) throw err;

      // Recalculate order total
      const updatedSub = Number(order.subtotal) + newSubtotal;
      const updatedTax = Math.round(Math.max(updatedSub - Number(order.discount_amount), 0) * (Number(order.tax_rate_percent) / 100));
      const updatedTotal = Math.max(updatedSub - Number(order.discount_amount), 0) + updatedTax + Number(order.delivery_fee);
      await supabase
        .from("orders")
        .update({
          subtotal: updatedSub,
          tax_amount: updatedTax,
          total_amount: updatedTotal,
          balance_due: Math.max(0, updatedTotal - Number(order.paid_amount)),
          kitchen_status: "new",
        })
        .eq("id", order.id);

      setAddItemOpen(false);
      setAddQty(1);
      setNotice(`Added ${addQty}x ${menuItem.name} as a new kitchen batch.`);
      await loadOrder();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add item");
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
          {!["completed", "cancelled"].includes(order.status) && (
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
              {items.some((i) => !i.inventory_deducted) && order.status !== "cancelled" && (
                <button
                  type="button"
                  onClick={handlePrepareInventory}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <ChefHat className="h-3.5 w-3.5" /> Start Prep &amp; Deduct Stock
                </button>
              )}
              {order.status === "preparing" && (
                <button
                  type="button"
                  onClick={() => updateOrderStatus("ready")}
                  className="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Mark Ready
                </button>
              )}
              {order.status === "ready" && (
                <button
                  type="button"
                  onClick={() => updateOrderStatus("completed")}
                  className="rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Complete Order
                </button>
              )}
              {!["completed", "cancelled"].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => updateOrderStatus("cancelled")}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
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
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#181817]">Payments</h3>
              <button
                type="button"
                onClick={() => setPayOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#C9331A] px-3 py-1.5 text-xs font-semibold text-white"
              >
                <CreditCard className="h-3.5 w-3.5" /> Record Payment
              </button>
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
            <button type="submit" className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white">Save Payment</button>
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
              onChange={(e) => setSelectedMenuId(e.target.value)}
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
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddItemOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white">Add to Bill &amp; Kitchen</button>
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
