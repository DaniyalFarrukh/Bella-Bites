-- =============================================================================
-- Bella Bite — Audit Hardening Migration:
--   1. verify_payment_record & record_order_payment_atomic: auto-complete paid
--      orders when ready/delivered and mark rider cash settled on cash verify
--   2. change_order_payment_method_atomic: clear/replace stale pending_verification
--      payment rows when switching methods
--   3. close_shift_atomic: align total_sales with net verified received payments
--   4. create_order_atomic: allow syncing offline orders captured during a valid shift
--   5. create_and_receive_purchase_atomic: single atomic stock-receiving transaction
-- =============================================================================

-- 1A. Harden verify_payment_record (auto-complete ready/delivered paid orders)
CREATE OR REPLACE FUNCTION public.verify_payment_record(
  p_payment_id uuid,
  p_new_status public.payment_status,
  p_verification_notes text DEFAULT NULL::text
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

    IF v_verified_paid + v_payment.amount > v_order.total_amount + 0.99 THEN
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

  v_order := public.recalculate_order_totals(v_payment.order_id);

  IF p_new_status = 'verified' AND v_order.balance_due <= 0 THEN
    IF v_order.order_type = 'delivery' AND v_payment.payment_method = 'cash' THEN
      UPDATE public.rider_assignments
      SET cash_settled = true
      WHERE order_id = v_order.id AND is_current = true;
    END IF;

    IF (v_order.order_type = 'delivery' AND v_order.delivery_status = 'delivered')
       OR (v_order.order_type <> 'delivery' AND v_order.kitchen_status = 'ready') THEN
      UPDATE public.orders
      SET status = 'completed',
          completed_at = COALESCE(completed_at, now())
      WHERE id = v_order.id AND status <> 'completed';

      IF v_order.order_type = 'dine_in' AND v_order.table_id IS NOT NULL THEN
        UPDATE public.restaurant_tables
        SET status = 'cleaning'
        WHERE id = v_order.table_id AND status = 'occupied';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.order_status_history (order_id, field_changed, old_value, new_value, notes, changed_by)
  VALUES (v_payment.order_id, 'payment_status', v_prev_status::text, p_new_status::text, p_verification_notes, v_actor);

  RETURN v_payment;
END;
$$;

-- 1B. Harden record_order_payment_atomic (auto-complete ready/delivered paid orders)
CREATE OR REPLACE FUNCTION public.record_order_payment_atomic(
  p_order_id uuid,
  p_payment_method public.payment_method,
  p_amount numeric,
  p_tx_ref text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text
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
  v_payment public.payments;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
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
  IF p_amount > v_order.balance_due + 0.99 THEN
    RAISE EXCEPTION 'Payment amount % exceeds remaining balance %', p_amount, v_order.balance_due;
  END IF;

  -- Clear stale pending_verification rows on this order so no duplicates remain
  DELETE FROM public.payments
  WHERE order_id = p_order_id
    AND status = 'pending_verification';

  INSERT INTO public.payments (
    order_id, payment_method, amount, transaction_reference, status,
    received_by_staff_id, verified_by, verified_at, notes
  ) VALUES (
    p_order_id, p_payment_method, round(p_amount, 2),
    NULLIF(trim(COALESCE(p_tx_ref, '')), ''),
    'verified',
    v_actor,
    v_actor,
    now(),
    NULLIF(trim(COALESCE(p_notes, '')), '')
  )
  RETURNING * INTO v_payment;

  v_order := public.recalculate_order_totals(p_order_id);

  IF v_order.balance_due <= 0 THEN
    IF v_order.order_type = 'delivery' AND p_payment_method = 'cash' THEN
      UPDATE public.rider_assignments
      SET cash_settled = true
      WHERE order_id = v_order.id AND is_current = true;
    END IF;

    IF (v_order.order_type = 'delivery' AND v_order.delivery_status = 'delivered')
       OR (v_order.order_type <> 'delivery' AND v_order.kitchen_status = 'ready') THEN
      UPDATE public.orders
      SET status = 'completed',
          completed_at = COALESCE(completed_at, now())
      WHERE id = v_order.id AND status <> 'completed';

      IF v_order.order_type = 'dine_in' AND v_order.table_id IS NOT NULL THEN
        UPDATE public.restaurant_tables
        SET status = 'cleaning'
        WHERE id = v_order.table_id AND status = 'occupied';
      END IF;
    END IF;
  END IF;

  RETURN v_payment;
END;
$$;

-- 2. Harden change_order_payment_method_atomic (clear/replace stale pending_verification rows)
CREATE OR REPLACE FUNCTION public.change_order_payment_method_atomic(
  p_order_id uuid,
  p_payment_method public.payment_method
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
  v_settings public.restaurant_settings;
  v_new_tax_rate numeric(5,2);
  v_old_method public.payment_method;
  v_is_delivery_digital boolean;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'cashier') THEN
    RAISE EXCEPTION 'Only active admins and cashiers can change payment method';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot change payment method on a cancelled order';
  END IF;
  IF v_order.payment_status = 'verified' AND v_order.balance_due <= 0 THEN
    RAISE EXCEPTION 'Cannot change payment method after order is already paid in full';
  END IF;

  v_old_method := v_order.preferred_payment_method;
  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = 1;
  v_new_tax_rate := CASE
    WHEN p_payment_method = 'card' THEN 8
    ELSE COALESCE(v_settings.tax_rate_percent, 16)
  END;

  -- Remove any stale pending_verification rows tied to the old method/amount
  DELETE FROM public.payments
  WHERE order_id = p_order_id
    AND status = 'pending_verification';

  UPDATE public.orders
  SET preferred_payment_method = p_payment_method,
      tax_rate_percent = v_new_tax_rate
  WHERE id = p_order_id;

  v_order := public.recalculate_order_totals(p_order_id);

  v_is_delivery_digital :=
    v_order.order_type = 'delivery' AND
    p_payment_method IN ('easypaisa', 'jazzcash', 'bank_transfer');

  IF v_is_delivery_digital AND v_order.balance_due > 0 THEN
    INSERT INTO public.payments (
      order_id, payment_method, amount, sender_phone, sender_account_name,
      status, received_by_staff_id, notes
    ) VALUES (
      v_order.id, p_payment_method, v_order.balance_due,
      v_order.customer_phone, v_order.customer_name,
      'pending_verification', v_actor,
      format('Payment method switched to %s — awaiting delivery verification', p_payment_method::text)
    );
    v_order := public.recalculate_order_totals(p_order_id);
  END IF;

  INSERT INTO public.order_status_history (
    order_id, field_changed, old_value, new_value, notes, changed_by
  ) VALUES (
    p_order_id,
    'preferred_payment_method',
    COALESCE(v_old_method::text, ''),
    p_payment_method::text,
    format('Payment method changed from %s to %s (GST set to %s%%)', COALESCE(v_old_method::text, 'none'), p_payment_method::text, v_new_tax_rate),
    v_actor
  );

  RETURN v_order;
END;
$$;

-- 3. Align close_shift_atomic total_sales with net verified received payments
CREATE OR REPLACE FUNCTION public.close_shift_atomic(
  p_shift_id uuid,
  p_counted_cash numeric,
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
  v_shift public.staff_shifts;
  v_orders integer := 0;
  v_cash numeric(12,2) := 0;
  v_digital numeric(12,2) := 0;
  v_cash_refunds numeric(12,2) := 0;
  v_total_refunds numeric(12,2) := 0;
  v_net_sales numeric(12,2) := 0;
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

  SELECT COUNT(*)
  INTO v_orders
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

  SELECT
    COALESCE(SUM(CASE WHEN refund_method = 'cash' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(amount), 0)
  INTO v_cash_refunds, v_total_refunds
  FROM public.refunds
  WHERE processed_at >= v_shift.opened_at;

  v_net_sales := round(GREATEST(v_cash + v_digital - v_total_refunds, 0), 2);
  v_expected := round(v_shift.opening_cash + v_cash - v_cash_refunds, 2);

  UPDATE public.staff_shifts
  SET closed_by = v_actor,
      closed_at = now(),
      total_orders = v_orders,
      total_sales = v_net_sales,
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

-- 4. Allow syncing offline-queued orders that were created during an open shift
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
  v_prefix text;
  v_order_number text;
  v_invoice_number text;
  v_is_delivery_digital boolean;
  v_tax_rate numeric(5,2);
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

  -- Require an open shift now, OR for offline syncs allow if a shift was open at p_confirmed_at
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
  v_tax_rate := CASE
    WHEN p_payment_method = 'card' THEN 8
    ELSE COALESCE(v_settings.tax_rate_percent, 16)
  END;
  v_delivery_fee := CASE WHEN p_order_type = 'delivery' THEN COALESCE(v_settings.default_delivery_fee, 150) ELSE 0 END;
  v_discount := GREATEST(COALESCE(p_discount_amount, 0), 0);

  v_prefix := CASE
    WHEN p_order_type = 'dine_in' THEN 'DI-'
    WHEN p_order_type = 'takeaway' THEN 'TA-'
    ELSE 'DL-'
  END;
  v_order_number := v_prefix || nextval('public.order_number_seq')::text;
  v_invoice_number := public.generate_invoice_number();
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

-- 5. Single atomic stock-receiving RPC (eliminates orphaned draft purchases)
CREATE OR REPLACE FUNCTION public.create_and_receive_purchase_atomic(
  p_supplier_id uuid DEFAULT NULL::uuid,
  p_reference_no text DEFAULT NULL::text,
  p_purchase_date date DEFAULT CURRENT_DATE,
  p_notes text DEFAULT NULL::text,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_po_number text;
  v_purchase_id uuid;
  v_elem jsonb;
  v_ing_id uuid;
  v_qty numeric(14,4);
  v_cost numeric(14,4);
  v_unit text;
  v_total numeric(12,2) := 0;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active admins can receive stock';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item to receive';
  END IF;

  v_po_number := 'PO-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYMMDD') || '-' || nextval('public.purchase_number_seq')::text;

  INSERT INTO public.purchases (
    purchase_number, supplier_id, reference_no, status, purchase_date,
    total_amount, notes, created_by
  ) VALUES (
    v_po_number, p_supplier_id, NULLIF(trim(COALESCE(p_reference_no, '')), ''),
    'draft', COALESCE(p_purchase_date, CURRENT_DATE), 0,
    NULLIF(trim(COALESCE(p_notes, '')), ''), v_actor
  )
  RETURNING id INTO v_purchase_id;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_ing_id := (v_elem->>'ingredient_id')::uuid;
    v_qty := (v_elem->>'quantity')::numeric;
    v_cost := GREATEST(COALESCE((v_elem->>'unit_cost')::numeric, 0), 0);
    v_unit := COALESCE(NULLIF(trim(v_elem->>'unit_code'), ''), 'pcs');

    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Quantity must be greater than 0 for every item';
    END IF;

    INSERT INTO public.purchase_items (
      purchase_id, ingredient_id, ordered_quantity, received_quantity,
      unit_code, unit_cost, total_cost
    ) VALUES (
      v_purchase_id, v_ing_id, v_qty, 0, v_unit, v_cost, round(v_qty * v_cost, 2)
    );

    v_total := v_total + round(v_qty * v_cost, 2);
  END LOOP;

  UPDATE public.purchases SET total_amount = round(v_total, 2) WHERE id = v_purchase_id;

  v_result := public.receive_purchase(v_purchase_id, NULLIF(trim(COALESCE(p_notes, '')), ''));

  RETURN jsonb_build_object(
    'purchase_id', v_purchase_id,
    'purchase_number', v_po_number,
    'total_amount', round(v_total, 2),
    'receive_result', v_result
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_and_receive_purchase_atomic(uuid, text, date, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_and_receive_purchase_atomic(uuid, text, date, text, jsonb) TO authenticated;
