export const STAFF_ROLES = ["admin", "cashier", "kitchen", "rider"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export type OrderType = "dine_in" | "takeaway" | "delivery";

export type OrderSource = "walk_in" | "phone" | "whatsapp" | "foodpanda";

export type KitchenStation = "fast_food" | "chinese" | "drinks" | "desserts";

export type OrderStatus =
  | "draft"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

export type KitchenStatus = "pending" | "new" | "preparing" | "ready" | "cancelled";

export type DeliveryStatus =
  | "not_applicable"
  | "awaiting_preparation"
  | "ready_for_dispatch"
  | "rider_assigned"
  | "dispatched"
  | "delivered"
  | "failed_delivery"
  | "cancelled";

export type PaymentMethod = "cash" | "card" | "easypaisa" | "jazzcash" | "bank_transfer" | "mixed";

export type PaymentStatus =
  | "unpaid"
  | "pending_verification"
  | "partially_paid"
  | "verified"
  | "failed"
  | "refunded";

export type TableStatus = "available" | "reserved" | "occupied" | "cleaning";

export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "seated"
  | "completed"
  | "cancelled"
  | "no_show";

export type UnitCode = "g" | "kg" | "ml" | "l" | "pcs" | "slice" | "pack";

export type StockMovementType =
  | "purchase"
  | "recipe_consumption"
  | "addon_consumption"
  | "wastage"
  | "return"
  | "manual_adjustment"
  | "stock_count";

export type WastageReason =
  | "expired"
  | "damaged"
  | "preparation_error"
  | "cancelled_prepared_order"
  | "spillage"
  | "other";

export type SettlementStatus = "pending" | "partial" | "settled" | "discrepancy";

export type FollowupStatus = "open" | "contacted" | "resolved" | "escalated";

export type RiderAvailability = "available" | "busy" | "offline";

export interface Profile {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: StaffRole | null;
  is_active: boolean;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface RestaurantSettings {
  id: number;
  restaurant_name: string;
  tagline: string;
  phone: string;
  email: string | null;
  address: string;
  city: string;
  currency_code: string;
  currency_symbol: string;
  tax_rate_percent: number;
  tax_label: string;
  default_delivery_fee: number;
  receipt_footer: string;
  easypaisa_account_title: string | null;
  easypaisa_account_number: string | null;
  jazzcash_account_title: string | null;
  jazzcash_account_number: string | null;
  bank_account_info: string | null;
  allow_negative_stock: boolean;
  updated_at: string;
}

export interface RestaurantTable {
  id: string;
  table_number: string;
  display_name: string | null;
  section: string;
  capacity: number;
  status: TableStatus;
  notes: string | null;
  is_active: boolean;
}

export interface Reservation {
  id: string;
  reservation_code: string;
  table_id: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  reservation_date: string;
  start_time: string;
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  guests_count: number;
  status: ReservationStatus;
  notes: string | null;
  created_at: string;
  restaurant_tables?: { table_number: string; section: string; capacity: number } | null;
}

export interface Supplier {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Ingredient {
  id: string;
  sku: string | null;
  name: string;
  category: string;
  image_url?: string | null;
  current_quantity: number;
  base_unit_code: UnitCode;
  purchase_unit_code: UnitCode;
  cost_per_base_unit: number;
  last_purchase_cost: number;
  minimum_stock_level: number;
  reorder_quantity: number;
  supplier_id: string | null;
  last_received_at: string | null;
  is_active: boolean;
  notes: string | null;
  suppliers?: { name: string } | null;
}

export interface MenuCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface MenuVariant {
  id: string;
  menu_item_id: string;
  name: string;
  price: number;
  is_default: boolean;
  is_available: boolean;
  sort_order: number;
}

export interface Addon {
  id: string;
  name: string;
  price: number;
  description: string | null;
  is_available: boolean;
  is_active: boolean;
}

export interface MenuItem {
  id: string;
  category_id: string;
  name: string;
  sku: string | null;
  description: string | null;
  base_price: number;
  image_url: string | null;
  is_available: boolean;
  is_active: boolean;
  prep_time_minutes: number;
  kitchen_station?: KitchenStation;
  sort_order: number;
  menu_categories?: { name: string; slug: string } | null;
  menu_variants?: MenuVariant[];
}

export interface DealItem {
  id: string;
  deal_id: string;
  menu_item_id: string;
  variant_id: string | null;
  quantity: number;
  menu_items?: { id: string; name: string; base_price: number } | null;
  menu_variants?: { id: string; name: string; price: number } | null;
}

export interface Deal {
  id: string;
  name: string;
  description: string | null;
  deal_price: number;
  original_price: number;
  image_url: string | null;
  is_available: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  deal_items?: DealItem[];
}

export interface StaffShift {
  id: string;
  shift_number: string;
  opened_by: string;
  closed_by: string | null;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  expected_cash: number;
  counted_cash: number | null;
  cash_difference: number | null;
  total_orders: number;
  total_sales: number;
  verified_cash_sales: number;
  verified_digital_sales: number;
  status: "open" | "closed";
  notes: string | null;
  created_at: string;
  opener?: { full_name: string } | null;
  closer?: { full_name: string } | null;
}

export interface Rider {
  id: string;
  profile_id: string | null;
  full_name: string;
  phone: string;
  vehicle_info: string | null;
  is_active: boolean;
  availability: RiderAvailability;
  notes: string | null;
}

export interface Order {
  id: string;
  order_number: string;
  invoice_number: string;
  order_type: OrderType;
  order_source?: OrderSource;
  status: OrderStatus;
  kitchen_status: KitchenStatus;
  delivery_status: DeliveryStatus;
  payment_status: PaymentStatus;
  preferred_payment_method: PaymentMethod | null;
  table_id: string | null;
  reservation_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  delivery_address: string | null;
  delivery_instructions: string | null;
  rider_id: string | null;
  special_instructions: string | null;
  subtotal: number;
  discount_amount: number;
  discount_reason: string | null;
  tax_rate_percent: number;
  tax_amount: number;
  delivery_fee: number;
  total_amount: number;
  paid_amount: number;
  refunded_amount: number;
  balance_due: number;
  confirmed_at: string | null;
  preparing_at: string | null;
  ready_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  reprint_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  restaurant_tables?: { table_number: string; section: string } | null;
  riders?: { full_name: string; phone: string } | null;
  order_items?: OrderItem[];
}

export interface OrderItemAddon {
  id: string;
  order_item_id: string;
  addon_id: string;
  addon_name_snapshot: string;
  unit_price_snapshot: number;
  quantity: number;
  line_total: number;
  inventory_deducted: boolean;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  variant_id: string | null;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  unit_price_snapshot: number;
  estimated_unit_cost_snapshot: number;
  quantity: number;
  prepared_quantity: number;
  kitchen_status: KitchenStatus;
  kitchen_batch: number;
  special_instructions: string | null;
  line_subtotal: number;
  inventory_deducted: boolean;
  created_at: string;
  order_item_addons?: OrderItemAddon[];
}

export interface Payment {
  id: string;
  order_id: string;
  payment_method: PaymentMethod;
  amount: number;
  transaction_reference: string | null;
  sender_phone: string | null;
  sender_account_name: string | null;
  status: PaymentStatus;
  collected_by_rider_id: string | null;
  received_by_staff_id: string | null;
  verified_by: string | null;
  paid_at: string;
  verified_at: string | null;
  notes: string | null;
  orders?: {
    order_number: string;
    order_type: OrderType;
    customer_name: string | null;
    customer_phone: string | null;
    total_amount: number;
    balance_due: number;
  } | null;
  riders?: { full_name: string; phone: string } | null;
}

export interface PaymentFollowup {
  id: string;
  payment_id: string | null;
  order_id: string;
  status: FollowupStatus;
  contact_name: string | null;
  contact_phone: string | null;
  contact_type: "customer" | "rider";
  channel: "phone" | "whatsapp" | "sms" | "in_person";
  message_text: string | null;
  outcome_notes: string | null;
  next_followup_date: string | null;
  resolved_at: string | null;
  created_at: string;
  orders?: {
    order_number: string;
    balance_due: number;
    total_amount: number;
    payment_status: PaymentStatus;
  } | null;
}

export interface StockMovement {
  id: string;
  ingredient_id: string;
  movement_type: StockMovementType;
  previous_quantity: number;
  movement_quantity: number;
  resulting_quantity: number;
  unit_code: UnitCode;
  unit_cost: number | null;
  total_cost: number | null;
  reference_type: string | null;
  reference_id: string | null;
  reason: string;
  performed_by: string | null;
  created_at: string;
  ingredients?: { name: string; sku: string | null } | null;
  profiles?: { full_name: string } | null;
}

export interface RiderSettlement {
  id: string;
  settlement_number: string;
  rider_id: string;
  settlement_date: string;
  orders_count: number;
  expected_cash: number;
  reported_cash: number;
  received_cash: number;
  discrepancy_amount: number;
  status: SettlementStatus;
  notes: string | null;
  created_at: string;
  riders?: { full_name: string; phone: string } | null;
}

export interface Purchase {
  id: string;
  purchase_number: string;
  supplier_id: string | null;
  reference_no: string | null;
  status: "draft" | "ordered" | "partially_received" | "received" | "cancelled";
  purchase_date: string;
  total_amount: number;
  notes: string | null;
  received_at: string | null;
  created_at: string;
  suppliers?: { name: string } | null;
}

export interface Expense {
  id: string;
  reason: string;
  amount: number;
  expense_date: string;
  created_by: string | null;
  created_at: string;
}
