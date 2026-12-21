"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Minus, Plus, ShoppingBag, Trash2, Truck, Utensils } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { SetupBanner } from "@/components/SetupBanner";
import { ErrorBanner, LoadingState } from "@/components/ui/DataTableStates";
import { createClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { calculateOrderTotals, formatPKR } from "@/lib/domain/calculations";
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

  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<string>("all");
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

      setCategories((catRes.data || []) as MenuCategory[]);
      setMenuItems((itemRes.data || []) as MenuItem[]);
      setAddons((addonRes.data || []) as Addon[]);
      setTables((tableRes.data || []) as RestaurantTable[]);
      if (settingsRes.data) setSettings(settingsRes.data as RestaurantSettings);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load menu catalog");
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

  const addToCart = (item: MenuItem, variant: MenuVariant | null) => {
    const key = `${item.id}:${variant?.id || "default"}`;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === key && c.addons.length === 0);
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
    if (orderType === "delivery" && (!customerName.trim() || !customerPhone.trim() || !deliveryAddress.trim())) {
      setError("Customer name, phone number, and delivery address are required for delivery orders.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const orderNumber = `BB${Math.floor(1000 + Math.random() * 9000)}`;
      const invoiceNumber = `INV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

      const { data: orderData, error: orderErr } = await supabase
        .from("orders")
        .insert({
          order_number: orderNumber,
          invoice_number: invoiceNumber,
          order_type: orderType,
          status: "confirmed",
          kitchen_status: "new",
          delivery_status: orderType === "delivery" ? "awaiting_preparation" : "not_applicable",
          payment_status:
            paymentMethod === "easypaisa" || paymentMethod === "jazzcash" || paymentMethod === "bank_transfer"
              ? "pending_verification"
              : "unpaid",
          preferred_payment_method: paymentMethod,
          table_id: orderType === "dine_in" ? tableId : null,
          customer_name: customerName.trim() || (orderType === "dine_in" ? "Dine-in Guest" : "Walk-in"),
          customer_phone: customerPhone.trim() || null,
          delivery_address: orderType === "delivery" ? deliveryAddress.trim() : null,
          delivery_instructions: orderType === "delivery" ? deliveryInstructions.trim() || null : null,
          special_instructions: specialInstructions.trim() || null,
          subtotal: totals.subtotal,
          discount_amount: totals.discountAmount,
          tax_rate_percent: taxRate,
          tax_amount: totals.taxAmount,
          delivery_fee: totals.deliveryFee,
          total_amount: totals.totalAmount,
          paid_amount: 0,
          balance_due: totals.totalAmount,
          confirmed_at: new Date().toISOString(),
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

      // If digital payment reference was captured, create pending_verification record
      if (
        (paymentMethod === "easypaisa" || paymentMethod === "jazzcash" || paymentMethod === "bank_transfer") &&
        totals.totalAmount > 0
      ) {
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

      router.push(`/orders/${orderData.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create order");
    } finally {
      setSubmitting(false);
    }
  };

  const visibleItems =
    selectedCategory === "all"
      ? menuItems
      : menuItems.filter((i) => i.category_id === selectedCategory);

  return (
    <AppShell
      title="Create New Order"
      subtitle="Select menu items, variants, add-ons, and send straight to the Bella Bite kitchen"
    >
      {!isConfigured && <SetupBanner />}
      {error && <div className="mb-4"><ErrorBanner message={error} /></div>}

      {loading ? (
        <LoadingState />
      ) : (
        <form onSubmit={handleSubmitOrder} className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          {/* Left: Menu Catalog */}
          <div className="space-y-4 xl:col-span-2">
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/[0.08] bg-white p-3">
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  selectedCategory === "all"
                    ? "bg-[#C9331A] text-white"
                    : "bg-[#F7F7F5] text-[#181817] hover:bg-[#F1F0EC]"
                }`}
              >
                All Items
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    selectedCategory === cat.id
                      ? "bg-[#C9331A] text-white"
                      : "bg-[#F7F7F5] text-[#181817] hover:bg-[#F1F0EC]"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {visibleItems.map((item) => {
                const variants = item.menu_variants?.filter((v) => v.is_available) || [];
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-2xl border border-black/[0.08] bg-white p-4 shadow-xs"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#181817]">{item.name}</h3>
                        <span className="shrink-0 text-xs font-semibold text-[#C9331A]">
                          {variants.length > 0 ? "From " : ""}
                          {formatPKR(
                            variants.length > 0
                              ? Math.min(...variants.map((v) => Number(v.price)))
                              : item.base_price
                          )}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#84817B]">{item.description}</p>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {variants.length > 0 ? (
                        variants.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => addToCart(item, v)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C9331A]/25 bg-[#F7F7F5] px-2.5 py-1.5 text-[11px] font-semibold text-[#C9331A] hover:bg-[#C9331A] hover:text-white"
                          >
                            <Plus className="h-3 w-3" /> {v.name} • {formatPKR(v.price)}
                          </button>
                        ))
                      ) : (
                        <button
                          type="button"
                          onClick={() => addToCart(item, null)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#C9331A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#AE2912]"
                        >
                          <Plus className="h-3.5 w-3.5" /> Add Item
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Order Cart & Details */}
          <div className="space-y-4">
            <div className="rounded-2xl border border-black/[0.08] bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-semibold text-[#181817]">Order Details</h2>

              {/* Order Type Toggle */}
              <div className="mb-4 grid grid-cols-3 gap-2">
                {([
                  { value: "dine_in", label: "Dine-in", icon: Utensils },
                  { value: "takeaway", label: "Takeaway", icon: ShoppingBag },
                  { value: "delivery", label: "Delivery", icon: Truck },
                ] as const).map(({ value, label, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setOrderType(value)}
                    className={`flex flex-col items-center gap-1 rounded-xl border py-2 text-xs font-semibold transition ${
                      orderType === value
                        ? "border-[#C9331A] bg-[#C9331A] text-white"
                        : "border-black/[0.08] bg-[#F7F7F5] text-[#181817] hover:bg-[#F1F0EC]"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                ))}
              </div>

              <div className="space-y-3 text-xs">
                {orderType === "dine_in" && (
                  <div>
                    <label className="mb-1 block font-semibold text-[#181817]">Table *</label>
                    <select
                      value={tableId}
                      onChange={(e) => setTableId(e.target.value)}
                      className="w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 outline-none focus:border-[#C9331A]"
                    >
                      <option value="">Select table...</option>
                      {tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.table_number} — {t.section} ({t.capacity} seats, {t.status})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block font-semibold text-[#181817]">
                      Customer {orderType === "delivery" ? "*" : ""}
                    </label>
                    <input
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Name"
                      className="w-full rounded-xl border border-black/[0.08] px-3 py-2 outline-none focus:border-[#C9331A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-[#181817]">
                      Phone {orderType === "delivery" ? "*" : ""}
                    </label>
                    <input
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="+92 3xx..."
                      className="w-full rounded-xl border border-black/[0.08] px-3 py-2 outline-none focus:border-[#C9331A]"
                    />
                  </div>
                </div>

                {orderType === "delivery" && (
                  <>
                    <div>
                      <label className="mb-1 block font-semibold text-[#181817]">
                        Delivery Address *
                      </label>
                      <textarea
                        rows={2}
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="House / Street / Sector / City"
                        className="w-full rounded-xl border border-black/[0.08] px-3 py-2 outline-none focus:border-[#C9331A]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-[#181817]">
                        Delivery Instructions
                      </label>
                      <input
                        value={deliveryInstructions}
                        onChange={(e) => setDeliveryInstructions(e.target.value)}
                        placeholder="Gate code, call on arrival..."
                        className="w-full rounded-xl border border-black/[0.08] px-3 py-2 outline-none focus:border-[#C9331A]"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="mb-1 block font-semibold text-[#181817]">Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 outline-none focus:border-[#C9331A]"
                  >
                    <option value="cash">Cash</option>
                    <option value="easypaisa">Easypaisa (Manual Verification)</option>
                    <option value="jazzcash">JazzCash (Manual Verification)</option>
                    <option value="bank_transfer">Bank Transfer (Manual Verification)</option>
                    <option value="mixed">Mixed Payment</option>
                  </select>
                </div>

                {(paymentMethod === "easypaisa" ||
                  paymentMethod === "jazzcash" ||
                  paymentMethod === "bank_transfer") && (
                  <div>
                    <label className="mb-1 block font-semibold text-[#181817]">
                      Transaction Ref (stays Pending Verification)
                    </label>
                    <input
                      value={txRef}
                      onChange={(e) => setTxRef(e.target.value)}
                      placeholder="e.g. JC-994812034 or EP-..."
                      className="w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2 outline-none focus:border-[#C9331A]"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block font-semibold text-[#181817]">
                    Kitchen Instructions
                  </label>
                  <input
                    value={specialInstructions}
                    onChange={(e) => setSpecialInstructions(e.target.value)}
                    placeholder="Less spicy, no onions..."
                    className="w-full rounded-xl border border-black/[0.08] px-3 py-2 outline-none focus:border-[#C9331A]"
                  />
                </div>
              </div>
            </div>

            {/* Cart Items */}
            <div className="rounded-2xl border border-black/[0.08] bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-semibold text-[#181817]">
                Selected Items ({cart.reduce((s, c) => s + c.quantity, 0)})
              </h2>
              {cart.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#84817B]">
                  Tap items on the left to build this order.
                </p>
              ) : (
                <div className="space-y-3">
                  {cart.map((line) => (
                    <div
                      key={line.key}
                      className="rounded-xl border border-[#ECEBE7] bg-[#F7F7F5]/50 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#181817]">
                            {line.menuItem.name}
                            {line.variant ? ` (${line.variant.name})` : ""}
                          </div>
                          <div className="text-[#84817B]">
                            {formatPKR(line.variant ? line.variant.price : line.menuItem.base_price)} each
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateQty(line.key, -1)}
                            className="rounded border border-black/[0.08] bg-white p-1"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="w-5 text-center font-semibold">{line.quantity}</span>
                          <button
                            type="button"
                            onClick={() => updateQty(line.key, 1)}
                            className="rounded border border-black/[0.08] bg-white p-1"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) => prev.filter((c) => c.key !== line.key))
                            }
                            className="ml-1 rounded p-1 text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {addons.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {addons.map((a) => {
                            const selected = line.addons.some((x) => x.addon.id === a.id);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => toggleAddon(line.key, a)}
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                  selected
                                    ? "border-[#C9331A] bg-[#C9331A] text-white"
                                    : "border-black/[0.08] bg-white text-[#84817B]"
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

              {/* Totals */}
              <div className="mt-4 space-y-1.5 border-t border-black/[0.08] pt-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#84817B]">Subtotal</span>
                  <span className="font-semibold">{formatPKR(totals.subtotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#84817B]">Discount (PKR)</span>
                  <input
                    type="number"
                    min="0"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(e.target.value)}
                    className="w-24 rounded-lg border border-black/[0.08] px-2 py-1 text-right"
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-[#84817B]">
                    {settings?.tax_label || "GST"} ({taxRate}%)
                  </span>
                  <span className="font-semibold">{formatPKR(totals.taxAmount)}</span>
                </div>
                {deliveryFee > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#84817B]">Delivery Fee</span>
                    <span className="font-semibold">{formatPKR(deliveryFee)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-black/[0.08] pt-2 text-sm font-semibold text-[#181817]">
                  <span>Total</span>
                  <span>{formatPKR(totals.totalAmount)}</span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || cart.length === 0}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#C9331A] px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#AE2912] disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirm &amp; Send to Kitchen
              </button>
            </div>
          </div>
        </form>
      )}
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
