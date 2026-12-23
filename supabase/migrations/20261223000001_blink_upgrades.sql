-- =============================================================================
-- Bella Bite — Migration 005: Blink-Style Operational Upgrades
--   1. Order Source tracking (walk_in, phone, whatsapp, foodpanda)
--   2. Kitchen Station routing (fast_food, chinese, drinks, desserts)
--   3. Deals & Combo Builder (deals, deal_items)
--   4. Shift Open/Close & Cash Drawer Z-Report (staff_shifts + atomic RPCs)
--   5. Bulk Stock Count atomic RPC (for fast 125-item opening stock entry)
-- =============================================================================

-- 1. Order source & kitchen station columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'walk_in';

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_order_source_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_source_check
  CHECK (order_source IN ('walk_in', 'phone', 'whatsapp', 'foodpanda'));

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS kitchen_station text NOT NULL DEFAULT 'fast_food';

ALTER TABLE public.menu_items
  DROP CONSTRAINT IF EXISTS menu_items_kitchen_station_check;

ALTER TABLE public.menu_items
  ADD CONSTRAINT menu_items_kitchen_station_check
  CHECK (kitchen_station IN ('fast_food', 'chinese', 'drinks', 'desserts'));

-- Auto-assign existing Chinese / Korean / Chow Mein / Rice / Soup / Gravy items to 'chinese' station
UPDATE public.menu_items mi
SET kitchen_station = 'chinese'
FROM public.menu_categories mc
WHERE mi.category_id = mc.id
  AND mc.slug IN ('chinese-starters', 'soups', 'gravies', 'korean-fries', 'chow-mein', 'rice');

UPDATE public.menu_items mi
SET kitchen_station = 'drinks'
FROM public.menu_categories mc
WHERE mi.category_id = mc.id AND mc.slug = 'drinks';

UPDATE public.menu_items mi
SET kitchen_station = 'desserts'
FROM public.menu_categories mc
WHERE mi.category_id = mc.id AND mc.slug = 'desserts';

CREATE INDEX IF NOT EXISTS idx_orders_source ON public.orders (order_source);

-- 2. Deals & Combo Builder
CREATE TABLE IF NOT EXISTS public.deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  deal_price numeric(12,2) NOT NULL CHECK (deal_price >= 0),
  original_price numeric(12,2) NOT NULL DEFAULT 0 CHECK (original_price >= 0),
  image_url text,
  is_available boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.deal_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  variant_id uuid REFERENCES public.menu_variants(id) ON DELETE SET NULL,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deal_items_deal_id ON public.deal_items (deal_id);

ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deals readable by active staff" ON public.deals;
CREATE POLICY "Deals readable by active staff"
  ON public.deals FOR SELECT
  TO authenticated
  USING (public.is_staff());

DROP POLICY IF EXISTS "Deals manageable by admin and manager" ON public.deals;
CREATE POLICY "Deals manageable by admin and manager"
  ON public.deals FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

DROP POLICY IF EXISTS "Deal items readable by active staff" ON public.deal_items;
CREATE POLICY "Deal items readable by active staff"
  ON public.deal_items FOR SELECT
  TO authenticated
  USING (public.is_staff());

DROP POLICY IF EXISTS "Deal items manageable by admin and manager" ON public.deal_items;
CREATE POLICY "Deal items manageable by admin and manager"
  ON public.deal_items FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

DROP TRIGGER IF EXISTS trg_deals_updated_at ON public.deals;
CREATE TRIGGER trg_deals_updated_at
  BEFORE UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Staff Shifts & Cash Drawer Z-Report
CREATE TABLE IF NOT EXISTS public.staff_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_number text NOT NULL UNIQUE,
  opened_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  closed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  opening_cash numeric(12,2) NOT NULL DEFAULT 0 CHECK (opening_cash >= 0),
  expected_cash numeric(12,2) NOT NULL DEFAULT 0,
  counted_cash numeric(12,2),
  cash_difference numeric(12,2),
  total_orders integer NOT NULL DEFAULT 0,
  total_sales numeric(12,2) NOT NULL DEFAULT 0,
  verified_cash_sales numeric(12,2) NOT NULL DEFAULT 0,
  verified_digital_sales numeric(12,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_shifts_status_opened
  ON public.staff_shifts (status, opened_at DESC);

ALTER TABLE public.staff_shifts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Shifts readable by admin manager cashier" ON public.staff_shifts;
CREATE POLICY "Shifts readable by admin manager cashier"
  ON public.staff_shifts FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier'));

DROP POLICY IF EXISTS "Shifts manageable by admin and manager" ON public.staff_shifts;
CREATE POLICY "Shifts manageable by admin and manager"
  ON public.staff_shifts FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

DROP TRIGGER IF EXISTS trg_staff_shifts_updated_at ON public.staff_shifts;
CREATE TRIGGER trg_staff_shifts_updated_at
  BEFORE UPDATE ON public.staff_shifts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Atomic Shift Open RPC
CREATE OR REPLACE FUNCTION public.open_shift_atomic(
  p_opening_cash numeric DEFAULT 0,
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

  v_num := 'SHF-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYMMDD') || '-' || nextval('public.order_number_seq')::text;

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

-- 5. Atomic Shift Close (Z-Report) RPC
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
  v_digital numeric(12,2) := 0;
  v_expected numeric(12,2) := 0;
  v_counted numeric(12,2) := round(GREATEST(COALESCE(p_counted_cash, 0), 0), 2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  v_role := public.get_my_role();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'Not authorized to close a shift';
  END IF;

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

  v_expected := round(v_shift.opening_cash + v_cash, 2);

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

-- 6. Atomic Bulk Opening Stock / Physical Count RPC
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

  v_count_number := 'CNT-' || to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYMMDD') || '-' || nextval('public.order_number_seq')::text;

  INSERT INTO public.stock_counts (count_number, status, notes, counted_by, approved_by, approved_at)
  VALUES (v_count_number, 'approved', COALESCE(NULLIF(trim(p_notes), ''), 'Bulk physical stock count'), v_actor, v_actor, now())
  RETURNING id INTO v_count_id;

  FOR v_elem IN
    SELECT value FROM jsonb_array_elements(p_entries)
    ORDER BY (value->>'ingredient_id')::uuid
  LOOP
    v_ing_id := (v_elem->>'ingredient_id')::uuid;
    v_phys := GREATEST(COALESCE((v_elem->>'physical_quantity')::numeric, 0), 0);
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

-- 7. Privileges & Realtime
REVOKE EXECUTE ON FUNCTION public.open_shift_atomic(numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_shift_atomic(numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.close_shift_atomic(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_shift_atomic(uuid, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.bulk_stock_count_atomic(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_stock_count_atomic(jsonb, text) TO authenticated;

DO $$
DECLARE tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY['deals', 'staff_shifts'] LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END;
    END LOOP;
  END IF;
END $$;
