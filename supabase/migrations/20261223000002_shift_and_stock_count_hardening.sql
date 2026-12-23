-- =============================================================================
-- Bella Bite — Migration 006: Shift & Bulk Stock Count Hardening
--   1. Enforce at most ONE open shift at the database level (partial unique index)
--   2. close_shift_atomic: reject negative counted cash & subtract cash refunds
--   3. bulk_stock_count_atomic: reject duplicate ingredient_ids and missing/null
--      or negative physical_quantity values
-- =============================================================================

-- 1. Guarantee only one open shift can exist even under concurrent requests
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_shifts_single_open
  ON public.staff_shifts (status)
  WHERE status = 'open';

-- 2. Harden close_shift_atomic
CREATE OR REPLACE FUNCTION public.close_shift_atomic(
  p_shift_id uuid,
  p_counted_cash numeric,
  p_notes text DEFAULT NULL
)
RETURNS public.staff_shifts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_shift public.staff_shifts;
  v_orders integer := 0;
  v_sales numeric(12,2) := 0;
  v_cash numeric(12,2) := 0;
  v_cash_refunds numeric(12,2) := 0;
  v_digital numeric(12,2) := 0;
  v_expected numeric(12,2) := 0;
  v_counted numeric(12,2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to close a shift';
  END IF;
  IF p_counted_cash IS NULL OR p_counted_cash < 0 THEN
    RAISE EXCEPTION 'Counted cash must be zero or greater';
  END IF;

  v_counted := round(p_counted_cash, 2);

  SELECT * INTO v_shift FROM public.staff_shifts WHERE id = p_shift_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift not found';
  END IF;
  IF v_shift.status = 'closed' THEN
    RAISE EXCEPTION 'Shift is already closed';
  END IF;

  SELECT COUNT(*), COALESCE(SUM(total_amount), 0)
  INTO v_orders, v_sales
  FROM public.orders
  WHERE created_at >= v_shift.opened_at
    AND status <> 'cancelled';

  SELECT
    COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN payment_method <> 'cash' THEN amount ELSE 0 END), 0)
  INTO v_cash, v_digital
  FROM public.payments
  WHERE status = 'verified'
    AND verified_at >= v_shift.opened_at;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_cash_refunds
  FROM public.refunds
  WHERE refund_method = 'cash'
    AND processed_at >= v_shift.opened_at;

  v_expected := round(v_shift.opening_cash + v_cash - v_cash_refunds, 2);

  UPDATE public.staff_shifts
  SET closed_by = v_actor,
      closed_at = now(),
      total_orders = v_orders,
      total_sales = round(v_sales, 2),
      verified_cash_sales = round(v_cash, 2),
      verified_digital_sales = round(v_digital, 2),
      expected_cash = v_expected,
      counted_cash = v_counted,
      cash_difference = round(v_counted - v_expected, 2),
      status = 'closed',
      notes = CASE
        WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL
        THEN COALESCE(NULLIF(notes, '') || ' | ', '') || trim(p_notes)
        ELSE notes
      END
  WHERE id = p_shift_id
  RETURNING * INTO v_shift;

  RETURN v_shift;
END;
$$;

-- 3. Harden bulk_stock_count_atomic
CREATE OR REPLACE FUNCTION public.bulk_stock_count_atomic(
  p_entries jsonb,
  p_notes text DEFAULT 'Bulk physical stock count'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_count_number text;
  v_count_id uuid;
  v_elem jsonb;
  v_ing_id uuid;
  v_phys numeric(14,4);
  v_reason text;
  v_ing record;
  v_diff numeric(14,4);
  v_adjusted integer := 0;
  v_dup_count integer := 0;
  v_invalid_count integer := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active managers and admins can apply stock counts';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) = 0 THEN
    RAISE EXCEPTION 'No stock entries provided';
  END IF;

  -- Reject missing, null, non-numeric, or negative physical_quantity values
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

  -- Reject duplicate ingredient_id entries in the same batch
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

  v_count_number := 'CNT-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYMMDD') || '-' || nextval('public.order_number_seq')::text;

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
      stock_count_id, ingredient_id, system_quantity, physical_quantity, discrepancy, reason
    ) VALUES (
      v_count_id, v_ing.id, v_ing.current_quantity, v_phys, v_diff, v_reason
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

-- Re-affirm least-privilege grants
REVOKE EXECUTE ON FUNCTION public.close_shift_atomic(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_shift_atomic(uuid, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.bulk_stock_count_atomic(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_stock_count_atomic(jsonb, text) TO authenticated;
