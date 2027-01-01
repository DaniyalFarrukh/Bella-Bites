-- =============================================================================
-- Bella Bite — Start Order # and Invoice # sequences from 1 (no collision with
-- existing 1001+ test orders). Continuous across days so every invoice stays unique.
-- =============================================================================

SELECT setval('public.order_number_seq', 1, false);
SELECT setval('public.invoice_number_seq', 1, false);
