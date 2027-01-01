-- =============================================================================
-- Bella Bite — Complete Audit Hardening Migration
--   1. create_rider_settlement_atomic: allows Admin + Cashier to record manual
--      settlements cleanly without hitting direct-insert RLS errors
--   2. assign_rider_to_order_atomic: single atomic RPC replacing multi-query
--      client rider assignment (checks rider availability + already-paid orders)
--   3. cancel_order_atomic: frees rider back to 'available' if no other
--      dispatched orders remain
--   4. add_order_item_atomic: reverts 'ready' status when adding new dishes
--      and syncs pending_verification digital delivery payment amounts
--   5. receive_settlement_cash_atomic: fixes multi-order double-payment bug
--      by distributing received cash accurately across linked orders
--   6. record_rider_delivery_atomic: supports bank_transfer & card at door,
--      and auto-completes already-paid deliveries cleanly
-- =============================================================================

-- 1. create_rider_settlement_atomic
CREATE OR REPLACE FUNCTION public.create_rider_settlement_atomic(
  p_rider_id uuid,
  p_orders_count integer DEFAULT 1,
  p_expected_cash numeric DEFAULT 0,
  p_reported_cash numeric DEFAULT 0,
  p_received_cash numeric DEFAULT 0,
  p_notes text DEFAULT NULL::text
)
RETURNS public.rider_settlements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_expected numeric(12,2) := round(GREATEST(COALESCE(p_expected_cash, 0), 0), 2);
  v_reported numeric(12,2) := round(GREATEST(COALESCE(p_reported_cash, 0), 0), 2);
  v_received numeric(12,2) := round(GREATEST(COALESCE(p_received_cash, 0), 0), 2);
  v_orders integer := GREATEST(COALESCE(p_orders_count, 0), 0);
  v_discrepancy numeric(12,2);
  v_status public.settlement_status;
  v_stl_number text;
  v_settlement public.rider_settlements;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to record rider settlements';
  END IF;

  IF p_rider_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.riders WHERE id = p_rider_id) THEN
    RAISE EXCEPTION 'Valid rider is required';
  END IF;

  v_discrepancy := round(v_received - v_expected, 2);

  IF v_received = 0 AND v_expected > 0 THEN
    v_status := 'pending';
  ELSIF v_discrepancy < 0 AND v_received < v_expected THEN
    v_status := CASE WHEN v_reported > v_received THEN 'discrepancy' ELSE 'partial' END;
  ELSIF v_discrepancy > 0 THEN
    v_status := 'discrepancy';
  ELSE
    v_status := 'settled';
  END IF;

  v_stl_number := 'STL-' || nextval('public.order_number_seq')::text;

  INSERT INTO public.rider_settlements (
    settlement_number, rider_id, orders_count, expected_cash, reported_cash,
    received_cash, status, notes, settled_by
  ) VALUES (
    v_stl_number,
    p_rider_id,
    v_orders,
    v_expected,
    v_reported,
    v_received,
    v_status,
    COALESCE(
      NULLIF(trim(COALESCE(p_notes, '')), ''),
      CASE WHEN v_status IN ('discrepancy', 'partial') THEN 'Flagged for discrepancy review' ELSE NULL END
    ),
    v_actor
  )
  RETURNING * INTO v_settlement;

  RETURN v_settlement;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_rider_settlement_atomic(uuid, integer, numeric, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_rider_settlement_atomic(uuid, integer, numeric, numeric, numeric, text) TO authenticated;

-- 2. assign_rider_to_order_atomic
CREATE OR REPLACE FUNCTION public.assign_rider_to_order_atomic(
  p_order_id uuid,
  p_rider_id uuid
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
  v_rider public.riders;
  v_dispatched_count integer := 0;
  v_cash_expected numeric(12,2) := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to assign riders';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.order_type <> 'delivery' THEN
    RAISE EXCEPTION 'Riders can only be assigned to delivery orders';
  END IF;
  IF v_order.status = 'cancelled' OR v_order.delivery_status IN ('delivered', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot assign a rider to a % order', COALESCE(v_order.delivery_status::text, v_order.status::text);
  END IF;

  SELECT * INTO v_rider FROM public.riders WHERE id = p_rider_id FOR UPDATE;
  IF NOT FOUND OR NOT v_rider.is_active THEN
    RAISE EXCEPTION 'Selected rider not found or inactive';
  END IF;
  IF v_rider.availability = 'offline' THEN
    RAISE EXCEPTION '% is currently off duty', v_rider.full_name;
  END IF;
  IF v_rider.availability = 'busy' THEN
    RAISE EXCEPTION '% is out on a delivery or returning to shop', v_rider.full_name;
  END IF;

  SELECT COUNT(*) INTO v_dispatched_count
  FROM public.orders
  WHERE rider_id = p_rider_id
    AND delivery_status = 'dispatched'
    AND status <> 'cancelled';
  IF v_dispatched_count > 0 THEN
    RAISE EXCEPTION '% is currently out for delivery', v_rider.full_name;
  END IF;

  UPDATE public.rider_assignments
  SET is_current = false,
      unassigned_at = now()
  WHERE order_id = p_order_id
    AND is_current = true;

  -- Only expect cash on delivery if payment method is cash AND order is not already paid
  IF v_order.preferred_payment_method = 'cash'
     AND v_order.payment_status <> 'verified'
     AND COALESCE(v_order.balance_due, 0) >= 1 THEN
    v_cash_expected := round(v_order.balance_due, 2);
  ELSE
    v_cash_expected := 0;
  END IF;

  INSERT INTO public.rider_assignments (
    order_id, rider_id, is_current, delivery_status, assigned_by, cash_expected, notes
  ) VALUES (
    p_order_id,
    p_rider_id,
    true,
    'rider_assigned',
    v_actor,
    v_cash_expected,
    CASE
      WHEN v_order.payment_status = 'verified' OR COALESCE(v_order.balance_due, 0) < 1
        THEN 'Already paid in full — do not collect cash'
      WHEN v_cash_expected = 0
        THEN format('Digital payment (%s) — do not collect cash', COALESCE(v_order.preferred_payment_method::text, 'online'))
      ELSE 'Cash on Delivery (COD)'
    END
  );

  UPDATE public.orders
  SET rider_id = p_rider_id,
      delivery_status = 'rider_assigned'
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.assign_rider_to_order_atomic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_rider_to_order_atomic(uuid, uuid) TO authenticated;

-- 3. Harden cancel_order_atomic: release stuck busy rider if no other dispatched orders
CREATE OR REPLACE FUNCTION public.cancel_order_atomic(
  p_order_id uuid,
  p_reason text DEFAULT NULL::text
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
  v_other_dispatched integer := 0;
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
      cancelled_at = now(),
      cancellation_reason = COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), cancellation_reason)
  WHERE id = p_order_id;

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

  IF v_order.table_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_remaining_table_orders
    FROM public.orders
    WHERE table_id = v_order.table_id
      AND id <> p_order_id
      AND status <> 'cancelled'
      AND (status <> 'completed' OR balance_due >= 1);

    IF v_remaining_table_orders = 0 THEN
      UPDATE public.restaurant_tables
      SET status = 'available'
      WHERE id = v_order.table_id AND status = 'occupied';
    END IF;
  END IF;

  UPDATE public.rider_assignments
  SET is_current = false,
      delivery_status = 'cancelled',
      unassigned_at = now()
  WHERE order_id = p_order_id AND is_current = true;

  -- If the cancelled order had a rider out on delivery and no other dispatched orders remain, free them
  IF v_order.rider_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_other_dispatched
    FROM public.orders
    WHERE rider_id = v_order.rider_id
      AND id <> p_order_id
      AND delivery_status = 'dispatched'
      AND status <> 'cancelled';

    IF v_other_dispatched = 0 THEN
      UPDATE public.riders
      SET availability = 'available'
      WHERE id = v_order.rider_id AND availability = 'busy';
    END IF;
  END IF;

  INSERT INTO public.order_status_history (order_id, field_changed, old_value, new_value, notes, changed_by)
  VALUES (p_order_id, 'status', v_order.status::text, 'cancelled', COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Order cancelled'), v_actor);

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'wastage_logged', v_wastage_logged
  );
END;
$$;

-- 4. Harden add_order_item_atomic: revert ready status & sync pending digital amount
CREATE OR REPLACE FUNCTION public.add_order_item_atomic(
  p_order_id uuid,
  p_menu_item_id uuid,
  p_variant_id uuid DEFAULT NULL::uuid,
  p_quantity integer DEFAULT 1,
  p_addon_ids uuid[] DEFAULT NULL::uuid[],
  p_special_instructions text DEFAULT NULL::text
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
  v_pending_id uuid;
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

  -- Keep order status & delivery readiness in sync with kitchen now having a new item to cook
  UPDATE public.orders
  SET kitchen_status = 'new',
      status = CASE WHEN status = 'ready' THEN 'preparing'::public.order_status ELSE status END,
      delivery_status = CASE
        WHEN order_type = 'delivery' AND delivery_status = 'ready_for_dispatch'
        THEN 'awaiting_preparation'::public.delivery_status
        ELSE delivery_status
      END
  WHERE id = p_order_id;

  v_order := public.recalculate_order_totals(p_order_id);

  -- If there is a pending digital verification payment on this delivery order, keep its amount synced
  SELECT id INTO v_pending_id
  FROM public.payments
  WHERE order_id = p_order_id
    AND status = 'pending_verification'
    AND payment_method <> 'cash'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_pending_id IS NOT NULL AND v_order.balance_due > 0 THEN
    UPDATE public.payments
    SET amount = v_order.balance_due
    WHERE id = v_pending_id;
    v_order := public.recalculate_order_totals(p_order_id);
  END IF;

  INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
  VALUES (p_order_id, 'order_items', 'added', format('Added %sx %s (batch #%s)', p_quantity, v_menu_item.name, v_next_batch), v_actor);

  RETURN v_order;
END;
$$;

-- 5. Harden receive_settlement_cash_atomic: distribute cash across linked orders without double-counting
CREATE OR REPLACE FUNCTION public.receive_settlement_cash_atomic(
  p_settlement_id uuid,
  p_additional_amount numeric,
  p_notes text DEFAULT NULL::text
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
  v_remaining numeric(12,2);
  v_alloc numeric(12,2);
  v_new_received numeric(12,2);
  v_new_status public.settlement_status;
  v_item record;
  v_order public.orders;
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

  -- Distribute v_amt across unpaid linked orders without ever duplicating total cash
  v_remaining := v_amt;
  FOR v_item IN
    SELECT * FROM public.rider_settlement_items
    WHERE settlement_id = p_settlement_id
    ORDER BY created_at ASC
  LOOP
    EXIT WHEN v_remaining <= 0;

    SELECT * INTO v_order FROM public.orders WHERE id = v_item.order_id FOR UPDATE;
    IF NOT FOUND OR v_order.status = 'cancelled' OR COALESCE(v_order.balance_due, 0) < 1 THEN
      CONTINUE;
    END IF;

    v_alloc := LEAST(v_remaining, v_order.balance_due);
    IF v_alloc > 0 THEN
      INSERT INTO public.payments (
        order_id, payment_method, amount, collected_by_rider_id, received_by_staff_id,
        status, verified_by, verified_at, notes
      ) VALUES (
        v_item.order_id, 'cash', round(v_alloc, 2), v_stl.rider_id, v_actor,
        'verified', v_actor, now(), format('Rider settlement cash received (%s)', v_stl.settlement_number)
      );

      UPDATE public.rider_settlement_items
      SET received_cash = round(COALESCE(received_cash, 0) + v_alloc, 2)
      WHERE id = v_item.id;

      v_order := public.recalculate_order_totals(v_item.order_id);

      IF v_order.balance_due < 1 THEN
        UPDATE public.orders
        SET status = 'completed', completed_at = COALESCE(completed_at, now())
        WHERE id = v_item.order_id;
        IF v_item.rider_assignment_id IS NOT NULL THEN
          UPDATE public.rider_assignments SET cash_settled = true WHERE id = v_item.rider_assignment_id;
        END IF;
      END IF;

      v_remaining := round(v_remaining - v_alloc, 2);
    END IF;
  END LOOP;

  RETURN v_stl;
END;
$$;

-- 6. Harden record_rider_delivery_atomic: support bank_transfer & card + auto-complete already-paid deliveries
CREATE OR REPLACE FUNCTION public.record_rider_delivery_atomic(
  p_order_id uuid,
  p_collected_method text DEFAULT 'none'::text,
  p_collected_amount numeric DEFAULT 0,
  p_tx_ref text DEFAULT NULL::text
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

  IF p_collected_method IN ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'card') AND v_amt > 0 THEN
    v_method := p_collected_method::public.payment_method;

    IF v_method = 'cash' THEN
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
          format('%s reported at door — admin must verify in merchant app', v_method)
        );
      END IF;
    END IF;
  ELSE
    IF v_assignment.id IS NOT NULL THEN
      UPDATE public.rider_assignments
      SET delivery_status = 'delivered',
          delivered_at = COALESCE(delivered_at, now()),
          cash_settled = CASE WHEN COALESCE(v_order.balance_due, 0) < 1 THEN true ELSE cash_settled END
      WHERE id = v_assignment.id;
    END IF;
  END IF;

  v_order := public.recalculate_order_totals(p_order_id);

  -- Auto-complete delivery if order is already paid in full
  IF COALESCE(v_order.balance_due, 0) < 1 AND v_order.status <> 'completed' THEN
    UPDATE public.orders
    SET status = 'completed',
        completed_at = COALESCE(completed_at, now())
    WHERE id = p_order_id
    RETURNING * INTO v_order;
  END IF;

  RETURN v_order;
END;
$$;
