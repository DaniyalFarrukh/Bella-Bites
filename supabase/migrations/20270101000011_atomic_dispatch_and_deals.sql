-- ============================================================================
-- Atomic delivery dispatch & deal creation RPCs
-- 1. dispatch_order_atomic: updates order + rider_assignment + rider busy in 1 tx
-- 2. create_deal_atomic: inserts deals + deal_items atomically (no empty deals)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.dispatch_order_atomic(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_order public.orders;
  v_rider_id uuid;
  v_now timestamptz := now();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier', 'rider') THEN
    RAISE EXCEPTION 'Not authorized to dispatch delivery orders';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.order_type <> 'delivery' THEN
    RAISE EXCEPTION 'Only delivery orders can be dispatched';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot dispatch a cancelled order';
  END IF;
  IF v_order.kitchen_status <> 'ready' AND v_order.status <> 'ready' THEN
    RAISE EXCEPTION 'Cannot send rider yet — kitchen has not marked this order ready';
  END IF;
  IF v_order.rider_id IS NULL THEN
    RAISE EXCEPTION 'Assign a rider before dispatching this order';
  END IF;

  IF v_role = 'rider' THEN
    SELECT id INTO v_rider_id FROM public.riders WHERE profile_id = v_actor AND is_active = true LIMIT 1;
    IF v_rider_id IS NULL OR v_rider_id <> v_order.rider_id THEN
      RAISE EXCEPTION 'Riders can only dispatch orders assigned to themselves';
    END IF;
  END IF;

  UPDATE public.orders
  SET delivery_status = 'dispatched',
      dispatched_at = COALESCE(dispatched_at, v_now)
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  UPDATE public.rider_assignments
  SET status = 'dispatched',
      dispatched_at = COALESCE(dispatched_at, v_now)
  WHERE order_id = p_order_id
    AND is_current = true;

  UPDATE public.riders
  SET availability = 'busy'
  WHERE id = v_order.rider_id;

  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_deal_atomic(
  p_name text,
  p_description text DEFAULT NULL::text,
  p_deal_price numeric DEFAULT 0,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS public.deals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role public.staff_role;
  v_name text := trim(COALESCE(p_name, ''));
  v_price numeric(12,2) := round(COALESCE(p_deal_price, 0), 2);
  v_orig_total numeric(12,2) := 0;
  v_elem jsonb;
  v_mi public.menu_items;
  v_var public.menu_variants;
  v_qty integer;
  v_deal public.deals;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only admin can create deals';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Deal name is required';
  END IF;
  IF v_price < 0 THEN
    RAISE EXCEPTION 'Deal price cannot be negative';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one menu item to the deal';
  END IF;

  -- Compute original_price from current menu prices
  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := GREATEST(1, COALESCE((v_elem->>'quantity')::integer, 1));
    SELECT * INTO v_mi FROM public.menu_items WHERE id = (v_elem->>'menu_item_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected menu item not found';
    END IF;
    IF NULLIF(trim(COALESCE(v_elem->>'variant_id', '')), '') IS NOT NULL THEN
      SELECT * INTO v_var FROM public.menu_variants WHERE id = (v_elem->>'variant_id')::uuid;
      v_orig_total := v_orig_total + COALESCE(v_var.price, v_mi.base_price) * v_qty;
    ELSE
      v_orig_total := v_orig_total + v_mi.base_price * v_qty;
    END IF;
  END LOOP;

  INSERT INTO public.deals (name, description, deal_price, original_price, is_available, is_active)
  VALUES (v_name, NULLIF(trim(COALESCE(p_description, '')), ''), v_price, round(v_orig_total, 2), true, true)
  RETURNING * INTO v_deal;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO public.deal_items (deal_id, menu_item_id, variant_id, quantity)
    VALUES (
      v_deal.id,
      (v_elem->>'menu_item_id')::uuid,
      NULLIF(trim(COALESCE(v_elem->>'variant_id', '')), '')::uuid,
      GREATEST(1, COALESCE((v_elem->>'quantity')::integer, 1))
    );
  END LOOP;

  RETURN v_deal;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.dispatch_order_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_order_atomic(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.create_deal_atomic(text, text, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_deal_atomic(text, text, numeric, jsonb) TO authenticated;
