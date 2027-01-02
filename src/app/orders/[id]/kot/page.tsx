"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Order, OrderItem, RestaurantSettings } from "@/types/database";

function formatVariantLabel(raw: string): string {
  return raw
    .replace(/\s*\(\s*/g, " ")
    .replace(/\s*\)\s*/g, "")
    .replace(/"/g, "″")
    .replace(/\s+/g, " ")
    .trim();
}

function KotContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const orderId = String(params.id);
  const backHref = searchParams.get("from") === "kitchen" ? "/kitchen" : `/orders/${orderId}`;

  const [order, setOrder] = useState<Order | null>(null);
  const [items, setItems] = useState<OrderItem[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [paperSize, setPaperSize] = useState<"80mm" | "58mm">("80mm");
  const [loading, setLoading] = useState(true);
  const autoPrintedRef = useRef(false);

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

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  useEffect(() => {
    if (autoPrintedRef.current || loading || !order) return;
    let shouldAuto = false;
    try {
      const paramsObj = new URLSearchParams(window.location.search);
      if (paramsObj.get("auto") === "1") {
        shouldAuto = true;
        paramsObj.delete("auto");
        const q = paramsObj.toString();
        window.history.replaceState({}, "", window.location.pathname + (q ? `?${q}` : ""));
      }
    } catch {
      // ignore
    }
    if (!shouldAuto) return;
    autoPrintedRef.current = true;
    window.setTimeout(() => {
      handlePrint();
    }, 150);
  }, [loading, order, handlePrint]);

  if (loading) {
    return <div className="p-10 text-center text-sm text-ink-muted">Preparing kitchen ticket...</div>;
  }
  if (!order) {
    return <div className="p-10 text-center text-sm text-rose-700">Order not found.</div>;
  }

  const isCompact = paperSize === "58mm";
  // Safe printable width inside physical thermal roll margins (SpeedX / BlackCopper / Xprinter / Epson)
  const printWidth = isCompact ? "48mm" : "72mm";

  const activeItems = items.filter((i) => i.kitchen_status !== "cancelled");
  const targetLabel =
    order.order_type === "dine_in"
      ? order.restaurant_tables?.table_number
        ? `DINE-IN · TABLE ${order.restaurant_tables.table_number}`
        : "DINE-IN"
      : order.order_type === "delivery"
        ? "DELIVERY"
        : "TAKEAWAY";

  return (
    <div className="min-h-dvh bg-background px-3 pt-[calc(1rem+var(--bb-safe-top))] pb-[calc(1rem+var(--bb-safe-bottom))] sm:px-4 sm:pt-8 print:block print:h-auto print:min-h-0 print:bg-white print:p-0">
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
          href={backHref}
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

      {/* Exact thermal roll KOT layout matching the main receipt preview card (80mm / 58mm) */}
      <div
        style={{ ["--kot-print-w" as string]: printWidth }}
        className={`mx-auto rounded-lg border border-black/[0.08] bg-white font-mono break-words text-black shadow-sm print:mx-0 print:w-[var(--kot-print-w)] print:max-w-none print:rounded-none print:border-0 print:shadow-none ${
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
              isCompact ? "h-8 w-8" : "h-10 w-10"
            }`}
          />
          <div className={`font-bold tracking-wider uppercase ${isCompact ? "text-xs" : "text-sm"}`}>
            {settings?.restaurant_name || "BELLA BITE"} — KOT
          </div>
          <div
            className={`mt-1.5 bg-black px-2 py-1 font-bold tracking-wide text-white uppercase ${
              isCompact ? "text-xs" : "text-sm"
            }`}
          >
            {targetLabel}
          </div>
          <div className="mt-1.5 text-[11px] font-bold">
            #{order.order_number} ·{" "}
            {new Date(order.created_at).toLocaleTimeString("en-PK", {
              hour: "numeric",
              minute: "2-digit",
              second: "2-digit",
            })}
          </div>
        </div>

        <div className="space-y-1.5 border-b border-dashed border-black py-2.5">
          {activeItems.map((it) => (
            <div key={it.id} className="leading-snug">
              <div className={`font-bold ${isCompact ? "text-[11px]" : "text-[13px]"}`}>
                {it.quantity}x {it.item_name_snapshot}
              </div>
              {it.variant_name_snapshot && (
                <div className="pl-4 text-[10px]">
                  {formatVariantLabel(it.variant_name_snapshot)}
                </div>
              )}
              {(it.order_item_addons || []).length > 0 && (
                <div className="pl-4 text-[10px]">
                  + {(it.order_item_addons || [])
                    .map((a) => `${a.quantity}x ${a.addon_name_snapshot}`)
                    .join(", ")}
                </div>
              )}
              {it.special_instructions && (
                <div className="pl-4 text-[10px] font-bold">
                  NOTE: {it.special_instructions}
                </div>
              )}
            </div>
          ))}
        </div>

        {order.special_instructions && (
          <div className="border-b border-dashed border-black py-2 text-[10px]">
            <strong>ORDER NOTE:</strong> {order.special_instructions}
          </div>
        )}

        {order.order_type === "delivery" &&
          (order.customer_name || order.customer_phone || order.delivery_address) && (
            <div className="pt-2 text-[10px]">
              {order.customer_name && <div className="font-bold">{order.customer_name}</div>}
              {order.customer_phone && <div>{order.customer_phone}</div>}
              {order.delivery_address && <div>{order.delivery_address}</div>}
            </div>
          )}

        <div className="mt-2 pt-1 text-center text-[10px]">
          Kitchen Copy · {new Date(order.created_at).toLocaleDateString("en-PK")}
        </div>
      </div>

      <p className="no-print mx-auto mt-4 max-w-[340px] text-center text-[11px] text-ink-secondary">
        Tip: On Windows, select your <strong>SpeedX 80mm</strong> thermal printer (not{" "}
        <em>Microsoft Print to PDF</em>) with <strong>Margins: None</strong> so it prints on the
        small roll instead of A4.
      </p>
    </div>
  );
}

export default function KotPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-ink-muted">Loading ticket...</div>}>
      <KotContent />
    </Suspense>
  );
}
