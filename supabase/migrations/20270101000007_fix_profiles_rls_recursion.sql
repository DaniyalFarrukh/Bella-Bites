-- =============================================================================
-- Bella Bite — Fix infinite recursion in public.profiles UPDATE RLS policy
--   Replaces direct self-SELECTs on public.profiles inside WITH CHECK with
--   SECURITY DEFINER helpers (get_my_role(), get_my_email()).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_my_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT email FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.get_my_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_email() TO authenticated;

DROP POLICY IF EXISTS "Users can update own profile name and phone" ON public.profiles;
CREATE POLICY "Users can update own profile name and phone"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id AND is_active = true)
  WITH CHECK (
    auth.uid() = id
    AND is_active = true
    AND role = public.get_my_role()
    AND NOT (email IS DISTINCT FROM public.get_my_email())
  );
