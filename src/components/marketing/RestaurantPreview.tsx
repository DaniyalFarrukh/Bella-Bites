"use client";

import React, { useEffect, useState } from "react";

const BAR_HEIGHTS = [38, 62, 50, 82, 100];

const SAMPLE_ORDERS = [
  {
    number: "DI-1042",
    label: "Table T4",
    channel: "Dine-in",
    amount: "PKR 3,450",
    state: "Paid",
    tone: "bg-emerald-500/10 text-emerald-700",
  },
  {
    number: "DL-1043",
    label: "Ali Raza",
    channel: "Delivery",
    amount: "PKR 2,180",
    state: "On road",
    tone: "bg-sky-500/10 text-sky-700",
  },
  {
    number: "TA-1044",
    label: "Counter",
    channel: "Takeaway",
    amount: "PKR 1,650",
    state: "Ready",
    tone: "bg-amber-500/10 text-amber-800",
  },
] as const;

function useAnimatedCount(target: number) {
  const [value, setValue] = useState(target);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const start = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 1000);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      }
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return value;
}

export function RestaurantPreview() {
  const collected = useAnimatedCount(184);

  return (
    <div className="ks-float overflow-hidden rounded-2xl border border-[#e2e8f0] bg-white shadow-[0_24px_48px_-14px_rgba(36,95,165,0.18)]">
      <div className="flex items-center justify-between border-b border-[#e2e8f0] px-5 py-3.5">
        <div>
          <p className="text-xs text-[#64748b]">Today&apos;s floor</p>
          <p className="text-sm font-semibold text-[#1d2530]">Service ledger</p>
        </div>
        <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700">
          Sample preview
        </span>
      </div>

      <div className="grid gap-5 p-5 sm:grid-cols-5">
        <div className="space-y-3 sm:col-span-2">
          <p className="tabular-nums text-3xl font-semibold tracking-tight text-[#1d2530]">
            PKR {collected}k
          </p>
          <p className="text-xs leading-relaxed text-[#64748b]">
            Collected across dine-in, takeaway, and delivery today.
          </p>

          <div className="relative h-32">
            <svg
              viewBox="0 0 200 120"
              className="absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <polyline
                className="ks-draw"
                points="16,96 58,72 100,82 142,46 184,18"
                fill="none"
                stroke="hsl(207 70% 32%)"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div className="absolute inset-x-0 bottom-0 flex h-24 items-end justify-between gap-2">
              {BAR_HEIGHTS.map((height, index) => (
                <div
                  key={height}
                  className="ks-bar w-full rounded-t-md"
                  style={{
                    height: `${height}%`,
                    animationDelay: `${index * 110}ms`,
                    background:
                      index % 2 === 0
                        ? "hsl(193 70% 72%)"
                        : "hsl(207 84% 56%)",
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-2.5 sm:col-span-3">
          {SAMPLE_ORDERS.map((order) => (
            <div
              key={order.number}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[#1d2530]">
                  {order.label}
                </p>
                <p className="tabular-nums text-xs text-[#64748b] whitespace-nowrap">
                  #{order.number} · {order.channel}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="tabular-nums text-sm font-medium text-[#1d2530] whitespace-nowrap">
                  {order.amount}
                </p>
                <span
                  className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${order.tone}`}
                >
                  {order.state}
                </span>
              </div>
            </div>
          ))}

          <div className="grid grid-cols-3 gap-2 pt-1">
            {[
              ["Fast food", "4 open"],
              ["Chinese", "2 open"],
              ["Riders", "2 out"],
            ].map(([label, stat]) => (
              <div
                key={label}
                className="rounded-lg border border-[#e2e8f0] px-2 py-2 text-center"
              >
                <p className="whitespace-nowrap text-[11px] text-[#64748b]">
                  {label}
                </p>
                <p className="whitespace-nowrap tabular-nums text-xs font-semibold text-[#1d2530]">
                  {stat}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
