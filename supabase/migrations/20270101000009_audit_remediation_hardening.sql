-- ============================================================================
-- 2027-01-01 Audit Remediation & Hardening
-- 1. Fresh-install schema parity: 'card' payment_method enum + ingredients.image_url
-- 2. Sync settlement_number_seq & add stock_count_number_seq (prevent STL-101 collision)
-- 3. Fix collect_rider_cash_atomic split-installment double-counting of expected_cash
-- 4. Fix bulk_stock_count_atomic (use unit_code, let DB generate variance_quantity)
-- 5. Add atomic mark_order_ready_atomic RPC for kitchen readiness
-- ============================================================================

-- 1. Fresh-install parity with live schema
ALTER TYPE public.payment_method ADD VALUE IF NOT EXISTS 'card';
ALTER TABLE public.ingredients ADD COLUMN IF NOT EXISTS image_url TEXT;

-- 2. Sequence synchronization
CREATE SEQUENCE IF NOT EXISTS public.stock_count_number_seq START WITH 1 INCREMENT BY 1;

DO $$
DECLARE
  v_max_stl bigint;
  v_max_shf bigint;
BEGIN
  SELECT COALESCE(MAX((regexp_match(settlement_number, '(\d+)$'))[1]::bigint), 0)
  INTO v_max_stl
  FROM public.rider_settlements;

  IF v_max_stl > 0 THEN
    PERFORM setval('public.settlement_number_seq', GREATEST(v_max_stl, 1), true);
  END IF;

  SELECT COALESCE(MAX((regexp_match(shift_number, '(\d+)$'))[1]::bigint), 0)
  INTO v_max_shf
  FROM public.staff_shifts;

  IF v_max_shf > 0 THEN
    PERFORM setval('public.shift_number_seq', GREATEST(v_max_shf, 1), true);
  END IF;
END $$;

