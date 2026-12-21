-- =============================================================================
-- Bella Bites Restaurant Inventory & Order Management System
-- Migration 002: Database Functions, Triggers, Transactional RPCs & Views
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. GENERIC UPDATED_AT TRIGGER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'profiles',
      'restaurant_settings',
      'customers',
      'restaurant_tables',
      'reservations',
      'suppliers',
      'ingredients',
      'menu_items',
      'addons',
      'recipes',
      'riders',
      'orders',
      'order_items',
      'purchases',
      'stock_counts',
      'payments',
      'payment_followups',
      'rider_settlements'
    ])
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. AUTH PROFILE BOOTSTRAP TRIGGER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role public.staff_role := 'cashier';
  v_name text;
BEGIN
  -- NOTE: Role comes strictly from raw_app_meta_data (admin-controlled), never user_metadata
  IF NEW.raw_app_meta_data ? 'role' THEN
    BEGIN
      v_role := (NEW.raw_app_meta_data->>'role')::public.staff_role;
    EXCEPTION WHEN invalid_text_representation THEN
      v_role := 'cashier';
    END;
  END IF;

  v_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    split_part(NEW.email, '@', 1),
    'Bella Bites Staff'
  );

  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES (NEW.id, v_name, NEW.email, v_role)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 3. NUMBER GENERATORS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_order_number()
RETURNS text
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  SELECT 'BB' || nextval('public.order_number_seq')::text;
$$;

CREATE OR REPLACE FUNCTION public.generate_invoice_number()
RETURNS text
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  SELECT 'INV-' || to_char(CURRENT_DATE, 'YYYY') || '-' || nextval('public.invoice_number_seq')::text;
$$;

