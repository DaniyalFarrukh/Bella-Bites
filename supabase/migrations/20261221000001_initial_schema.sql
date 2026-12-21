-- =============================================================================
-- Bella Bites Restaurant Inventory & Order Management System
-- Migration 001: Initial Relational Schema
-- Target: Supabase PostgreSQL 15/17
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- ENUMS
-- -----------------------------------------------------------------------------
CREATE TYPE public.staff_role AS ENUM (
  'admin',
  'manager',
  'cashier',
  'waiter',
  'kitchen',
  'rider'
);

CREATE TYPE public.order_type AS ENUM (
  'dine_in',
  'takeaway',
  'delivery'
);

CREATE TYPE public.order_status AS ENUM (
  'draft',
  'confirmed',
  'preparing',
  'ready',
  'completed',
  'cancelled'
);

CREATE TYPE public.kitchen_status AS ENUM (
  'pending',
  'new',
  'preparing',
  'ready',
  'cancelled'
);

CREATE TYPE public.delivery_status AS ENUM (
  'not_applicable',
  'awaiting_preparation',
  'ready_for_dispatch',
  'rider_assigned',
  'dispatched',
  'delivered',
  'failed_delivery',
  'cancelled'
);

CREATE TYPE public.payment_method AS ENUM (
  'cash',
  'easypaisa',
  'jazzcash',
  'bank_transfer',
  'mixed'
);

CREATE TYPE public.payment_status AS ENUM (
  'unpaid',
  'pending_verification',
  'partially_paid',
  'verified',
  'failed',
  'refunded'
);

CREATE TYPE public.table_status AS ENUM (
  'available',
  'reserved',
  'occupied',
  'cleaning'
);

CREATE TYPE public.reservation_status AS ENUM (
  'pending',
  'confirmed',
  'seated',
  'completed',
  'cancelled',
  'no_show'
);

CREATE TYPE public.unit_dimension AS ENUM (
  'weight',
  'volume',
  'count'
);

CREATE TYPE public.stock_movement_type AS ENUM (
  'purchase',
  'recipe_consumption',
  'addon_consumption',
  'wastage',
  'return',
  'manual_adjustment',
  'stock_count'
);

CREATE TYPE public.wastage_source_type AS ENUM (
  'ingredient',
  'prepared_item'
);

CREATE TYPE public.wastage_reason AS ENUM (
  'expired',
  'damaged',
  'preparation_error',
  'cancelled_prepared_order',
  'spillage',
  'other'
);

CREATE TYPE public.stock_count_status AS ENUM (
  'draft',
  'pending_approval',
  'approved',
  'rejected'
);

CREATE TYPE public.purchase_status AS ENUM (
  'draft',
  'ordered',
  'partially_received',
  'received',
  'cancelled'
);

CREATE TYPE public.settlement_status AS ENUM (
  'pending',
  'partial',
  'settled',
  'discrepancy'
);

CREATE TYPE public.followup_status AS ENUM (
  'open',
  'contacted',
  'resolved',
  'escalated'
);

CREATE TYPE public.rider_availability AS ENUM (
  'available',
  'busy',
  'offline'
);

-- -----------------------------------------------------------------------------
-- STAFF & SYSTEM
-- -----------------------------------------------------------------------------
CREATE TABLE public.staff_roles (
  role public.staff_role PRIMARY KEY,
  display_name text NOT NULL,
  description text NOT NULL,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb
);

