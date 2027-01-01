-- =============================================================================
-- Bella Bite — Temporarily allow negative stock so missing/zero inventory
-- never blocks placing orders or starting cooking in Kitchen during client trial.
-- Revert via Settings -> uncheck "Allow negative stock deduction" when ready.
-- =============================================================================

UPDATE public.restaurant_settings
SET allow_negative_stock = true
WHERE id = 1;
