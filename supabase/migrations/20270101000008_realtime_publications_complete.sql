-- =============================================================================
-- Bella Bite — Complete Realtime Publications
--   Adds refunds, menu_items, menu_categories, addons, recipes, and
--   recipe_ingredients to supabase_realtime so every live-subscribed screen
--   updates instantly across devices.
-- =============================================================================

DO $$
DECLARE
  tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY[
      'refunds',
      'menu_items',
      'menu_categories',
      'addons',
      'recipes',
      'recipe_ingredients'
    ]
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END;
$$;