INSERT INTO public.staff_roles (role, display_name, description, permissions) VALUES
  ('admin', 'Admin', 'Full access to all modules, settings, staff, and reports.', '{"all": true}'::jsonb),
  ('manager', 'Manager', 'Manage orders, inventory, purchases, payments, riders, and reports.', '{"orders": true, "inventory": true, "payments": true, "riders": true, "reports": true}'::jsonb),
  ('cashier', 'Cashier', 'Create orders, record payments, print receipts, and manage checkout.', '{"orders": true, "billing": true, "payments_record": true}'::jsonb),
  ('waiter', 'Waiter', 'Manage tables, reservations, and dine-in orders.', '{"tables": true, "reservations": true, "dine_in_orders": true}'::jsonb),
  ('kitchen', 'Kitchen Staff', 'View kitchen board and update preparation statuses.', '{"kitchen": true}'::jsonb),
  ('rider', 'Rider', 'View assigned deliveries and record delivery/collection outcomes.', '{"deliveries_own": true}'::jsonb);

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  email text,
  phone text,
  role public.staff_role NOT NULL DEFAULT 'cashier',
  is_active boolean NOT NULL DEFAULT true,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.restaurant_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  restaurant_name text NOT NULL DEFAULT 'Bella Bites',
  tagline text NOT NULL DEFAULT 'Freshly Crafted Flavours',
  phone text NOT NULL DEFAULT '+92 42 3576 1234',
  email text DEFAULT 'orders@bellabites.pk',
  address text NOT NULL DEFAULT 'MM Alam Road, Gulberg III, Lahore, Pakistan',
  city text NOT NULL DEFAULT 'Lahore',
  currency_code text NOT NULL DEFAULT 'PKR',
  currency_symbol text NOT NULL DEFAULT 'PKR',
  tax_rate_percent numeric(5,2) NOT NULL DEFAULT 16.00 CHECK (tax_rate_percent >= 0 AND tax_rate_percent <= 100),
  tax_label text NOT NULL DEFAULT 'GST',
  default_delivery_fee numeric(10,2) NOT NULL DEFAULT 150.00 CHECK (default_delivery_fee >= 0),
  receipt_footer text NOT NULL DEFAULT 'Thank you for dining with Bella Bites! Visit us again.',
  easypaisa_account_title text DEFAULT 'Bella Bites Restaurant',
  easypaisa_account_number text DEFAULT '0300-0000000 (Configure in Settings)',
  jazzcash_account_title text DEFAULT 'Bella Bites Restaurant',
  jazzcash_account_number text DEFAULT '0301-0000000 (Configure in Settings)',
  bank_account_info text DEFAULT 'Configure Bank IBAN in Settings',
  allow_negative_stock boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- CUSTOMERS, TABLES & RESERVATIONS
-- -----------------------------------------------------------------------------
CREATE TABLE public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  phone text NOT NULL,
  alternate_phone text,
  email text,
  default_address text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_customers_phone ON public.customers (phone);

CREATE TABLE public.restaurant_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_number text NOT NULL UNIQUE,
  display_name text,
  section text NOT NULL DEFAULT 'Main Hall',
  capacity integer NOT NULL CHECK (capacity > 0 AND capacity <= 30),
  status public.table_status NOT NULL DEFAULT 'available',
  position_x integer NOT NULL DEFAULT 0,
  position_y integer NOT NULL DEFAULT 0,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_code text NOT NULL UNIQUE,
  table_id uuid NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  reservation_date date NOT NULL,
  start_time time NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 90 CHECK (duration_minutes >= 15 AND duration_minutes <= 480),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  guests_count integer NOT NULL CHECK (guests_count > 0),
  status public.reservation_status NOT NULL DEFAULT 'confirmed',
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_reservation_time_order CHECK (ends_at > starts_at)
);

-- -----------------------------------------------------------------------------
-- MEASUREMENT UNITS, SUPPLIERS & INGREDIENTS
-- -----------------------------------------------------------------------------
CREATE TABLE public.measurement_units (
  code text PRIMARY KEY,
  name text NOT NULL,
  dimension public.unit_dimension NOT NULL,
  base_unit_code text NOT NULL,
  to_base_factor numeric(18,6) NOT NULL CHECK (to_base_factor > 0)
);

INSERT INTO public.measurement_units (code, name, dimension, base_unit_code, to_base_factor) VALUES
  ('g', 'Grams', 'weight', 'g', 1),
  ('kg', 'Kilograms', 'weight', 'g', 1000),
  ('ml', 'Milliliters', 'volume', 'ml', 1),
  ('l', 'Liters', 'volume', 'ml', 1000),
  ('pcs', 'Pieces', 'count', 'pcs', 1),
  ('slice', 'Slices', 'count', 'slice', 1),
  ('pack', 'Packs', 'count', 'pack', 1);

