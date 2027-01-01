-- =============================================================================
-- Bella Bite — Keep Order # and Invoice # Strictly Synced (1:1)
--   1. Create dedicated shift_number_seq so shifts stop bumping order_number_seq
--   2. Use settlement_number_seq for settlements so settlements stop bumping order_number_seq
--   3. In create_order_atomic, draw ONE sequence value for BOTH:
--        order_number   = 'DI-' | 'TA-' | 'DL-' || v_seq   (e.g. DI-1026)
--        invoice_number = 'INV-' || YYYY || '-' || v_seq   (e.g. INV-2027-1026)
-- =============================================================================

CREATE SEQUENCE IF NOT EXISTS public.shift_number_seq START WITH 1001;

-- Sync shift_number_seq and settlement_number_seq past existing rows
SELECT setval('public.invoice_number_seq', COALESCE((SELECT last_value FROM public.order_number_seq), 1025), true);

CREATE OR REPLACE FUNCTION public.open_shift_atomic(
  p_opening_cash numeric DEFAULT 0,
  p_notes text DEFAULT NULL::text
)
RETURNS public.staff_shifts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_existing public.staff_shifts;
  v_shift public.staff_shifts;
  v_num text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to open a shift';
  END IF;
  IF COALESCE(p_opening_cash, 0) < 0 THEN
    RAISE EXCEPTION 'Opening cash cannot be negative';
  END IF;

  SELECT * INTO v_existing FROM public.staff_shifts WHERE status = 'open' LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    RAISE EXCEPTION 'Shift % is already open. Close it before opening a new one.', v_existing.shift_number;
  END IF;

  v_num := 'SHF-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYMMDD') || '-' || nextval('public.shift_number_seq')::text;

  INSERT INTO public.staff_shifts (
    shift_number, opened_by, opening_cash, expected_cash, status, notes
  ) VALUES (
    v_num, v_actor, round(COALESCE(p_opening_cash, 0), 2), round(COALESCE(p_opening_cash, 0), 2),
    'open', NULLIF(trim(COALESCE(p_notes, '')), '')
  )
  RETURNING * INTO v_shift;

  RETURN v_shift;
