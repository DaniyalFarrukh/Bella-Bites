-- =============================================================================
-- Bella Bite — Refund Balance & Order Lifecycle Fix
--   1. recalculate_order_totals: Refunding money gives it back to the customer;
--      it MUST NOT make balance_due jump back up into "Money to collect".
--      balance_due = GREATEST(total_amount - verified_paid, 0), and 0 when fully refunded.
--   2. record_refund_atomic: On a full refund of an open/active order, mark the
--      order cancelled (and kitchen_status = 'cancelled'), clear its dine-in table
--      or pending delivery assignment, and never double-deduct stock.
--   3. Repair existing refunded order TA-1005 so balance_due = 0 and status = cancelled.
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

  -- A refund returns already-collected money to the customer.
  -- It must NOT recreate an unpaid balance due ("Money to collect").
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

CREATE OR REPLACE FUNCTION public.record_refund_atomic(
  p_order_id uuid,
  p_amount numeric,
  p_method public.payment_method DEFAULT 'cash'::public.payment_method,
  p_reason text DEFAULT NULL::text
)
RETURNS public.refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_refundable numeric(12,2);
  v_refund public.refunds;
  v_had_kitchen_prep boolean := false;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only active managers and admins can issue refunds';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Refund amount must be greater than 0';
  END IF;
  IF COALESCE(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'A reason is required for refunds';
  END IF;

  PERFORM set_config('app.bypass_order_guard', 'on', true);

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  v_refundable := GREATEST(v_order.paid_amount - v_order.refunded_amount, 0);
  IF p_amount > v_refundable + 0.01 THEN
    RAISE EXCEPTION 'Refund amount % exceeds refundable verified amount %', p_amount, v_refundable;
  END IF;

  INSERT INTO public.refunds (order_id, amount, refund_method, reason, processed_by)
  VALUES (p_order_id, round(p_amount, 2), p_method, trim(p_reason), v_actor)
  RETURNING * INTO v_refund;

  v_order := public.recalculate_order_totals(p_order_id);

  -- On full refund of an open order, close/cancel it so it leaves Kitchen,
  -- Late Orders, and Active Orders immediately (without re-collecting cash).
  IF v_order.payment_status = 'refunded' AND v_order.status NOT IN ('cancelled', 'completed') THEN
    v_had_kitchen_prep := v_order.kitchen_status IN ('preparing', 'ready');

    UPDATE public.orders
    SET status = 'cancelled',
        kitchen_status = 'cancelled',
        delivery_status = CASE
          WHEN order_type = 'delivery' AND delivery_status <> 'delivered' THEN 'cancelled'::public.delivery_status
          ELSE delivery_status
        END,
        cancelled_at = COALESCE(cancelled_at, now()),
        cancellation_reason = 'Refunded: ' || trim(p_reason)
    WHERE id = p_order_id;

    UPDATE public.order_items
    SET kitchen_status = 'cancelled'
    WHERE order_id = p_order_id AND kitchen_status <> 'cancelled';

    IF v_order.order_type = 'dine_in' AND v_order.table_id IS NOT NULL THEN
      UPDATE public.restaurant_tables
      SET status = CASE WHEN v_had_kitchen_prep THEN 'cleaning'::public.table_status ELSE 'available'::public.table_status END
      WHERE id = v_order.table_id AND status = 'occupied';
    END IF;

    IF v_order.order_type = 'delivery' AND v_order.delivery_status <> 'delivered' THEN
      UPDATE public.rider_assignments
      SET is_current = false
      WHERE order_id = p_order_id AND is_current = true;
    END IF;
  END IF;

  INSERT INTO public.order_status_history (order_id, field_changed, new_value, notes, changed_by)
  VALUES (p_order_id, 'refund', round(p_amount, 2)::text, trim(p_reason), v_actor);

  RETURN v_refund;
END;
$$;

-- Repair existing fully refunded orders (e.g. TA-1005)
DO $$
DECLARE
  r record;
BEGIN
  PERFORM set_config('app.bypass_order_guard', 'on', true);

  FOR r IN
    SELECT id, order_type, table_id, kitchen_status, delivery_status, status
    FROM public.orders
    WHERE refunded_amount > 0
      AND refunded_amount >= paid_amount
      AND paid_amount > 0
  LOOP
    PERFORM public.recalculate_order_totals(r.id);

    IF r.status NOT IN ('cancelled', 'completed') THEN
      UPDATE public.orders
      SET status = 'cancelled',
          kitchen_status = 'cancelled',
          delivery_status = CASE
            WHEN r.order_type = 'delivery' AND r.delivery_status <> 'delivered' THEN 'cancelled'::public.delivery_status
            ELSE r.delivery_status
          END,
          cancelled_at = COALESCE(cancelled_at, now()),
          cancellation_reason = COALESCE(cancellation_reason, 'Refunded')
      WHERE id = r.id;

      UPDATE public.order_items
      SET kitchen_status = 'cancelled'
      WHERE order_id = r.id AND kitchen_status <> 'cancelled';

      IF r.order_type = 'dine_in' AND r.table_id IS NOT NULL THEN
        UPDATE public.restaurant_tables
        SET status = CASE WHEN r.kitchen_status IN ('preparing', 'ready') THEN 'cleaning'::public.table_status ELSE 'available'::public.table_status END
        WHERE id = r.table_id AND status = 'occupied';
      END IF;
    END IF;
  END LOOP;
END;
$$;