CREATE TABLE public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  contact_person text,
  phone text NOT NULL,
  email text,
  address text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text UNIQUE,
  name text NOT NULL UNIQUE,
  category text NOT NULL DEFAULT 'General',
  current_quantity numeric(14,4) NOT NULL DEFAULT 0,
  base_unit_code text NOT NULL REFERENCES public.measurement_units(code),
  purchase_unit_code text NOT NULL REFERENCES public.measurement_units(code),
  cost_per_base_unit numeric(14,6) NOT NULL DEFAULT 0 CHECK (cost_per_base_unit >= 0),
  last_purchase_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (last_purchase_cost >= 0),
  minimum_stock_level numeric(14,4) NOT NULL DEFAULT 0 CHECK (minimum_stock_level >= 0),
  reorder_quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (reorder_quantity >= 0),
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  last_received_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- MENU, VARIANTS, ADD-ONS & RECIPES
-- -----------------------------------------------------------------------------
CREATE TABLE public.menu_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES public.menu_categories(id) ON DELETE RESTRICT,
  name text NOT NULL,
  sku text UNIQUE,
  description text,
  base_price numeric(12,2) NOT NULL CHECK (base_price >= 0),
  image_url text,
  is_available boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  prep_time_minutes integer NOT NULL DEFAULT 15,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.menu_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  name text NOT NULL,
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  is_default boolean NOT NULL DEFAULT false,
  is_available boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (menu_item_id, name)
);

CREATE TABLE public.addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  description text,
  is_available boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.menu_item_addons (
  menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL REFERENCES public.addons(id) ON DELETE CASCADE,
  PRIMARY KEY (menu_item_id, addon_id)
);

CREATE TABLE public.recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  variant_id uuid REFERENCES public.menu_variants(id) ON DELETE CASCADE,
  name text NOT NULL,
  yield_quantity numeric(10,2) NOT NULL DEFAULT 1 CHECK (yield_quantity > 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_recipes_item_default ON public.recipes (menu_item_id) WHERE variant_id IS NULL;
CREATE UNIQUE INDEX idx_recipes_item_variant ON public.recipes (menu_item_id, variant_id) WHERE variant_id IS NOT NULL;

CREATE TABLE public.recipe_ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  quantity numeric(14,4) NOT NULL CHECK (quantity > 0),
  unit_code text NOT NULL REFERENCES public.measurement_units(code),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (recipe_id, ingredient_id)
);

CREATE TABLE public.addon_ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  addon_id uuid NOT NULL REFERENCES public.addons(id) ON DELETE CASCADE,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  quantity numeric(14,4) NOT NULL CHECK (quantity > 0),
  unit_code text NOT NULL REFERENCES public.measurement_units(code),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (addon_id, ingredient_id)
);

-- -----------------------------------------------------------------------------
-- RIDERS
-- -----------------------------------------------------------------------------
CREATE TABLE public.riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  phone text NOT NULL UNIQUE,
  vehicle_info text,
  is_active boolean NOT NULL DEFAULT true,
  availability public.rider_availability NOT NULL DEFAULT 'available',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- ORDERS & KITCHEN
-- -----------------------------------------------------------------------------
CREATE SEQUENCE public.order_number_seq START WITH 1001;
CREATE SEQUENCE public.invoice_number_seq START WITH 1001;
CREATE SEQUENCE public.purchase_number_seq START WITH 1001;
CREATE SEQUENCE public.reservation_code_seq START WITH 101;
CREATE SEQUENCE public.settlement_number_seq START WITH 101;

CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  invoice_number text NOT NULL UNIQUE,
  order_type public.order_type NOT NULL,
  status public.order_status NOT NULL DEFAULT 'draft',
  kitchen_status public.kitchen_status NOT NULL DEFAULT 'pending',
  delivery_status public.delivery_status NOT NULL DEFAULT 'not_applicable',
  payment_status public.payment_status NOT NULL DEFAULT 'unpaid',
  preferred_payment_method public.payment_method DEFAULT 'cash',
  table_id uuid REFERENCES public.restaurant_tables(id) ON DELETE SET NULL,
  reservation_id uuid REFERENCES public.reservations(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  customer_phone text,
  delivery_address text,
  delivery_instructions text,
  rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  special_instructions text,
  subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  discount_reason text,
  tax_rate_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate_percent >= 0),
  tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  delivery_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  total_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  paid_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  refunded_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  balance_due numeric(12,2) NOT NULL DEFAULT 0,
  confirmed_at timestamptz,
  preparing_at timestamptz,
  ready_at timestamptz,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  reprint_count integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  variant_id uuid REFERENCES public.menu_variants(id) ON DELETE SET NULL,
  item_name_snapshot text NOT NULL,
  variant_name_snapshot text,
  unit_price_snapshot numeric(12,2) NOT NULL CHECK (unit_price_snapshot >= 0),
  estimated_unit_cost_snapshot numeric(12,2) NOT NULL DEFAULT 0 CHECK (estimated_unit_cost_snapshot >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  prepared_quantity integer NOT NULL DEFAULT 0 CHECK (prepared_quantity >= 0),
  kitchen_status public.kitchen_status NOT NULL DEFAULT 'pending',
  kitchen_batch integer NOT NULL DEFAULT 1,
  special_instructions text,
  line_subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (line_subtotal >= 0),
  inventory_deducted boolean NOT NULL DEFAULT false,
  sent_to_kitchen_at timestamptz,
  prepared_at timestamptz,
  ready_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_prepared_lte_qty CHECK (prepared_quantity <= quantity)
);

CREATE TABLE public.order_item_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  addon_id uuid NOT NULL REFERENCES public.addons(id) ON DELETE RESTRICT,
  addon_name_snapshot text NOT NULL,
  unit_price_snapshot numeric(12,2) NOT NULL CHECK (unit_price_snapshot >= 0),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  line_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  inventory_deducted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  field_changed text NOT NULL DEFAULT 'status',
  old_value text,
  new_value text NOT NULL,
  notes text,
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.kitchen_preparation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  quantity_prepared integer NOT NULL CHECK (quantity_prepared > 0),
  idempotency_key text NOT NULL UNIQUE,
  prepared_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- PURCHASES, STOCK MOVEMENTS, COUNTS & WASTAGE
-- -----------------------------------------------------------------------------
CREATE TABLE public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_number text NOT NULL UNIQUE,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  reference_no text,
  status public.purchase_status NOT NULL DEFAULT 'draft',
  purchase_date date NOT NULL DEFAULT CURRENT_DATE,
  total_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  received_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  ordered_quantity numeric(14,4) NOT NULL CHECK (ordered_quantity > 0),
  received_quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  unit_code text NOT NULL REFERENCES public.measurement_units(code),
  unit_cost numeric(12,2) NOT NULL CHECK (unit_cost >= 0),
  total_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  movement_type public.stock_movement_type NOT NULL,
  previous_quantity numeric(14,4) NOT NULL,
  movement_quantity numeric(14,4) NOT NULL,
  resulting_quantity numeric(14,4) NOT NULL,
  unit_code text NOT NULL REFERENCES public.measurement_units(code),
  unit_cost numeric(14,6) DEFAULT 0,
  total_cost numeric(12,2) DEFAULT 0,
  reference_type text,
  reference_id uuid,
  reason text NOT NULL,
  performed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.stock_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  count_number text NOT NULL UNIQUE,
  count_date date NOT NULL DEFAULT CURRENT_DATE,
  status public.stock_count_status NOT NULL DEFAULT 'draft',
  notes text,
  counted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.stock_count_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_count_id uuid NOT NULL REFERENCES public.stock_counts(id) ON DELETE CASCADE,
  ingredient_id uuid NOT NULL REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  system_quantity numeric(14,4) NOT NULL,
  physical_quantity numeric(14,4) NOT NULL CHECK (physical_quantity >= 0),
  variance_quantity numeric(14,4) GENERATED ALWAYS AS (physical_quantity - system_quantity) STORED,
  unit_code text NOT NULL REFERENCES public.measurement_units(code),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (stock_count_id, ingredient_id)
);

