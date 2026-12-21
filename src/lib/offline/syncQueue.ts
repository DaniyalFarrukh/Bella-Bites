import { createClient } from "@/lib/supabase/client";
import type {
  Addon,
  MenuCategory,
  MenuItem,
  OrderType,
  PaymentMethod,
  RestaurantSettings,
  RestaurantTable,
} from "@/types/database";

const QUEUE_KEY = "bb_offline_queue_v1";
const CATALOG_KEY = "bb_offline_catalog_v1";
export const QUEUE_CHANGED_EVENT = "bb-offline-queue-changed";
export const SYNC_COMPLETE_EVENT = "bb-offline-synced";

export interface OfflineOrderItemPayload {
  menuItemId: string;
  variantId: string | null;
  itemName: string;
  variantName: string | null;
  unitPrice: number;
  quantity: number;
  specialInstructions: string | null;
  lineSubtotal: number;
  addons: Array<{
    addonId: string;
    addonName: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
}

export interface OfflineOrderPayload {
  orderNumber: string;
  invoiceNumber: string;
  orderType: OrderType;
  paymentMethod: PaymentMethod;
  isDigitalPayment: boolean;
  txRef: string | null;
  tableId: string | null;
  customerName: string;
  customerPhone: string | null;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  specialInstructions: string | null;
  subtotal: number;
  discountAmount: number;
  taxRatePercent: number;
  taxAmount: number;
  deliveryFee: number;
  totalAmount: number;
  confirmedAt: string;
  items: OfflineOrderItemPayload[];
}

export interface OfflineQueueEntry {
  id: string;
  type: "create_order";
  status: "pending" | "syncing" | "failed";
  createdAt: string;
  attempts: number;
  error?: string;
  payload: OfflineOrderPayload;
}

export interface OfflineCatalogCache {
  categories: MenuCategory[];
  menuItems: MenuItem[];
  addons: Addon[];
  tables: RestaurantTable[];
  settings: RestaurantSettings | null;
  cachedAt: string;
}

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function emitQueueChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(QUEUE_CHANGED_EVENT));
  }
}

export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (!err) return false;
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && "message" in err
      ? String((err as { message: unknown }).message)
      : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("fetch failed") ||
    lower.includes("load failed") ||
    lower.includes("internet disconnected") ||
    lower.includes("timeout")
  );
}

export function readQueue(): OfflineQueueEntry[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueEntry[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(entries: OfflineQueueEntry[]): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(entries));
    emitQueueChanged();
  } catch {
    // Storage quota full or blocked
  }
}