END;
$$;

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

  v_stl_number := 'STL-' || nextval('public.settlement_number_seq')::text;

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

  RETURN jsonb_build_object(
    'settlement_id', v_settlement_id,
    'settlement_number', v_stl_number,
    'balance_due', v_order.balance_due,
    'status', v_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_order_type public.order_type,
  p_table_id uuid DEFAULT NULL::uuid,
  p_customer_name text DEFAULT NULL::text,
  p_customer_phone text DEFAULT NULL::text,
  p_delivery_address text DEFAULT NULL::text,
  p_delivery_instructions text DEFAULT NULL::text,
  p_special_instructions text DEFAULT NULL::text,
  p_discount_amount numeric DEFAULT 0,
  p_payment_method public.payment_method DEFAULT 'cash'::public.payment_method,
  p_tx_ref text DEFAULT NULL::text,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_client_order_id uuid DEFAULT NULL::uuid,
  p_confirmed_at timestamptz DEFAULT NULL::timestamptz,
  p_order_source text DEFAULT 'walk_in'::text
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
  v_seq bigint;
  v_prefix text;
  v_order_number text;
  v_invoice_number text;
  v_is_delivery_digital boolean;
  v_delivery_fee numeric(12,2);
  v_discount numeric(12,2);
  v_confirmed timestamptz := COALESCE(p_confirmed_at, now());
  v_source text := CASE WHEN p_order_source IN ('walk_in', 'phone', 'whatsapp', 'foodpanda') THEN p_order_source ELSE 'walk_in' END;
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
  v_shift_valid boolean := false;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'waiter') THEN
    RAISE EXCEPTION 'Not authorized to create orders';
  END IF;

  IF p_client_order_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.orders WHERE client_order_id = p_client_order_id;
    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.staff_shifts
    WHERE status = 'open'
       OR (
         p_client_order_id IS NOT NULL
         AND p_confirmed_at IS NOT NULL
         AND opened_at <= p_confirmed_at
         AND (closed_at IS NULL OR closed_at >= p_confirmed_at)
       )
  ) INTO v_shift_valid;

  IF NOT v_shift_valid THEN
    RAISE EXCEPTION 'No shift is open. Please open a shift before placing orders.';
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
  v_delivery_fee := CASE WHEN p_order_type = 'delivery' THEN COALESCE(v_settings.default_delivery_fee, 150) ELSE 0 END;
  v_discount := GREATEST(COALESCE(p_discount_amount, 0), 0);

  v_prefix := CASE
    WHEN p_order_type = 'dine_in' THEN 'DI-'
    WHEN p_order_type = 'takeaway' THEN 'TA-'
    ELSE 'DL-'
  END;

  -- Draw ONE shared sequence number so Order # and Invoice # are ALWAYS in sync
  v_seq := nextval('public.order_number_seq');
  v_order_number := v_prefix || v_seq::text;
  v_invoice_number := 'INV-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY') || '-' || v_seq::text;

  v_is_delivery_digital := p_order_type = 'delivery' AND p_payment_method IN ('easypaisa', 'jazzcash', 'bank_transfer');
  v_customer_label := COALESCE(NULLIF(trim(p_customer_name), ''), CASE WHEN p_order_type = 'dine_in' THEN 'Dine-in Guest' ELSE 'Walk-in' END);

  INSERT INTO public.orders (
    order_number, invoice_number, client_order_id, order_type, order_source, status, kitchen_status,
    delivery_status, payment_status, preferred_payment_method, table_id,
    customer_name, customer_phone, delivery_address, delivery_instructions,
    special_instructions, subtotal, discount_amount, tax_rate_percent, tax_amount,
    delivery_fee, total_amount, paid_amount, balance_due, confirmed_at, created_by
  ) VALUES (
    v_order_number, v_invoice_number, p_client_order_id, p_order_type, v_source, 'confirmed', 'new',
    CASE WHEN p_order_type = 'delivery' THEN 'awaiting_preparation'::public.delivery_status ELSE 'not_applicable'::public.delivery_status END,
    CASE WHEN v_is_delivery_digital THEN 'pending_verification'::public.payment_status ELSE 'unpaid'::public.payment_status END,
    p_payment_method,
    CASE WHEN p_order_type = 'dine_in' THEN p_table_id ELSE NULL END,
    v_customer_label,
    NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
    CASE WHEN p_order_type = 'delivery' THEN NULLIF(trim(COALESCE(p_delivery_address, '')), '') ELSE NULL END,
    CASE WHEN p_order_type = 'delivery' THEN NULLIF(trim(COALESCE(p_delivery_instructions, '')), '') ELSE NULL END,
    NULLIF(trim(COALESCE(p_special_instructions, '')), ''),
    0, v_discount, 0, 0, v_delivery_fee, 0, 0, 0, v_confirmed, v_actor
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

  v_order := public.recalculate_order_totals(v_order.id);
  IF v_order.discount_amount > v_order.subtotal THEN
    UPDATE public.orders SET discount_amount = v_order.subtotal WHERE id = v_order.id;
    v_order := public.recalculate_order_totals(v_order.id);
  END IF;

  IF p_order_type = 'dine_in' AND p_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables SET status = 'occupied' WHERE id = p_table_id;
  END IF;

  IF v_is_delivery_digital AND v_order.total_amount > 0 THEN
    INSERT INTO public.payments (
      order_id, payment_method, amount, transaction_reference, sender_phone,
      sender_account_name, status, received_by_staff_id, notes
    ) VALUES (
      v_order.id, p_payment_method, v_order.total_amount,
      NULLIF(trim(COALESCE(p_tx_ref, '')), ''),
      NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
      v_customer_label, 'pending_verification', v_actor,
      CASE WHEN NULLIF(trim(COALESCE(p_tx_ref, '')), '') IS NOT NULL
        THEN 'Delivery digital payment — awaiting rider confirmation & verification'
        ELSE 'Delivery digital payment — awaiting transaction reference & verification'
      END
    );
    v_order := public.recalculate_order_totals(v_order.id);
  END IF;

  INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
  VALUES (v_order.id, 'status', 'confirmed', format('Order created (%s · %s) and sent to kitchen', replace(p_order_type::text, '_', ' '), v_source), v_actor);

  RETURN v_order;
END;
$$;
