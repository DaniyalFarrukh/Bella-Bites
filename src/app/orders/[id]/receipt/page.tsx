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
  const [paperSize, setPaperSize] = useState<"80mm" | "58mm">("80mm");
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("bb_receipt_paper_size");
      if (saved === "58mm" || saved === "80mm") {
        setPaperSize(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const changePaperSize = (size: "80mm" | "58mm") => {
    setPaperSize(size);
    try {
      window.localStorage.setItem("bb_receipt_paper_size", size);
    } catch {
      // ignore storage errors
    }
  };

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
    setPrintNotice(null);
    // Reprint ONLY increments reprint_count atomically — never creates a duplicate order or payment!
    if (order) {
      const supabase = createClient();
      const { data: newCount, error: rpErr } = await supabase.rpc("increment_receipt_reprint", {
        p_order_id: order.id,
      });
      if (rpErr) {
        setPrintNotice("Printed locally — could not update reprint counter on server.");
      } else if (typeof newCount === "number") {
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

  const isCompact = paperSize === "58mm";
  // Safe printable width inside physical thermal roll margins (prevents right-edge clipping & Chrome shrink-to-fit)
  const printWidth = isCompact ? "48mm" : "72mm";

  return (
    <div className="min-h-dvh bg-background px-3 pt-[calc(1rem+var(--bb-safe-top))] pb-[calc(1rem+var(--bb-safe-bottom))] sm:px-4 sm:pt-8 print:block print:h-auto print:min-h-0 print:bg-white print:p-0">
      {/* Zero @page margin hides browser URL/date headers & lets the thermal printer driver control exact roll width */}
      <style>{`
        @media print {
          @page {
            margin: 0;
          }
          html, body {
            width: auto !important;
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #fff !important;
            overflow: visible !important;
          }
        }
      `}</style>

      <div className="no-print mx-auto mb-4 flex max-w-[340px] flex-wrap items-center justify-between gap-2">
        <Link
          href={`/orders/${order.id}`}
          className="inline-flex h-10 items-center gap-1 rounded-xl border border-black/[0.08] bg-white px-3 text-xs font-semibold text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </Link>

        <div className="inline-flex rounded-lg border border-black/[0.1] bg-white p-0.5 text-[11px] font-semibold">
          {(["80mm", "58mm"] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => changePaperSize(sz)}
              className={`h-8 rounded-md px-2.5 transition-colors ${
                paperSize === sz
                  ? "bg-foreground text-white"
                  : "text-ink-secondary hover:text-foreground"
              }`}
            >
              {sz}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-white"
        >
          <Printer className="h-3.5 w-3.5" /> Print
        </button>
      </div>
      {printNotice && (
        <div className="no-print mx-auto mb-3 max-w-[340px] rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-center text-[11px] font-medium text-amber-800">
          {printNotice}
        </div>
      )}

      {/* Exact thermal roll receipt layout (80mm standard counter / 58mm compact) */}
      <div
        style={{ ["--receipt-print-w" as string]: printWidth }}
        className={`mx-auto rounded-lg border border-black/[0.08] bg-white font-mono break-words text-black shadow-sm print:mx-0 print:w-[var(--receipt-print-w)] print:max-w-none print:rounded-none print:border-0 print:shadow-none ${
          isCompact
            ? "w-[58mm] max-w-full p-[2.5mm] text-[10px] leading-tight print:p-[2mm]"
            : "w-[80mm] max-w-full p-[4mm] text-[11px] leading-snug print:p-[3mm]"
        }`}
      >
        <div className="border-b border-dashed border-black pb-2 text-center">
          <img
            src="/bella-bite-logo.png"
            alt="Bella Bite"
            className={`mx-auto mb-1 object-contain grayscale contrast-125 ${
              isCompact ? "h-9 w-9" : "h-12 w-12"
            }`}
          />
          <div className={`font-bold tracking-wider uppercase ${isCompact ? "text-sm" : "text-base"}`}>
            {settings?.restaurant_name || "BELLA BITE"}
          </div>
          <div className="text-[10px] leading-tight">
            {settings?.address || "Mall of Mansehra, Near Shell Pump, Pakhwal Chowk"}
          </div>
          <div className="text-[10px] leading-tight">
            {settings?.phone || "+92-329-8698197 / 0997-441152"}
          </div>
          {order.reprint_count > 0 && (
            <div className="mt-1 inline-block border border-black px-1.5 py-0.5 text-[9px] font-bold">
              REPRINT #{order.reprint_count}
            </div>
          )}
        </div>

        <div className="space-y-0.5 border-b border-dashed border-black py-2 text-[10px]">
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

        <div className="border-b border-dashed border-black py-2">
          <div className="mb-1 flex justify-between font-bold">
            <span>ITEM</span>
            <span>AMT</span>
          </div>
          {items.map((item) => (
            <div key={item.id} className="mb-1">
              <div className="flex justify-between gap-2">
                <span className="min-w-0 flex-1">
                  {item.quantity}x {item.item_name_snapshot}
                  {item.variant_name_snapshot ? ` (${item.variant_name_snapshot})` : ""}
                </span>
                <span className="shrink-0 tabular-nums">{formatPKR(item.line_subtotal)}</span>
              </div>
              {(item.order_item_addons || []).map((a) => (
                <div key={a.id} className="flex justify-between gap-2 pl-2.5 text-[9.5px]">
                  <span className="min-w-0 flex-1">+ {a.quantity}x {a.addon_name_snapshot}</span>
                  <span className="shrink-0 tabular-nums">{formatPKR(a.line_total)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="space-y-0.5 border-b border-dashed border-black py-2 text-[10px]">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="tabular-nums">{formatPKR(order.subtotal)}</span>
          </div>
          {Number(order.discount_amount) > 0 && (
            <div className="flex justify-between">
              <span>Discount</span>
              <span className="tabular-nums">-{formatPKR(order.discount_amount)}</span>
            </div>
          )}
          {Number(order.delivery_fee) > 0 && (
            <div className="flex justify-between">
              <span>Delivery Fee</span>
              <span className="tabular-nums">{formatPKR(order.delivery_fee)}</span>
            </div>
          )}
          <div className={`flex justify-between border-t border-black pt-1 font-bold ${isCompact ? "text-xs" : "text-sm"}`}>
            <span>TOTAL</span>
            <span className="tabular-nums">{formatPKR(order.total_amount)}</span>
          </div>
          <div className="flex justify-between">
            <span>Paid</span>
            <span className="tabular-nums">{formatPKR(order.paid_amount)}</span>
          </div>
          <div className="flex justify-between font-bold">
            <span>Balance Due</span>
            <span className="tabular-nums">{formatPKR(order.balance_due)}</span>
          </div>
          <div className="flex justify-between">
            <span>Method:</span>
            <span className="uppercase">{order.preferred_payment_method?.replace("_", " ") || "—"}</span>
          </div>
        </div>

        <p className="mt-2.5 text-center text-[9.5px] leading-tight">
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