export function enqueueOfflineOrder(payload: OfflineOrderPayload): OfflineQueueEntry {
  const entry: OfflineQueueEntry = {
    id: `local-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    type: "create_order",
    status: "pending",
    createdAt: new Date().toISOString(),
    attempts: 0,
    payload,
  };
  const current = readQueue();
  writeQueue([...current, entry]);
  return entry;
}

export function removeQueueEntry(id: string): void {
  const next = readQueue().filter((entry) => entry.id !== id);
  writeQueue(next);
}

export function resetEntryForRetry(id: string): void {
  const next = readQueue().map((entry) =>
    entry.id === id ? { ...entry, status: "pending" as const, error: undefined } : entry
  );
  writeQueue(next);
}

export function saveCatalogCache(cache: Omit<OfflineCatalogCache, "cachedAt">): void {
  if (!isBrowser()) return;
  try {
    const payload: OfflineCatalogCache = {
      ...cache,
      cachedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CATALOG_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function readCatalogCache(): OfflineCatalogCache | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(CATALOG_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as OfflineCatalogCache;
  } catch {
    return null;
  }
}

let syncInProgress = false;

export async function syncOfflineQueue(): Promise<{
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
}> {
  if (!isBrowser() || syncInProgress || !navigator.onLine) {
    return { syncedCount: 0, failedCount: 0, remainingCount: readQueue().length };
  }

  const queue = readQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  }

  syncInProgress = true;
  let syncedCount = 0;
  let failedCount = 0;

  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    for (const entry of queue) {
      if (entry.type !== "create_order") continue;
      if (!navigator.onLine) break;

      // Mark syncing
      writeQueue(
        readQueue().map((e) =>
          e.id === entry.id
            ? { ...e, status: "syncing", attempts: e.attempts + 1, error: undefined }
            : e
        )
      );

      const p = entry.payload;
      try {
        // Idempotency check: skip insert if this order_number already synced earlier
        const { data: existingOrder, error: lookupErr } = await supabase
          .from("orders")
          .select("id")
          .eq("order_number", p.orderNumber)
          .maybeSingle();
        if (lookupErr) throw lookupErr;

        if (!existingOrder) {
          const { data: orderData, error: orderErr } = await supabase
            .from("orders")
            .insert({
              order_number: p.orderNumber,
              invoice_number: p.invoiceNumber,
              order_type: p.orderType,
              status: "confirmed",
              kitchen_status: "new",
              delivery_status: p.orderType === "delivery" ? "awaiting_preparation" : "not_applicable",
              payment_status: p.isDigitalPayment ? "pending_verification" : "unpaid",
              preferred_payment_method: p.paymentMethod,
              table_id: p.orderType === "dine_in" ? p.tableId : null,
              customer_name: p.customerName,
              customer_phone: p.customerPhone,
              delivery_address: p.orderType === "delivery" ? p.deliveryAddress : null,
              delivery_instructions:
                p.orderType === "delivery" ? p.deliveryInstructions : null,
              special_instructions: p.specialInstructions,
              subtotal: p.subtotal,
              discount_amount: p.discountAmount,
              tax_rate_percent: p.taxRatePercent,
              tax_amount: p.taxAmount,
              delivery_fee: p.deliveryFee,
              total_amount: p.totalAmount,
              paid_amount: 0,
              balance_due: p.totalAmount,
              confirmed_at: p.confirmedAt,
              created_by: user?.id || null,
            })
            .select("*")
            .single();
          if (orderErr) throw orderErr;

          for (const item of p.items) {
            const { data: itemRow, error: itemErr } = await supabase
              .from("order_items")
              .insert({
                order_id: orderData.id,
                menu_item_id: item.menuItemId,
                variant_id: item.variantId,
                item_name_snapshot: item.itemName,
                variant_name_snapshot: item.variantName,
                unit_price_snapshot: item.unitPrice,
                quantity: item.quantity,
                kitchen_status: "new",
                kitchen_batch: 1,
                special_instructions: item.specialInstructions,
                line_subtotal: item.lineSubtotal,
                sent_to_kitchen_at: p.confirmedAt,
                created_by: user?.id || null,
              })
              .select("*")
              .single();
            if (itemErr) throw itemErr;

            if (item.addons.length > 0) {
              const addonRows = item.addons.map((a) => ({
                order_item_id: itemRow.id,
                addon_id: a.addonId,
                addon_name_snapshot: a.addonName,
                unit_price_snapshot: a.unitPrice,
                quantity: a.quantity,
                line_total: a.lineTotal,
              }));
              const { error: addonErr } = await supabase
                .from("order_item_addons")
                .insert(addonRows);
              if (addonErr) throw addonErr;
            }
          }

          if (p.orderType === "dine_in" && p.tableId) {
            await supabase
              .from("restaurant_tables")
              .update({ status: "occupied" })
              .eq("id", p.tableId);
          }

          if (p.isDigitalPayment && p.totalAmount > 0) {
            await supabase.from("payments").insert({
              order_id: orderData.id,
              payment_method: p.paymentMethod,
              amount: p.totalAmount,
              transaction_reference: p.txRef,
              sender_phone: p.customerPhone,
              sender_account_name: p.customerName,
              status: "pending_verification",
              received_by_staff_id: user?.id || null,
              notes: p.txRef
                ? "Synced from offline device — awaiting manual manager verification"
                : "Synced from offline device — pending reference & verification",
            });
          }

          await supabase.from("order_status_history").insert({
            order_id: orderData.id,
            field_changed: "status",
            new_value: "confirmed",
            notes: `Order created offline (${p.orderType.replace("_", " ")}) and synced automatically`,
            changed_by: user?.id || null,
          });
        }

        // Remove synced entry from local queue
        writeQueue(readQueue().filter((e) => e.id !== entry.id));
        syncedCount += 1;
      } catch (err) {
        if (isNetworkError(err)) {
          // Put back to pending and stop trying until connection returns
          writeQueue(
            readQueue().map((e) =>
              e.id === entry.id
                ? { ...e, status: "pending", error: "Waiting for internet connection" }
                : e
            )
          );
          break;
        }
        const message = err instanceof Error ? err.message : "Could not sync order";
        writeQueue(
          readQueue().map((e) =>
            e.id === entry.id ? { ...e, status: "failed", error: message } : e
          )
        );
        failedCount += 1;
      }
    }

    if (syncedCount > 0 && typeof window !== "undefined") {
      window.dispatchEvent(new Event(SYNC_COMPLETE_EVENT));
    }

    return { syncedCount, failedCount, remainingCount: readQueue().length };
  } finally {
    syncInProgress = false;
  }
}
