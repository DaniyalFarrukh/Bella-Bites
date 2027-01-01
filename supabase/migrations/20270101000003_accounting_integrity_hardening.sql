-- =============================================================================
-- Bella Bite — Accounting Integrity Hardening
--   Block cancel_order_atomic when an order has unrefunded verified payments
--   (paid_amount - refunded_amount >= 1). Staff must issue a refund first,
--   which automatically cancels/closes the order and keeps Dashboard, Shifts,
--   and Reports reconciled to the exact rupee.
-- =============================================================================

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
  v_unrefunded_paid numeric(12,2) := 0;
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

  v_unrefunded_paid := GREATEST(COALESCE(v_order.paid_amount, 0) - COALESCE(v_order.refunded_amount, 0), 0);
  IF v_unrefunded_paid >= 1 THEN
    RAISE EXCEPTION 'This order already has PKR % in verified payments. Issue a refund instead (a full refund automatically cancels the order).',
      round(v_unrefunded_paid, 0);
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