CREATE TABLE public.wastage_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type public.wastage_source_type NOT NULL,
  ingredient_id uuid REFERENCES public.ingredients(id) ON DELETE RESTRICT,
  menu_item_id uuid REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  quantity numeric(14,4) NOT NULL CHECK (quantity > 0),
  unit_code text REFERENCES public.measurement_units(code),
  estimated_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (estimated_cost >= 0),
  reason public.wastage_reason NOT NULL,
  notes text,
  inventory_deducted boolean NOT NULL DEFAULT false,
  wastage_date date NOT NULL DEFAULT CURRENT_DATE,
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_wastage_target CHECK (
    (source_type = 'ingredient' AND ingredient_id IS NOT NULL)
    OR (source_type = 'prepared_item' AND menu_item_id IS NOT NULL)
  )
);

-- -----------------------------------------------------------------------------
-- PAYMENTS, RECONCILIATION, FOLLOW-UPS & REFUNDS
-- -----------------------------------------------------------------------------
CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  payment_method public.payment_method NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  transaction_reference text,
  sender_phone text,
  sender_account_name text,
  status public.payment_status NOT NULL DEFAULT 'pending_verification',
  collected_by_rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  received_by_staff_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  paid_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Prevent duplicate transaction references for non-failed digital/bank payments
CREATE UNIQUE INDEX idx_payments_unique_ref
  ON public.payments (payment_method, lower(trim(transaction_reference)))
  WHERE transaction_reference IS NOT NULL
    AND trim(transaction_reference) <> ''
    AND status <> 'failed';

CREATE TABLE public.payment_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  previous_status public.payment_status NOT NULL,
  new_status public.payment_status NOT NULL,
  provider_checked boolean NOT NULL DEFAULT true,
  verification_notes text,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.payment_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid REFERENCES public.payments(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status public.followup_status NOT NULL DEFAULT 'open',
  contact_name text,
  contact_phone text,
  contact_type text NOT NULL DEFAULT 'customer' CHECK (contact_type IN ('customer', 'rider')),
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('phone', 'whatsapp', 'sms', 'in_person')),
  message_text text,
  outcome_notes text,
  next_followup_date date,
  resolved_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  refund_method public.payment_method NOT NULL DEFAULT 'cash',
  reference_no text,
  reason text NOT NULL,
  processed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- RIDER ASSIGNMENTS & SETTLEMENTS
-- -----------------------------------------------------------------------------
CREATE TABLE public.rider_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  rider_id uuid NOT NULL REFERENCES public.riders(id) ON DELETE RESTRICT,
  is_current boolean NOT NULL DEFAULT true,
  delivery_status public.delivery_status NOT NULL DEFAULT 'rider_assigned',
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  delivered_at timestamptz,
  unassigned_at timestamptz,
  cash_expected numeric(12,2) NOT NULL DEFAULT 0 CHECK (cash_expected >= 0),
  cash_collected numeric(12,2) NOT NULL DEFAULT 0 CHECK (cash_collected >= 0),
  cash_settled boolean NOT NULL DEFAULT false,
  notes text
);

