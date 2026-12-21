-- =============================================================================
-- Bella Bites Restaurant Inventory & Order Management System
-- Migration 003: Row Level Security (RLS), Role Helpers & Storage Policies
-- =============================================================================

-- Safe internal role lookup helper (reads public.profiles, never user_metadata)
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS public.staff_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role FROM public.profiles WHERE id = (SELECT auth.uid()) AND is_active = true;
$$;

REVOKE EXECUTE ON FUNCTION public.get_my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated;

-- Helper predicates
CREATE OR REPLACE FUNCTION public.is_admin_or_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(public.get_my_role() IN ('admin', 'manager'), false);
$$;

REVOKE EXECUTE ON FUNCTION public.is_admin_or_manager() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_or_manager() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.get_my_role() IS NOT NULL;
$$;

REVOKE EXECUTE ON FUNCTION public.is_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated;

-- -----------------------------------------------------------------------------
-- ENABLE RLS ON EVERY TABLE IN PUBLIC
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- EXPLICIT GRANTS (authenticated only; revoke anon access on business tables)
-- -----------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- -----------------------------------------------------------------------------
-- PROFILES & STAFF ROLES
-- -----------------------------------------------------------------------------
CREATE POLICY "Staff roles readable by authenticated staff"
  ON public.staff_roles FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Profiles readable by active staff"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Users can update own profile name and phone"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = id)
  WITH CHECK (
    (SELECT auth.uid()) = id
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  );

CREATE POLICY "Admin can manage all profiles"
  ON public.profiles FOR ALL
  TO authenticated
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

-- -----------------------------------------------------------------------------
-- SETTINGS & AUDIT LOGS
-- -----------------------------------------------------------------------------
CREATE POLICY "Settings readable by staff"
  ON public.restaurant_settings FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Settings updatable by admin"
  ON public.restaurant_settings FOR UPDATE
  TO authenticated
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "Audit logs readable by admin and manager"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (public.is_admin_or_manager());

CREATE POLICY "Audit logs insertable by staff"
  ON public.audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (public.is_staff() AND (actor_id = (SELECT auth.uid()) OR actor_id IS NULL));

-- -----------------------------------------------------------------------------
-- REFERENCE & CATALOG TABLES (Readable by staff; writable by admin/manager)
-- -----------------------------------------------------------------------------
CREATE POLICY "Measurement units readable by staff"
  ON public.measurement_units FOR SELECT
  TO authenticated
  USING (public.is_staff());

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'menu_categories',
      'menu_items',
      'menu_variants',
      'addons',
      'menu_item_addons',
      'recipes',
      'recipe_ingredients',
      'addon_ingredients',
      'suppliers'
    ])
  LOOP
    EXECUTE format(
      'CREATE POLICY "%s_select_staff" ON public.%I FOR SELECT TO authenticated USING (public.is_staff());',
      tbl, tbl
    );
    EXECUTE format(
      'CREATE POLICY "%s_manage_mgr" ON public.%I FOR ALL TO authenticated USING (public.is_admin_or_manager()) WITH CHECK (public.is_admin_or_manager());',
      tbl, tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- CUSTOMERS, TABLES & RESERVATIONS
-- -----------------------------------------------------------------------------
CREATE POLICY "Customers readable by staff"
  ON public.customers FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Customers writable by front-of-house staff"
  ON public.customers FOR ALL
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

CREATE POLICY "Tables readable by staff"
  ON public.restaurant_tables FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Tables updatable by FOH and managers"
  ON public.restaurant_tables FOR UPDATE
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

CREATE POLICY "Tables insert/delete by admin and manager"
  ON public.restaurant_tables FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Reservations readable by staff"
  ON public.reservations FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Reservations writable by FOH and managers"
  ON public.reservations FOR ALL
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

-- -----------------------------------------------------------------------------
-- ORDERS & KITCHEN
-- -----------------------------------------------------------------------------
CREATE POLICY "Orders readable by staff (riders see assigned)"
  ON public.orders FOR SELECT
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen')
    OR (
      public.get_my_role() = 'rider'
      AND rider_id IN (SELECT id FROM public.riders WHERE profile_id = (SELECT auth.uid()))
    )
  );

CREATE POLICY "Orders insertable by FOH and managers"
  ON public.orders FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

CREATE POLICY "Orders updatable by authorized staff"
  ON public.orders FOR UPDATE
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen')
    OR (
      public.get_my_role() = 'rider'
      AND rider_id IN (SELECT id FROM public.riders WHERE profile_id = (SELECT auth.uid()))
    )
  )
  WITH CHECK (public.is_staff());

CREATE POLICY "Order items readable by staff"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Order items writable by staff"
  ON public.order_items FOR ALL
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'kitchen'));