-- 3. Fix collect_rider_cash_atomic so split installments accumulate against ONE expected liability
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
  v_amt numeric(12,2);
  v_pending_cash_id uuid;
  v_expected numeric(12,2);
  v_status text;
  v_stl_number text;
  v_settlement_id uuid;
  v_existing_item_id uuid;
  v_existing_stl public.rider_settlements;
  v_new_received numeric(12,2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Only admin or cashier can collect rider cash';
  END IF;

  v_amt := round(COALESCE(p_received_amount, 0), 2);
  IF v_amt <= 0 THEN
    RAISE EXCEPTION 'Collected cash amount must be greater than zero';
  END IF;

  SELECT * INTO v_assignment
  FROM public.rider_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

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

  -- Check if a settlement already exists for this delivery assignment (split installment)
  SELECT rsi.settlement_id, rsi.id
  INTO v_settlement_id, v_existing_item_id
  FROM public.rider_settlement_items rsi
  WHERE rsi.rider_assignment_id = v_assignment.id
  ORDER BY rsi.created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF v_settlement_id IS NOT NULL THEN
    SELECT * INTO v_existing_stl
    FROM public.rider_settlements
    WHERE id = v_settlement_id
    FOR UPDATE;

    v_new_received := round(COALESCE(v_existing_stl.received_cash, 0) + v_amt, 2);
    IF v_new_received <> v_existing_stl.expected_cash THEN
      v_status := 'discrepancy';
    ELSE
      v_status := 'settled';
    END IF;

    UPDATE public.rider_settlements
    SET received_cash = v_new_received,
        status = v_status,
        settled_by = v_actor,
        notes = CASE
          WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL THEN
            COALESCE(v_existing_stl.notes, '') || ' | +' || v_amt::text || ' — ' || trim(p_notes)
          ELSE
            COALESCE(v_existing_stl.notes, '') || ' | +' || v_amt::text
        END
    WHERE id = v_settlement_id;

    UPDATE public.rider_settlement_items
    SET received_cash = round(COALESCE(received_cash, 0) + v_amt, 2)
    WHERE id = v_existing_item_id;

    v_stl_number := v_existing_stl.settlement_number;
  ELSE
    IF v_amt <> v_expected THEN
      v_status := 'discrepancy';
    ELSE
      v_status := 'settled';
    END IF;

    v_stl_number := 'STL-' || nextval('public.settlement_number_seq')::text;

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
  END IF;

  RETURN jsonb_build_object(
    'settlement_id', v_settlement_id,
    'settlement_number', v_stl_number,
    'balance_due', v_order.balance_due,
    'status', v_status
  );
END;
$$;

-- 4. Fix bulk_stock_count_atomic: insert unit_code and let DB compute generated variance_quantity
CREATE OR REPLACE FUNCTION public.bulk_stock_count_atomic(
  p_entries jsonb,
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
  v_count_id uuid;
  v_count_number text;
  v_elem jsonb;
  v_ing_id uuid;
  v_phys numeric(14,4);
  v_reason text;
  v_ing public.ingredients;
  v_diff numeric(14,4);
  v_adjusted integer := 0;
  v_invalid_count integer;
  v_dup_count integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only admin can submit physical stock counts';
  END IF;

  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) = 0 THEN
    RAISE EXCEPTION 'At least one stock count entry is required';
  END IF;

  SELECT COUNT(*) INTO v_invalid_count
  FROM jsonb_array_elements(p_entries) AS e(value)
  WHERE NOT (e.value ? 'ingredient_id')
     OR NULLIF(trim(COALESCE(e.value->>'ingredient_id', '')), '') IS NULL
     OR NOT (e.value ? 'physical_quantity')
     OR jsonb_typeof(e.value->'physical_quantity') NOT IN ('number', 'string')
     OR NULLIF(trim(COALESCE(e.value->>'physical_quantity', '')), '') IS NULL
     OR (e.value->>'physical_quantity')::numeric < 0;

  IF v_invalid_count > 0 THEN
    RAISE EXCEPTION 'All stock count entries must include an ingredient_id and a non-negative physical_quantity';
  END IF;

  SELECT COUNT(*) INTO v_dup_count
  FROM (
    SELECT (e.value->>'ingredient_id')::uuid AS ing_id
    FROM jsonb_array_elements(p_entries) AS e(value)
    GROUP BY (e.value->>'ingredient_id')::uuid
    HAVING COUNT(*) > 1
  ) dups;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'Duplicate ingredients detected in stock count batch';
  END IF;

  v_count_number := 'CNT-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYMMDD') || '-' || nextval('public.stock_count_number_seq')::text;

  INSERT INTO public.stock_counts (count_number, status, notes, counted_by, approved_by, approved_at)
  VALUES (v_count_number, 'approved', COALESCE(NULLIF(trim(p_notes), ''), 'Bulk physical stock count'), v_actor, v_actor, now())
  RETURNING id INTO v_count_id;

  FOR v_elem IN
    SELECT value FROM jsonb_array_elements(p_entries)
    ORDER BY (value->>'ingredient_id')::uuid
  LOOP
    v_ing_id := (v_elem->>'ingredient_id')::uuid;
    v_phys := (v_elem->>'physical_quantity')::numeric;
    v_reason := COALESCE(NULLIF(trim(COALESCE(v_elem->>'reason', '')), ''), COALESCE(NULLIF(trim(p_notes), ''), 'Bulk stock count'));

    SELECT * INTO v_ing FROM public.ingredients WHERE id = v_ing_id FOR UPDATE;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_diff := v_phys - v_ing.current_quantity;
    IF v_diff = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.stock_count_items (
      stock_count_id, ingredient_id, unit_code, system_quantity, physical_quantity, reason
    ) VALUES (
      v_count_id, v_ing.id, v_ing.base_unit_code, v_ing.current_quantity, v_phys, v_reason
    );

    UPDATE public.ingredients
    SET current_quantity = v_phys
    WHERE id = v_ing.id;

    INSERT INTO public.stock_movements (
      ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
      unit_code, unit_cost, total_cost, reference_type, reference_id, reason, performed_by
    ) VALUES (
      v_ing.id, 'stock_count', v_ing.current_quantity, v_diff, v_phys,
      v_ing.base_unit_code, v_ing.cost_per_base_unit, round(abs(v_diff) * v_ing.cost_per_base_unit, 2),
      'stock_count', v_count_id,
      format('Bulk count (%s): %s', v_count_number, v_reason),
      v_actor
    );

    v_adjusted := v_adjusted + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'stock_count_id', v_count_id,
    'count_number', v_count_number,
    'adjustments_created', v_adjusted
  );
END;
$$;

-- 5. Atomic kitchen readiness transition (prevents split header/line state)
CREATE OR REPLACE FUNCTION public.mark_order_ready_atomic(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_now timestamptz := now();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'kitchen', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to mark orders ready';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot mark a cancelled order ready';
  END IF;

  UPDATE public.order_items
  SET kitchen_status = 'ready',
      ready_at = COALESCE(ready_at, v_now)
  WHERE order_id = p_order_id
    AND kitchen_status IN ('pending', 'new', 'preparing');

  UPDATE public.orders
  SET kitchen_status = 'ready',
      status = CASE WHEN status IN ('pending', 'confirmed', 'preparing') THEN 'ready' ELSE status END,
      ready_at = COALESCE(ready_at, v_now),
      delivery_status = CASE
        WHEN order_type = 'delivery' AND delivery_status = 'awaiting_preparation' THEN 'ready_for_dispatch'
        ELSE delivery_status
      END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.collect_rider_cash_atomic(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.collect_rider_cash_atomic(uuid, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.bulk_stock_count_atomic(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_stock_count_atomic(jsonb, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.mark_order_ready_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_ready_atomic(uuid) TO authenticated;
