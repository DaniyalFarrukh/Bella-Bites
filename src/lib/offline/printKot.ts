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
        padding: 3mm;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: #000;
        width: 72mm;
        max-width: 72mm;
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
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");

  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      iframe.remove();
    }, 1000);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    cleanup();
    return false;
  }

  doc.open();
  doc.write(html);
  doc.close();
  return true;
}
