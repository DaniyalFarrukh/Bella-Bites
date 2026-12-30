-- =============================================================================
-- Bella Bite — Fix collect_rider_cash_atomic column names on rider_settlement_items
--   Table columns are: expected_cash, reported_cash, received_cash
--   (not collected_cash, settled_cash)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.collect_rider_cash_atomic(
  p_assignment_id uuid,
  p_received_amount numeric,
  p_notes text DEFAULT NULL::text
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
  IF v_amt <> v_expected THEN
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
    settlement_id, order_id, rider_assignment_id, expected_cash, reported_cash, received_cash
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
