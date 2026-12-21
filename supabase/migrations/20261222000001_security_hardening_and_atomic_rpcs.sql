-- =============================================================================
-- Bella Bite — Migration 004: Security Hardening, Atomic RPCs & Performance Indexes
-- Addresses AUDIT.md findings:
--   CRIT-01..07, HIGH-01..10, MED-01, MED-02, MED-04, MED-05, MED-07, LOW-01, LOW-03, LOW-06
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. SCHEMA ADDITIONS (Idempotent offline order key)
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS client_order_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_order_id
  ON public.orders (client_order_id)
  WHERE client_order_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. COMPOSITE / PARTIAL PERFORMANCE INDEXES (LOW-03)
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_order_status_history_field_created
  ON public.order_status_history (field_changed, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rider_assignments_current
  ON public.rider_assignments (order_id, rider_id)
  WHERE is_current = true;

CREATE INDEX IF NOT EXISTS idx_payments_paid_at
  ON public.payments (paid_at DESC);

-- -----------------------------------------------------------------------------
-- 3. STORAGE BUCKET HARDENING (menu-images: 5 MB max, raster images only)
-- -----------------------------------------------------------------------------
UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE id = 'menu-images';

-- -----------------------------------------------------------------------------
-- 4. HARDEN AUTH PROFILE BOOTSTRAP TRIGGER (CRIT-01)
--    Uninvited public signups (without admin-set raw_app_meta_data.role) are
--    created with is_active = false so they have ZERO database access.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role := 'cashier';
  v_is_active boolean := false;
  v_name text;
BEGIN
  IF NEW.raw_app_meta_data ? 'role' THEN
    BEGIN
      v_role := (NEW.raw_app_meta_data->>'role')::public.staff_role;
      v_is_active := true;
    EXCEPTION WHEN invalid_text_representation THEN
      v_role := 'cashier';
      v_is_active := false;
    END;
  END IF;

  v_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    split_part(NEW.email, '@', 1),
    'Bella Bite Staff'
  );

  INSERT INTO public.profiles (id, full_name, email, role, is_active)
  VALUES (NEW.id, v_name, NEW.email, v_role, v_is_active)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. HARDEN RECALCULATE ORDER TOTALS (MED-04, HIGH-09)
