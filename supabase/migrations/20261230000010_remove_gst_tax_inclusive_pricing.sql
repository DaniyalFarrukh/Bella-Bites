-- =============================================================================
-- Bella Bite — Remove GST / Extra Tax (Tax-Inclusive Menu Pricing)
--   Menu prices already include all applicable taxes.
--   1. Set restaurant_settings.tax_rate_percent = 0
--   2. create_order_atomic: always set tax_rate_percent = 0 (all methods incl. Card)
--   3. change_order_payment_method_atomic: always set tax_rate_percent = 0
--   4. recalculate_order_totals: always set tax_amount = 0, tax_rate_percent = 0
-- =============================================================================

UPDATE public.restaurant_settings
SET tax_rate_percent = 0,
    tax_label = ''
WHERE id = 1;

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
  v_total numeric(12,2) := 0;
  v_verified_paid numeric(12,2) := 0;
  v_pending_paid numeric(12,2) := 0;
  v_refunded numeric(12,2) := 0;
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
  -- Tax-inclusive menu pricing: never add extra GST/tax on top of menu prices
  v_total := round(GREATEST(v_subtotal - v_order.discount_amount, 0) + v_order.delivery_fee, 0);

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
    v_balance := 0;
    v_payment_status := 'refunded';
  ELSE
    v_balance := round(GREATEST(v_total - v_verified_paid, 0), 2);
    IF v_verified_paid > 0 AND v_balance > 0 AND v_balance < 1 THEN
      v_balance := 0;
    END IF;

    IF v_total > 0 AND v_balance = 0 AND v_verified_paid > 0 THEN
      v_payment_status := 'verified';
    ELSIF v_verified_paid > 0 AND v_balance > 0 THEN
      v_payment_status := 'partially_paid';
    ELSIF v_pending_paid > 0 THEN
      v_payment_status := 'pending_verification';
    ELSE
      v_payment_status := 'unpaid';
    END IF;
  END IF;

  UPDATE public.orders
  SET subtotal = v_subtotal,
      tax_rate_percent = 0,
      tax_amount = 0,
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

  DELETE FROM public.payments
  WHERE order_id = p_order_id
    AND status = 'pending_verification';

  UPDATE public.orders
  SET preferred_payment_method = p_payment_method,
      tax_rate_percent = 0,
      tax_amount = 0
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
    format('Payment method changed from %s to %s', COALESCE(v_old_method::text, 'none'), p_payment_method::text),
    v_actor
  );

  RETURN v_order;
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
