-- =============================================================================
-- Bella Bite — Taking a payment verifies it immediately (no duplicate pending queue)
--   When an active admin/cashier takes payment via Take payment (Cash, Card,
--   EasyPaisa, JazzCash, or Bank transfer), it marks the payment verified right
--   away, prevents overpayment, and clears any stale pending rows on that order.
-- =============================================================================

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
  IF p_amount > v_order.balance_due + 0.01 THEN
    RAISE EXCEPTION 'Payment amount % exceeds remaining balance %', p_amount, v_order.balance_due;
  END IF;

  -- Clear any stale pending_verification rows on this order so no duplicates remain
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

  PERFORM public.recalculate_order_totals(p_order_id);

  RETURN v_payment;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_order_payment_atomic(uuid, public.payment_method, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_order_payment_atomic(uuid, public.payment_method, numeric, text, text) TO authenticated;