--    Excludes cancelled items; internal SECURITY DEFINER helper.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_order_totals(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders;
  v_items_total numeric(12,2) := 0;
  v_addons_total numeric(12,2) := 0;
  v_subtotal numeric(12,2) := 0;
  v_tax numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_verified_paid numeric(12,2) := 0;
  v_pending_paid numeric(12,2) := 0;
  v_refunded numeric(12,2) := 0;
  v_net_paid numeric(12,2) := 0;
  v_balance numeric(12,2) := 0;
  v_payment_status public.payment_status := 'unpaid';
BEGIN
  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  SELECT COALESCE(SUM(line_subtotal), 0) INTO v_items_total
  FROM public.order_items
  WHERE order_id = p_order_id AND kitchen_status <> 'cancelled';

  SELECT COALESCE(SUM(oia.line_total), 0) INTO v_addons_total
  FROM public.order_item_addons oia
  JOIN public.order_items oi ON oi.id = oia.order_item_id
  WHERE oi.order_id = p_order_id AND oi.kitchen_status <> 'cancelled';

  v_subtotal := round(v_items_total + v_addons_total, 2);
  v_tax := round(GREATEST(v_subtotal - v_order.discount_amount, 0) * (v_order.tax_rate_percent / 100.0), 2);
  v_total := round(GREATEST(v_subtotal - v_order.discount_amount, 0) + v_tax + v_order.delivery_fee, 2);

  SELECT COALESCE(SUM(amount), 0) INTO v_verified_paid
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'verified';

  SELECT COALESCE(SUM(amount), 0) INTO v_pending_paid
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'pending_verification';

  SELECT COALESCE(SUM(amount), 0) INTO v_refunded
  FROM public.refunds
  WHERE order_id = p_order_id;

  v_net_paid := GREATEST(v_verified_paid - v_refunded, 0);
  v_balance := round(GREATEST(v_total - v_net_paid, 0), 2);

  IF v_refunded > 0 AND v_refunded >= v_verified_paid AND v_verified_paid > 0 THEN
    v_payment_status := 'refunded';
  ELSIF v_net_paid >= v_total AND v_total > 0 THEN
    v_payment_status := 'verified';
  ELSIF v_net_paid > 0 AND v_net_paid < v_total THEN
    v_payment_status := 'partially_paid';
  ELSIF v_pending_paid > 0 THEN
    v_payment_status := 'pending_verification';
  ELSE
    v_payment_status := 'unpaid';
  END IF;

  UPDATE public.orders
  SET subtotal = v_subtotal,
      tax_amount = v_tax,
      total_amount = v_total,
      paid_amount = v_verified_paid,
      refunded_amount = v_refunded,
      balance_due = v_balance,
      payment_status = v_payment_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. HARDEN EXISTING 4 SECURITY DEFINER RPCS
--    - Use public.get_my_role() so deactivated users (is_active = false) are blocked
--    - Guard cancelled orders & deterministic ingredient locking in kitchen prep
--    - Guard double-verification & overpayment in verify_payment_record
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_kitchen_preparation(
  p_order_id uuid,
  p_order_item_ids uuid[] DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_allow_negative boolean := false;
  v_item record;
  v_recipe_id uuid;
  v_req record;
  v_addon record;
  v_ing record;
  v_qty_to_prepare integer;
  v_needed_base numeric(14,4);
  v_new_qty numeric(14,4);
  v_shortages text[] := ARRAY[]::text[];
  v_deducted_count integer := 0;
  v_items_processed integer := 0;
  v_idemp_key text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'kitchen', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to record kitchen preparation';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status IN ('cancelled', 'completed') THEN
    RAISE EXCEPTION 'Cannot prepare a % order', v_order.status;
  END IF;

  SELECT COALESCE(allow_negative_stock, false) INTO v_allow_negative
  FROM public.restaurant_settings WHERE id = 1;

  -- Deterministic pre-lock of all ingredients referenced by eligible items (prevents deadlocks)
  PERFORM i.id
  FROM public.ingredients i
  WHERE i.id IN (
    SELECT ri.ingredient_id
    FROM public.order_items oi
    JOIN public.recipes r ON r.menu_item_id = oi.menu_item_id
      AND (r.variant_id = oi.variant_id OR r.variant_id IS NULL)
    JOIN public.recipe_ingredients ri ON ri.recipe_id = r.id
    WHERE oi.order_id = p_order_id
      AND (p_order_item_ids IS NULL OR oi.id = ANY(p_order_item_ids))
      AND oi.inventory_deducted = false
      AND oi.kitchen_status <> 'cancelled'
    UNION
    SELECT ai.ingredient_id
    FROM public.order_items oi
    JOIN public.order_item_addons oia ON oia.order_item_id = oi.id AND oia.inventory_deducted = false
    JOIN public.addon_ingredients ai ON ai.addon_id = oia.addon_id
    WHERE oi.order_id = p_order_id
      AND (p_order_item_ids IS NULL OR oi.id = ANY(p_order_item_ids))
      AND oi.inventory_deducted = false
      AND oi.kitchen_status <> 'cancelled'
  )
  ORDER BY i.id
  FOR UPDATE;

  FOR v_item IN
    SELECT * FROM public.order_items
    WHERE order_id = p_order_id
      AND (p_order_item_ids IS NULL OR id = ANY(p_order_item_ids))
      AND inventory_deducted = false
      AND kitchen_status <> 'cancelled'
      AND prepared_quantity < quantity
    ORDER BY created_at
    FOR UPDATE
  LOOP
    v_qty_to_prepare := v_item.quantity - v_item.prepared_quantity;
    v_idemp_key := format('prep:%s:qty:%s->%s', v_item.id, v_item.prepared_quantity, v_item.quantity);

    IF EXISTS (SELECT 1 FROM public.kitchen_preparation_events WHERE idempotency_key = v_idemp_key) THEN
      CONTINUE;
    END IF;

    SELECT id INTO v_recipe_id
    FROM public.recipes
    WHERE menu_item_id = v_item.menu_item_id
      AND (variant_id = v_item.variant_id OR variant_id IS NULL)
    ORDER BY CASE WHEN variant_id = v_item.variant_id AND v_item.variant_id IS NOT NULL THEN 0 ELSE 1 END
    LIMIT 1;

    IF v_recipe_id IS NOT NULL THEN
      FOR v_req IN
        SELECT ri.ingredient_id, ri.quantity, ri.unit_code
        FROM public.recipe_ingredients ri
        WHERE ri.recipe_id = v_recipe_id
        ORDER BY ri.ingredient_id
      LOOP
        SELECT * INTO v_ing FROM public.ingredients WHERE id = v_req.ingredient_id FOR UPDATE;
        v_needed_base := public.convert_unit_quantity(v_req.quantity * v_qty_to_prepare, v_req.unit_code, v_ing.base_unit_code);
        v_new_qty := v_ing.current_quantity - v_needed_base;

        IF v_new_qty < 0 AND NOT v_allow_negative THEN
          v_shortages := array_append(
            v_shortages,
            format('%s (need %s %s, have %s %s)', v_ing.name, round(v_needed_base, 2), v_ing.base_unit_code, round(v_ing.current_quantity, 2), v_ing.base_unit_code)
          );
          CONTINUE;
        END IF;

        UPDATE public.ingredients SET current_quantity = v_new_qty WHERE id = v_ing.id;

        INSERT INTO public.stock_movements (
          ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
          unit_code, unit_cost, total_cost, reference_type, reference_id, reason, performed_by
        ) VALUES (
          v_ing.id, 'recipe_consumption', v_ing.current_quantity, -v_needed_base, v_new_qty,
          v_ing.base_unit_code, v_ing.cost_per_base_unit, round(v_needed_base * v_ing.cost_per_base_unit, 2),
          'order_item', v_item.id,
          format('Recipe consumption for %sx %s', v_qty_to_prepare, v_item.item_name_snapshot),
          v_actor
        );
        v_deducted_count := v_deducted_count + 1;
      END LOOP;
    END IF;

    FOR v_addon IN
      SELECT oia.id AS oia_id, oia.addon_id, oia.addon_name_snapshot, oia.quantity AS addon_qty,
             ai.ingredient_id, ai.quantity AS req_qty, ai.unit_code
      FROM public.order_item_addons oia
      JOIN public.addon_ingredients ai ON ai.addon_id = oia.addon_id
      WHERE oia.order_item_id = v_item.id
        AND oia.inventory_deducted = false
      ORDER BY ai.ingredient_id
    LOOP
      SELECT * INTO v_ing FROM public.ingredients WHERE id = v_addon.ingredient_id FOR UPDATE;
      v_needed_base := public.convert_unit_quantity(
        v_addon.req_qty * v_addon.addon_qty * v_qty_to_prepare,
        v_addon.unit_code,
        v_ing.base_unit_code
      );
      v_new_qty := v_ing.current_quantity - v_needed_base;

      IF v_new_qty < 0 AND NOT v_allow_negative THEN
        v_shortages := array_append(
          v_shortages,
          format('%s [add-on: %s] (need %s %s, have %s %s)', v_ing.name, v_addon.addon_name_snapshot, round(v_needed_base, 2), v_ing.base_unit_code, round(v_ing.current_quantity, 2), v_ing.base_unit_code)
        );
        CONTINUE;
      END IF;

      UPDATE public.ingredients SET current_quantity = v_new_qty WHERE id = v_ing.id;

      INSERT INTO public.stock_movements (
        ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
        unit_code, unit_cost, total_cost, reference_type, reference_id, reason, performed_by
      ) VALUES (
        v_ing.id, 'addon_consumption', v_ing.current_quantity, -v_needed_base, v_new_qty,
        v_ing.base_unit_code, v_ing.cost_per_base_unit, round(v_needed_base * v_ing.cost_per_base_unit, 2),
        'order_item_addon', v_addon.oia_id,
        format('Add-on (%s) consumption for %sx %s', v_addon.addon_name_snapshot, v_qty_to_prepare, v_item.item_name_snapshot),
        v_actor
      );
      v_deducted_count := v_deducted_count + 1;
    END LOOP;

    IF array_length(v_shortages, 1) IS NOT NULL THEN
      RAISE EXCEPTION 'Insufficient stock: %', array_to_string(v_shortages, '; ');
    END IF;

    UPDATE public.order_item_addons
    SET inventory_deducted = true
    WHERE order_item_id = v_item.id;

    UPDATE public.order_items
    SET prepared_quantity = v_item.quantity,
        inventory_deducted = true,
        kitchen_status = 'preparing',
        prepared_at = now()
    WHERE id = v_item.id;

    INSERT INTO public.kitchen_preparation_events (order_id, order_item_id, quantity_prepared, idempotency_key, prepared_by, notes)
    VALUES (p_order_id, v_item.id, v_qty_to_prepare, v_idemp_key, v_actor, p_notes);

    v_items_processed := v_items_processed + 1;
  END LOOP;

  UPDATE public.orders
  SET status = CASE WHEN status IN ('draft', 'confirmed') THEN 'preparing'::public.order_status ELSE status END,
      kitchen_status = 'preparing'::public.kitchen_status,
      preparing_at = COALESCE(preparing_at, now())
  WHERE id = p_order_id;

  IF v_items_processed > 0 THEN
    INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
    VALUES (p_order_id, 'kitchen_status', 'preparing', format('Prepared %s item(s); %s stock deduction(s) recorded', v_items_processed, v_deducted_count), v_actor);
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'items_processed', v_items_processed,
    'stock_movements_created', v_deducted_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.receive_purchase(
  p_purchase_id uuid,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_purchase public.purchases;
  v_item record;
  v_ing record;
  v_qty_to_receive numeric(14,4);
  v_base_qty numeric(14,4);
  v_cost_per_base numeric(14,6);
  v_new_qty numeric(14,4);
  v_movements integer := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active managers and admins can receive purchase stock';
  END IF;

  SELECT * INTO v_purchase FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase % not found', p_purchase_id;
  END IF;
  IF v_purchase.status = 'received' THEN
    RAISE EXCEPTION 'Purchase % has already been received', v_purchase.purchase_number;
  END IF;

  FOR v_item IN
    SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id ORDER BY ingredient_id FOR UPDATE
  LOOP
    v_qty_to_receive := v_item.ordered_quantity - v_item.received_quantity;
    IF v_qty_to_receive <= 0 THEN
      CONTINUE;
    END IF;

    SELECT * INTO v_ing FROM public.ingredients WHERE id = v_item.ingredient_id FOR UPDATE;
    v_base_qty := public.convert_unit_quantity(v_qty_to_receive, v_item.unit_code, v_ing.base_unit_code);
    v_cost_per_base := CASE WHEN v_base_qty > 0 THEN (v_item.unit_cost * v_qty_to_receive) / v_base_qty ELSE v_ing.cost_per_base_unit END;
    v_new_qty := v_ing.current_quantity + v_base_qty;

    UPDATE public.ingredients
    SET current_quantity = v_new_qty,
        cost_per_base_unit = round(v_cost_per_base, 6),
        last_purchase_cost = v_item.unit_cost,
        last_received_at = now(),
        supplier_id = COALESCE(v_purchase.supplier_id, supplier_id)
    WHERE id = v_ing.id;

    UPDATE public.purchase_items
    SET received_quantity = v_item.ordered_quantity
    WHERE id = v_item.id;

    INSERT INTO public.stock_movements (
      ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
      unit_code, unit_cost, total_cost, reference_type, reference_id, reason, performed_by
    ) VALUES (
      v_ing.id, 'purchase', v_ing.current_quantity, v_base_qty, v_new_qty,
      v_ing.base_unit_code, round(v_cost_per_base, 6), round(v_item.unit_cost * v_qty_to_receive, 2),
      'purchase', p_purchase_id,
      format('Purchase received: %s (%s %s)', v_purchase.purchase_number, v_qty_to_receive, v_item.unit_code),
      v_actor
    );

    v_movements := v_movements + 1;
  END LOOP;

  UPDATE public.purchases
  SET status = 'received',
      received_by = v_actor,
      received_at = now(),
      notes = COALESCE(p_notes, notes)
  WHERE id = p_purchase_id;

  RETURN jsonb_build_object(
    'purchase_id', p_purchase_id,
    'movements_created', v_movements
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_stock_count(p_stock_count_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_count public.stock_counts;
  v_item record;
  v_ing record;
  v_diff numeric(14,4);
  v_adjustments integer := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active managers and admins can approve stock counts';
  END IF;

  SELECT * INTO v_count FROM public.stock_counts WHERE id = p_stock_count_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock count not found';
  END IF;
  IF v_count.status = 'approved' THEN
    RAISE EXCEPTION 'Stock count already approved';
  END IF;

  FOR v_item IN
    SELECT * FROM public.stock_count_items WHERE stock_count_id = p_stock_count_id ORDER BY ingredient_id
  LOOP
    SELECT * INTO v_ing FROM public.ingredients WHERE id = v_item.ingredient_id FOR UPDATE;
    v_diff := v_item.physical_quantity - v_ing.current_quantity;
    IF v_diff = 0 THEN
      CONTINUE;
    END IF;

    UPDATE public.ingredients SET current_quantity = v_item.physical_quantity WHERE id = v_ing.id;

    INSERT INTO public.stock_movements (
      ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
      unit_code, unit_cost, total_cost, reference_type, reference_id, reason, performed_by
    ) VALUES (
      v_ing.id, 'stock_count', v_ing.current_quantity, v_diff, v_item.physical_quantity,
      v_ing.base_unit_code, v_ing.cost_per_base_unit, round(abs(v_diff) * v_ing.cost_per_base_unit, 2),
      'stock_count', p_stock_count_id,
      COALESCE(v_item.reason, format('Physical stock count adjustment (%s)', v_count.count_number)),
      v_actor
    );
    v_adjustments := v_adjustments + 1;
  END LOOP;

  UPDATE public.stock_counts
  SET status = 'approved',
      approved_by = v_actor,
      approved_at = now()
  WHERE id = p_stock_count_id;

  RETURN jsonb_build_object('stock_count_id', p_stock_count_id, 'adjustments_created', v_adjustments);
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_payment_record(
  p_payment_id uuid,
  p_new_status public.payment_status,
  p_verification_notes text DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_payment public.payments;
  v_order public.orders;
  v_prev_status public.payment_status;
  v_verified_paid numeric(12,2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active managers and admins can verify payments';
  END IF;

  IF p_new_status NOT IN ('verified', 'failed') THEN
    RAISE EXCEPTION 'Verification status must be verified or failed';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found';
  END IF;

  IF v_payment.status <> 'pending_verification' THEN
    RAISE EXCEPTION 'Payment has already been processed (current status: %)', v_payment.status;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent order not found';
  END IF;

  IF p_new_status = 'verified' THEN
    IF v_order.status = 'cancelled' THEN
      RAISE EXCEPTION 'Cannot verify payment on a cancelled order';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_verified_paid
    FROM public.payments
    WHERE order_id = v_payment.order_id AND status = 'verified';

    IF v_verified_paid + v_payment.amount > v_order.total_amount + 0.01 THEN
      RAISE EXCEPTION 'Payment of % would exceed remaining balance (order total %, already verified %)',
        v_payment.amount, v_order.total_amount, v_verified_paid;
    END IF;
  END IF;

  v_prev_status := v_payment.status;

  UPDATE public.payments
  SET status = p_new_status,
      verified_by = v_actor,
      verified_at = now(),
      notes = COALESCE(p_verification_notes, notes)
  WHERE id = p_payment_id
  RETURNING * INTO v_payment;

  INSERT INTO public.payment_verifications (payment_id, previous_status, new_status, provider_checked, verification_notes, verified_by)
  VALUES (p_payment_id, v_prev_status, p_new_status, true, p_verification_notes, v_actor);

  IF p_new_status = 'verified' THEN
    UPDATE public.payment_followups
    SET status = 'resolved', resolved_at = now()
    WHERE payment_id = p_payment_id AND status <> 'resolved';
  END IF;

  PERFORM public.recalculate_order_totals(v_payment.order_id);

  INSERT INTO public.order_status_history (order_id, field_changed, old_value, new_value, notes, changed_by)
  VALUES (v_payment.order_id, 'payment_status', v_prev_status::text, p_new_status::text, p_verification_notes, v_actor);

  RETURN v_payment;
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. NEW ATOMIC SERVER-SIDE RPCS (Server-authoritative pricing, payments, delivery, tables, wastage, refunds)
-- -----------------------------------------------------------------------------

-- 7A. Atomic Order Creation with Authoritative Server Pricing & Idempotency (CRIT-03, CRIT-06, HIGH-10)
CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_order_type public.order_type,
  p_table_id uuid DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_delivery_address text DEFAULT NULL,
  p_delivery_instructions text DEFAULT NULL,
  p_special_instructions text DEFAULT NULL,
  p_discount_amount numeric DEFAULT 0,
  p_payment_method public.payment_method DEFAULT 'cash',
  p_tx_ref text DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_client_order_id uuid DEFAULT NULL,
  p_confirmed_at timestamptz DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_existing public.orders;
  v_settings public.restaurant_settings;
  v_prefix text;
  v_order_number text;
  v_invoice_number text;
  v_is_digital boolean;
  v_tax_rate numeric(5,2);
  v_delivery_fee numeric(12,2);
  v_discount numeric(12,2);
  v_confirmed timestamptz := COALESCE(p_confirmed_at, now());
  v_order public.orders;
  v_elem jsonb;
  v_addon_elem jsonb;
  v_menu_item public.menu_items;
  v_variant public.menu_variants;
  v_addon public.addons;
  v_qty integer;
  v_addon_qty integer;
  v_unit_price numeric(12,2);
  v_order_item_id uuid;
  v_customer_label text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to create orders';
  END IF;

  -- Idempotency check for offline sync retries
  IF p_client_order_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.orders WHERE client_order_id = p_client_order_id;
    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  IF p_order_type = 'dine_in' AND p_table_id IS NULL THEN
    RAISE EXCEPTION 'Table is required for dine-in orders';
  END IF;

  IF p_order_type = 'delivery' AND (
    COALESCE(trim(p_customer_name), '') = '' OR
    COALESCE(trim(p_customer_phone), '') = '' OR
    COALESCE(trim(p_delivery_address), '') = ''
  ) THEN
    RAISE EXCEPTION 'Customer name, phone, and delivery address are required for delivery orders';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = 1;
  v_tax_rate := COALESCE(v_settings.tax_rate_percent, 16);
  v_delivery_fee := CASE WHEN p_order_type = 'delivery' THEN COALESCE(v_settings.default_delivery_fee, 150) ELSE 0 END;
  v_discount := GREATEST(COALESCE(p_discount_amount, 0), 0);

  v_prefix := CASE
    WHEN p_order_type = 'dine_in' THEN 'DI-'
    WHEN p_order_type = 'takeaway' THEN 'TA-'
    ELSE 'DL-'
  END;
  v_order_number := v_prefix || nextval('public.order_number_seq')::text;
  v_invoice_number := public.generate_invoice_number();
  v_is_digital := p_payment_method IN ('easypaisa', 'jazzcash', 'bank_transfer');
  v_customer_label := COALESCE(NULLIF(trim(p_customer_name), ''), CASE WHEN p_order_type = 'dine_in' THEN 'Dine-in Guest' ELSE 'Walk-in' END);

  INSERT INTO public.orders (
    order_number, invoice_number, client_order_id, order_type, status, kitchen_status,
    delivery_status, payment_status, preferred_payment_method, table_id,
    customer_name, customer_phone, delivery_address, delivery_instructions,
    special_instructions, subtotal, discount_amount, tax_rate_percent, tax_amount,
    delivery_fee, total_amount, paid_amount, balance_due, confirmed_at, created_by
  ) VALUES (
    v_order_number, v_invoice_number, p_client_order_id, p_order_type, 'confirmed', 'new',
    CASE WHEN p_order_type = 'delivery' THEN 'awaiting_preparation'::public.delivery_status ELSE 'not_applicable'::public.delivery_status END,
    CASE WHEN v_is_digital THEN 'pending_verification'::public.payment_status ELSE 'unpaid'::public.payment_status END,
    p_payment_method,
    CASE WHEN p_order_type = 'dine_in' THEN p_table_id ELSE NULL END,
    v_customer_label,
    NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
    CASE WHEN p_order_type = 'delivery' THEN NULLIF(trim(COALESCE(p_delivery_address, '')), '') ELSE NULL END,
    CASE WHEN p_order_type = 'delivery' THEN NULLIF(trim(COALESCE(p_delivery_instructions, '')), '') ELSE NULL END,
    NULLIF(trim(COALESCE(p_special_instructions, '')), ''),
    0, v_discount, v_tax_rate, 0, v_delivery_fee, 0, 0, 0, v_confirmed, v_actor
  )
  RETURNING * INTO v_order;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := GREATEST(COALESCE((v_elem->>'quantity')::integer, 1), 1);

    SELECT * INTO v_menu_item
    FROM public.menu_items
    WHERE id = (v_elem->>'menu_item_id')::uuid AND is_active = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Menu item not found or inactive';
    END IF;

    v_variant := NULL;
    IF NULLIF(v_elem->>'variant_id', '') IS NOT NULL THEN
      SELECT * INTO v_variant
      FROM public.menu_variants
      WHERE id = (v_elem->>'variant_id')::uuid AND menu_item_id = v_menu_item.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Menu variant not found for item %', v_menu_item.name;
      END IF;
      v_unit_price := v_variant.price;
    ELSE
      v_unit_price := v_menu_item.base_price;
    END IF;

    INSERT INTO public.order_items (
      order_id, menu_item_id, variant_id, item_name_snapshot, variant_name_snapshot,
      unit_price_snapshot, quantity, kitchen_status, kitchen_batch,
      special_instructions, line_subtotal, sent_to_kitchen_at, created_by
    ) VALUES (
      v_order.id, v_menu_item.id, v_variant.id, v_menu_item.name, v_variant.name,
      v_unit_price, v_qty, 'new', 1,
      NULLIF(trim(COALESCE(v_elem->>'special_instructions', '')), ''),
      round(v_unit_price * v_qty, 2), v_confirmed, v_actor
    )
    RETURNING id INTO v_order_item_id;

    IF v_elem ? 'addons' AND jsonb_typeof(v_elem->'addons') = 'array' THEN
      FOR v_addon_elem IN SELECT * FROM jsonb_array_elements(v_elem->'addons')
      LOOP
        v_addon_qty := GREATEST(COALESCE((v_addon_elem->>'quantity')::integer, 1), 1);
        SELECT * INTO v_addon
        FROM public.addons
        WHERE id = (v_addon_elem->>'addon_id')::uuid AND is_active = true;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Add-on not found or inactive';
        END IF;

        INSERT INTO public.order_item_addons (
          order_item_id, addon_id, addon_name_snapshot, unit_price_snapshot, quantity, line_total
        ) VALUES (
          v_order_item_id, v_addon.id, v_addon.name, v_addon.price, v_addon_qty,
          round(v_addon.price * v_addon_qty * v_qty, 2)
        );
      END LOOP;
    END IF;
  END LOOP;

  -- Clamp discount to subtotal and compute authoritative totals
  v_order := public.recalculate_order_totals(v_order.id);
  IF v_order.discount_amount > v_order.subtotal THEN
    UPDATE public.orders SET discount_amount = v_order.subtotal WHERE id = v_order.id;
    v_order := public.recalculate_order_totals(v_order.id);
  END IF;

  IF p_order_type = 'dine_in' AND p_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables SET status = 'occupied' WHERE id = p_table_id;
  END IF;

  IF v_is_digital AND v_order.total_amount > 0 THEN
    INSERT INTO public.payments (
      order_id, payment_method, amount, transaction_reference, sender_phone,
      sender_account_name, status, received_by_staff_id, notes
    ) VALUES (
      v_order.id, p_payment_method, v_order.total_amount,
      NULLIF(trim(COALESCE(p_tx_ref, '')), ''),
      NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
      v_customer_label, 'pending_verification', v_actor,
      CASE WHEN NULLIF(trim(COALESCE(p_tx_ref, '')), '') IS NOT NULL
        THEN 'Reference recorded on order creation — awaiting manual manager verification'
        ELSE 'Digital payment selected — pending transaction reference & manual verification'
      END
    );
    v_order := public.recalculate_order_totals(v_order.id);
  END IF;

  INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
  VALUES (v_order.id, 'status', 'confirmed', format('Order created (%s) and sent to kitchen', replace(p_order_type::text, '_', ' ')), v_actor);

  RETURN v_order;
END;
$$;

-- 7B. Atomic Add Item to Open Order (CRIT-03, HIGH-09, MED-04)
CREATE OR REPLACE FUNCTION public.add_order_item_atomic(
  p_order_id uuid,
  p_menu_item_id uuid,
  p_variant_id uuid DEFAULT NULL,
  p_quantity integer DEFAULT 1,
  p_addon_ids uuid[] DEFAULT NULL,
  p_special_instructions text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_menu_item public.menu_items;
  v_variant public.menu_variants;
  v_addon public.addons;
  v_unit_price numeric(12,2);
  v_next_batch integer;
  v_order_item_id uuid;
  v_aid uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to add items to orders';
  END IF;

  IF p_quantity IS NULL OR p_quantity < 1 THEN
    RAISE EXCEPTION 'Quantity must be at least 1';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot add items to a % order', v_order.status;
  END IF;

  SELECT * INTO v_menu_item FROM public.menu_items WHERE id = p_menu_item_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Menu item not found or inactive';
  END IF;

  v_variant := NULL;
  IF p_variant_id IS NOT NULL THEN
    SELECT * INTO v_variant FROM public.menu_variants WHERE id = p_variant_id AND menu_item_id = v_menu_item.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected variant does not belong to this item';
    END IF;
    v_unit_price := v_variant.price;
  ELSE
    v_unit_price := v_menu_item.base_price;
  END IF;

  SELECT COALESCE(MAX(kitchen_batch), 0) + 1 INTO v_next_batch
  FROM public.order_items WHERE order_id = p_order_id;

  INSERT INTO public.order_items (
    order_id, menu_item_id, variant_id, item_name_snapshot, variant_name_snapshot,
    unit_price_snapshot, quantity, kitchen_status, kitchen_batch,
    special_instructions, line_subtotal, sent_to_kitchen_at, created_by
  ) VALUES (
    p_order_id, v_menu_item.id, v_variant.id, v_menu_item.name, v_variant.name,
    v_unit_price, p_quantity, 'new', v_next_batch,
    NULLIF(trim(COALESCE(p_special_instructions, '')), ''),
    round(v_unit_price * p_quantity, 2), now(), v_actor
  )
  RETURNING id INTO v_order_item_id;

  IF p_addon_ids IS NOT NULL THEN
    FOREACH v_aid IN ARRAY p_addon_ids
    LOOP
      SELECT * INTO v_addon FROM public.addons WHERE id = v_aid AND is_active = true;
      IF FOUND THEN
        INSERT INTO public.order_item_addons (
          order_item_id, addon_id, addon_name_snapshot, unit_price_snapshot, quantity, line_total
        ) VALUES (
          v_order_item_id, v_addon.id, v_addon.name, v_addon.price, 1,
          round(v_addon.price * p_quantity, 2)
        );
      END IF;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET kitchen_status = 'new'
  WHERE id = p_order_id;

  v_order := public.recalculate_order_totals(p_order_id);

  INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
  VALUES (p_order_id, 'order_items', 'added', format('Added %sx %s (batch #%s)', p_quantity, v_menu_item.name, v_next_batch), v_actor);

  RETURN v_order;
END;
$$;

-- 7C. Atomic Counter Payment Recording (CRIT-02, MED-02)
CREATE OR REPLACE FUNCTION public.record_order_payment_atomic(
  p_order_id uuid,
  p_payment_method public.payment_method,
  p_amount numeric,
  p_tx_ref text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_status public.payment_status;
  v_payment public.payments;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to record payments';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than 0';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot record payment on a cancelled order';
  END IF;

  -- Only counter cash by admin/manager/cashier is immediately verified;
  -- ALL digital payments (and waiter-collected cash) remain pending_verification!
  IF p_payment_method = 'cash' AND v_role IN ('admin', 'manager', 'cashier') THEN
    IF p_amount > v_order.balance_due + 0.01 THEN
      RAISE EXCEPTION 'Cash amount % exceeds remaining balance %', p_amount, v_order.balance_due;
    END IF;
    v_status := 'verified';
  ELSE
    v_status := 'pending_verification';
  END IF;

  INSERT INTO public.payments (
    order_id, payment_method, amount, transaction_reference, status,
    received_by_staff_id, verified_by, verified_at, notes
  ) VALUES (
    p_order_id, p_payment_method, round(p_amount, 2),
    NULLIF(trim(COALESCE(p_tx_ref, '')), ''),
    v_status,
    v_actor,
    CASE WHEN v_status = 'verified' THEN v_actor ELSE NULL END,
    CASE WHEN v_status = 'verified' THEN now() ELSE NULL END,
    NULLIF(trim(COALESCE(p_notes, '')), '')
  )
  RETURNING * INTO v_payment;

  PERFORM public.recalculate_order_totals(p_order_id);

  RETURN v_payment;
END;
$$;

-- 7D. Atomic Rider Doorstep Delivery & Payment Report (CRIT-04, HIGH-10)
CREATE OR REPLACE FUNCTION public.record_rider_delivery_atomic(
  p_order_id uuid,
  p_collected_method text DEFAULT 'none',
  p_collected_amount numeric DEFAULT 0,
  p_tx_ref text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_my_rider_id uuid;
  v_assignment public.rider_assignments;
  v_amt numeric(12,2) := round(GREATEST(COALESCE(p_collected_amount, 0), 0), 2);
  v_existing_payment_id uuid;
  v_method public.payment_method;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'rider') THEN
    RAISE EXCEPTION 'Not authorized to record delivery';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot deliver a cancelled order';
  END IF;

  IF v_role = 'rider' THEN
    SELECT id INTO v_my_rider_id FROM public.riders WHERE profile_id = v_actor;
    IF v_my_rider_id IS NULL OR v_order.rider_id <> v_my_rider_id THEN
      RAISE EXCEPTION 'You can only update deliveries assigned to you';
    END IF;
  END IF;

  SELECT * INTO v_assignment
  FROM public.rider_assignments
  WHERE order_id = p_order_id AND is_current = true
  FOR UPDATE;

  UPDATE public.orders
  SET delivery_status = 'delivered',
      delivered_at = COALESCE(delivered_at, now())
  WHERE id = p_order_id;

  IF p_collected_method IN ('cash', 'easypaisa', 'jazzcash') AND v_amt > 0 THEN
    v_method := p_collected_method::public.payment_method;

    IF v_method = 'cash' THEN
      -- Prevent double-recording cash if a pending cash payment already exists
      SELECT id INTO v_existing_payment_id
      FROM public.payments
      WHERE order_id = p_order_id AND payment_method = 'cash' AND status = 'pending_verification'
      LIMIT 1;

      IF v_existing_payment_id IS NOT NULL THEN
        RAISE EXCEPTION 'Cash collection has already been reported for this order';
      END IF;

      IF v_assignment.id IS NOT NULL THEN
        UPDATE public.rider_assignments
        SET delivery_status = 'delivered',
            delivered_at = COALESCE(delivered_at, now()),
            cash_collected = round(COALESCE(cash_collected, 0) + v_amt, 2),
            notes = format('Rider collected PKR %s cash at door — awaiting handover in Cash settlements', v_amt)
        WHERE id = v_assignment.id;
      END IF;

      INSERT INTO public.payments (
        order_id, payment_method, amount, collected_by_rider_id, received_by_staff_id, status, notes
      ) VALUES (
        p_order_id, 'cash', v_amt, v_order.rider_id, v_actor, 'pending_verification',
        'Cash collected by rider at door — awaiting handover in Cash settlements'
      );
    ELSE
      IF v_assignment.id IS NOT NULL THEN
        UPDATE public.rider_assignments
        SET delivery_status = 'delivered',
            delivered_at = COALESCE(delivered_at, now())
        WHERE id = v_assignment.id;
      END IF;

      SELECT id INTO v_existing_payment_id
      FROM public.payments
      WHERE order_id = p_order_id AND payment_method = v_method AND status = 'pending_verification'
      LIMIT 1;

      IF v_existing_payment_id IS NOT NULL THEN
        IF NULLIF(trim(COALESCE(p_tx_ref, '')), '') IS NOT NULL THEN
          UPDATE public.payments
          SET transaction_reference = trim(p_tx_ref)
          WHERE id = v_existing_payment_id;
        END IF;
      ELSE
        INSERT INTO public.payments (
          order_id, payment_method, amount, transaction_reference,
          collected_by_rider_id, received_by_staff_id, status, notes
        ) VALUES (
          p_order_id, v_method, v_amt, NULLIF(trim(COALESCE(p_tx_ref, '')), ''),
          v_order.rider_id, v_actor, 'pending_verification',
          format('%s reported at door — manager must verify in merchant app', v_method)
        );
      END IF;
    END IF;
  ELSE
    IF v_assignment.id IS NOT NULL THEN
      UPDATE public.rider_assignments
      SET delivery_status = 'delivered',
          delivered_at = COALESCE(delivered_at, now())
      WHERE id = v_assignment.id;
    END IF;
  END IF;

  v_order := public.recalculate_order_totals(p_order_id);
  RETURN v_order;
END;
$$;

-- 7E. Atomic Rider Cash Handover / Settlement Collection (HIGH-04)
CREATE OR REPLACE FUNCTION public.collect_rider_cash_atomic(
  p_assignment_id uuid,
  p_received_amount numeric,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_assignment public.rider_assignments;
  v_order public.orders;
  v_rider_name text;
  v_amt numeric(12,2) := round(COALESCE(p_received_amount, 0), 2);
  v_pending_cash_id uuid;
  v_expected numeric(12,2);
  v_status public.settlement_status;
  v_stl_number text;
  v_settlement_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to collect rider cash';
  END IF;

  IF v_amt <= 0 THEN
    RAISE EXCEPTION 'Received amount must be greater than 0';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_assignment FROM public.rider_assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rider assignment not found';
  END IF;
  IF v_assignment.cash_settled THEN
    RAISE EXCEPTION 'Cash for this delivery has already been settled';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_assignment.order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  SELECT full_name INTO v_rider_name FROM public.riders WHERE id = v_assignment.rider_id;

  SELECT id INTO v_pending_cash_id
  FROM public.payments
  WHERE order_id = v_order.id AND payment_method = 'cash' AND status = 'pending_verification'
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF v_pending_cash_id IS NOT NULL THEN
    UPDATE public.payments
    SET amount = v_amt,
        status = 'verified',
        verified_by = v_actor,
        verified_at = now(),
        notes = format('Cash handed over by %s%s', COALESCE(v_rider_name, 'Rider'),
          CASE WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL THEN ' — ' || trim(p_notes) ELSE '' END)
    WHERE id = v_pending_cash_id;
  ELSE
    INSERT INTO public.payments (
      order_id, payment_method, amount, collected_by_rider_id, received_by_staff_id,
      status, verified_by, verified_at, notes
    ) VALUES (
      v_order.id, 'cash', v_amt, v_assignment.rider_id, v_actor,
      'verified', v_actor, now(),
      format('Cash handed over by %s%s', COALESCE(v_rider_name, 'Rider'),
        CASE WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL THEN ' — ' || trim(p_notes) ELSE '' END)
    );
  END IF;

  v_order := public.recalculate_order_totals(v_order.id);

  IF v_order.balance_due <= 0 THEN
    UPDATE public.orders
    SET status = 'completed',
        completed_at = COALESCE(completed_at, now())
    WHERE id = v_order.id;

    UPDATE public.rider_assignments
    SET cash_settled = true
    WHERE id = v_assignment.id;
  END IF;

  v_expected := GREATEST(COALESCE(v_assignment.cash_collected, 0), v_order.total_amount);
  IF v_amt < v_expected THEN
    v_status := 'discrepancy';
  ELSIF v_amt > v_expected THEN
    v_status := 'discrepancy';
  ELSE
    v_status := 'settled';
  END IF;

  v_stl_number := 'STL-' || nextval('public.order_number_seq')::text;

  INSERT INTO public.rider_settlements (
    settlement_number, rider_id, orders_count, expected_cash, reported_cash,
    received_cash, status, notes, settled_by
  ) VALUES (
    v_stl_number, v_assignment.rider_id, 1, v_expected, v_expected, v_amt, v_status,
    format('Order #%s%s', v_order.order_number,
      CASE WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL THEN ' — ' || trim(p_notes) ELSE '' END),
    v_actor
  )
  RETURNING id INTO v_settlement_id;

  INSERT INTO public.rider_settlement_items (
    settlement_id, order_id, rider_assignment_id, expected_cash, collected_cash, settled_cash
  ) VALUES (
    v_settlement_id, v_order.id, v_assignment.id, v_expected, v_expected, v_amt
  );

  RETURN jsonb_build_object(
    'settlement_id', v_settlement_id,
    'settlement_number', v_stl_number,
    'balance_due', v_order.balance_due,
    'status', v_status
  );
END;
$$;

-- 7F. Atomic Receive Remaining Cash on Existing Settlement (HIGH-04)
CREATE OR REPLACE FUNCTION public.receive_settlement_cash_atomic(
  p_settlement_id uuid,
  p_additional_amount numeric,
  p_notes text DEFAULT NULL
)
RETURNS public.rider_settlements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_stl public.rider_settlements;
  v_amt numeric(12,2) := round(COALESCE(p_additional_amount, 0), 2);
  v_new_received numeric(12,2);
  v_new_status public.settlement_status;
  v_item record;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to update settlements';
  END IF;

  IF v_amt <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than 0';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_stl FROM public.rider_settlements WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found';
  END IF;

  v_new_received := round(COALESCE(v_stl.received_cash, 0) + v_amt, 2);
  IF v_new_received < v_stl.expected_cash THEN
    v_new_status := 'partial';
  ELSIF v_new_received > v_stl.expected_cash THEN
    v_new_status := 'discrepancy';
  ELSE
    v_new_status := 'settled';
  END IF;

  UPDATE public.rider_settlements
  SET received_cash = v_new_received,
      status = v_new_status,
      notes = CASE
        WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL
        THEN COALESCE(NULLIF(notes, '') || ' | ', '') || trim(p_notes)
        ELSE notes
      END
  WHERE id = p_settlement_id
  RETURNING * INTO v_stl;

  -- Reconcile any linked order & rider assignment
  IF v_new_status = 'settled' THEN
    FOR v_item IN SELECT * FROM public.rider_settlement_items WHERE settlement_id = p_settlement_id
    LOOP
      INSERT INTO public.payments (
        order_id, payment_method, amount, collected_by_rider_id, received_by_staff_id,
        status, verified_by, verified_at, notes
      ) VALUES (
        v_item.order_id, 'cash', v_amt, v_stl.rider_id, v_actor,
        'verified', v_actor, now(), format('Remaining cash received (%s)', v_stl.settlement_number)
      );
      PERFORM public.recalculate_order_totals(v_item.order_id);
      UPDATE public.orders
      SET status = 'completed', completed_at = COALESCE(completed_at, now())
      WHERE id = v_item.order_id AND balance_due <= 0;
      IF v_item.rider_assignment_id IS NOT NULL THEN
        UPDATE public.rider_assignments SET cash_settled = true WHERE id = v_item.rider_assignment_id;
      END IF;
    END LOOP;
  END IF;

  RETURN v_stl;
END;
$$;

-- 7G. Atomic Table Move (HIGH-10)
CREATE OR REPLACE FUNCTION public.move_table_orders_atomic(
  p_from_table_id uuid,
  p_to_table_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_dest public.restaurant_tables;
  v_src public.restaurant_tables;
  v_dest_active_count integer;
  v_moved_count integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to move tables';
  END IF;

  IF p_from_table_id = p_to_table_id THEN
    RAISE EXCEPTION 'Source and destination table cannot be the same';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  -- Lock both tables in deterministic ID order to avoid deadlocks
  PERFORM id FROM public.restaurant_tables
  WHERE id IN (p_from_table_id, p_to_table_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_src FROM public.restaurant_tables WHERE id = p_from_table_id;
  SELECT * INTO v_dest FROM public.restaurant_tables WHERE id = p_to_table_id;
  IF v_src.id IS NULL OR v_dest.id IS NULL THEN
    RAISE EXCEPTION 'Table not found';
  END IF;

  SELECT COUNT(*) INTO v_dest_active_count
  FROM public.orders
  WHERE table_id = p_to_table_id
    AND order_type = 'dine_in'
    AND status <> 'cancelled'
    AND (status <> 'completed' OR balance_due > 0);

  IF v_dest.status <> 'available' OR v_dest_active_count > 0 THEN
    RAISE EXCEPTION 'Table % is no longer free. Please choose another table.', v_dest.table_number;
  END IF;

  UPDATE public.orders
  SET table_id = p_to_table_id
  WHERE table_id = p_from_table_id
    AND order_type = 'dine_in'
    AND status <> 'cancelled'
    AND (status <> 'completed' OR balance_due > 0);

  GET DIAGNOSTICS v_moved_count = ROW_COUNT;
  IF v_moved_count = 0 THEN
    RAISE EXCEPTION 'No active orders found on Table % to move', v_src.table_number;
  END IF;

  UPDATE public.restaurant_tables SET status = 'occupied' WHERE id = p_to_table_id;
  UPDATE public.restaurant_tables SET status = 'available' WHERE id = p_from_table_id;

  RETURN jsonb_build_object(
    'moved_orders', v_moved_count,
    'from_table', v_src.table_number,
    'to_table', v_dest.table_number
  );
END;
$$;

-- 7H. Atomic Order Cancellation with Table Release, Rider Unassign & Prepared Wastage (MED-01)
CREATE OR REPLACE FUNCTION public.cancel_order_atomic(
  p_order_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_item record;
  v_wastage_logged integer := 0;
  v_remaining_table_orders integer := 0;
  v_recipe_cost numeric(12,2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to cancel orders';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Order is already %', v_order.status;
  END IF;

  UPDATE public.orders
  SET status = 'cancelled',
      kitchen_status = 'cancelled',
      delivery_status = CASE WHEN order_type = 'delivery' THEN 'cancelled'::public.delivery_status ELSE delivery_status END,
      cancelled_at = now()
  WHERE id = p_order_id;

  -- Log prepared-food wastage (inventory_deducted = false so raw ingredients are NEVER deducted twice)
  FOR v_item IN
    SELECT * FROM public.order_items
    WHERE order_id = p_order_id AND inventory_deducted = true AND kitchen_status <> 'cancelled'
  LOOP
    SELECT COALESCE(SUM(
      public.convert_unit_quantity(ri.quantity * v_item.prepared_quantity, ri.unit_code, i.base_unit_code) * i.cost_per_base_unit
    ), 0) INTO v_recipe_cost
    FROM public.recipes r
    JOIN public.recipe_ingredients ri ON ri.recipe_id = r.id
    JOIN public.ingredients i ON i.id = ri.ingredient_id
    WHERE r.menu_item_id = v_item.menu_item_id
      AND (r.variant_id = v_item.variant_id OR r.variant_id IS NULL);

    INSERT INTO public.wastage_records (
      source_type, menu_item_id, order_id, quantity, estimated_cost,
      reason, notes, inventory_deducted, recorded_by
    ) VALUES (
      'prepared_item', v_item.menu_item_id, p_order_id, v_item.prepared_quantity,
      round(COALESCE(v_recipe_cost, 0), 2),
      'cancelled_prepared_order',
      COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), format('Cancelled prepared order #%s — raw stock already deducted', v_order.order_number)),
      false, v_actor
    );
    v_wastage_logged := v_wastage_logged + 1;
  END LOOP;

  UPDATE public.order_items
  SET kitchen_status = 'cancelled'
  WHERE order_id = p_order_id;

  -- Release table if no other active/unpaid orders remain on it
  IF v_order.table_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_remaining_table_orders
    FROM public.orders
    WHERE table_id = v_order.table_id
      AND id <> p_order_id
      AND status <> 'cancelled'
      AND (status <> 'completed' OR balance_due > 0);

    IF v_remaining_table_orders = 0 THEN
      UPDATE public.restaurant_tables
      SET status = 'available'
      WHERE id = v_order.table_id AND status = 'occupied';
    END IF;
  END IF;

  -- Close active rider assignment if any
  UPDATE public.rider_assignments
  SET is_current = false,
      delivery_status = 'cancelled',
      unassigned_at = now()
  WHERE order_id = p_order_id AND is_current = true;

  INSERT INTO public.order_status_history (order_id, field_changed, old_value, new_value, notes, changed_by)
  VALUES (p_order_id, 'status', v_order.status::text, 'cancelled', COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Order cancelled'), v_actor);

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'wastage_logged', v_wastage_logged
  );
END;
$$;

-- 7I. Atomic Wastage Recording for Kitchen, Manager & Admin (HIGH-06, LOW-06)
CREATE OR REPLACE FUNCTION public.record_wastage_atomic(
  p_source_type text,
  p_ingredient_id uuid DEFAULT NULL,
  p_menu_item_id uuid DEFAULT NULL,
  p_quantity numeric DEFAULT 1,
  p_reason public.wastage_reason DEFAULT 'other',
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_allow_negative boolean := false;
  v_ing public.ingredients;
  v_new_qty numeric(14,4);
  v_est_cost numeric(12,2);
  v_wastage_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'kitchen') THEN
    RAISE EXCEPTION 'Not authorized to record wastage';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Wastage quantity must be greater than 0';
  END IF;

  IF p_source_type = 'ingredient' THEN
    IF p_ingredient_id IS NULL THEN
      RAISE EXCEPTION 'Select an ingredient';
    END IF;

    SELECT COALESCE(allow_negative_stock, false) INTO v_allow_negative
    FROM public.restaurant_settings WHERE id = 1;

    SELECT * INTO v_ing FROM public.ingredients WHERE id = p_ingredient_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Ingredient not found';
    END IF;

    v_new_qty := v_ing.current_quantity - p_quantity;
    IF v_new_qty < 0 AND NOT v_allow_negative THEN
      RAISE EXCEPTION 'Insufficient stock for % (have % %, tried to waste % %)',
        v_ing.name, round(v_ing.current_quantity, 2), v_ing.base_unit_code, round(p_quantity, 2), v_ing.base_unit_code;
    END IF;

    v_est_cost := round(p_quantity * v_ing.cost_per_base_unit, 2);

    INSERT INTO public.wastage_records (
      source_type, ingredient_id, quantity, unit_code, estimated_cost,
      reason, notes, inventory_deducted, recorded_by
    ) VALUES (
      'ingredient', v_ing.id, p_quantity, v_ing.base_unit_code, v_est_cost,
      p_reason, NULLIF(trim(COALESCE(p_notes, '')), ''), true, v_actor
    )
    RETURNING id INTO v_wastage_id;

    UPDATE public.ingredients SET current_quantity = v_new_qty WHERE id = v_ing.id;

    INSERT INTO public.stock_movements (
      ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
      unit_code, unit_cost, total_cost, reference_type, reference_id, reason, performed_by
    ) VALUES (
      v_ing.id, 'wastage', v_ing.current_quantity, -p_quantity, v_new_qty,
      v_ing.base_unit_code, v_ing.cost_per_base_unit, v_est_cost,
      'wastage', v_wastage_id,
      format('Wastage (%s): %s', replace(p_reason::text, '_', ' '), COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), v_ing.name)),
      v_actor
    );

    RETURN jsonb_build_object('wastage_id', v_wastage_id, 'inventory_deducted', true, 'estimated_cost', v_est_cost);
  ELSIF p_source_type = 'prepared_item' THEN
    IF p_menu_item_id IS NULL THEN
      RAISE EXCEPTION 'Select a prepared menu item';
    END IF;

    -- Compute actual recipe cost instead of hardcoded 35% estimate
    SELECT COALESCE(SUM(
      public.convert_unit_quantity(ri.quantity * p_quantity, ri.unit_code, i.base_unit_code) * i.cost_per_base_unit
    ), 0) INTO v_est_cost
    FROM public.recipes r
    JOIN public.recipe_ingredients ri ON ri.recipe_id = r.id
    JOIN public.ingredients i ON i.id = ri.ingredient_id
    WHERE r.menu_item_id = p_menu_item_id AND r.variant_id IS NULL;

    v_est_cost := round(COALESCE(v_est_cost, 0), 2);

    INSERT INTO public.wastage_records (
      source_type, menu_item_id, quantity, estimated_cost,
      reason, notes, inventory_deducted, recorded_by
    ) VALUES (
      'prepared_item', p_menu_item_id, p_quantity, v_est_cost,
      p_reason,
      COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), 'Prepared food discarded — raw ingredients already deducted during prep'),
      false, v_actor
    )
    RETURNING id INTO v_wastage_id;

    RETURN jsonb_build_object('wastage_id', v_wastage_id, 'inventory_deducted', false, 'estimated_cost', v_est_cost);
  ELSE
    RAISE EXCEPTION 'Invalid wastage source type';
  END IF;
END;
$$;

-- 7J. Atomic Refund Recording (MED-02)
CREATE OR REPLACE FUNCTION public.record_refund_atomic(
  p_order_id uuid,
  p_amount numeric,
  p_method public.payment_method DEFAULT 'cash',
  p_reason text DEFAULT NULL
)
RETURNS public.refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_refundable numeric(12,2);
  v_refund public.refunds;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active managers and admins can issue refunds';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Refund amount must be greater than 0';
  END IF;
  IF COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'A reason is required for refunds';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  v_refundable := GREATEST(v_order.paid_amount - v_order.refunded_amount, 0);
  IF p_amount > v_refundable + 0.01 THEN
    RAISE EXCEPTION 'Refund amount % exceeds refundable verified amount %', p_amount, v_refundable;
  END IF;

  INSERT INTO public.refunds (order_id, amount, refund_method, reason, processed_by)
  VALUES (p_order_id, round(p_amount, 2), p_method, trim(p_reason), v_actor)
  RETURNING * INTO v_refund;

  PERFORM public.recalculate_order_totals(p_order_id);

  INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
  VALUES (p_order_id, 'refund', round(p_amount, 2)::text, trim(p_reason), v_actor);

  RETURN v_refund;
END;
$$;

-- 7K. Atomic Receipt Reprint Counter (LOW-01)
CREATE OR REPLACE FUNCTION public.increment_receipt_reprint(p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
  v_new_count integer;
BEGIN
  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to reprint receipts';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  UPDATE public.orders
  SET reprint_count = COALESCE(reprint_count, 0) + 1
  WHERE id = p_order_id
  RETURNING reprint_count INTO v_new_count;

  RETURN COALESCE(v_new_count, 0);
END;
$$;

-- 7L. Column-Scoped Rider Availability Update (MED-05)
CREATE OR REPLACE FUNCTION public.set_rider_availability_atomic(
  p_rider_id uuid,
  p_availability public.rider_availability
)
RETURNS public.riders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_rider public.riders;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Active staff account required';
  END IF;

  SELECT * INTO v_rider FROM public.riders WHERE id = p_rider_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rider not found';
  END IF;

  IF v_role IN ('admin', 'manager', 'cashier') OR (v_role = 'rider' AND v_rider.profile_id = v_actor) THEN
    UPDATE public.riders
    SET availability = p_availability
    WHERE id = p_rider_id
    RETURNING * INTO v_rider;
    RETURN v_rider;
  END IF;

  RAISE EXCEPTION 'Not authorized to update this rider availability';
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. BEFORE UPDATE TRIGGER ON ORDERS (CRIT-03: Block Direct Financial Tampering)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_orders_direct_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role;
BEGIN
  IF current_setting('app.bypass_order_guard', true) = 'on' THEN
    RETURN NEW;
  END IF;

  v_role := public.get_my_role();
  IF v_role IN ('admin', 'manager') THEN
    RETURN NEW;
  END IF;

  -- Non-managers CANNOT tamper with financial columns directly
  IF NEW.subtotal IS DISTINCT FROM OLD.subtotal
     OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
     OR NEW.tax_rate_percent IS DISTINCT FROM OLD.tax_rate_percent
     OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
     OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
     OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
     OR NEW.refunded_amount IS DISTINCT FROM OLD.refunded_amount
     OR NEW.balance_due IS DISTINCT FROM OLD.balance_due
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
  THEN
    RAISE EXCEPTION 'Financial fields on orders can only be updated via server workflows or managers';
  END IF;

  -- Riders & kitchen cannot reassign riders or tables
  IF v_role IN ('rider', 'kitchen') THEN
    IF NEW.rider_id IS DISTINCT FROM OLD.rider_id OR NEW.table_id IS DISTINCT FROM OLD.table_id THEN
      RAISE EXCEPTION 'Not authorized to reassign rider or table';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_orders_direct_update ON public.orders;
CREATE TRIGGER trg_guard_orders_direct_update
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_orders_direct_update();

-- -----------------------------------------------------------------------------
-- 9. TIGHTEN RLS POLICIES (CRIT-02, CRIT-03, CRIT-04, HIGH-01, HIGH-02, MED-05)
-- -----------------------------------------------------------------------------

-- 9A. profiles: restrict SELECT to own profile or admin/manager; lock is_active & email on self-update
DROP POLICY IF EXISTS "Profiles readable by active staff" ON public.profiles;
CREATE POLICY "Profiles readable by own user or managers"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = id
    OR public.is_admin_or_manager()
  );

DROP POLICY IF EXISTS "Users can update own profile name and phone" ON public.profiles;
CREATE POLICY "Users can update own profile name and phone"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id AND is_active = true)
  WITH CHECK (
    (SELECT auth.uid()) = id
    AND is_active = true
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
    AND email IS NOT DISTINCT FROM (SELECT p.email FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  );

-- 9B. customers & reservations & suppliers: restrict SELECT from riders/kitchen
DROP POLICY IF EXISTS "Customers readable by staff" ON public.customers;
CREATE POLICY "Customers readable by FOH and managers"
  ON public.customers FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

DROP POLICY IF EXISTS "Reservations readable by staff" ON public.reservations;
CREATE POLICY "Reservations readable by FOH and managers"
  ON public.reservations FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

DROP POLICY IF EXISTS "suppliers_select_staff" ON public.suppliers;
CREATE POLICY "suppliers_select_managers"
  ON public.suppliers FOR SELECT
  TO authenticated
  USING (public.is_admin_or_manager());

DROP POLICY IF EXISTS "Stock movements readable by staff" ON public.stock_movements;
CREATE POLICY "Stock movements readable by admin and manager"
  ON public.stock_movements FOR SELECT
  TO authenticated
  USING (public.is_admin_or_manager());

-- 9C. orders: tighten UPDATE WITH CHECK so riders can only update their own assigned orders
DROP POLICY IF EXISTS "Orders updatable by authorized staff" ON public.orders;
CREATE POLICY "Orders updatable by authorized staff"
  ON public.orders FOR UPDATE
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen')
    OR (
      public.get_my_role() = 'rider'
      AND rider_id IN (SELECT id FROM public.riders WHERE profile_id = (SELECT auth.uid()))
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen')
    OR (
      public.get_my_role() = 'rider'
      AND rider_id IN (SELECT id FROM public.riders WHERE profile_id = (SELECT auth.uid()))
    )
  );

-- 9D. order_items & order_item_addons: remove DELETE for non-admins; scope SELECT for riders
DROP POLICY IF EXISTS "Order items readable by staff" ON public.order_items;
CREATE POLICY "Order items readable by authorized staff"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen')
    OR (
      public.get_my_role() = 'rider'
      AND order_id IN (
        SELECT o.id FROM public.orders o
        JOIN public.riders r ON r.id = o.rider_id
        WHERE r.profile_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Order items writable by staff" ON public.order_items;
CREATE POLICY "Order items insertable by FOH and managers"
  ON public.order_items FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

CREATE POLICY "Order items updatable by kitchen/FOH/managers"
  ON public.order_items FOR UPDATE
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen'));

CREATE POLICY "Order items deletable by admin only"
  ON public.order_items FOR DELETE
  TO authenticated
  USING (public.get_my_role() = 'admin');

DROP POLICY IF EXISTS "Order item addons readable by staff" ON public.order_item_addons;
CREATE POLICY "Order item addons readable by authorized staff"
  ON public.order_item_addons FOR SELECT
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen')
    OR (
      public.get_my_role() = 'rider'
      AND order_item_id IN (
        SELECT oi.id FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        JOIN public.riders r ON r.id = o.rider_id
        WHERE r.profile_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Order item addons writable by FOH and managers" ON public.order_item_addons;
CREATE POLICY "Order item addons insertable by FOH and managers"
  ON public.order_item_addons FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

CREATE POLICY "Order item addons deletable by admin only"
  ON public.order_item_addons FOR DELETE
  TO authenticated
  USING (public.get_my_role() = 'admin');

-- 9E. payments: scope SELECT for riders/waiters; block forged 'verified' INSERTs! (CRIT-02, HIGH-01)
DROP POLICY IF EXISTS "Payments readable by authorized staff" ON public.payments;
CREATE POLICY "Payments readable by authorized staff"
  ON public.payments FOR SELECT
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier')
    OR (
      public.get_my_role() = 'waiter'
      AND order_id IN (SELECT id FROM public.orders WHERE order_type = 'dine_in')
    )
    OR (
      public.get_my_role() = 'rider'
      AND order_id IN (
        SELECT o.id FROM public.orders o
        JOIN public.riders r ON r.id = o.rider_id
        WHERE r.profile_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Payments insertable by FOH/riders/managers" ON public.payments;
CREATE POLICY "Payments insertable only as pending by non-managers"
  ON public.payments FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_or_manager()
    OR (
      public.get_my_role() IN ('cashier', 'waiter')
      AND status = 'pending_verification'
      AND verified_by IS NULL
      AND verified_at IS NULL
    )
    OR (
      public.get_my_role() = 'rider'
      AND status = 'pending_verification'
      AND verified_by IS NULL
      AND verified_at IS NULL
      AND order_id IN (
        SELECT o.id FROM public.orders o
        JOIN public.riders r ON r.id = o.rider_id
        WHERE r.profile_id = (SELECT auth.uid())
      )
    )
  );

-- 9F. rider_assignments: remove FOR ALL for riders/cashiers! (CRIT-04, HIGH-01)
DROP POLICY IF EXISTS "Rider assignments readable by staff" ON public.rider_assignments;
CREATE POLICY "Rider assignments readable by dispatch and own rider"
  ON public.rider_assignments FOR SELECT
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier')
    OR rider_id IN (SELECT id FROM public.riders WHERE profile_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Rider assignments writable by managers/cashiers/riders" ON public.rider_assignments;
CREATE POLICY "Rider assignments insertable by dispatch"
  ON public.rider_assignments FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier'));

CREATE POLICY "Rider assignments updatable by dispatch"
  ON public.rider_assignments FOR UPDATE
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier'));

CREATE POLICY "Rider assignments deletable by admin only"
  ON public.rider_assignments FOR DELETE
  TO authenticated
  USING (public.get_my_role() = 'admin');

-- 9G. riders: drop ad-hoc overbroad live policy (availability now updated via set_rider_availability_atomic)
DROP POLICY IF EXISTS "Riders availability updatable by cashier or own rider" ON public.riders;

-- -----------------------------------------------------------------------------
-- 10. FUNCTION EXECUTE PRIVILEGES & REALTIME PUBLICATION SYNC (MED-05)
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recalculate_order_totals(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generate_order_number() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.generate_invoice_number() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.convert_unit_quantity(numeric, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.guard_orders_direct_update() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.generate_order_number() TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_invoice_number() TO authenticated;
GRANT EXECUTE ON FUNCTION public.convert_unit_quantity(numeric, text, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.create_order_atomic(public.order_type, uuid, text, text, text, text, text, numeric, public.payment_method, text, jsonb, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(public.order_type, uuid, text, text, text, text, text, numeric, public.payment_method, text, jsonb, uuid, timestamptz) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.add_order_item_atomic(uuid, uuid, uuid, integer, uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_order_item_atomic(uuid, uuid, uuid, integer, uuid[], text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.record_order_payment_atomic(uuid, public.payment_method, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_order_payment_atomic(uuid, public.payment_method, numeric, text, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.record_rider_delivery_atomic(uuid, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_rider_delivery_atomic(uuid, text, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.collect_rider_cash_atomic(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.collect_rider_cash_atomic(uuid, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.receive_settlement_cash_atomic(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_settlement_cash_atomic(uuid, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.move_table_orders_atomic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_table_orders_atomic(uuid, uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.cancel_order_atomic(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_order_atomic(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.record_wastage_atomic(text, uuid, uuid, numeric, public.wastage_reason, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_wastage_atomic(text, uuid, uuid, numeric, public.wastage_reason, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.record_refund_atomic(uuid, numeric, public.payment_method, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_refund_atomic(uuid, numeric, public.payment_method, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.increment_receipt_reprint(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_receipt_reprint(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.set_rider_availability_atomic(uuid, public.rider_availability) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_rider_availability_atomic(uuid, public.rider_availability) TO authenticated;

-- Sync Realtime publication with live DB (idempotent)
DO $$
DECLARE
  tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY[
      'order_status_history',
      'reservations',
      'rider_settlements',
      'riders'
    ]
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;
