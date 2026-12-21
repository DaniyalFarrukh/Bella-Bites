"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, Loader2, Minus, Plus, Trash2, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState, Modal } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { calculateOrderTotals, formatPKR } from "@/lib/domain/calculations";
import {
  enqueueOfflineOrder,
  isNetworkError,
  readCatalogCache,
  saveCatalogCache,
} from "@/lib/offline/syncQueue";
import type {
  Addon,
  MenuCategory,
  MenuItem,
  MenuVariant,
  OrderType,
  PaymentMethod,
  RestaurantSettings,
  RestaurantTable,
} from "@/types/database";

interface CartLine {
  key: string;
  menuItem: MenuItem;
  variant: MenuVariant | null;
  quantity: number;
  addons: Array<{ addon: Addon; quantity: number }>;
  specialInstructions: string;
}

function CreateOrderContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const presetType = (searchParams.get("type") as OrderType) || "dine_in";
  const presetTableId = searchParams.get("tableId") || "";
  const { isConfigured } = getSupabaseEnv();

  const [loading, setLoading] = useState(isConfigured);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [menuSearch, setMenuSearch] = useState("");
  const [variantItem, setVariantItem] = useState<MenuItem | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  const [orderType, setOrderType] = useState<OrderType>(presetType);
  const [tableId, setTableId] = useState<string>(presetTableId);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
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
      const [catRes, itemRes, addonRes, tableRes, settingsRes] = await Promise.all([
        supabase.from("menu_categories").select("*").eq("is_active", true).order("sort_order"),
        supabase
          .from("menu_items")
          .select("*, menu_categories(name, slug), menu_variants(*)")
          .eq("is_active", true)
          .eq("is_available", true)
          .order("sort_order"),
        supabase.from("addons").select("*").eq("is_active", true).eq("is_available", true).order("name"),
        supabase.from("restaurant_tables").select("*").eq("is_active", true).order("table_number"),
        supabase.from("restaurant_settings").select("*").eq("id", 1).maybeSingle(),
      ]);

      if (catRes.error) throw catRes.error;
      if (itemRes.error) throw itemRes.error;

      const nextCategories = (catRes.data || []) as MenuCategory[];
      const nextItems = (itemRes.data || []) as MenuItem[];
      const nextAddons = (addonRes.data || []) as Addon[];
      const nextTables = (tableRes.data || []) as RestaurantTable[];
      const nextSettings = (settingsRes.data as RestaurantSettings) || null;

      setCategories(nextCategories);
      setMenuItems(nextItems);
      setAddons(nextAddons);
      setTables(nextTables);
      if (nextSettings) setSettings(nextSettings);
      setUsingOfflineCache(false);

      // Save catalog locally so staff can keep taking orders if internet drops
      saveCatalogCache({
        categories: nextCategories,
        menuItems: nextItems,
        addons: nextAddons,
        tables: nextTables,
        settings: nextSettings,
      });
    } catch (e) {
      const cached = readCatalogCache();
      if (cached && isNetworkError(e)) {
        setCategories(cached.categories);
        setMenuItems(cached.menuItems);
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

  const taxRate = Number(settings?.tax_rate_percent ?? 16);
  const deliveryFee = orderType === "delivery" ? Number(settings?.default_delivery_fee ?? 150) : 0;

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
        discountAmount: Number(discountAmount || 0),
        taxRatePercent: taxRate,
        deliveryFee,
      }),
    [cart, discountAmount, taxRate, deliveryFee]
  );

  const totalItemCount = cart.reduce((sum, line) => sum + line.quantity, 0);

  const isDigitalPayment =
    paymentMethod === "easypaisa" ||
    paymentMethod === "jazzcash" ||
    paymentMethod === "bank_transfer";

  const disabledReason =
    cart.length === 0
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

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConfigured) {
      setError("Connect Supabase first to save orders.");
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

    setSubmitting(true);
    setError(null);
    setNotice(null);

    const typePrefix =
      orderType === "dine_in" ? "DI" : orderType === "takeaway" ? "TA" : "DL";
    const orderNumber = `${typePrefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    const invoiceNumber = `INV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowIso = new Date().toISOString();
    const resolvedCustomerName =
      customerName.trim() || (orderType === "dine_in" ? "Dine-in Guest" : "Walk-in");

    const buildOfflinePayload = () => ({
      orderNumber,
      invoiceNumber,
      orderType,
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
      taxRatePercent: taxRate,
      taxAmount: totals.taxAmount,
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
    });

    const saveLocallyAndReset = () => {
      enqueueOfflineOrder(buildOfflinePayload());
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
      setSubmitting(false);
    };

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      saveLocallyAndReset();
      return;
    }

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const { data: orderData, error: orderErr } = await supabase
        .from("orders")
        .insert({
          order_number: orderNumber,
          invoice_number: invoiceNumber,
          order_type: orderType,
          status: "confirmed",
          kitchen_status: "new",
          delivery_status: orderType === "delivery" ? "awaiting_preparation" : "not_applicable",
          payment_status: isDigitalPayment ? "pending_verification" : "unpaid",
          preferred_payment_method: paymentMethod,
          table_id: orderType === "dine_in" ? tableId : null,
          customer_name: resolvedCustomerName,
          customer_phone: customerPhone.trim() || null,
          delivery_address: orderType === "delivery" ? deliveryAddress.trim() : null,
          delivery_instructions:
            orderType === "delivery" ? deliveryInstructions.trim() || null : null,
          special_instructions: specialInstructions.trim() || null,
          subtotal: totals.subtotal,
          discount_amount: totals.discountAmount,
          tax_rate_percent: taxRate,
          tax_amount: totals.taxAmount,
          delivery_fee: totals.deliveryFee,
          total_amount: totals.totalAmount,
          paid_amount: 0,
          balance_due: totals.totalAmount,
          confirmed_at: nowIso,
          created_by: user?.id || null,
        })
        .select("*")
        .single();

      if (orderErr) throw orderErr;

      // Insert items and add-ons
      for (const line of cart) {
        const unitPrice = line.variant
          ? Number(line.variant.price)
          : Number(line.menuItem.base_price);
        const { data: itemRow, error: itemErr } = await supabase
          .from("order_items")
          .insert({
            order_id: orderData.id,
            menu_item_id: line.menuItem.id,
            variant_id: line.variant?.id || null,
            item_name_snapshot: line.menuItem.name,
            variant_name_snapshot: line.variant?.name || null,
            unit_price_snapshot: unitPrice,
            quantity: line.quantity,
            kitchen_status: "new",
            kitchen_batch: 1,
            special_instructions: line.specialInstructions.trim() || null,
            line_subtotal: unitPrice * line.quantity,
            sent_to_kitchen_at: new Date().toISOString(),
            created_by: user?.id || null,
          })
          .select("*")
          .single();
        if (itemErr) throw itemErr;

        if (line.addons.length > 0) {
          const addonRows = line.addons.map((a) => ({
            order_item_id: itemRow.id,
            addon_id: a.addon.id,
            addon_name_snapshot: a.addon.name,
            unit_price_snapshot: Number(a.addon.price),
            quantity: a.quantity,
            line_total: Number(a.addon.price) * a.quantity * line.quantity,
          }));
          const { error: addonErr } = await supabase.from("order_item_addons").insert(addonRows);
          if (addonErr) throw addonErr;
        }
      }

      // Mark table occupied for dine-in
      if (orderType === "dine_in" && tableId) {
        await supabase.from("restaurant_tables").update({ status: "occupied" }).eq("id", tableId);
      }

      // If digital payment selected, create pending_verification record
      if (isDigitalPayment && totals.totalAmount > 0) {
        await supabase.from("payments").insert({
          order_id: orderData.id,
          payment_method: paymentMethod,
          amount: totals.totalAmount,
          transaction_reference: txRef.trim() || null,
          sender_phone: customerPhone.trim() || null,
          sender_account_name: customerName.trim() || null,
          status: "pending_verification",
          received_by_staff_id: user?.id || null,
          notes: txRef.trim()
            ? "Reference recorded on order creation — awaiting manual manager verification"
            : "Digital payment selected — pending transaction reference & manual verification",
        });
      }

      await supabase.from("order_status_history").insert({
        order_id: orderData.id,
        field_changed: "status",
        new_value: "confirmed",
        notes: `Order created (${orderType.replace("_", " ")}) and sent to kitchen`,
        changed_by: user?.id || null,
      });

      setMobileCartOpen(false);
      router.push(`/orders/${orderData.id}`);
    } catch (e) {
      if (isNetworkError(e)) {
        saveLocallyAndReset();
        return;
      }
      setError(e instanceof Error ? e.message : "Could not place order. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const visibleItems = menuItems.filter((i) => {
    if (selectedCategory !== "all" && i.category_id !== selectedCategory) return false;
    if (menuSearch.trim() && !i.name.toLowerCase().includes(menuSearch.toLowerCase())) {
      return false;
    }
    return true;
  });

  const renderOrderPanel = (inDrawer = false) => (
    <div
      className={`flex flex-col bg-white ${
        inDrawer
          ? "h-full"
          : "rounded-xl border border-black/[0.08] lg:sticky lg:top-[84px] lg:h-[calc(100vh-116px)]"
      }`}
    >
      {/* Top fixed area: order type + required table/delivery fields */}
      <div className="shrink-0 space-y-3 border-b border-black/[0.08] p-3.5">
        {inDrawer && (
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-semibold text-[#181817]">Your order</span>
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              aria-label="Close order panel"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#595753] hover:bg-[#F1F0EC]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Small segmented order type buttons */}
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F1F0EC] p-1">
          {([
            { value: "dine_in", label: "Dine-in" },
            { value: "takeaway", label: "Takeaway" },
            { value: "delivery", label: "Delivery" },
          ] as const).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => setOrderType(value)}
              className={`h-8 rounded-md text-[12px] font-medium transition-colors ${
                orderType === value
                  ? "bg-white text-[#181817] shadow-xs"
                  : "text-[#595753] hover:text-[#181817]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Required fields for selected order type */}
        {orderType === "dine_in" && (
          <select
            value={tableId}
            onChange={(e) => setTableId(e.target.value)}
            aria-label="Select table"
            className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[13px] outline-none focus:border-[#C9331A]"
          >
            <option value="">Select table...</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                Table {t.table_number} · {t.section} ({t.status})
              </option>
            ))}
          </select>
        )}

        {orderType === "delivery" && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name *"
                className="h-9 rounded-lg border border-black/[0.1] px-2.5 text-[13px] outline-none focus:border-[#C9331A]"
              />
              <input
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Phone *"
                className="h-9 rounded-lg border border-black/[0.1] px-2.5 text-[13px] outline-none focus:border-[#C9331A]"
              />
            </div>
            <input
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Delivery address *"
              className="h-9 w-full rounded-lg border border-black/[0.1] px-2.5 text-[13px] outline-none focus:border-[#C9331A]"
            />
            <input
              value={deliveryInstructions}
              onChange={(e) => setDeliveryInstructions(e.target.value)}
              placeholder="Delivery note (optional)"
              className="h-9 w-full rounded-lg border border-black/[0.08] px-2.5 text-[12px] outline-none focus:border-[#C9331A]"
            />
          </div>
        )}
      </div>

      {/* Middle scrollable item list */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        {cart.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-[#84817B]">
            Tap a menu item to add it.
          </p>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {cart.map((line) => (
              <div key={line.key} className="py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-[#181817]">
                      {line.menuItem.name}
                      {line.variant ? ` · ${line.variant.name}` : ""}
                    </div>
                    <div className="text-[12px] tabular-nums text-[#84817B]">
                      {formatPKR(line.variant ? line.variant.price : line.menuItem.base_price)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateQty(line.key, -1)}
                      aria-label="Decrease quantity"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-black/[0.1] bg-white text-[#181817] hover:bg-[#F7F7F5]"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-6 text-center text-[13px] font-semibold tabular-nums">
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateQty(line.key, 1)}
                      aria-label="Increase quantity"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-black/[0.1] bg-white text-[#181817] hover:bg-[#F7F7F5]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) => prev.filter((c) => c.key !== line.key))
                      }
                      aria-label="Remove item"
                      className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-md text-[#84817B] hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {addons.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {addons.map((a) => {
                      const selected = line.addons.some((x) => x.addon.id === a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleAddon(line.key, a)}
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            selected
                              ? "border-[#C9331A] bg-[#FDF2F0] text-[#A82712]"
                              : "border-black/[0.08] bg-[#F7F7F5] text-[#595753]"
                          }`}
                        >
                          + {a.name} ({formatPKR(a.price)})
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Collapsible optional fields: Add details */}
        <div className="mt-2 border-t border-black/[0.06] pt-2">
          <button
            type="button"
            onClick={() => setDetailsOpen((p) => !p)}
            className="flex w-full items-center justify-between py-1 text-[12px] font-medium text-[#595753] hover:text-[#181817]"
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
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer name"
                    className="h-8 rounded-lg border border-black/[0.1] px-2.5 outline-none focus:border-[#C9331A]"
                  />
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Phone"
                    className="h-8 rounded-lg border border-black/[0.1] px-2.5 outline-none focus:border-[#C9331A]"
                  />
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <label className="text-[#595753]">Discount (PKR)</label>
                <input
                  type="number"
                  min="0"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className="h-8 w-24 rounded-lg border border-black/[0.1] px-2 text-right tabular-nums outline-none focus:border-[#C9331A]"
                />
              </div>
              <input
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                placeholder="Kitchen note (e.g. less spicy)"
                className="h-8 w-full rounded-lg border border-black/[0.1] px-2.5 outline-none focus:border-[#C9331A]"
              />
            </div>
          )}
        </div>
      </div>

      {/* Bottom fixed area: payment method, totals, Send to kitchen */}
      <div className="shrink-0 space-y-2.5 border-t border-black/[0.08] bg-white p-3.5">
        <div className="space-y-1.5">
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
            aria-label="Payment method"
            className="h-9 w-full rounded-lg border border-black/[0.1] bg-white px-2.5 text-[13px] outline-none focus:border-[#C9331A]"
          >
            <option value="cash">Cash</option>
            <option value="easypaisa">Easypaisa</option>
            <option value="jazzcash">JazzCash</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="mixed">Mixed payment</option>
          </select>

          {isDigitalPayment && (
            <input
              value={txRef}
              onChange={(e) => setTxRef(e.target.value)}
              placeholder="Payment reference (manager checks later)"
              className="h-9 w-full rounded-lg border border-amber-300 bg-amber-50/40 px-2.5 text-[12px] outline-none focus:border-[#C9331A]"
            />
          )}
        </div>

        {/* Totals */}
        <div className="space-y-1 text-[12px]">
          <div className="flex justify-between text-[#595753]">
            <span>Subtotal</span>
            <span className="tabular-nums">{formatPKR(totals.subtotal)}</span>
          </div>
          {totals.discountAmount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Discount</span>
              <span className="tabular-nums">-{formatPKR(totals.discountAmount)}</span>
            </div>
          )}
          <div className="flex justify-between text-[#595753]">
            <span>
              {settings?.tax_label || "GST"} ({taxRate}%)
            </span>
            <span className="tabular-nums">{formatPKR(totals.taxAmount)}</span>
          </div>
          {deliveryFee > 0 && (
            <div className="flex justify-between text-[#595753]">
              <span>Delivery fee</span>
              <span className="tabular-nums">{formatPKR(deliveryFee)}</span>
            </div>
          )}
          {specialInstructions.trim() && (
            <div className="truncate text-[11px] text-amber-800">
              Note: {specialInstructions.trim()}
            </div>
          )}
          <div className="flex justify-between border-t border-black/[0.08] pt-1.5 text-[15px] font-semibold text-[#181817]">
            <span>Total</span>
            <span className="tabular-nums">{formatPKR(totals.totalAmount)}</span>
          </div>
        </div>

        <div>
          <button
            type="submit"
            disabled={submitting || Boolean(disabledReason)}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#C9331A] text-[14px] font-semibold text-white transition-colors hover:bg-[#AE2912] disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Send to kitchen
          </button>
          {disabledReason && !submitting && (
            <p className="mt-1 text-center text-[12px] text-[#84817B]">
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
      {usingOfflineCache && (
        <div className="mb-3 rounded-lg bg-amber-50 px-4 py-2.5 text-[13px] font-medium text-amber-900">
          You are offline — showing saved menu. New orders will be saved on this device and synced when internet returns.
        </div>
      )}
      {notice && (
        <div className="mb-3 rounded-lg bg-emerald-50 px-4 py-2.5 text-[13px] font-medium text-emerald-800">
          {notice}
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
            {/* Left: Menu search + chips + compact tiles */}
            <div className="min-w-0 space-y-3">
              <input
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Search menu items"
                className="h-10 w-full rounded-lg border border-black/[0.08] bg-white px-3.5 text-[14px] text-[#181817] outline-none placeholder:text-[#84817B] focus:border-[#C9331A]"
              />

              {/* Category chips directly on canvas (no white box) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                  className={`h-8 rounded-lg px-3 text-[13px] font-medium transition-colors ${
                    selectedCategory === "all"
                      ? "bg-[#181817] text-white"
                      : "text-[#595753] hover:bg-[#ECEBE7]"
                  }`}
                >
                  All
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`h-8 rounded-lg px-3 text-[13px] font-medium transition-colors ${
                      selectedCategory === cat.id
                        ? "bg-[#181817] text-white"
                        : "text-[#595753] hover:bg-[#ECEBE7]"
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>

              {/* Compact tiles: 2 cols phone, 3 tablet, 4 desktop — name & price only */}
              {visibleItems.length === 0 ? (
                <p className="py-12 text-center text-[13px] text-[#84817B]">
                  No matching items. Try clearing your search.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                  {visibleItems.map((item) => {
                    const variants = item.menu_variants?.filter((v) => v.is_available) || [];
                    const displayPrice =
                      variants.length > 0
                        ? `From ${formatPKR(
                            Math.min(...variants.map((v) => Number(v.price)))
                          )}`
                        : formatPKR(item.base_price);

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleTileClick(item)}
                        className="flex min-h-[84px] flex-col justify-between rounded-xl border border-black/[0.08] bg-white p-3.5 text-left transition-colors hover:border-[#C9331A]/40 hover:bg-[#FDF2F0]/30 active:scale-[0.99]"
                      >
                        <span className="line-clamp-2 text-[14px] font-medium leading-snug text-[#181817]">
                          {item.name}
                        </span>
                        <span className="mt-2 text-[13px] font-semibold tabular-nums text-[#595753]">
                          {displayPrice}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right panel (desktop) */}
            <div className="hidden lg:block">{renderOrderPanel(false)}</div>
          </div>

          {/* Mobile bottom bar to open order panel */}
          <div className="fixed inset-x-0 bottom-[60px] z-30 border-t border-black/[0.08] bg-white px-4 py-2.5 shadow-md lg:hidden">
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="flex h-11 w-full items-center justify-between rounded-lg bg-[#C9331A] px-4 text-[14px] font-semibold text-white"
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
          {mobileCartOpen && (
            <div className="fixed inset-0 z-50 flex justify-end lg:hidden">
              <div
                className="fixed inset-0 bg-black/30"
                onClick={() => setMobileCartOpen(false)}
              />
              <div className="relative z-10 h-full w-full max-w-sm bg-white shadow-xl">
                {renderOrderPanel(true)}
              </div>
            </div>
          )}
        </form>
      )}

      {/* Size / Variant Popup */}
      <Modal
        open={Boolean(variantItem)}
        title={variantItem?.name || "Choose size"}
        onClose={() => setVariantItem(null)}
      >
        {variantItem && (
          <div className="space-y-2">
            {(variantItem.menu_variants?.filter((v) => v.is_available) || []).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  addToCart(variantItem, v);
                  setVariantItem(null);
                }}
                className="flex h-12 w-full items-center justify-between rounded-xl border border-black/[0.1] bg-white px-4 text-[14px] transition-colors hover:border-[#C9331A] hover:bg-[#FDF2F0]"
              >
                <span className="font-medium text-[#181817]">{v.name}</span>
                <span className="font-semibold tabular-nums text-[#C9331A]">
                  {formatPKR(v.price)}
                </span>
              </button>
            ))}
          </div>
        )}
      </Modal>
    </AppShell>
  );
}

export default function NewOrderPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F7F5]" />}>
      <CreateOrderContent />
    </Suspense>
  );
}
