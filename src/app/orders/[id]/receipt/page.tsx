"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatPKR } from "@/lib/domain/calculations";
import type { Order, OrderItem, RestaurantSettings } from "@/types/database";

function ReceiptContent() {
  const params = useParams();
  const orderId = String(params.id);

  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      const supabase = createClient();
      const [oRes, iRes, sRes] = await Promise.all([
        supabase
          .from("orders")
          .select("*, restaurant_tables(table_number)")
          .eq("id", orderId)
          .single(),
        supabase
          .from("order_items")
          .select("*, order_item_addons(*)")
          .eq("order_id", orderId)
          .order("created_at"),
        supabase.from("restaurant_settings").select("*").eq("id", 1).maybeSingle(),
      ]);
      if (oRes.data) setOrder(oRes.data as Order);
      if (iRes.data) setItems(iRes.data as OrderItem[]);
      if (sRes.data) setSettings(sRes.data as RestaurantSettings);
      setLoading(false);
    };
    load();
  }, [orderId]);

  const handlePrint = async () => {
    // Reprint ONLY increments reprint_count atomically — never creates a duplicate order or payment!
    if (order) {
      const supabase = createClient();
      const { data: newCount } = await supabase.rpc("increment_receipt_reprint", {
        p_order_id: order.id,
      });
      if (typeof newCount === "number") {
        setOrder({ ...order, reprint_count: newCount });
      }
    }
    window.print();
  };

  if (loading) {
    return <div className="p-10 text-center text-sm text-ink-muted">Preparing receipt...</div>;
  }
  if (!order) {
    return <div className="p-10 text-center text-sm text-rose-700">Order not found.</div>;
  }

  return (
    <div className="min-h-dvh bg-background px-3 pt-[calc(1rem+var(--bb-safe-top))] pb-[calc(1rem+var(--bb-safe-bottom))] sm:px-4 sm:pt-8">
      <div className="no-print mx-auto mb-4 flex max-w-[380px] flex-wrap items-center justify-between gap-2">
        <Link
          href={`/orders/${order.id}`}
          className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-black/[0.08] bg-white px-3 text-xs font-semibold text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Order
        </Link>
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-white"
        >
          <Printer className="h-3.5 w-3.5" /> Print Receipt
        </button>
      </div>

      {/* Print-friendly thermal receipt layout (80mm compatible) */}
      <div className="mx-auto max-w-[380px] rounded-2xl border border-black/[0.08] bg-white p-4 font-mono text-xs break-words text-black shadow-sm sm:p-6 print:max-w-full print:border-0 print:p-6 print:shadow-none">
        {/* Large payment state banner at top */}
        <div
          className={`mb-3 rounded-lg border-2 py-2 text-center text-base font-bold tracking-wider ${
            order.payment_status === "refunded" || Number(order.balance_due) <= 0
              ? "border-black text-black"
              : "border-black bg-stone-100 text-black"
          }`}
        >
          {order.payment_status === "refunded"
            ? "REFUNDED"
            : Number(order.balance_due) <= 0
            ? "PAID"
            : `COLLECT Rs ${Number(order.balance_due).toLocaleString("en-PK")}`}
        </div>

        <div className="border-b border-dashed border-stone-400 pb-3 text-center">
          <img
            src="/bella-bite-logo.png"
            alt="Bella Bite"
            className="mx-auto mb-1.5 h-14 w-14 object-contain"
          />
          <div className="text-lg font-semibold tracking-wider">
            {settings?.restaurant_name || "BELLA BITE"}
          </div>
          <div className="text-[11px]">{settings?.address || "Mall of Mansehra, Near Shell Pump, Pakhwal Chowk"}</div>
          <div className="text-[11px]">{settings?.phone || "+92-329-8698197 / 0997-441152"}</div>
          {order.reprint_count > 0 && (
            <div className="mt-1 inline-block border border-black px-2 py-0.5 text-[10px] font-semibold">
              DUPLICATE / REPRINT #{order.reprint_count}
            </div>
          )}
        </div>

        <div className="space-y-1 border-b border-dashed border-stone-400 py-3 text-[11px]">
          <div className="flex justify-between">
            <span>Invoice:</span>
            <span className="font-semibold">{order.invoice_number}</span>
          </div>
          <div className="flex justify-between">
            <span>Order #:</span>
            <span className="font-semibold">{order.order_number}</span>
          </div>
          <div className="flex justify-between">
            <span>Date:</span>
            <span>{new Date(order.created_at).toLocaleString("en-PK")}</span>
          </div>
          <div className="flex justify-between">
            <span>Type:</span>
            <span className="uppercase">{order.order_type.replace("_", " ")}</span>
          </div>
          {order.restaurant_tables?.table_number && (
            <div className="flex justify-between">
              <span>Table:</span>
              <span className="font-semibold">{order.restaurant_tables.table_number}</span>
            </div>
          )}
          {order.customer_name && (
            <div className="flex justify-between">
              <span>Customer:</span>
              <span>{order.customer_name}</span>
            </div>
          )}
          {order.customer_phone && (
            <div className="flex justify-between">
              <span>Phone:</span>
              <span className="font-semibold">{order.customer_phone}</span>
            </div>
          )}
          {order.order_type === "delivery" && order.delivery_address && (
            <div className="pt-0.5">
              <div className="text-stone-600">Delivery Address:</div>
              <div className="font-semibold break-words">{order.delivery_address}</div>
            </div>
          )}
          {order.order_type === "delivery" && order.delivery_instructions && (
            <div className="pt-0.5">
              <div className="text-stone-600">Delivery Note:</div>
              <div className="break-words">{order.delivery_instructions}</div>
            </div>
          )}
        </div>

        <div className="border-b border-dashed border-stone-400 py-3">
          <div className="mb-1.5 flex justify-between font-semibold">
            <span>ITEM</span>
            <span>AMOUNT</span>
          </div>
          {items.map((item) => (
            <div key={item.id} className="mb-2">
              <div className="flex justify-between">
                <span>
                  {item.quantity}x {item.item_name_snapshot}
                  {item.variant_name_snapshot ? ` (${item.variant_name_snapshot})` : ""}
                </span>
                <span>{formatPKR(item.line_subtotal)}</span>
              </div>
              {(item.order_item_addons || []).map((a) => (
                <div key={a.id} className="flex justify-between pl-3 text-[10px] text-stone-700">
                  <span>+ {a.quantity}x {a.addon_name_snapshot}</span>
                  <span>{formatPKR(a.line_total)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="space-y-1 border-b border-dashed border-stone-400 py-3 text-[11px]">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatPKR(order.subtotal)}</span>
          </div>
          {Number(order.discount_amount) > 0 && (
            <div className="flex justify-between">
              <span>Discount</span>
              <span>-{formatPKR(order.discount_amount)}</span>
            </div>
          )}
          {Number(order.tax_amount) > 0 && (
            <div className="flex justify-between">
              <span>{settings?.tax_label || "GST"} ({order.tax_rate_percent}%)</span>
              <span>{formatPKR(order.tax_amount)}</span>
            </div>
          )}
          {Number(order.delivery_fee) > 0 && (
            <div className="flex justify-between">
              <span>Delivery Fee</span>
              <span>{formatPKR(order.delivery_fee)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-stone-300 pt-1 text-sm font-semibold">
            <span>TOTAL</span>
            <span>{formatPKR(order.total_amount)}</span>
          </div>
          <div className="flex justify-between">
            <span>Paid</span>
            <span>{formatPKR(order.paid_amount)}</span>
          </div>
          <div className="flex justify-between font-semibold">
            <span>Balance Due</span>
            <span>{formatPKR(order.balance_due)}</span>
          </div>
          <div className="flex justify-between">
            <span>Method:</span>
            <span className="uppercase">{order.preferred_payment_method?.replace("_", " ") || "—"}</span>
          </div>
        </div>

        <p className="mt-4 text-center text-[10px] text-stone-700">
          {settings?.receipt_footer || "Thank you for dining with Bella Bite!"}
        </p>
      </div>
    </div>
  );
}

export default function ReceiptPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <ReceiptContent />
    </Suspense>
  );
}