CREATE POLICY "Order item addons readable by staff"
  ON public.order_item_addons FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Order item addons writable by FOH and managers"
  ON public.order_item_addons FOR ALL
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter'));

CREATE POLICY "Order status history readable by staff"
  ON public.order_status_history FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Order status history insertable by staff"
  ON public.order_status_history FOR INSERT
  TO authenticated
  WITH CHECK (public.is_staff());

CREATE POLICY "Kitchen prep events readable by staff"
  ON public.kitchen_preparation_events FOR SELECT
  TO authenticated
  USING (public.is_staff());

-- -----------------------------------------------------------------------------
-- INVENTORY, PURCHASES, COUNTS & WASTAGE
-- -----------------------------------------------------------------------------
CREATE POLICY "Ingredients readable by staff"
  ON public.ingredients FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Ingredients writable by admin and manager"
  ON public.ingredients FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Stock movements readable by staff"
  ON public.stock_movements FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Stock movements insertable by admin/manager"
  ON public.stock_movements FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Purchases readable by admin and manager"
  ON public.purchases FOR SELECT
  TO authenticated
  USING (public.is_admin_or_manager());

CREATE POLICY "Purchases writable by admin and manager"
  ON public.purchases FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Purchase items readable by admin and manager"
  ON public.purchase_items FOR SELECT
  TO authenticated
  USING (public.is_admin_or_manager());

CREATE POLICY "Purchase items writable by admin and manager"
  ON public.purchase_items FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Stock counts readable by admin/manager"
  ON public.stock_counts FOR SELECT
  TO authenticated
  USING (public.is_admin_or_manager());

CREATE POLICY "Stock counts writable by admin/manager"
  ON public.stock_counts FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Stock count items manageable by admin/manager"
  ON public.stock_count_items FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Wastage readable by staff"
  ON public.wastage_records FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Wastage insertable by kitchen/manager/admin"
  ON public.wastage_records FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'kitchen'));

-- -----------------------------------------------------------------------------
-- PAYMENTS, VERIFICATIONS, FOLLOWUPS & REFUNDS
-- -----------------------------------------------------------------------------
CREATE POLICY "Payments readable by authorized staff"
  ON public.payments FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'rider'));

CREATE POLICY "Payments insertable by FOH/riders/managers"
  ON public.payments FOR INSERT
  TO authenticated
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'rider'));

CREATE POLICY "Payments updatable by admin and manager"
  ON public.payments FOR UPDATE
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Payment verifications readable by managers and cashiers"
  ON public.payment_verifications FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier'));

CREATE POLICY "Payment followups readable by FOH and managers"
  ON public.payment_followups FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier'));

CREATE POLICY "Payment followups writable by FOH and managers"
  ON public.payment_followups FOR ALL
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier'));

CREATE POLICY "Refunds readable by managers and cashiers"
  ON public.refunds FOR SELECT
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier'));

CREATE POLICY "Refunds insertable by admin and manager"
  ON public.refunds FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin_or_manager());

-- -----------------------------------------------------------------------------
-- RIDERS & SETTLEMENTS
-- -----------------------------------------------------------------------------
CREATE POLICY "Riders readable by staff"
  ON public.riders FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Riders writable by admin and manager"
  ON public.riders FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Rider assignments readable by staff"
  ON public.rider_assignments FOR SELECT
  TO authenticated
  USING (public.is_staff());

CREATE POLICY "Rider assignments writable by managers/cashiers/riders"
  ON public.rider_assignments FOR ALL
  TO authenticated
  USING (public.get_my_role() IN ('admin', 'manager', 'cashier', 'rider'))
  WITH CHECK (public.get_my_role() IN ('admin', 'manager', 'cashier', 'rider'));

CREATE POLICY "Rider settlements readable by managers/cashiers/own rider"
  ON public.rider_settlements FOR SELECT
  TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'cashier')
    OR rider_id IN (SELECT id FROM public.riders WHERE profile_id = (SELECT auth.uid()))
  );

CREATE POLICY "Rider settlements writable by admin and manager"
  ON public.rider_settlements FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

CREATE POLICY "Rider settlement items manageable by admin and manager"
  ON public.rider_settlement_items FOR ALL
  TO authenticated
  USING (public.is_admin_or_manager())
  WITH CHECK (public.is_admin_or_manager());

-- -----------------------------------------------------------------------------
-- SUPABASE STORAGE BUCKET: menu-images (optional image uploads)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('menu-images', 'menu-images', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Menu images public read"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'menu-images');

CREATE POLICY "Menu images manager insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'menu-images' AND public.is_admin_or_manager());

CREATE POLICY "Menu images manager update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'menu-images' AND public.is_admin_or_manager())
  WITH CHECK (bucket_id = 'menu-images' AND public.is_admin_or_manager());

CREATE POLICY "Menu images manager delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'menu-images' AND public.is_admin_or_manager());
