-- =============================================================================
-- Bella Bite — Admin-Only Restaurant Expenses Table
--   Tracks daily staff/operational expenses (e.g., staff roti, tea, gas, errands)
--   Strictly accessible by Admin role only via Postgres RLS.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  expense_date date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Karachi')::date,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON public.expenses (expense_date DESC, created_at DESC);

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Expenses manageable by admin only" ON public.expenses;
CREATE POLICY "Expenses manageable by admin only"
  ON public.expenses
  FOR ALL
  TO authenticated
  USING (public.get_my_role() = 'admin'::public.staff_role)
  WITH CHECK (public.get_my_role() = 'admin'::public.staff_role);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;
GRANT ALL ON public.expenses TO service_role;

-- Add to realtime publication if present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.expenses;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END;
$$;
