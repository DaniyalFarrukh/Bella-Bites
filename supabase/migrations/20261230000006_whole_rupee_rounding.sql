-- =============================================================================
-- Bella Bite — Whole-Rupee PKR Rounding for Tax, Totals & Payment Settlement
--   Eliminates sub-rupee float dust (e.g. PKR 0.84 due after rider pays 3,106).
-- =============================================================================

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
  v_tax numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_verified_paid numeric(12,2) := 0;
  v_pending_paid numeric(12,2) := 0;
  v_refunded numeric(12,2) := 0;
  v_net_paid numeric(12,2) := 0;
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
  -- Round tax and final order total to nearest whole PKR (no paisa dust)
  v_tax := round(GREATEST(v_subtotal - v_order.discount_amount, 0) * (v_order.tax_rate_percent / 100.0), 0);
  v_total := round(GREATEST(v_subtotal - v_order.discount_amount, 0) + v_tax + v_order.delivery_fee, 0);

  SELECT COALESCE(SUM(amount), 0) INTO v_verified_paid
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'verified';

  SELECT COALESCE(SUM(amount), 0) INTO v_pending_paid
  FROM public.payments
  WHERE order_id = p_order_id AND status = 'pending_verification';

  SELECT COALESCE(SUM(amount), 0) INTO v_refunded
  FROM public.refunds
  WHERE order_id = p_order_id;

  v_net_paid := GREATEST(v_verified_paid - v_refunded, 0);
  v_balance := round(GREATEST(v_total - v_net_paid, 0), 2);

  -- Treat sub-rupee rounding dust (< PKR 1) as fully paid
  IF v_net_paid > 0 AND v_balance > 0 AND v_balance < 1 THEN
    v_balance := 0;
  END IF;

  IF v_refunded > 0 AND v_refunded >= v_verified_paid AND v_verified_paid > 0 THEN
    v_payment_status := 'refunded';
  ELSIF v_total > 0 AND v_balance = 0 AND v_net_paid > 0 THEN
    v_payment_status := 'verified';
  ELSIF v_net_paid > 0 AND v_balance > 0 THEN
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
      balance_due = v_balance,
      payment_status = v_payment_status
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;
