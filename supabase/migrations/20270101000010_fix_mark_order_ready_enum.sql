-- Fix invalid enum literal 'pending' in mark_order_ready_atomic
-- order_status enum values: draft, confirmed, preparing, ready, completed, cancelled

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
      status = CASE WHEN status IN ('draft', 'confirmed', 'preparing') THEN 'ready' ELSE status END,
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

REVOKE EXECUTE ON FUNCTION public.mark_order_ready_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_ready_atomic(uuid) TO authenticated;
