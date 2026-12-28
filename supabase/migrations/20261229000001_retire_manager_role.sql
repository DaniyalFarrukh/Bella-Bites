-- Retire the role while preserving staff IDs referenced by orders and audit records.
-- Keep the enum label for compatibility with previously deployed policies and RPCs.
ALTER TABLE public.profiles ALTER COLUMN role DROP NOT NULL;

UPDATE public.profiles
SET role = NULL, is_active = false
WHERE role = 'manager';

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_assignable_role CHECK (role <> 'manager'),
  ADD CONSTRAINT profiles_active_staff_has_role CHECK (NOT is_active OR role IS NOT NULL);

DELETE FROM public.staff_roles WHERE role = 'manager';

ALTER TABLE public.staff_roles
  ADD CONSTRAINT staff_roles_assignable_role CHECK (role <> 'manager');

UPDATE auth.users
SET raw_app_meta_data = raw_app_meta_data - 'role'
WHERE raw_app_meta_data->>'role' = 'manager';

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS public.staff_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = (SELECT auth.uid())
    AND is_active
    AND role IN ('admin', 'cashier', 'waiter', 'kitchen', 'rider');
$$;

-- Existing policies depend on this function name.
CREATE OR REPLACE FUNCTION public.is_admin_or_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(public.get_my_role() = 'admin', false);
$$;

-- Compare against the stored profile without recursively invoking its policy.
CREATE FUNCTION public.matches_own_profile_identity(
  p_role public.staff_role,
  p_email text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND is_active
      AND role = p_role
      AND email IS NOT DISTINCT FROM p_email
  );
$$;

REVOKE EXECUTE ON FUNCTION public.matches_own_profile_identity(public.staff_role, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.matches_own_profile_identity(public.staff_role, text) TO authenticated;

ALTER POLICY "Users can update own profile name and phone" ON public.profiles
  USING (id = (SELECT auth.uid()) AND is_active)
  WITH CHECK (
    id = (SELECT auth.uid())
    AND is_active
    AND public.matches_own_profile_identity(role, email)
  );

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_requested_role text := NEW.raw_app_meta_data->>'role';
  v_role public.staff_role := 'cashier';
  v_is_active boolean := false;
BEGIN
  IF v_requested_role IN ('admin', 'cashier', 'waiter', 'kitchen', 'rider') THEN
    v_role := v_requested_role::public.staff_role;
    v_is_active := true;
  END IF;

  INSERT INTO public.profiles (id, full_name, email, role, is_active)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1), 'Bella Bite Staff'),
    NEW.email,
    v_role,
    v_is_active
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;
