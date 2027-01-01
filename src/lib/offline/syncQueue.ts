import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
import { canCreateOrders, isStaffRole } from "@/lib/auth/permissions";
import type {
  Addon,
  Deal,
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
  clientOrderId?: string;
  orderNumber: string;
  invoiceNumber: string;
  orderType: OrderType;
  orderSource?: "walk_in" | "phone" | "whatsapp" | "foodpanda";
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
  deals?: Deal[];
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

function writeQueue(entries: OfflineQueueEntry[]): boolean {
  if (!isBrowser()) return false;
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(entries));
    emitQueueChanged();
    return true;
  } catch {
    return false;
  }
}

export type EnqueueOfflineResult =
  | { ok: true; entry: OfflineQueueEntry }
  | { ok: false; error: string };

export function enqueueOfflineOrder(payload: OfflineOrderPayload): EnqueueOfflineResult {
  const entry: OfflineQueueEntry = {
    id: `local-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    type: "create_order",
    status: "pending",
    createdAt: new Date().toISOString(),
    attempts: 0,
    payload,
  };
  const current = readQueue();
  const saved = writeQueue([...current, entry]);
  if (!saved) {
    return {
      ok: false,
      error:
        "Could not save order to device storage (storage full or blocked). Keep this screen open and retry once internet returns.",
    };
  }
  return { ok: true, entry };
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

async function runSyncLoop(): Promise<{
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
}> {
  const queue = readQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  }

  let syncedCount = 0;
  let failedCount = 0;

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  // Only sync under roles authorized to create orders (prevents wrong-role failures on shared tablets)
  const { data: prof } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (
    !prof?.is_active ||
    !isStaffRole(prof.role) ||
    !canCreateOrders(prof.role)
  ) {
    return { syncedCount: 0, failedCount: 0, remainingCount: queue.length };
  }

  for (const entry of queue) {
    if (entry.type !== "create_order") continue;
    if (!navigator.onLine) break;

    // Ensure a stable clientOrderId exists for true server-side idempotency
    const clientOrderId =
      entry.payload.clientOrderId ||
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`);

    writeQueue(
      readQueue().map((e) =>
        e.id === entry.id
          ? {
              ...e,
              status: "syncing",
              attempts: e.attempts + 1,
              error: undefined,
              payload: { ...e.payload, clientOrderId },
            }
          : e
      )
    );

    const p = entry.payload;
    try {
      const rpcItems = p.items.map((item) => ({
        menu_item_id: item.menuItemId,
        variant_id: item.variantId,
        quantity: item.quantity,
        special_instructions: item.specialInstructions,
        addons: item.addons.map((a) => ({
          addon_id: a.addonId,
          quantity: a.quantity,
        })),
      }));

      const { error: rpcErr } = await supabase.rpc("create_order_atomic", {
        p_order_type: p.orderType,
        p_table_id: p.orderType === "dine_in" ? p.tableId : null,
        p_customer_name: p.customerName,
        p_customer_phone: p.customerPhone,
        p_delivery_address: p.orderType === "delivery" ? p.deliveryAddress : null,
        p_delivery_instructions:
          p.orderType === "delivery" ? p.deliveryInstructions : null,
        p_special_instructions: p.specialInstructions,
        p_discount_amount: p.discountAmount,
        p_payment_method: p.paymentMethod,
        p_tx_ref: p.txRef,
        p_items: rpcItems,
        p_client_order_id: clientOrderId,
        p_confirmed_at: p.confirmedAt,
        p_order_source: p.orderSource ?? "walk_in",
      });
      if (rpcErr) throw rpcErr;

      // Remove synced entry from local queue
      writeQueue(readQueue().filter((e) => e.id !== entry.id));
      syncedCount += 1;
    } catch (err) {
      if (isNetworkError(err)) {
        writeQueue(
          readQueue().map((e) =>
            e.id === entry.id
              ? { ...e, status: "pending", error: "Waiting for internet connection" }
              : e
          )
        );
        break;
      }
      const message = getErrorMessage(err, "Could not sync order");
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
}

export async function syncOfflineQueue(): Promise<{
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
}> {
  if (!isBrowser() || syncInProgress || !navigator.onLine) {
    return { syncedCount: 0, failedCount: 0, remainingCount: readQueue().length };
  }

  syncInProgress = true;
  try {
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return await navigator.locks.request(
        "bb-offline-sync-lock",
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            return { syncedCount: 0, failedCount: 0, remainingCount: readQueue().length };
          }
          return await runSyncLoop();
        }
      );
    }
    return await runSyncLoop();
  } finally {
    syncInProgress = false;
  }
}
