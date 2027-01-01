import type { OfflineOrderPayload } from "./syncQueue";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatSourceLabel(source?: OfflineOrderPayload["orderSource"]): string {
  switch (source) {
    case "phone":
      return "Phone";
    case "whatsapp":
      return "WhatsApp";
    case "foodpanda":
      return "Foodpanda";
    case "walk_in":
    default:
      return "Walk-in";
  }
}

function formatOrderTypeLabel(orderType: OfflineOrderPayload["orderType"]): string {
  switch (orderType) {
    case "dine_in":
      return "DINE-IN";
    case "takeaway":
      return "TAKEAWAY";
    case "delivery":
      return "DELIVERY";
    default:
      return String(orderType).toUpperCase();
  }
}

export interface PrintKotOptions {
  tableLabel?: string | null;
}

/**
 * Generates and prints a thermal-printer-friendly (80mm/58mm compatible)
 * Kitchen Order Ticket directly from local order data with zero network calls.
 * Uses a hidden iframe so it works offline without popup blockers.
 */
export interface KitchenKotSlipData {
  orderNumber: string;
  orderType: OfflineOrderPayload["orderType"];
  tableLabel?: string | null;
  createdAt?: string | null;
  specialInstructions?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  items: Array<{
    quantity: number;
    itemName: string;
    variantName?: string | null;
    addons?: Array<{ quantity: number; addonName: string }>;
    specialInstructions?: string | null;
  }>;
}

/**
 * Prints the clean thermal Kitchen Order Ticket (BELLA BITE — KOT) matching
 * the Kitchen board slip format, locked to safe printable widths (72mm on 80mm
 * roll, 48mm on 58mm roll) with @page { margin: 0; } to prevent shrink-to-fit.
 */
export function printKitchenKotSlip(data: KitchenKotSlipData): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  let rollWidth: "80mm" | "58mm" = "80mm";
  try {
    const saved = window.localStorage.getItem("bb_receipt_paper_size");
    if (saved === "58mm" || saved === "80mm") rollWidth = saved;
  } catch {
    // ignore storage errors
  }
  const isCompact = rollWidth === "58mm";
  const safeWidth = isCompact ? "48mm" : "72mm";
  const pad = isCompact ? "2mm" : "3mm";
  const baseFont = isCompact ? "10px" : "11px";
  const lineH = isCompact ? "1.25" : "1.375";
  const titleSize = isCompact ? "14px" : "16px";
  const itemSize = isCompact ? "11px" : "12px";

  const timeText = new Date(data.createdAt || Date.now()).toLocaleTimeString("en-PK", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });

  const targetLabel =
    data.orderType === "dine_in"
      ? data.tableLabel
        ? `Dine-in · ${data.tableLabel}`
        : "Dine-in"
      : data.orderType === "delivery"
        ? "Delivery"
        : "Takeaway";

  const itemRows = data.items
    .map((item) => {
      const variantHtml = item.variantName
        ? `<div class="sub">${escapeHtml(item.variantName)}</div>`
        : "";
      const addonsHtml =
        item.addons && item.addons.length > 0
          ? `<div class="sub">+ ${item.addons
              .map((a) => escapeHtml(`${a.quantity}x ${a.addonName}`))
              .join(", ")}</div>`
          : "";
      const noteHtml = item.specialInstructions
        ? `<div class="note">NOTE: ${escapeHtml(item.specialInstructions)}</div>`
        : "";

      return `
        <div class="item">
          <div class="item-main"><strong>${item.quantity}x</strong> ${escapeHtml(item.itemName)}</div>
          ${variantHtml}
          ${addonsHtml}
          ${noteHtml}
        </div>
      `;
    })
    .join("");

  const orderNoteHtml = data.specialInstructions
    ? `<div class="order-note"><strong>NOTE:</strong> ${escapeHtml(data.specialInstructions)}</div>`
    : "";

  const deliveryHtml =
    data.orderType === "delivery" && (data.customerName || data.customerPhone || data.deliveryAddress)
      ? `<div class="divider"></div>
         <div class="meta">
           ${data.customerName ? `<div>${escapeHtml(data.customerName)}</div>` : ""}
           ${data.customerPhone ? `<div>${escapeHtml(data.customerPhone)}</div>` : ""}
           ${data.deliveryAddress ? `<div>${escapeHtml(data.deliveryAddress)}</div>` : ""}
         </div>`
      : "";

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>KOT #${escapeHtml(data.orderNumber)}</title>
    <style>
      @page { margin: 0; }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        height: auto;
        min-height: 0;
        background: #fff;
      }
      body {
        width: ${safeWidth};
        max-width: ${safeWidth};
        padding: ${pad};
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: #000;
        font-size: ${baseFont};
        line-height: ${lineH};
        word-break: break-word;
      }
      .center { text-align: center; }
      .title { font-size: ${titleSize}; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; }
      .target { font-size: ${baseFont}; font-weight: 700; margin-top: 2px; }
      .meta-top { font-size: 10px; color: #000; margin-top: 2px; }
      .divider { border-top: 1px dashed #000; margin: 6px 0; }
      .item { padding: 3px 0; }
      .item-main { font-size: ${itemSize}; }
      .sub { margin-left: 16px; font-size: 10px; }
      .note { margin-left: 16px; font-size: 10px; font-weight: 700; }
      .order-note { margin-top: 6px; padding: 4px; border: 1px solid #000; font-size: 10px; }
      .meta { font-size: 10px; }
    </style>
  </head>
  <body>
    <div class="center">
      <div class="title">BELLA BITE — KOT</div>
      <div class="target">${escapeHtml(targetLabel)}</div>
      <div class="meta-top">#${escapeHtml(data.orderNumber)} · ${escapeHtml(timeText)}</div>
    </div>
    <div class="divider"></div>
    <div>${itemRows}</div>
    ${orderNoteHtml}
    ${deliveryHtml}
  </body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-9999px";
  iframe.style.top = "0";
  iframe.style.width = safeWidth;
  iframe.style.height = "1px";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.setAttribute("aria-hidden", "true");

  let printed = false;
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    window.setTimeout(() => {
      iframe.remove();
    }, 60000);
  };

  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    try {
      win.addEventListener("afterprint", cleanup, { once: true });
      win.focus();
      win.print();
    } catch {
      // Fallback: keep iframe alive briefly so manual retry works
    } finally {
      cleanup();
    }
  };

  iframe.onload = () => {
    window.setTimeout(triggerPrint, 80);
  };
  iframe.srcdoc = html;
  document.body.appendChild(iframe);

  // Fallback in case a browser skips onload for srcdoc
  window.setTimeout(triggerPrint, 500);
  return true;
}

