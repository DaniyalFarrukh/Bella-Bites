"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, Loader2, Minus, Plus, Printer, Trash2, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { DialogFrame } from "@/components/ui/DialogFrame";
import { ItemThumbnail } from "@/components/ui/ItemThumbnail";
import { createClient } from "@/lib/supabase/client";
import { getErrorMessage } from "@/lib/supabase/errors";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { calculateOrderTotals, formatPKR } from "@/lib/domain/calculations";
import {
  enqueueOfflineOrder,
  isNetworkError,
  readCatalogCache,
  saveCatalogCache,
  type OfflineOrderPayload,
} from "@/lib/offline/syncQueue";
import { printOfflineKot } from "@/lib/offline/printKot";
import { useRealtimeRefresh } from "@/lib/realtime/useRealtimeRefresh";
import type {
  Addon,
  Deal,
  MenuCategory,
  MenuItem,
  MenuVariant,
  OrderSource,
  OrderType,
  PaymentMethod,
  RestaurantSettings,
  RestaurantTable,
  StaffRole,
} from "@/types/database";

interface CartLine {
  key: string;
  menuItem: MenuItem;
  variant: MenuVariant | null;
  quantity: number;
  addons: Array<{ addon: Addon; quantity: number }>;
  specialInstructions: string;
  dealBundle?: {
    bundleId: string;
    componentCount: number;
    requiredQty: number;
    savingsPerBundle: number;
  };
}

function CreateOrderContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const presetType = (searchParams.get("type") as OrderType) || "dine_in";
  const presetTableId = searchParams.get("tableId") || "";
  const presetName = searchParams.get("name") || "";
  const presetPhone = searchParams.get("phone") || "";
  const { isConfigured } = getSupabaseEnv();

  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [autoPrintKot, setAutoPrintKot] = useState(true);
  const submitLockRef = useRef(false);
  const dealCounterRef = useRef(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("bb_auto_print_kot");
      if (saved === "0") setAutoPrintKot(false);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleAutoPrintKot = (next: boolean) => {
    setAutoPrintKot(next);
    try {
      window.localStorage.setItem("bb_auto_print_kot", next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastOfflineOrder, setLastOfflineOrder] = useState<{
    payload: OfflineOrderPayload;
    tableLabel: string | null;
  } | null>(null);
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [role, setRole] = useState<StaffRole | null>(null);
  const [hasOpenShift, setHasOpenShift] = useState<boolean | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<{
    orderNumber: string;
    totalAmount: number;
    minutesAgo: number;
  } | null>(null);

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);

  const [catalogMode, setCatalogMode] = useState<"all" | "items" | "deals">("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [menuSearch, setMenuSearch] = useState("");
  const [variantItem, setVariantItem] = useState<MenuItem | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [expandedAddonsKey, setExpandedAddonsKey] = useState<string | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const [orderType, setOrderType] = useState<OrderType>(presetTableId ? "dine_in" : presetType);
  const [orderSource, setOrderSource] = useState<OrderSource>("walk_in");
  const [tableId, setTableId] = useState<string>(presetTableId);
  const isLockedToTable = Boolean(presetTableId) && orderType === "dine_in";

  useEffect(() => {
    if (presetTableId) {
      setOrderType("dine_in");
      setTableId(presetTableId);
    }
  }, [presetTableId]);
  const [customerName, setCustomerName] = useState(presetName);
  const [customerPhone, setCustomerPhone] = useState(presetPhone);
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [discountAmount, setDiscountAmount] = useState<string>("0");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [txRef, setTxRef] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);

  const loadData = useCallback(async () => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const [catRes, itemRes, dealRes, addonRes, tableRes, settingsRes, shiftRes, profRes] = await Promise.all([
        supabase.from("menu_categories").select("*").eq("is_active", true).order("sort_order"),
        supabase
          .from("menu_items")
          .select("*, menu_categories(name, slug), menu_variants(*)")
          .eq("is_active", true)
          .eq("is_available", true)
          .order("sort_order"),
        supabase
          .from("deals")
          .select("*, deal_items(*, menu_items(id, name, base_price), menu_variants(id, name, price))")
          .eq("is_active", true)
          .eq("is_available", true)
          .order("sort_order"),
        supabase.from("addons").select("*").eq("is_active", true).eq("is_available", true).order("name"),
        supabase.from("restaurant_tables").select("*").eq("is_active", true).order("table_number"),
        supabase.from("restaurant_settings").select("*").eq("id", 1).maybeSingle(),
        supabase.from("staff_shifts").select("id").eq("status", "open").limit(1).maybeSingle(),
        user
          ? supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (profRes.data?.role) {
        setRole(profRes.data.role as StaffRole);
      }

      if (!shiftRes.error) {
        setHasOpenShift(Boolean(shiftRes.data?.id));
      }

      if (catRes.error) throw catRes.error;
      if (itemRes.error) throw itemRes.error;

      const nextCategories = (catRes.data || []) as MenuCategory[];
      const nextItems = (itemRes.data || []) as MenuItem[];
      const nextDeals = (dealRes.data || []) as Deal[];
      const nextAddons = (addonRes.data || []) as Addon[];
      const nextTables = (tableRes.data || []) as RestaurantTable[];
      const nextSettings = (settingsRes.data as RestaurantSettings) || null;

      setCategories(nextCategories);
      setMenuItems(nextItems);
      setDeals(nextDeals);
      setAddons(nextAddons);
      setTables(nextTables);
      if (nextSettings) setSettings(nextSettings);
      setUsingOfflineCache(false);

      // Save catalog locally so staff can keep taking orders if internet drops
      saveCatalogCache({
        categories: nextCategories,
        menuItems: nextItems,
        deals: nextDeals,
        addons: nextAddons,
        tables: nextTables,
        settings: nextSettings,
      });
    } catch (e) {
      const cached = readCatalogCache();
      if (cached && isNetworkError(e)) {
        setCategories(cached.categories);
        setMenuItems(cached.menuItems);
        setDeals(cached.deals || []);
        setAddons(cached.addons);
        setTables(cached.tables);
        if (cached.settings) setSettings(cached.settings);
        setUsingOfflineCache(true);
        setError(null);
      } else {
        setError(e instanceof Error ? e.message : "Could not load menu. Try refreshing.");
      }
    } finally {
      setLoading(false);
    }
  }, [isConfigured]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!expandedAddonsKey) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-addons-panel]")) {
        setExpandedAddonsKey(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpandedAddonsKey(null);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [expandedAddonsKey]);

  const deliveryFee =
    orderType === "delivery" && cart.length > 0
      ? Number(settings?.default_delivery_fee ?? 150)
      : 0;

  const activeDealDiscount = useMemo(() => {
    const groups = new Map<string, CartLine[]>();
    for (const line of cart) {
      if (!line.dealBundle) continue;
      const arr = groups.get(line.dealBundle.bundleId) || [];
      arr.push(line);
      groups.set(line.dealBundle.bundleId, arr);
    }
    let totalSavings = 0;
    for (const lines of groups.values()) {
      const meta = lines[0]?.dealBundle;
      if (!meta || lines.length < meta.componentCount) continue;
      const completedBundles = Math.min(
        ...lines.map((l) => Math.floor(l.quantity / (l.dealBundle?.requiredQty || 1)))
      );
      if (completedBundles > 0) {
        totalSavings += completedBundles * meta.savingsPerBundle;
      }
    }
    return Math.round(totalSavings * 100) / 100;
  }, [cart]);

  const totals = useMemo(
    () =>
      calculateOrderTotals({
        lines: cart.map((line) => ({
          unitPrice: line.variant ? Number(line.variant.price) : Number(line.menuItem.base_price),
          quantity: line.quantity,
          addons: line.addons.map((a) => ({
            unitPrice: Number(a.addon.price),
            quantity: a.quantity,
          })),
        })),
        discountAmount: Math.round((Number(discountAmount || 0) + activeDealDiscount) * 100) / 100,
        deliveryFee,
      }),
    [cart, discountAmount, activeDealDiscount, deliveryFee]
  );

  const totalItemCount = cart.reduce((sum, line) => sum + line.quantity, 0);

  const isDigitalPayment =
    paymentMethod === "easypaisa" ||
    paymentMethod === "jazzcash" ||
    paymentMethod === "bank_transfer";

  const disabledReason =
    hasOpenShift === false && !usingOfflineCache
      ? "Open a shift first"
      : cart.length === 0
      ? "Add an item"
      : orderType === "dine_in" && !tableId
      ? "Select a table"
      : orderType === "delivery" &&
        (!customerName.trim() || !customerPhone.trim() || !deliveryAddress.trim())
      ? "Enter delivery details"
      : null;

  const addToCart = (item: MenuItem, variant: MenuVariant | null) => {
    const key = `${item.id}:${variant?.id || "default"}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key.startsWith(`${key}:`) && c.addons.length === 0);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          key: `${key}:${Date.now()}`,
          menuItem: item,
          variant,
          quantity: 1,
          addons: [],
          specialInstructions: "",
        },
      ];
    });
  };

  const handlePhoneAutofill = async (phoneVal: string) => {
    setCustomerPhone(phoneVal);
    const clean = phoneVal.replace(/\D/g, "");
    if (clean.length < 10 || !isConfigured) return;
    try {
      const supabase = createClient();
      const { data } = await supabase
        .from("orders")
        .select("customer_name, delivery_address")
        .ilike("customer_phone", `%${clean.slice(-8)}%`)
        .not("delivery_address", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data) {
        if (!customerName.trim() && data.customer_name) setCustomerName(data.customer_name);
        if (!deliveryAddress.trim() && data.delivery_address) setDeliveryAddress(data.delivery_address);
      }
    } catch {
      // Ignore silent autofill failures
    }
  };

  const addDealToCart = (deal: Deal) => {
    const dealItems = deal.deal_items || [];
    if (dealItems.length === 0) return;

    dealCounterRef.current += 1;
    const bundleId = `bundle-${deal.id}-${dealCounterRef.current}`;
    const linesToAdd: CartLine[] = [];
    let totalOrig = 0;

    dealItems.forEach((di) => {
      const menuItem = menuItems.find((m) => m.id === di.menu_item_id);
      if (!menuItem) return;
      const variant = di.variant_id
        ? menuItem.menu_variants?.find((v) => v.id === di.variant_id) || null
        : null;
      const qty = Number(di.quantity || 1);
      const origUnit = Number(variant?.price ?? menuItem.base_price);
      totalOrig += origUnit * qty;

      linesToAdd.push({
        key: `deal:${deal.id}:${di.id}:${Date.now()}:${Math.random().toString(36).slice(2, 5)}`,
        menuItem,
        variant,
        quantity: qty,
        addons: [],
        specialInstructions: `Deal: ${deal.name}`,
      });
    });

    if (linesToAdd.length === 0) return;

    const dealSavings = Math.max(0, Math.round((totalOrig - Number(deal.deal_price)) * 100) / 100);
    const taggedLines = linesToAdd.map((line) => ({
      ...line,
      dealBundle:
        dealSavings > 0
          ? {
              bundleId,
              componentCount: linesToAdd.length,
              requiredQty: line.quantity,
              savingsPerBundle: dealSavings,
            }
          : undefined,
    }));

    setCart((prev) => [...prev, ...taggedLines]);
    setNotice(`Added deal "${deal.name}" (${formatPKR(deal.deal_price)}) to order.`);
  };

  const handleTileClick = (item: MenuItem) => {
    const variants = item.menu_variants?.filter((v) => v.is_available) || [];
    if (variants.length > 0) {
      setVariantItem(item);
    } else {
      addToCart(item, null);
    }
  };

  const toggleAddon = (lineKey: string, addon: Addon) => {
    setCart((prev) =>
      prev.map((line) => {
        if (line.key !== lineKey) return line;
        const exists = line.addons.some((a) => a.addon.id === addon.id);
        return {
          ...line,
          addons: exists
            ? line.addons.filter((a) => a.addon.id !== addon.id)
            : [...line.addons, { addon, quantity: 1 }],
        };
      })
    );
  };

  const updateQty = (lineKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((line) =>
          line.key === lineKey ? { ...line, quantity: line.quantity + delta } : line
        )
        .filter((line) => line.quantity > 0)
    );
  };

  const refreshShiftStatus = useCallback(async () => {
    if (!isConfigured || usingOfflineCache) return;
    try {
      const supabase = createClient();
      const { data: shift, error: sErr } = await supabase
        .from("staff_shifts")
        .select("id")
        .eq("status", "open")
        .limit(1)
        .maybeSingle();
      if (!sErr) setHasOpenShift(Boolean(shift?.id));
    } catch {
      // ignore transient network check
    }
  }, [isConfigured, usingOfflineCache]);

  useRealtimeRefresh(["staff_shifts"], refreshShiftStatus, {
    enabled: isConfigured && !usingOfflineCache,
  });

  const submitOrderConfirmed = async (skipDuplicateCheck = false) => {
    if (submitLockRef.current) return;
    if (!isConfigured) {
      setError("Connect Supabase first to save orders.");
      return;
    }
    if (hasOpenShift === false && !usingOfflineCache) {
      setError("No shift is open. Please open a shift before placing orders.");
      return;
    }
    if (cart.length === 0) {
      setError("Please add at least one menu item to the order.");
      return;
    }
    if (orderType === "dine_in" && !tableId) {
      setError("Please select a table for dine-in orders.");
      return;
    }
    if (
      orderType === "delivery" &&
      (!customerName.trim() || !customerPhone.trim() || !deliveryAddress.trim())
    ) {
      setError(
        "Customer name, phone number, and delivery address are required for delivery orders."
      );
      return;
    }

    // Lock synchronously BEFORE any async await so rapid double-clicks can never clone an order
    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);
    setNotice(null);

    // Generate ONE stable idempotency ID and payload BEFORE try/catch so a dropped
    // network response after commit replays the exact same clientOrderId (never duplicates)
    const typePrefix =
      orderType === "dine_in" ? "DI" : orderType === "takeaway" ? "TA" : "DL";
    const clientOrderId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;
    const orderNumber = `${typePrefix}-${Date.now().toString().slice(-6)}`;
    const invoiceNumber = `INV-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();
    const resolvedCustomerName =
      customerName.trim() || (orderType === "dine_in" ? "Dine-in Guest" : "Walk-in");

    const offlinePayload: OfflineOrderPayload = {
      clientOrderId,
      orderNumber,
      invoiceNumber,
      orderType,
      orderSource,
      paymentMethod,
      isDigitalPayment,
      txRef: txRef.trim() || null,
      tableId: orderType === "dine_in" ? tableId : null,
      customerName: resolvedCustomerName,
      customerPhone: customerPhone.trim() || null,
      deliveryAddress: orderType === "delivery" ? deliveryAddress.trim() : null,
      deliveryInstructions:
        orderType === "delivery" ? deliveryInstructions.trim() || null : null,
      specialInstructions: specialInstructions.trim() || null,
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxRatePercent: 0,
      taxAmount: 0,
      deliveryFee: totals.deliveryFee,
      totalAmount: totals.totalAmount,
      confirmedAt: nowIso,
      items: cart.map((line) => {
        const unitPrice = line.variant
          ? Number(line.variant.price)
          : Number(line.menuItem.base_price);
        return {
          menuItemId: line.menuItem.id,
          variantId: line.variant?.id || null,
          itemName: line.menuItem.name,
          variantName: line.variant?.name || null,
          unitPrice,
          quantity: line.quantity,
          specialInstructions: line.specialInstructions.trim() || null,
          lineSubtotal: unitPrice * line.quantity,
          addons: line.addons.map((a) => ({
            addonId: a.addon.id,
            addonName: a.addon.name,
            unitPrice: Number(a.addon.price),
            quantity: a.quantity,
            lineTotal: Number(a.addon.price) * a.quantity * line.quantity,
          })),
        };
      }),
    };

    const saveLocallyAndReset = () => {
      const selectedTable =
        orderType === "dine_in" && tableId
          ? tables.find((t) => t.id === tableId)
          : null;
      const tableLabel = selectedTable ? `Table ${selectedTable.table_number}` : null;

      const queued = enqueueOfflineOrder(offlinePayload);
      if (!queued.ok) {
        // Storage failed — keep cart intact and do NOT print KOT or report success
        setError(queued.error);
        return;
      }

      setLastOfflineOrder({ payload: offlinePayload, tableLabel });
      setCart([]);
      setCustomerName("");
      setCustomerPhone("");
      setDeliveryAddress("");
      setDeliveryInstructions("");
      setSpecialInstructions("");
      setDiscountAmount("0");
      setTxRef("");
      setTableId("");
      setMobileCartOpen(false);
      setNotice(
        `No internet — saved #${orderNumber} on this device (${formatPKR(totals.totalAmount)}). It will sync automatically when online.`
      );

      // Immediately open the thermal-friendly KOT print dialog so kitchen can start cooking
      printOfflineKot(offlinePayload, { tableLabel });
    };

    try {
      // Check for recent duplicate order (last 30 minutes, exact same type + target + items)
      if (
        !skipDuplicateCheck &&
        typeof navigator !== "undefined" &&
        navigator.onLine &&
        !usingOfflineCache
      ) {
        try {
          const supabase = createClient();
          const thirtyMinsAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
          const { data: recentOrders } = await supabase
            .from("orders")
            .select(
              "id, order_number, order_type, table_id, customer_phone, total_amount, created_at, order_items(menu_item_id, variant_id, quantity)"
            )
            .eq("order_type", orderType)
            .neq("status", "cancelled")
            .gte("created_at", thirtyMinsAgo)
            .order("created_at", { ascending: false })
            .limit(15);

          const buildSig = (
            items: Array<{ menu_item_id: string; variant_id?: string | null; quantity: number }>
          ) =>
            items
              .map((i) => `${i.menu_item_id}:${i.variant_id || ""}:${i.quantity}`)
              .sort()
              .join("|");

          const currentSig = buildSig(
            cart.map((line) => ({
              menu_item_id: line.menuItem.id,
              variant_id: line.variant?.id || null,
              quantity: line.quantity,
            }))
          );

          const normalizedPhone = customerPhone.replace(/\D/g, "");
          const match = (recentOrders || []).find((ord) => {
            if (orderType === "dine_in" && ord.table_id !== tableId) return false;
            if (orderType === "delivery") {
              const ordPhone = String(ord.customer_phone || "").replace(/\D/g, "");
              if (normalizedPhone && ordPhone && normalizedPhone !== ordPhone) return false;
            }
            const ordItems = (ord.order_items || []) as Array<{
              menu_item_id: string;
              variant_id?: string | null;
              quantity: number;
            }>;
            return buildSig(ordItems) === currentSig;
          });

          if (match) {
            const minsAgo = Math.max(
              0,
              Math.round((Date.now() - new Date(match.created_at).getTime()) / 60000)
            );
            setDuplicateWarning({
              orderNumber: match.order_number,
              totalAmount: Number(match.total_amount || 0),
              minutesAgo: minsAgo,
            });
            return;
          }
        } catch {
          // Non-blocking duplicate check: continue placing order if lookup fails
        }
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        saveLocallyAndReset();
        return;
      }

      const supabase = createClient();
      const rpcItems = cart.map((line) => ({
        menu_item_id: line.menuItem.id,
        variant_id: line.variant?.id || null,
        quantity: line.quantity,
        special_instructions: line.specialInstructions.trim() || null,
        addons: line.addons.map((a) => ({
          addon_id: a.addon.id,
          quantity: a.quantity,
        })),
      }));

      const { data: orderData, error: orderErr } = await supabase.rpc("create_order_atomic", {
        p_order_type: orderType,
        p_table_id: orderType === "dine_in" ? tableId : null,
        p_customer_name: resolvedCustomerName,
        p_customer_phone: customerPhone.trim() || null,
        p_delivery_address: orderType === "delivery" ? deliveryAddress.trim() : null,
        p_delivery_instructions:
          orderType === "delivery" ? deliveryInstructions.trim() || null : null,
        p_special_instructions: specialInstructions.trim() || null,
        p_discount_amount: totals.discountAmount,
        p_payment_method: paymentMethod,
        p_tx_ref: txRef.trim() || null,
        p_items: rpcItems,
        p_client_order_id: clientOrderId,
        p_confirmed_at: nowIso,
        p_order_source: orderSource,
      });

      if (orderErr) throw orderErr;

      setMobileCartOpen(false);
      if (autoPrintKot) {
        try {
          window.sessionStorage.setItem("bb_autoprint_kot_order_id", String(orderData.id));
        } catch {
          // ignore storage errors
        }
      }
      router.push(`/orders/${orderData.id}`);
    } catch (e) {
      if (isNetworkError(e)) {
        // Reuse the EXACT same clientOrderId & offlinePayload so replaying after a dropped
        // response is 100% idempotent on the server and checks storage persistence before clearing cart
        saveLocallyAndReset();
        return;
      }
      setError(getErrorMessage(e, "Could not place order. Please try again."));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitOrderConfirmed(false);
  };

  const visibleItems = menuItems.filter((i) => {
    if (selectedCategory !== "all" && i.category_id !== selectedCategory) return false;
    if (menuSearch.trim() && !i.name.toLowerCase().includes(menuSearch.toLowerCase())) {
      return false;
    }
    return true;
  });

  const getCatDot = (slug: string, name: string): string => {
    const key = `${slug} ${name}`.toLowerCase();
    if (key.includes("pizza")) return "bg-orange-500";
    if (key.includes("burger")) return "bg-amber-500";
    if (key.includes("wrap") || key.includes("chicken")) return "bg-yellow-500";
    if (key.includes("starter") || key.includes("side")) return "bg-lime-600";
    if (key.includes("soup")) return "bg-rose-500";
    if (key.includes("gravy") || key.includes("gravies") || key.includes("thai")) return "bg-red-500";
    if (key.includes("korean")) return "bg-fuchsia-500";
    if (key.includes("chow") || key.includes("rice") || key.includes("pasta")) return "bg-indigo-500";
    if (key.includes("drink")) return "bg-teal-500";
    if (key.includes("dessert")) return "bg-violet-500";
    return "bg-stone-400";
  };

  const groupedSections = categories
    .filter((cat) => selectedCategory === "all" || cat.id === selectedCategory)
    .map((cat) => ({
      category: cat,
      items: visibleItems
        .filter((i) => i.category_id === cat.id)
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((g) => g.items.length > 0);

  const getCartQtyForItem = (itemId: string) =>
    cart
      .filter((c) => c.menuItem.id === itemId)
      .reduce((sum, c) => sum + c.quantity, 0);

  const renderOrderPanel = (inDrawer = false) => (
    <div
      className={`flex min-w-0 flex-col overflow-y-auto overscroll-contain bg-white ${
        inDrawer
          ? "h-full scroll-pt-16 pb-[var(--bb-safe-bottom)]"
          : "bb-pos-shadow rounded-2xl border border-black/[0.06] lg:sticky lg:top-[84px] lg:max-h-[calc(100dvh-7.25rem)]"
      }`}
    >
      <div className={`flex shrink-0 items-center justify-between gap-3 bg-white px-4 pt-3 pb-2 ${inDrawer ? "sticky top-0 z-10 border-b border-divider" : ""}`}>
        <div>
          <div className="text-[15px] font-semibold text-foreground">Purchase Items</div>
          <div className="text-[11px] text-ink-muted">
            {totalItemCount} item{totalItemCount === 1 ? "" : "s"} in cart
          </div>
        </div>
        {inDrawer && (
          <button
            type="button"
            onClick={() => setMobileCartOpen(false)}
            aria-label="Close order panel"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-subtle"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="shrink-0 space-y-2.5 border-b border-black/[0.06] p-4">
        {/* Blink-style segmented order type pills */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-subtle p-1">
          {([
            { value: "dine_in", label: "Dine-in" },
            { value: "takeaway", label: "Takeaway" },
            { value: "delivery", label: "Delivery" },
          ] as const).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => setOrderType(value)}
              className={`h-8 rounded-lg text-[12px] font-medium transition-colors ${
                orderType === value
                  ? "bg-brand text-white shadow-sm"
                  : "text-ink-secondary hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Blink-style Order Source selector */}
        <select
          value={orderSource}
          onChange={(e) => setOrderSource(e.target.value as OrderSource)}
          aria-label="Order source"
          className="h-8 w-full rounded-lg border border-black/[0.08] bg-background px-2.5 text-[12px] font-medium text-ink-secondary outline-none focus:border-brand"
        >
          <option value="walk_in">Source: Walk-in / Counter</option>
          <option value="phone">Source: Phone call</option>
          <option value="whatsapp">Source: WhatsApp</option>
          <option value="foodpanda">Source: Foodpanda</option>
        </select>

        {/* Required fields for selected order type */}
        {orderType === "dine_in" &&
          (isLockedToTable ? (
            (() => {
              const lockedTable = tables.find((t) => t.id === tableId);
              return (
                <div className="flex h-9 w-full items-center justify-between rounded-lg border border-brand/30 bg-brand-soft px-3 text-[13px] font-medium text-brand-hover">
                  <span className="truncate">
                    {lockedTable
                      ? `Table ${lockedTable.table_number} · ${lockedTable.section}`
                      : "Selected table"}
                  </span>
                  <Link
                    href="/tables"
                    className="ml-2 shrink-0 text-[11px] font-medium text-brand underline underline-offset-2 hover:text-brand-hover"
                  >
                    Tables
                  </Link>
                </div>
              );
            })()
          ) : (
            <select
              value={tableId}
              onChange={(e) => setTableId(e.target.value)}
              aria-label="Select table"
              className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[13px] outline-none focus:border-brand"
            >
              <option value="">Select table...</option>
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  Table {t.table_number} · {t.section} ({t.status})
                </option>
              ))}
            </select>
          ))}

        {orderType === "delivery" && (
          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name *"
                className="h-9 min-w-0 rounded-lg border border-black/[0.1] px-2.5 text-[13px] outline-none focus:border-brand"
              />
              <input
                value={customerPhone}
                onChange={(e) => handlePhoneAutofill(e.target.value)}
                placeholder="Phone *"
                className="h-9 min-w-0 rounded-lg border border-black/[0.1] px-2.5 text-[13px] outline-none focus:border-brand"
              />
            </div>
            <input
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Delivery address *"
              className="h-9 w-full rounded-lg border border-black/[0.1] px-2.5 text-[13px] outline-none focus:border-brand"
            />
            <input
              value={deliveryInstructions}
              onChange={(e) => setDeliveryInstructions(e.target.value)}
              placeholder="Delivery note (optional)"
              className="h-9 w-full rounded-lg border border-black/[0.08] px-2.5 text-[12px] outline-none focus:border-brand"
            />
          </div>
        )}
      </div>

      {/* Middle scrollable item list */}
      <div className="min-h-[120px] flex-1 overflow-y-auto border-b border-black/[0.06] px-3.5 py-1.5 lg:max-h-[40dvh]">
        {cart.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-ink-muted">
            Tap a menu item to add it.
          </p>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {cart.map((line) => {
              const unitPrice = line.variant
                ? Number(line.variant.price)
                : Number(line.menuItem.base_price);
              const addonsUnitTotal = line.addons.reduce(
                (sum, a) => sum + Number(a.addon.price) * a.quantity,
                0
              );
              const lineTotal = (unitPrice + addonsUnitTotal) * line.quantity;
              const isOpen = expandedAddonsKey === line.key;

              return (
                <div key={line.key} className="py-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium leading-tight text-foreground">
                        {line.menuItem.name}
                        {line.variant ? (
                          <span className="font-normal text-ink-muted">
                            {" "}
                            · {line.variant.name}
                          </span>
                        ) : null}
                      </div>
                      {line.addons.length > 0 && (
                        <div className="mt-0.5 truncate text-[11px] text-brand-hover">
                          + {line.addons.map((a) => a.addon.name).join(", ")}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => prev.filter((c) => c.key !== line.key))
                      }
                      aria-label="Remove item"
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-semibold tabular-nums text-foreground">
                        {formatPKR(lineTotal)}
                      </span>
                      {addons.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAddonsKey((prev) =>
                              prev === line.key ? null : line.key
                            )
                          }
                          className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                            isOpen || line.addons.length > 0
                              ? "bg-brand-soft text-brand-hover"
                              : "text-ink-muted hover:bg-subtle hover:text-foreground"
                          }`}
                        >
                          <span>
                            {line.addons.length > 0
                              ? `Extras (${line.addons.length})`
                              : "+ Add-ons"}
                          </span>
                          {isOpen ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateQty(line.key, -1)}
                        aria-label="Decrease quantity"
                        className="flex size-6 items-center justify-center rounded-full border border-black/[0.12] bg-white text-ink-secondary hover:bg-subtle [@media(pointer:coarse)]:size-9"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-5 text-center text-[12px] font-semibold tabular-nums text-foreground">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(line.key, 1)}
                        aria-label="Increase quantity"
                        className="flex size-6 items-center justify-center rounded-full bg-brand text-white hover:bg-brand-hover [@media(pointer:coarse)]:size-9"
                      >
                        <Plus className="h-3 w-3" strokeWidth={2.2} />
                      </button>
                    </div>
                  </div>

                  {addons.length > 0 && isOpen && (
                    <div
                      data-addons-panel
                      className="mt-2 space-y-1 rounded-xl border border-black/[0.08] bg-background/80 p-2"
                    >
                      {addons.map((a) => {
                        const selected = line.addons.some((x) => x.addon.id === a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => toggleAddon(line.key, a)}
                            className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                              selected
                                ? "border-brand bg-brand-soft font-medium text-brand-hover"
                                : "border-transparent bg-white text-foreground hover:border-black/[0.1]"
                            }`}
                          >
                            <span className="truncate pr-2">{a.name}</span>
                            <span className="shrink-0 tabular-nums text-[11px] font-semibold">
                              {selected ? "Added · " : "+"}
                              {formatPKR(a.price)}
                            </span>
                          </button>
                        );
                      })}
                      <div className="flex items-center justify-between pt-1">
                        {line.addons.length > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((c) =>
                                  c.key === line.key ? { ...c, addons: [] } : c
                                )
                              )
                            }
                            className="text-[11px] font-medium text-rose-600 hover:underline"
                          >
                            Clear all
                          </button>
                        ) : (
                          <span />
                        )}
                        {role === "admin" && (
                          <Link
                            href="/menu?tab=addons"
                            className="text-[11px] font-medium text-brand hover:underline"
                          >
                            Edit prices →
                          </Link>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Collapsible optional fields: Add details */}
        <div className="mt-2 border-t border-black/[0.06] pt-2">
          <button
            type="button"
            onClick={() => setDetailsOpen((p) => !p)}
            className="flex w-full items-center justify-between py-1 text-[12px] font-medium text-ink-secondary hover:text-foreground"
          >
            <span>Add details</span>
            {detailsOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {detailsOpen && (
            <div className="mt-2 space-y-2 pb-1 text-[12px]">
              {orderType !== "delivery" && (
                <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer name"
                    className="h-8 min-w-0 rounded-lg border border-black/[0.1] px-2.5 outline-none focus:border-brand"
                  />
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Phone"
                    className="h-8 min-w-0 rounded-lg border border-black/[0.1] px-2.5 outline-none focus:border-brand"
                  />
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <label className="text-ink-secondary">Discount (PKR)</label>
                <input
                  type="number"
                  min="0"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className="h-8 w-24 rounded-lg border border-black/[0.1] px-2 text-right tabular-nums outline-none focus:border-brand"
                />
              </div>
              <input
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                placeholder="Kitchen note (e.g. less spicy)"
                className="h-8 w-full rounded-lg border border-black/[0.1] px-2.5 outline-none focus:border-brand"
              />
            </div>
          )}
        </div>
      </div>

      {/* Bottom fixed area: BlinkPOS payment pills + dashed receipt totals + pill Create Order */}
      <div className="shrink-0 space-y-3 border-t border-black/[0.06] bg-white p-4">
        <div className="space-y-2">
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-subtle p-1">
            {([
              { id: "cash", label: "Cash" },
              { id: "card", label: "Card" },
              { id: "easypaisa", label: "Easy" },
              { id: "jazzcash", label: "Jazz" },
              { id: "bank_transfer", label: "Bank" },
            ] as const).map((pm) => (
              <button
                key={pm.id}
                type="button"
                onClick={() => setPaymentMethod(pm.id)}
                className={`h-8 rounded-lg text-[11px] font-medium transition-colors ${
                  paymentMethod === pm.id
                    ? "bg-foreground text-white shadow-xs"
                    : "text-ink-secondary hover:text-foreground"
                }`}
              >
                {pm.label}
              </button>
            ))}
          </div>

          {isDigitalPayment && (
            <input
              value={txRef}
              onChange={(e) => setTxRef(e.target.value)}
              placeholder="Payment reference (verified later)"
              className="h-9 w-full rounded-xl border border-amber-300 bg-amber-50/50 px-3 text-[12px] outline-none focus:border-brand"
            />
          )}
        </div>

        {/* Receipt-style dashed totals card */}
        <div className="space-y-1.5 rounded-xl border border-dashed border-black/[0.14] bg-background p-3 text-[12px]">
          <div className="flex justify-between text-ink-secondary">
            <span>Subtotal</span>
            <span className="tabular-nums font-medium text-foreground">{formatPKR(totals.subtotal)}</span>
          </div>
          {totals.discountAmount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Discount</span>
              <span className="tabular-nums font-medium">-{formatPKR(totals.discountAmount)}</span>
            </div>
          )}
          {deliveryFee > 0 && (
            <div className="flex justify-between text-ink-secondary">
              <span>Delivery charges</span>
              <span className="tabular-nums font-medium text-foreground">{formatPKR(deliveryFee)}</span>
            </div>
          )}
          {specialInstructions.trim() && (
            <div className="truncate text-[11px] text-amber-800">
              Note: {specialInstructions.trim()}
            </div>
          )}
          <div className="flex justify-between border-t border-dashed border-black/[0.14] pt-2 text-[15px] font-bold text-foreground">
            <span>Grand Total</span>
            <span className="tabular-nums">{formatPKR(totals.totalAmount)}</span>
          </div>
        </div>

        <label className="mb-2 flex cursor-pointer items-center justify-between rounded-lg border border-black/[0.08] bg-subtle/60 px-3 py-2 text-[12px] font-medium text-foreground">
          <span>Auto-print kitchen KOT slip on order</span>
          <input
            type="checkbox"
            checked={autoPrintKot}
            onChange={(e) => toggleAutoPrintKot(e.target.checked)}
            className="h-4 w-4 accent-brand"
          />
        </label>

        <div>
          <button
            type="submit"
            disabled={submitting || Boolean(disabledReason)}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-brand text-[14px] font-semibold text-white shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Create Order
          </button>
          {disabledReason && !submitting && (
            <p className="mt-1 text-center text-[12px] text-ink-muted">
              {disabledReason}
            </p>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <AppShell title="New order" defaultSidebarCollapsed hideNewOrderButton>
      {!isConfigured && <SetupBanner />}
      {hasOpenShift === false && !usingOfflineCache && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] font-medium text-amber-950">
          <span>
            No shift is open. Open a shift before placing orders so cash and sales are tracked properly.
          </span>
          <Link
            href="/shifts"
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-amber-600 px-3 text-[12px] font-semibold text-white hover:bg-amber-700"
          >
            Open shift →
          </Link>
        </div>
      )}
      {usingOfflineCache && (
        <div className="mb-3 rounded-lg bg-amber-50 px-4 py-2.5 text-[13px] font-medium text-amber-900">
          You are offline — showing saved menu. New orders will be saved on this device and synced when internet returns.
        </div>
      )}
      {notice && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          <span>{notice}</span>
          {lastOfflineOrder && (
            <button
              type="button"
              onClick={() =>
                printOfflineKot(lastOfflineOrder.payload, {
                  tableLabel: lastOfflineOrder.tableLabel,
                })
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-[12px] font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              <Printer className="h-3.5 w-3.5" /> Print KOT
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} />
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading menu..." />
      ) : (
        <form onSubmit={handleSubmitOrder} className="pb-20 lg:pb-0">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            {/* Left: Blink-style mode toggle + search + chips + categorized tiles */}
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="bb-pos-shadow inline-flex rounded-xl bg-white p-1">
                  {([
                    { key: "all", label: "All Menu" },
                    { key: "items", label: `Items (${menuItems.length})` },
                    { key: "deals", label: `Deals (${deals.length})` },
                  ] as const).map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => setCatalogMode(m.key)}
                      className={`h-8 rounded-lg px-3 text-[12px] font-medium transition-colors ${
                        catalogMode === m.key
                          ? "bg-brand text-white shadow-xs"
                          : "text-ink-secondary hover:text-foreground"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <input
                  value={menuSearch}
                  onChange={(e) => setMenuSearch(e.target.value)}
                  placeholder="Search menu items or deals"
                  className="bb-pos-shadow h-10 min-w-[200px] flex-1 rounded-xl border border-black/[0.06] bg-white px-4 text-[14px] text-foreground outline-none placeholder:text-ink-muted focus:border-brand"
                />
              </div>

              {/* Deals section when in All or Deals mode */}
              {(catalogMode === "deals" || catalogMode === "all") && deals.length > 0 && (
                <section className="space-y-2.5 pt-1">
                  <div className="flex items-center gap-2 border-b border-black/[0.08] pb-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-brand" />
                    <h2 className="text-[15px] font-semibold text-foreground">Deals &amp; Combos</h2>
                    <span className="text-[12px] text-ink-muted">{deals.length}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                    {deals
                      .filter(
                        (d) =>
                          !menuSearch.trim() ||
                          d.name.toLowerCase().includes(menuSearch.toLowerCase())
                      )
                      .map((deal) => (
                        <button
                          key={deal.id}
                          type="button"
                          onClick={() => addDealToCart(deal)}
                          className="flex flex-col justify-between rounded-xl border border-brand/25 bg-brand-soft/45 p-3.5 text-left transition-colors hover:border-brand/60 hover:bg-brand-soft/80"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[14px] font-semibold text-foreground">
                                {deal.name}
                              </span>
                              <span className="shrink-0 rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                                Deal
                              </span>
                            </div>
                            {deal.description && (
                              <p className="mt-1 line-clamp-2 text-[12px] text-ink-secondary">
                                {deal.description}
                              </p>
                            )}
                          </div>
                          <div className="mt-2.5 flex items-baseline gap-2">
                            <span className="text-[14px] font-bold tabular-nums text-brand">
                              {formatPKR(deal.deal_price)}
                            </span>
                            {Number(deal.original_price) > Number(deal.deal_price) && (
                              <span className="text-[12px] tabular-nums text-ink-muted line-through">
                                {formatPKR(deal.original_price)}
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                  </div>
                </section>
              )}

              {catalogMode === "deals" && deals.length === 0 && (
                <p className="py-12 text-center text-[13px] text-ink-muted">
                  No deals created yet. Add deals from Menu → Deals tab.
                </p>
              )}

              {catalogMode !== "deals" && (
                <>

              {/* Category chips — BlinkPOS white pills with crimson active state */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium transition-colors ${
                    selectedCategory === "all"
                      ? "bg-brand text-white shadow-xs"
                      : "bb-pos-shadow bg-white text-ink-secondary hover:bg-brand-soft hover:text-brand"
                  }`}
                >
                  <span>All Items</span>
                  <span
                    className={`tabular-nums text-[11px] ${
                      selectedCategory === "all" ? "text-white/80" : "text-ink-muted"
                    }`}
                  >
                    {menuItems.length}
                  </span>
                </button>
                {categories.map((cat) => {
                  const count = menuItems.filter((i) => i.category_id === cat.id).length;
                  if (count === 0) return null;
                  const active = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(active ? "all" : cat.id)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium transition-colors ${
                        active
                          ? "bg-brand font-semibold text-white shadow-xs"
                          : "bb-pos-shadow bg-white text-ink-secondary hover:bg-brand-soft hover:text-brand"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          active ? "bg-white/85" : getCatDot(cat.slug, cat.name)
                        }`}
                      />
                      <span>{cat.name}</span>
                      <span
                        className={`tabular-nums text-[11px] ${
                          active ? "text-white/80" : "text-ink-muted"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Categorized menu sections */}
              {groupedSections.length === 0 ? (
                <p className="py-12 text-center text-[13px] text-ink-muted">
                  No matching items. Try clearing your search.
                </p>
              ) : (
                <div className="space-y-6 pt-1">
                  {groupedSections.map(({ category, items: secItems }) => (
                    <section key={category.id} className="space-y-2.5">
                      <div className="flex items-center justify-between border-b border-black/[0.08] pb-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2.5 w-2.5 rounded-full ${getCatDot(
                              category.slug,
                              category.name
                            )}`}
                          />
                          <h2 className="text-[15px] font-semibold text-foreground">
                            {category.name}
                          </h2>
                          <span className="text-[12px] text-ink-muted">
                            {secItems.length}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                        {secItems.map((item) => {
                          const variants = item.menu_variants?.filter((v) => v.is_available) || [];
                          const displayPrice =
                            variants.length > 0
                              ? `From ${formatPKR(
                                  Math.min(...variants.map((v) => Number(v.price)))
                                )}`
                              : formatPKR(item.base_price);
                          const inCartQty = getCartQtyForItem(item.id);

                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleTileClick(item)}
                              className={`relative flex min-h-[148px] flex-col items-center justify-between rounded-2xl border p-3.5 text-center transition-[transform,border-color,background-color] duration-150 active:scale-[0.98] ${
                                inCartQty > 0
                                  ? "border-brand/60 bg-brand-soft/45 shadow-xs"
                                  : "border-black/[0.08] bg-white hover:border-brand/40 hover:shadow-xs"
                              }`}
                            >
                              {inCartQty > 0 && (
                                <span className="absolute right-2.5 top-2.5 z-10 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-semibold tabular-nums text-white shadow-xs">
                                  {inCartQty}
                                </span>
                              )}
                              <div className="mb-2 flex h-[76px] w-full items-center justify-center">
                                <ItemThumbnail
                                  name={item.name}
                                  category={category.name}
                                  imageUrl={item.image_url}
                                  size="lg"
                                  className="!h-[72px] !w-[72px] !rounded-xl !border-0 !text-[34px]"
                                />
                              </div>
                              <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground">
                                {item.name}
                              </span>
                              <span className="mt-1 text-[13px] font-semibold tabular-nums text-brand">
                                {displayPrice}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
                </>
              )}
            </div>

            {/* Right panel (desktop) */}
            <div className="hidden lg:block">{renderOrderPanel(false)}</div>
          </div>

          {/* Mobile bottom bar to open order panel */}
          <div className="fixed inset-x-0 bottom-[var(--bb-mobile-nav-height)] z-30 border-t border-black/[0.08] bg-white py-2.5 pr-[max(0.75rem,var(--bb-safe-right))] pl-[max(0.75rem,var(--bb-safe-left))] shadow-md lg:hidden">
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              aria-haspopup="dialog"
              className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 rounded-lg bg-brand px-3 py-1 text-left text-[14px] font-semibold text-white"
            >
              <span>
                {totalItemCount} item{totalItemCount === 1 ? "" : "s"}
              </span>
              <span className="tabular-nums">
                View order · {formatPKR(totals.totalAmount)}
              </span>
            </button>
          </div>

          {/* Mobile slide-over order panel */}
          <DialogFrame
            open={mobileCartOpen}
            onClose={() => setMobileCartOpen(false)}
            label="Order panel"
            className="justify-end pt-[var(--bb-safe-top)] pr-[var(--bb-safe-right)] pl-[var(--bb-safe-left)]"
          >
            <div className="h-full w-full max-w-sm bg-white shadow-xl">
              {renderOrderPanel(true)}
            </div>
          </DialogFrame>
        </form>
      )}

      {/* Duplicate Order Confirmation Modal */}
      <Modal
        open={Boolean(duplicateWarning)}
        title="Duplicate order detected"
        subtitle="The exact same items were just ordered a moment ago."
        onClose={() => setDuplicateWarning(null)}
        maxWidth="max-w-md"
      >
        {duplicateWarning && (
          <div className="space-y-4 text-[13px]">
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-amber-950">
              You already placed{" "}
              <strong>#{duplicateWarning.orderNumber}</strong> (
              <strong>{formatPKR(duplicateWarning.totalAmount)}</strong>){" "}
              {duplicateWarning.minutesAgo === 0
                ? "just now"
                : `${duplicateWarning.minutesAgo} min ago`}
              . Are you sure you want to make this same order again?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDuplicateWarning(null)}
                className="h-10 rounded-xl border border-black/[0.1] px-4 font-medium hover:bg-subtle"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  setDuplicateWarning(null);
                  await submitOrderConfirmed(true);
                }}
                className="h-10 rounded-xl bg-brand px-4 font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
              >
                Yes, place order
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Size / Variant Popup */}
      <Modal
        open={Boolean(variantItem)}
        title={variantItem?.name || "Choose size"}
        onClose={() => setVariantItem(null)}
      >
        {variantItem && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-xl bg-background p-3">
              <ItemThumbnail
                name={variantItem.name}
                category={variantItem.menu_categories?.name}
                imageUrl={variantItem.image_url}
                size="lg"
                className="!h-14 !w-14 !rounded-xl"
              />
              <div>
                <div className="text-[14px] font-semibold text-foreground">
                  {variantItem.name}
                </div>
                <div className="text-[12px] text-ink-muted">
                  Choose a size to add to order
                </div>
              </div>
            </div>
            <div className="space-y-2">
              {[...(variantItem.menu_variants?.filter((v) => v.is_available) || [])]
                .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
                .map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    addToCart(variantItem, v);
                    setVariantItem(null);
                  }}
                  className="flex h-12 w-full items-center justify-between rounded-xl border border-black/[0.1] bg-white px-4 text-[14px] transition-colors hover:border-brand hover:bg-brand-soft"
                >
                  <span className="font-medium text-foreground">{v.name}</span>
                  <span className="font-semibold tabular-nums text-brand">
                    {formatPKR(v.price)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}

export default function NewOrderPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <CreateOrderContent />
    </Suspense>
  );
}
