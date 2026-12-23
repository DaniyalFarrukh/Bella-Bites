"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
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
  const searchParams = useSearchParams();
  const orderId = String(params.id);
  const autoOpenPay = searchParams.get("pay") === "1";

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
      const pref = orderRes.data.preferred_payment_method as PaymentMethod | null;
      if (pref && pref !== "mixed") {
        setPayMethod(pref);
      }
      if (
        autoOpenPay &&
        orderRes.data.status !== "cancelled" &&
        Number(orderRes.data.balance_due) > 0
      ) {
        setPayOpen(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load order details");
    } finally {
      setLoading(false);
    }
  }, [orderId, autoOpenPay]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const updateOrderStatus = async (next: OrderStatus) => {
    if (!order || !canTransitionOrderStatus(order.status, next) || next === "cancelled") return;
    if (next === "completed" && Number(order.balance_due) > 0) {
      setError(`Take payment of ${formatPKR(order.balance_due)} before completing this order.`);
      setPayOpen(true);
      return;
    }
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

  const placeLabel =
    order.order_type === "dine_in"
      ? order.restaurant_tables?.table_number
        ? `Table ${order.restaurant_tables.table_number}`
        : "Dine-in"
      : order.order_type === "delivery"
        ? "Delivery"
        : "Takeaway";

  const hasMultipleBatches = items.some((i) => Number(i.kitchen_batch || 1) > 1);
  const balanceDue = Number(order.balance_due || 0);
  const isPaid = balanceDue <= 0 && order.status !== "cancelled";

  const methodLabel = (method: PaymentMethod) => {
    if (method === "cash") return "Cash";
    if (method === "card") return "Card";
    if (method === "easypaisa") return "Easypaisa";
    if (method === "jazzcash") return "JazzCash";
    if (method === "bank_transfer") return "Bank transfer";
    return method;
  };

  return (
    <AppShell
      title={`${placeLabel} · #${order.order_number}`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/orders"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-[#181817] hover:bg-[#F1F0EC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Orders
          </Link>
          <Link
            href={`/orders/${order.id}/receipt`}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-[#181817] hover:bg-[#F1F0EC]"
          >
            <Printer className="h-3.5 w-3.5 text-[#595753]" /> Print bill
          </Link>
          {canManageOrder && !["completed", "cancelled"].includes(order.status) && (
            <button
              type="button"
              onClick={() => setAddItemOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white hover:bg-[#AE2912]"
            >
              <Plus className="h-4 w-4" /> Add item
            </button>
          )}
        </div>
      }
    >
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} />
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left: Status, Items, Payments */}
        <div className="space-y-4 lg:col-span-2">
          {/* Status & Next Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] bg-white px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge status={order.status} />
              {order.order_type === "delivery" && order.delivery_status && (
                <StatusBadge status={order.delivery_status} />
              )}
              <span className="text-[12px] text-[#84817B]">
                {order.invoice_number}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canPrep && items.some((i) => !i.inventory_deducted) && order.status !== "cancelled" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePrepareInventory}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
                >
                  <ChefHat className="h-4 w-4" /> Start cooking
                </button>
              )}
              {canPrep && order.status === "preparing" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => updateOrderStatus("ready")}
                  className="inline-flex h-9 items-center rounded-lg bg-[#C9331A] px-3.5 text-[13px] font-medium text-white hover:bg-[#AE2912] disabled:opacity-50"
                >
                  Mark ready
                </button>
              )}
              {canManageOrder && order.status === "ready" && (
                balanceDue > 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPayOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 text-[13px] font-medium text-amber-800 hover:bg-amber-100"
                  >
                    <CreditCard className="h-4 w-4" /> Take payment to complete
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => updateOrderStatus("completed")}
                    className="inline-flex h-9 items-center rounded-lg bg-emerald-700 px-3.5 text-[13px] font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Complete order
                  </button>
                )
              )}
              {canManageOrder && !["completed", "cancelled"].includes(order.status) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCancelOpen(true)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-3 text-[13px] font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" /> Cancel
                </button>
              )}
            </div>
          </div>

          {/* Items */}
          <section className="rounded-xl border border-black/[0.08] bg-white">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-4 py-3">
              <h2 className="text-[14px] font-semibold text-[#181817]">
                Items ({items.reduce((sum, i) => sum + Number(i.quantity || 0), 0)})
              </h2>
              {canManageOrder && !["completed", "cancelled"].includes(order.status) && (
                <button
                  type="button"
                  onClick={() => setAddItemOpen(true)}
                  className="text-[13px] font-medium text-[#C9331A] hover:underline"
                >
                  + Add more
                </button>
              )}
            </div>
            <div className="divide-y divide-black/[0.06]">
              {items.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[14px] text-[#181817]">
                      <span className="font-semibold tabular-nums">{item.quantity}×</span>
                      <span className="font-medium">
                        {item.item_name_snapshot}
                        {item.variant_name_snapshot ? ` (${item.variant_name_snapshot})` : ""}
                      </span>
                      {hasMultipleBatches && (
                        <span className="rounded bg-[#F4F3F0] px-1.5 py-0.5 text-[11px] text-[#595753]">
                          Batch {item.kitchen_batch}
                        </span>
                      )}
                      {!item.inventory_deducted && order.status !== "cancelled" && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                          Stock pending
                        </span>
                      )}
                    </div>
                    {(item.order_item_addons || []).length > 0 && (
                      <div className="mt-1 space-y-0.5 pl-6 text-[12px] text-[#84817B]">
                        {(item.order_item_addons || []).map((a) => (
                          <div key={a.id}>
                            + {a.quantity}× {a.addon_name_snapshot} ({formatPKR(a.line_total)})
                          </div>
                        ))}
                      </div>
                    )}
                    {item.special_instructions && (
                      <p className="mt-1 pl-6 text-[12px] text-amber-800">
                        Note: {item.special_instructions}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[14px] font-medium tabular-nums text-[#181817]">
                      {formatPKR(item.line_subtotal)}
                    </div>
                    {item.kitchen_status !== order.status && (
                      <div className="mt-0.5 text-[11px] capitalize text-[#84817B]">
                        {item.kitchen_status}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Payments */}
          <section className="rounded-xl border border-black/[0.08] bg-white px-4 py-3.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[#181817]">Payments</h2>
              {canRefund && Number(order.paid_amount) > Number(order.refunded_amount || 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setRefundAmount(
                      String(Math.max(0, Number(order.paid_amount) - Number(order.refunded_amount || 0)))
                    );
                    setRefundOpen(true);
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium text-rose-700 hover:bg-rose-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Refund
                </button>
              )}
            </div>
            {payments.length === 0 ? (
              <p className="py-2 text-[13px] text-[#84817B]">No payment recorded yet.</p>
            ) : (
              <div className="divide-y divide-black/[0.06]">
                {payments.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[13px]">
                        <span className="font-medium text-[#181817]">
                          {methodLabel(p.payment_method)}
                        </span>
                        <span
                          className={`text-[12px] font-medium ${
                            p.status === "verified"
                              ? "text-emerald-700"
                              : p.status === "failed"
                                ? "text-rose-700"
                                : "text-amber-700"
                          }`}
                        >
                          {p.status === "verified"
                            ? "Verified"
                            : p.status === "pending_verification"
                              ? "To verify"
                              : p.status === "failed"
                                ? "Not received"
                                : p.status.replace(/_/g, " ")}
                        </span>
                        {p.transaction_reference && (
                          <span className="font-mono text-[12px] text-[#84817B]">
                            #{p.transaction_reference}
                          </span>
                        )}
                      </div>
                      {p.notes && <p className="mt-0.5 text-[12px] text-[#84817B]">{p.notes}</p>}
                    </div>
                    <div className="text-[14px] font-medium tabular-nums text-[#181817]">
                      {formatPKR(p.amount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Bill & Customer */}
        <div className="space-y-4">
          <section className="rounded-xl border border-black/[0.08] bg-white p-4">
            <h2 className="mb-3 text-[14px] font-semibold text-[#181817]">Bill</h2>
            <div className="space-y-2 text-[13px]">
              <div className="flex justify-between text-[#595753]">
                <span>Subtotal</span>
                <span className="tabular-nums text-[#181817]">{formatPKR(order.subtotal)}</span>
              </div>
              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between text-[#595753]">
                  <span>Discount</span>
                  <span className="tabular-nums text-emerald-700">
                    -{formatPKR(order.discount_amount)}
                  </span>
                </div>
              )}
              {Number(order.tax_amount) > 0 && (
                <div className="flex justify-between text-[#595753]">
                  <span>Tax ({order.tax_rate_percent}%)</span>
                  <span className="tabular-nums text-[#181817]">{formatPKR(order.tax_amount)}</span>
                </div>
              )}
              {Number(order.delivery_fee) > 0 && (
                <div className="flex justify-between text-[#595753]">
                  <span>Delivery fee</span>
                  <span className="tabular-nums text-[#181817]">{formatPKR(order.delivery_fee)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-black/[0.08] pt-2.5 text-[16px] font-semibold text-[#181817]">
                <span>Total</span>
                <span className="tabular-nums">{formatPKR(order.total_amount)}</span>
              </div>
              <div className="flex justify-between text-[#595753]">
                <span>Paid</span>
                <span className="tabular-nums font-medium text-emerald-700">
                  {formatPKR(order.paid_amount)}
                </span>
              </div>
              {isPaid ? (
                <div className="mt-1 rounded-lg bg-emerald-50 px-3 py-2 text-center text-[13px] font-semibold text-emerald-800">
                  Paid in full
                </div>
              ) : (
                order.status !== "cancelled" && (
                  <div className="flex justify-between pt-1 text-[14px] font-semibold text-[#C9331A]">
                    <span>Balance due</span>
                    <span className="tabular-nums">{formatPKR(balanceDue)}</span>
                  </div>
                )
              )}
            </div>

            {canManageOrder && order.status !== "cancelled" && balanceDue > 0 && (
              <button
                type="button"
                onClick={() => setPayOpen(true)}
                className="mt-4 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#C9331A] text-[13px] font-semibold text-white hover:bg-[#AE2912]"
              >
                <CreditCard className="h-4 w-4" /> Take payment
              </button>
            )}
          </section>

          <section className="rounded-xl border border-black/[0.08] bg-white p-4 text-[13px]">
            <h2 className="mb-2.5 text-[14px] font-semibold text-[#181817]">Details</h2>
            <div className="space-y-1.5 text-[#595753]">
              <div className="font-medium text-[#181817]">
                {order.customer_name || "Walk-in guest"}
              </div>
              {order.customer_phone && (
                <div>
                  <a
                    href={`tel:${order.customer_phone}`}
                    className="text-[#C9331A] hover:underline"
                  >
                    {order.customer_phone}
                  </a>
                </div>
              )}
              {order.restaurant_tables?.table_number && (
                <div>
                  Table {order.restaurant_tables.table_number}
                  {order.restaurant_tables.section ? ` · ${order.restaurant_tables.section}` : ""}
                </div>
              )}
              {order.delivery_address && <div>{order.delivery_address}</div>}
              {order.riders?.full_name && (
                <div className="pt-1">
                  Rider: <span className="font-medium text-[#181817]">{order.riders.full_name}</span>
                  {order.riders.phone ? (
                    <>
                      {" · "}
                      <a href={`tel:${order.riders.phone}`} className="text-[#C9331A] hover:underline">
                        {order.riders.phone}
                      </a>
                    </>
                  ) : null}
                </div>
              )}
              {order.special_instructions && (
                <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">
                  {order.special_instructions}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Record Payment Modal */}
      <Modal
        open={payOpen}
        title="Take payment"
        subtitle="Switch the method if the customer changed from cash to card or online. Cash is marked paid immediately."
        onClose={() => setPayOpen(false)}
      >
        <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
          <div>
            <label className="mb-1.5 block font-semibold">Payment method</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(
                [
                  { id: "cash", label: "Cash" },
                  { id: "card", label: "Card" },
                  { id: "easypaisa", label: "Easypaisa" },
                  { id: "jazzcash", label: "JazzCash" },
                  { id: "bank_transfer", label: "Bank transfer" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPayMethod(m.id)}
                  className={`h-10 rounded-xl border text-[13px] font-semibold transition-colors ${
                    payMethod === m.id
                      ? "border-[#C9331A] bg-[#C9331A] text-white"
                      : "border-black/[0.1] bg-white text-[#181817] hover:bg-[#F7F7F5]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1 block font-semibold">Amount (PKR)</label>
            <input
              type="number"
              required
              min="1"
              step="0.01"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          {payMethod !== "cash" && (
            <div>
              <label className="mb-1 block font-semibold">
                {payMethod === "card" ? "Slip / approval code (optional)" : "Reference number"}
              </label>
              <input
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder={payMethod === "card" ? "Last 4 digits or approval #" : "EP-... or JC-..."}
                className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block font-semibold">Note (optional)</label>
            <input
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full rounded-xl border border-black/[0.08] px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPayOpen(false)} className="rounded-xl border border-black/[0.08] px-4 py-2 font-semibold">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-xl bg-[#C9331A] px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : "Save payment"}</button>
          </div>
        </form>
      </Modal>

      {/* Add Item to Open Order Modal */}
      <Modal
        open={addItemOpen}
        title="Add item"
        subtitle="Adds to this bill and sends it straight to the kitchen."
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
              <option value="card">Card</option>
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