export function printOfflineKot(
  payload: OfflineOrderPayload,
  options?: PrintKotOptions
): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  const createdTime = new Date(payload.confirmedAt || Date.now()).toLocaleString("en-PK", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  const itemRows = payload.items
    .map((item) => {
      const variantHtml = item.variantName
        ? `<div class="sub">Variant: ${escapeHtml(item.variantName)}</div>`
        : "";
      const addonsHtml =
        item.addons.length > 0
          ? `<div class="sub">+ ${item.addons
              .map((a) => escapeHtml(`${a.quantity}x ${a.addonName}`))
              .join(", ")}</div>`
          : "";
      const noteHtml = item.specialInstructions
        ? `<div class="note">NOTE: ${escapeHtml(item.specialInstructions)}</div>`
        : "";

      return `
        <div class="item">
          <div class="item-main">
            <span class="qty">${item.quantity}x</span>
            <span class="name">${escapeHtml(item.itemName)}</span>
          </div>
          ${variantHtml}
          ${addonsHtml}
          ${noteHtml}
        </div>
      `;
    })
    .join("");

  const orderNoteHtml = payload.specialInstructions
    ? `<div class="order-note"><strong>ORDER NOTE:</strong> ${escapeHtml(
        payload.specialInstructions
      )}</div>`
    : "";

  const orderTypeText = formatOrderTypeLabel(payload.orderType);
  const sourceText = formatSourceLabel(payload.orderSource).toUpperCase();

  const tableHtml =
    payload.orderType === "dine_in" && options?.tableLabel
      ? `<div class="meta-row"><span>Table:</span><strong>${escapeHtml(
          options.tableLabel
        )}</strong></div>`
      : "";

  const deliveryHtml =
    payload.orderType === "delivery"
      ? `${
          payload.deliveryAddress
            ? `<div class="delivery-box"><strong>ADDRESS:</strong> ${escapeHtml(
                payload.deliveryAddress
              )}</div>`
            : ""
        }${
          payload.deliveryInstructions
            ? `<div class="delivery-box"><strong>DELIVERY NOTE:</strong> ${escapeHtml(
                payload.deliveryInstructions
              )}</div>`
            : ""
        }`
      : "";

  let rollWidth: "80mm" | "58mm" = "80mm";
  try {
    const saved = window.localStorage.getItem("bb_receipt_paper_size");
    if (saved === "58mm" || saved === "80mm") rollWidth = saved;
  } catch {
    // ignore storage errors
  }
  const safeWidth = rollWidth === "58mm" ? "48mm" : "72mm";
  const pad = rollWidth === "58mm" ? "2mm" : "3mm";

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>KOT #${escapeHtml(payload.orderNumber)}</title>
    <style>
      @page { margin: 0; }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        padding: 0;
        height: auto;
        min-height: 0;
        background: #fff;
      }
      body {
        padding: ${pad};
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: #000;
        width: ${safeWidth};
        max-width: ${safeWidth};
        font-size: 11px;
        line-height: 1.3;
      }
      .center { text-align: center; }
      .badge {
        display: inline-block;
        border: 2px solid #000;
        padding: 2px 8px;
        font-weight: 800;
        font-size: 11px;
        letter-spacing: 0.04em;
        margin-bottom: 6px;
      }
      .order-type-banner {
        margin: 6px 0;
        padding: 6px 8px;
        background: #000;
        color: #fff;
        font-size: 16px;
        font-weight: 900;
        letter-spacing: 0.05em;
        text-transform: uppercase;
      }
      .source-line {
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.04em;
        margin-bottom: 4px;
      }
      h1 {
        margin: 2px 0;
        font-size: 20px;
        font-weight: 900;
      }
      .divider {
        border-top: 1px dashed #000;
        margin: 8px 0;
      }
      .meta-row {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        font-size: 12px;
        margin: 2px 0;
      }
      .delivery-box {
        margin-top: 4px;
        font-size: 11px;
        border-left: 2px solid #000;
        padding-left: 5px;
      }
      .item {
        padding: 5px 0;
        border-bottom: 1px dotted #888;
      }
      .item:last-child { border-bottom: none; }
      .item-main {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        font-size: 15px;
        font-weight: 700;
      }
      .qty {
        min-width: 28px;
        font-weight: 900;
      }
      .name { flex: 1; }
      .sub {
        margin-left: 34px;
        font-size: 12px;
      }
      .note {
        margin: 3px 0 0 34px;
        font-size: 12px;
        font-weight: 700;
        border-left: 2px solid #000;
        padding-left: 5px;
      }
      .order-note {
        margin-top: 8px;
        padding: 6px;
        border: 1.5px solid #000;
        font-size: 12px;
      }
      .footer {
        margin-top: 10px;
        text-align: center;
        font-size: 11px;
      }
    </style>
  </head>
  <body>
    <div class="center">
      <div class="badge">KITCHEN TICKET · OFFLINE</div>
      <h1>#${escapeHtml(payload.orderNumber)}</h1>
      <div class="order-type-banner">${escapeHtml(orderTypeText)}${
        payload.orderType === "dine_in" && options?.tableLabel
          ? ` · ${escapeHtml(options.tableLabel)}`
          : ""
      }</div>
      <div class="source-line">SOURCE: ${escapeHtml(sourceText)}</div>
    </div>
    <div class="divider"></div>
    <div class="meta-row"><span>Time:</span><span>${escapeHtml(createdTime)}</span></div>
    ${tableHtml}
    <div class="meta-row"><span>Order type:</span><strong>${escapeHtml(
      orderTypeText
    )}</strong></div>
    <div class="meta-row"><span>Channel:</span><strong>${escapeHtml(
      sourceText
    )}</strong></div>
    <div class="meta-row"><span>Customer:</span><span>${escapeHtml(
      payload.customerName
    )}</span></div>
    ${
      payload.customerPhone
        ? `<div class="meta-row"><span>Phone:</span><span>${escapeHtml(
            payload.customerPhone
          )}</span></div>`
        : ""
    }
    ${deliveryHtml}
    <div class="divider"></div>
    <div>${itemRows}</div>
    ${orderNoteHtml}
    <div class="divider"></div>
    <div class="footer">
      Saved locally on POS device<br />
      Pending automatic internet sync
    </div>
  </body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-9999px";
  iframe.style.top = "0";
  iframe.style.width = safeWidth;
  iframe.style.height = "1px";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.setAttribute("aria-hidden", "true");

  let printed = false;
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    window.setTimeout(() => {
      iframe.remove();
    }, 60000);
  };

  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    try {
      win.addEventListener("afterprint", cleanup, { once: true });
      win.focus();
      win.print();
    } catch {
      // ignore print errors
    } finally {
      cleanup();
    }
  };

  iframe.onload = () => {
    window.setTimeout(triggerPrint, 80);
  };
  iframe.srcdoc = html;
  document.body.appendChild(iframe);
  window.setTimeout(triggerPrint, 500);
  return true;
}
