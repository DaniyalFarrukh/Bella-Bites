-- =============================================================================
-- Bella Bite — Atomic Payment Method Switch with Automatic GST Recalculation
--   Card -> 8% GST, Cash / EasyPaisa / JazzCash / Bank -> settings rate (16%)
-- =============================================================================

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

  UPDATE public.orders
  SET preferred_payment_method = p_payment_method,
      tax_rate_percent = v_new_tax_rate
  WHERE id = p_order_id;

  v_order := public.recalculate_order_totals(p_order_id);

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

REVOKE EXECUTE ON FUNCTION public.change_order_payment_method_atomic(uuid, public.payment_method) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_order_payment_method_atomic(uuid, public.payment_method) TO authenticated;