CREATE TABLE public.rider_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_number text NOT NULL UNIQUE,
  rider_id uuid NOT NULL REFERENCES public.riders(id) ON DELETE RESTRICT,
  settlement_date date NOT NULL DEFAULT CURRENT_DATE,
  orders_count integer NOT NULL DEFAULT 0,
  expected_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (expected_cash >= 0),
  reported_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (reported_cash >= 0),
  received_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (received_cash >= 0),
  discrepancy_amount numeric(12,2) GENERATED ALWAYS AS (received_cash - expected_cash) STORED,
  status public.settlement_status NOT NULL DEFAULT 'pending',
  notes text,
  manager_reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  settled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.rider_settlement_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id uuid NOT NULL REFERENCES public.rider_settlements(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  rider_assignment_id uuid REFERENCES public.rider_assignments(id) ON DELETE SET NULL,
  expected_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (expected_cash >= 0),
  reported_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (reported_cash >= 0),
  received_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (received_cash >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- INDEXES (Foreign Keys & Query Hotpaths)
-- -----------------------------------------------------------------------------
CREATE INDEX idx_profiles_role ON public.profiles(role);
CREATE INDEX idx_reservations_table_date ON public.reservations(table_id, reservation_date);
CREATE INDEX idx_reservations_status ON public.reservations(status);
CREATE INDEX idx_ingredients_supplier ON public.ingredients(supplier_id);
CREATE INDEX idx_ingredients_category ON public.ingredients(category);
CREATE INDEX idx_menu_items_category ON public.menu_items(category_id);
CREATE INDEX idx_menu_variants_item ON public.menu_variants(menu_item_id);
CREATE INDEX idx_recipes_item ON public.recipes(menu_item_id);
CREATE INDEX idx_recipe_ingredients_recipe ON public.recipe_ingredients(recipe_id);
CREATE INDEX idx_recipe_ingredients_ingredient ON public.recipe_ingredients(ingredient_id);
CREATE INDEX idx_addon_ingredients_addon ON public.addon_ingredients(addon_id);
CREATE INDEX idx_orders_created_at ON public.orders(created_at DESC);
CREATE INDEX idx_orders_status ON public.orders(status);
CREATE INDEX idx_orders_type ON public.orders(order_type);
CREATE INDEX idx_orders_kitchen_status ON public.orders(kitchen_status);
CREATE INDEX idx_orders_delivery_status ON public.orders(delivery_status);
CREATE INDEX idx_orders_payment_status ON public.orders(payment_status);
CREATE INDEX idx_orders_table_id ON public.orders(table_id);
CREATE INDEX idx_orders_rider_id ON public.orders(rider_id);
CREATE INDEX idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX idx_order_items_kitchen_status ON public.order_items(kitchen_status);
CREATE INDEX idx_order_item_addons_item ON public.order_item_addons(order_item_id);
CREATE INDEX idx_order_status_history_order ON public.order_status_history(order_id, created_at DESC);
CREATE INDEX idx_kitchen_prep_order ON public.kitchen_preparation_events(order_id);
CREATE INDEX idx_purchases_supplier ON public.purchases(supplier_id);
CREATE INDEX idx_purchase_items_purchase ON public.purchase_items(purchase_id);
CREATE INDEX idx_stock_movements_ingredient ON public.stock_movements(ingredient_id, created_at DESC);
CREATE INDEX idx_stock_movements_type ON public.stock_movements(movement_type);
CREATE INDEX idx_stock_counts_status ON public.stock_counts(status);
CREATE INDEX idx_wastage_date ON public.wastage_records(wastage_date DESC);
CREATE INDEX idx_payments_order_id ON public.payments(order_id);
CREATE INDEX idx_payments_status ON public.payments(status);
CREATE INDEX idx_payments_method ON public.payments(payment_method);
CREATE INDEX idx_payments_paid_at ON public.payments(paid_at DESC);
CREATE INDEX idx_payment_followups_status ON public.payment_followups(status);
CREATE INDEX idx_payment_followups_order ON public.payment_followups(order_id);
CREATE INDEX idx_refunds_order ON public.refunds(order_id);
CREATE INDEX idx_rider_assignments_order ON public.rider_assignments(order_id);
CREATE INDEX idx_rider_assignments_rider ON public.rider_assignments(rider_id, is_current);
CREATE INDEX idx_rider_settlements_rider ON public.rider_settlements(rider_id);
CREATE INDEX idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