-- -----------------------------------------------------------------------------
-- 4. UNIT CONVERSION HELPER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.convert_unit_quantity(
  p_quantity numeric,
  p_from_unit text,
  p_to_unit text
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_from record;
  v_to record;
BEGIN
  IF p_from_unit = p_to_unit THEN
    RETURN p_quantity;
  END IF;

  SELECT dimension, base_unit_code, to_base_factor INTO v_from
  FROM public.measurement_units WHERE code = p_from_unit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown source unit: %', p_from_unit;
  END IF;

  SELECT dimension, base_unit_code, to_base_factor INTO v_to
  FROM public.measurement_units WHERE code = p_to_unit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown target unit: %', p_to_unit;
  END IF;

  IF v_from.base_unit_code <> v_to.base_unit_code THEN
    RAISE EXCEPTION 'Incompatible units: cannot convert % (%) to % (%)',
      p_from_unit, v_from.base_unit_code, p_to_unit, v_to.base_unit_code;
  END IF;

  RETURN (p_quantity * v_from.to_base_factor) / v_to.to_base_factor;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. PREVENT OVERLAPPING CONFIRMED RESERVATIONS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_overlapping_reservations()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conflict record;
BEGIN
  IF NEW.status IN ('confirmed', 'seated') THEN
    SELECT reservation_code, customer_name, starts_at, ends_at
      INTO v_conflict
    FROM public.reservations
    WHERE table_id = NEW.table_id
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND status IN ('confirmed', 'seated')
      AND tstzrange(starts_at, ends_at, '[)') && tstzrange(NEW.starts_at, NEW.ends_at, '[)')
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Table already has an overlapping reservation (% for % from % to %)',
        v_conflict.reservation_code,
        v_conflict.customer_name,
        to_char(v_conflict.starts_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI'),
        to_char(v_conflict.ends_at AT TIME ZONE 'Asia/Karachi', 'HH24:MI');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_prevent_overlapping_reservations
  BEFORE INSERT OR UPDATE ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.prevent_overlapping_reservations();

-- -----------------------------------------------------------------------------
-- 6. RECALCULATE ORDER FINANCIALS (Server-Side Truth)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recalculate_order_totals(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY INVOKER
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
  v_payment_status public.payment_status := 'unpaid';
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  SELECT COALESCE(SUM(line_subtotal), 0) INTO v_items_total
  FROM public.order_items WHERE order_id = p_order_id;

  SELECT COALESCE(SUM(oia.line_total), 0) INTO v_addons_total
  FROM public.order_item_addons oia
  JOIN public.order_items oi ON oi.id = oia.order_item_id
  WHERE oi.order_id = p_order_id;

  v_subtotal := v_items_total + v_addons_total;
  v_tax := round(GREATEST(v_subtotal - v_order.discount_amount, 0) * (v_order.tax_rate_percent / 100.0), 2);
  v_total := GREATEST(v_subtotal - v_order.discount_amount, 0) + v_tax + v_order.delivery_fee;

  SELECT COALESCE(SUM(amount), 0) INTO v_verified_paid
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'verified';

  SELECT COALESCE(SUM(amount), 0) INTO v_pending_paid
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'pending_verification';

  SELECT COALESCE(SUM(amount), 0) INTO v_refunded
  FROM public.refunds
  WHERE order_id = p_order_id;

  IF v_refunded > 0 AND v_refunded >= v_verified_paid AND v_verified_paid > 0 THEN
    v_payment_status := 'refunded';
  ELSIF v_verified_paid >= v_total AND v_total > 0 THEN
    v_payment_status := 'verified';
  ELSIF v_verified_paid > 0 AND v_verified_paid < v_total THEN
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
      balance_due = GREATEST(v_total - (v_verified_paid - v_refunded), 0),
      payment_status = v_payment_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. ATOMIC KITCHEN PREPARATION & IDEMPOTENT INVENTORY DEDUCTION
--    Consumes recipe ingredients + add-on ingredients EXACTLY ONCE per
--    prepared quantity. Prevents negative stock unless settings allow it.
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

  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF v_role NOT IN ('admin', 'manager', 'kitchen', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to record kitchen preparation';
  END IF;

  SELECT COALESCE(allow_negative_stock, false) INTO v_allow_negative
  FROM public.restaurant_settings WHERE id = 1;

  -- First pass: compute & validate each eligible item
  FOR v_item IN
    SELECT * FROM public.order_items
    WHERE order_id = p_order_id
      AND (p_order_item_ids IS NULL OR id = ANY(p_order_item_ids))
      AND inventory_deducted = false
      AND prepared_quantity < quantity
    ORDER BY created_at
    FOR UPDATE
  LOOP
    v_qty_to_prepare := v_item.quantity - v_item.prepared_quantity;
    v_idemp_key := format('prep:%s:qty:%s->%s', v_item.id, v_item.prepared_quantity, v_item.quantity);

    -- Check idempotency
    IF EXISTS (SELECT 1 FROM public.kitchen_preparation_events WHERE idempotency_key = v_idemp_key) THEN
      CONTINUE;
    END IF;

    -- Resolve recipe (prefer variant-specific recipe, fallback to default item recipe)
    SELECT id INTO v_recipe_id
    FROM public.recipes
    WHERE menu_item_id = v_item.menu_item_id
      AND (variant_id = v_item.variant_id OR variant_id IS NULL)
    ORDER BY CASE WHEN variant_id = v_item.variant_id AND v_item.variant_id IS NOT NULL THEN 0 ELSE 1 END
    LIMIT 1;

    -- Deduct recipe ingredients
    IF v_recipe_id IS NOT NULL THEN
      FOR v_req IN
        SELECT ri.ingredient_id, ri.quantity, ri.unit_code
        FROM public.recipe_ingredients ri
        WHERE ri.recipe_id = v_recipe_id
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

    -- Deduct add-on ingredients (only if not yet deducted)
    FOR v_addon IN
      SELECT oia.id AS oia_id, oia.addon_id, oia.addon_name_snapshot, oia.quantity AS addon_qty,
             ai.ingredient_id, ai.quantity AS req_qty, ai.unit_code
      FROM public.order_item_addons oia
      JOIN public.addon_ingredients ai ON ai.addon_id = oia.addon_id
      WHERE oia.order_item_id = v_item.id
        AND oia.inventory_deducted = false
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

    -- If any shortage occurred, rollback entire transaction so stock stays consistent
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

  -- Update parent order status if it was confirmed/draft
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

-- -----------------------------------------------------------------------------
-- 8. RECEIVE PURCHASE STOCK (Converts units, updates ingredient & ledger)
-- -----------------------------------------------------------------------------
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

  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only managers and admins can receive purchase stock';
  END IF;

  SELECT * INTO v_purchase FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase % not found', p_purchase_id;
  END IF;

  IF v_purchase.status = 'received' THEN
    RAISE EXCEPTION 'Purchase % has already been received', v_purchase.purchase_number;
  END IF;

  FOR v_item IN
    SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id FOR UPDATE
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

-- -----------------------------------------------------------------------------
-- 9. APPROVE PHYSICAL STOCK COUNT
-- -----------------------------------------------------------------------------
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

  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only managers and admins can approve stock counts';
  END IF;

  SELECT * INTO v_count FROM public.stock_counts WHERE id = p_stock_count_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock count not found';
  END IF;
  IF v_count.status = 'approved' THEN
    RAISE EXCEPTION 'Stock count already approved';
  END IF;

  FOR v_item IN
    SELECT * FROM public.stock_count_items WHERE stock_count_id = p_stock_count_id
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

-- -----------------------------------------------------------------------------
-- 10. MANUAL PAYMENT VERIFICATION
-- -----------------------------------------------------------------------------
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
  v_prev_status public.payment_status;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;
  IF v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only managers and admins can verify payments';
  END IF;

  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found';
  END IF;

  v_prev_status := v_payment.status;

  UPDATE public.payments
  SET status = p_new_status,
      verified_by = CASE WHEN p_new_status IN ('verified', 'failed') THEN v_actor ELSE verified_by END,
      verified_at = CASE WHEN p_new_status IN ('verified', 'failed') THEN now() ELSE verified_at END,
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
-- 11. SECURITY INVOKER VIEWS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_low_stock_ingredients
WITH (security_invoker = true) AS
SELECT
  i.id,
  i.sku,
  i.name,
  i.category,
  i.current_quantity,
  i.base_unit_code,
  i.minimum_stock_level,
  i.reorder_quantity,
  GREATEST(i.minimum_stock_level - i.current_quantity, 0) AS shortage_quantity,
  GREATEST(COALESCE(NULLIF(i.reorder_quantity, 0), i.minimum_stock_level * 2) - i.current_quantity, 0) AS recommended_order_qty,
  i.cost_per_base_unit,
  i.last_purchase_cost,
  i.supplier_id,
  s.name AS supplier_name,
  i.last_received_at
FROM public.ingredients i
LEFT JOIN public.suppliers s ON s.id = i.supplier_id
WHERE i.is_active = true
  AND i.current_quantity <= i.minimum_stock_level;

-- Restrict RPC execution explicitly (no anon access!)
REVOKE EXECUTE ON FUNCTION public.record_kitchen_preparation(uuid, uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_kitchen_preparation(uuid, uuid[], text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.receive_purchase(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_purchase(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.approve_stock_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_stock_count(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.verify_payment_record(uuid, public.payment_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_payment_record(uuid, public.payment_status, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 12. REALTIME PUBLICATION
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE
      public.orders,
      public.order_items,
      public.restaurant_tables,
      public.rider_assignments,
      public.payments,
      public.ingredients,
      public.kitchen_preparation_events;
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;
