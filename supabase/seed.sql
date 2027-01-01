-- =============================================================================
-- Bella Bites Restaurant Inventory & Order Management System
-- Seed Data: Realistic Pakistani Restaurant Dataset (PKR)
-- Run on a fresh database after applying all migrations.
-- =============================================================================

-- 1. Restaurant Settings
INSERT INTO public.restaurant_settings (
  id, restaurant_name, tagline, phone, email, address, city,
  currency_code, currency_symbol, tax_rate_percent, tax_label,
  default_delivery_fee, receipt_footer,
  easypaisa_account_title, easypaisa_account_number,
  jazzcash_account_title, jazzcash_account_number,
  bank_account_info, allow_negative_stock
) VALUES (
  1,
  'Bella Bite',
  'Enjoy our deliciously diverse menu',
  '+92-329-8698197 / 0997-441152',
  'orders@bellabite.pk',
  'Mall of Mansehra, Near Shell Pump, Pakhwal Chowk',
  'Mansehra',
  'PKR',
  'PKR',
  16.00,
  'GST',
  150.00,
  'Thank you for choosing Bella Bite Mansehra | +92-329-8698197',
  'Bella Bite Restaurant',
  '0329-8698197',
  'Bella Bite Restaurant',
  '0329-8698197',
  'Meezan Bank • IBAN: PK12MEZN0002140100001234',
  false
) ON CONFLICT (id) DO NOTHING;

-- 2. Suppliers
INSERT INTO public.suppliers (id, name, contact_person, phone, email, address, notes) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Al-Madina Poultry Farms', 'Rashid Mahmood', '+92 300 4123456', 'sales@almadinapoultry.pk', 'Raiwind Road, Lahore', 'Daily morning chilled chicken delivery'),
  ('10000000-0000-0000-0000-000000000002', 'Lahore Fresh Dairy', 'Nadeem Akram', '+92 321 7654321', 'orders@lahoredairy.pk', 'Model Town Link Road, Lahore', 'Mozzarella, cheddar slices, cream'),
  ('10000000-0000-0000-0000-000000000003', 'BakeHouse Artisan Bakery', 'Saeed Anwar', '+92 333 9876543', 'b2b@bakehouse.pk', 'Johar Town, Lahore', 'Fresh brioche burger buns and sandwich bread'),
  ('10000000-0000-0000-0000-000000000004', 'Spice Valley Wholesale', 'Imran Qureshi', '+92 301 2345678', 'info@spicevalley.pk', 'Akbar Mandi, Lahore', 'Sauces, herbs, spices, oils'),
  ('10000000-0000-0000-0000-000000000005', 'Metro Cash & Carry', 'Kamran Siddiqui', '+92 42 111 638 76', 'corporate@metro.pk', 'Thokar Niaz Baig, Lahore', 'Beverages, packaging, frozen fries')
ON CONFLICT (id) DO NOTHING;

-- 3. Ingredients (Base units: g, ml, pcs, slice, pack)
-- NOTE: Several ingredients intentionally placed BELOW minimum_stock_level for live low-stock alerts!
INSERT INTO public.ingredients (
  id, sku, name, category, current_quantity, base_unit_code, purchase_unit_code,
  cost_per_base_unit, last_purchase_cost, minimum_stock_level, reorder_quantity, supplier_id, last_received_at
) VALUES
  ('20000000-0000-0000-0000-000000000001', 'ING-CHK-01', 'Chicken Fillet', 'Meat & Poultry', 10000, 'g', 'kg', 0.920000, 920.00, 3000, 12000, '10000000-0000-0000-0000-000000000001', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000002', 'ING-BEF-01', 'Beef Patty', 'Meat & Poultry', 45, 'pcs', 'pcs', 165.000000, 165.00, 20, 60, '10000000-0000-0000-0000-000000000001', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000003', 'ING-BUN-01', 'Burger Bun', 'Bakery', 18, 'pcs', 'pcs', 35.000000, 35.00, 30, 100, '10000000-0000-0000-0000-000000000003', now() - interval '1 day'), -- LOW STOCK
  ('20000000-0000-0000-0000-000000000004', 'ING-CHZ-01', 'Cheddar Cheese Slice', 'Dairy', 120, 'slice', 'slice', 42.000000, 42.00, 40, 150, '10000000-0000-0000-0000-000000000002', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000005', 'ING-MOZ-01', 'Mozzarella Cheese', 'Dairy', 1800, 'g', 'kg', 1.850000, 1850.00, 2500, 6000, '10000000-0000-0000-0000-000000000002', now() - interval '4 days'), -- LOW STOCK
  ('20000000-0000-0000-0000-000000000006', 'ING-SAU-01', 'Special Burger Sauce', 'Sauces', 3500, 'g', 'kg', 0.650000, 650.00, 1000, 4000, '10000000-0000-0000-0000-000000000004', now() - interval '3 days'),
  ('20000000-0000-0000-0000-000000000007', 'ING-PSA-01', 'Pizza Sauce', 'Sauces', 4200, 'g', 'kg', 0.480000, 480.00, 1500, 5000, '10000000-0000-0000-0000-000000000004', now() - interval '3 days'),
  ('20000000-0000-0000-0000-000000000008', 'ING-DOU-01', 'Pizza Dough Ball', 'Bakery', 32, 'pcs', 'pcs', 55.000000, 55.00, 15, 50, '10000000-0000-0000-0000-000000000003', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000009', 'ING-FRY-01', 'Frozen French Fries', 'Frozen', 6500, 'g', 'kg', 0.540000, 540.00, 3000, 10000, '10000000-0000-0000-0000-000000000005', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000010', 'ING-PAS-01', 'Penne Pasta', 'Dry Goods', 900, 'g', 'kg', 0.520000, 520.00, 2000, 5000, '10000000-0000-0000-0000-000000000004', now() - interval '5 days'), -- LOW STOCK
  ('20000000-0000-0000-0000-000000000011', 'ING-CRM-01', 'Cooking Cream', 'Dairy', 4500, 'ml', 'l', 0.780000, 780.00, 2000, 6000, '10000000-0000-0000-0000-000000000002', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000012', 'ING-BRD-01', 'Sandwich Bread Slice', 'Bakery', 96, 'slice', 'slice', 14.000000, 14.00, 30, 120, '10000000-0000-0000-0000-000000000003', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000013', 'ING-DRK-01', 'Cola 345ml Bottle', 'Beverages', 140, 'pcs', 'pcs', 72.000000, 72.00, 48, 160, '10000000-0000-0000-0000-000000000005', now() - interval '3 days'),
  ('20000000-0000-0000-0000-000000000014', 'ING-DRK-02', 'Mint Lemonade Base', 'Beverages', 2800, 'ml', 'l', 0.320000, 320.00, 1500, 5000, '10000000-0000-0000-0000-000000000004', now() - interval '2 days'),
  ('20000000-0000-0000-0000-000000000015', 'ING-BRW-01', 'Chocolate Brownie Slice', 'Desserts', 8, 'pcs', 'pcs', 120.000000, 120.00, 12, 30, '10000000-0000-0000-0000-000000000003', now() - interval '3 days'), -- LOW STOCK
  ('20000000-0000-0000-0000-000000000016', 'ING-TOP-01', 'Olives & Jalapenos Mix', 'Produce', 1600, 'g', 'kg', 1.250000, 1250.00, 500, 2000, '10000000-0000-0000-0000-000000000004', now() - interval '4 days'),
  ('20000000-0000-0000-0000-000000000017', 'ING-GAR-01', 'Garlic Mayo Dip', 'Sauces', 2400, 'g', 'kg', 0.580000, 580.00, 800, 3000, '10000000-0000-0000-0000-000000000004', now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

-- 4. Menu Categories
INSERT INTO public.menu_categories (id, name, slug, description, sort_order) VALUES
  ('30000000-0000-0000-0000-000000000001', 'Burgers', 'burgers', 'Flame-grilled and crispy handcrafted burgers', 1),
  ('30000000-0000-0000-0000-000000000002', 'Pizza', 'pizza', 'Stone-baked artisanal pizzas', 2),
  ('30000000-0000-0000-0000-000000000003', 'Pasta', 'pasta', 'Creamy Italian classics', 3),
  ('30000000-0000-0000-0000-000000000004', 'Sandwiches', 'sandwiches', 'Toasted club & grilled sandwiches', 4),
  ('30000000-0000-0000-0000-000000000005', 'Drinks', 'drinks', 'Chilled beverages and fresh coolers', 5),
  ('30000000-0000-0000-0000-000000000006', 'Desserts', 'desserts', 'Sweet finishes baked daily', 6),
  ('30000000-0000-0000-0000-000000000007', 'Sides', 'sides', 'Crispy sides and dips', 7)
ON CONFLICT (id) DO NOTHING;

-- 5. Menu Items
INSERT INTO public.menu_items (id, category_id, name, sku, description, base_price, prep_time_minutes, sort_order) VALUES
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Bella Chicken Burger', 'MNU-BRG-01', 'Juicy marinated chicken fillet, cheddar slice, brioche bun, and signature Bella sauce.', 850.00, 12, 1),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'Smoky Beef Smash Burger', 'MNU-BRG-02', 'Chargrilled beef patty with melted cheddar, caramelized onions, and burger sauce.', 980.00, 14, 2),
  ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000002', 'Chicken Tikka Pizza', 'MNU-PIZ-01', 'Pakistani-spiced chicken tikka, mozzarella, olives, and house pizza sauce.', 1250.00, 18, 1),
  ('40000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000002', 'Fajita Sicilian Pizza', 'MNU-PIZ-02', 'Smoky fajita chicken, jalapeños, mozzarella, and herbed tomato base.', 1350.00, 18, 2),
  ('40000000-0000-0000-0000-000000000005', '30000000-0000-0000-0000-000000000003', 'Chicken Alfredo Pasta', 'MNU-PAS-01', 'Penne tossed in velvety parmesan cream sauce with grilled chicken strips.', 1150.00, 15, 1),
  ('40000000-0000-0000-0000-000000000006', '30000000-0000-0000-0000-000000000004', 'Grilled Club Sandwich', 'MNU-SND-01', 'Triple-decker toasted sandwich with chicken, cheddar, lettuce, and garlic mayo.', 750.00, 10, 1),
  ('40000000-0000-0000-0000-000000000007', '30000000-0000-0000-0000-000000000005', 'Chilled Cola (345ml)', 'MNU-DRK-01', 'Ice-cold classic cola bottle.', 180.00, 2, 1),
  ('40000000-0000-0000-0000-000000000008', '30000000-0000-0000-0000-000000000005', 'Fresh Mint Margarita', 'MNU-DRK-02', 'Zesty mint and lime cooler served crushed.', 320.00, 4, 2),
  ('40000000-0000-0000-0000-000000000009', '30000000-0000-0000-0000-000000000006', 'Fudge Chocolate Brownie', 'MNU-DES-01', 'Warm dark chocolate brownie slice.', 450.00, 5, 1),
  ('40000000-0000-0000-0000-000000000010', '30000000-0000-0000-0000-000000000007', 'Crispy Masala Fries', 'MNU-SID-01', 'Golden French fries dusted with house chaat masala.', 380.00, 8, 1)
ON CONFLICT (id) DO NOTHING;

-- 6. Menu Variants (Small / Medium / Large Pizzas, Single / Double Beef Burger)
INSERT INTO public.menu_variants (id, menu_item_id, name, price, is_default, sort_order) VALUES
  ('45000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000003', 'Small (7")', 950.00, false, 1),
  ('45000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000003', 'Medium (10")', 1250.00, true, 2),
  ('45000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000003', 'Large (13")', 1750.00, false, 3),
  ('45000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000004', 'Medium (10")', 1350.00, true, 1),
  ('45000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000004', 'Large (13")', 1890.00, false, 2),
  ('45000000-0000-0000-0000-000000000006', '40000000-0000-0000-0000-000000000002', 'Single Patty', 980.00, true, 1),
  ('45000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000002', 'Double Patty', 1290.00, false, 2)
ON CONFLICT (id) DO NOTHING;

-- 7. Add-ons
INSERT INTO public.addons (id, name, price, description) VALUES
  ('50000000-0000-0000-0000-000000000001', 'Extra Cheese', 190.00, 'Additional cheddar slice or mozzarella layer'),
  ('50000000-0000-0000-0000-000000000002', 'Extra Chicken', 280.00, 'Extra 80g marinated grilled chicken'),
  ('50000000-0000-0000-0000-000000000003', 'Extra Garlic Sauce', 90.00, '30g dip cup of garlic mayo'),
  ('50000000-0000-0000-0000-000000000004', 'Side Fries', 220.00, 'Regular 120g portion of crispy fries'),
  ('50000000-0000-0000-0000-000000000005', 'Extra Toppings', 160.00, 'Extra olives & jalapeños mix')
ON CONFLICT (id) DO NOTHING;

-- Link add-ons to menu items
INSERT INTO public.menu_item_addons (menu_item_id, addon_id) VALUES
  ('40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000003'),
  ('40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000004'),
  ('40000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000003'),
  ('40000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000004'),
  ('40000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000005'),
  ('40000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000005'),
  ('40000000-0000-0000-0000-000000000005', '50000000-0000-0000-0000-000000000002'),
  ('40000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000004')
ON CONFLICT DO NOTHING;

-- 8. Recipes (including exact Chicken Burger spec: 150g Chicken, 1 Bun, 1 Cheese slice, 20g Sauce)
INSERT INTO public.recipes (id, menu_item_id, variant_id, name, yield_quantity) VALUES
  ('60000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', NULL, 'Bella Chicken Burger Recipe', 1),
  ('60000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', NULL, 'Beef Smash Burger (Single)', 1),
  ('60000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000002', '45000000-0000-0000-0000-000000000007', 'Beef Smash Burger (Double)', 1),
  ('60000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000003', '45000000-0000-0000-0000-000000000001', 'Tikka Pizza Small', 1),
  ('60000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000003', '45000000-0000-0000-0000-000000000002', 'Tikka Pizza Medium', 1),
  ('60000000-0000-0000-0000-000000000006', '40000000-0000-0000-0000-000000000003', '45000000-0000-0000-0000-000000000003', 'Tikka Pizza Large', 1),
  ('60000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000005', NULL, 'Chicken Alfredo Pasta Recipe', 1),
  ('60000000-0000-0000-0000-000000000008', '40000000-0000-0000-0000-000000000006', NULL, 'Grilled Club Sandwich Recipe', 1),
  ('60000000-0000-0000-0000-000000000009', '40000000-0000-0000-0000-000000000007', NULL, 'Chilled Cola Unit', 1),
  ('60000000-0000-0000-0000-000000000010', '40000000-0000-0000-0000-000000000008', NULL, 'Fresh Mint Margarita Recipe', 1),
  ('60000000-0000-0000-0000-000000000011', '40000000-0000-0000-0000-000000000009', NULL, 'Fudge Brownie Slice', 1),
  ('60000000-0000-0000-0000-000000000012', '40000000-0000-0000-0000-000000000010', NULL, 'Masala Fries Portion', 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.recipe_ingredients (recipe_id, ingredient_id, quantity, unit_code) VALUES
  -- Bella Chicken Burger (exact prompt example)
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 150, 'g'),
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004', 1, 'slice'),
  ('60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000006', 20, 'g'),
  -- Beef Smash Single
  ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000004', 1, 'slice'),
  ('60000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000006', 20, 'g'),
  -- Beef Smash Double
  ('60000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', 2, 'pcs'),
  ('60000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000003', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000004', 2, 'slice'),
  ('60000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000006', 30, 'g'),
  -- Tikka Pizza Small
  ('60000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000008', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000007', 60, 'g'),
  ('60000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000005', 100, 'g'),
  ('60000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', 90, 'g'),
  -- Tikka Pizza Medium
  ('60000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000008', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000007', 90, 'g'),
  ('60000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000005', 150, 'g'),
  ('60000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', 140, 'g'),
  ('60000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000016', 25, 'g'),
  -- Tikka Pizza Large
  ('60000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000008', 1, 'pcs'),
  ('60000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000007', 130, 'g'),
  ('60000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000005', 220, 'g'),
  ('60000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000001', 200, 'g'),
  ('60000000-0000-0000-0000-000000000006', '20000000-0000-0000-0000-000000000016', 40, 'g'),
  -- Alfredo Pasta
  ('60000000-0000-0000-0000-000000000007', '20000000-0000-0000-0000-000000000010', 180, 'g'),
  ('60000000-0000-0000-0000-000000000007', '20000000-0000-0000-0000-000000000011', 150, 'ml'),
  ('60000000-0000-0000-0000-000000000007', '20000000-0000-0000-0000-000000000001', 120, 'g'),
  -- Club Sandwich
  ('60000000-0000-0000-0000-000000000008', '20000000-0000-0000-0000-000000000012', 3, 'slice'),
  ('60000000-0000-0000-0000-000000000008', '20000000-0000-0000-0000-000000000001', 100, 'g'),
  ('60000000-0000-0000-0000-000000000008', '20000000-0000-0000-0000-000000000004', 1, 'slice'),
  ('60000000-0000-0000-0000-000000000008', '20000000-0000-0000-0000-000000000017', 25, 'g'),
  -- Chilled Cola
  ('60000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000013', 1, 'pcs'),
  -- Mint Margarita
  ('60000000-0000-0000-0000-000000000010', '20000000-0000-0000-0000-000000000014', 120, 'ml'),
  -- Brownie
  ('60000000-0000-0000-0000-000000000011', '20000000-0000-0000-0000-000000000015', 1, 'pcs'),
  -- Masala Fries
  ('60000000-0000-0000-0000-000000000012', '20000000-0000-0000-0000-000000000009', 180, 'g')
ON CONFLICT (recipe_id, ingredient_id) DO NOTHING;

-- Add-on Ingredient Consumption
INSERT INTO public.addon_ingredients (addon_id, ingredient_id, quantity, unit_code) VALUES
  ('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004', 1, 'slice'),
  ('50000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 80, 'g'),
  ('50000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000017', 30, 'g'),
  ('50000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000009', 120, 'g'),
  ('50000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000016', 35, 'g')
ON CONFLICT (addon_id, ingredient_id) DO NOTHING;

-- 9. Restaurant Tables (12 tables)
INSERT INTO public.restaurant_tables (id, table_number, display_name, section, capacity, status) VALUES
  ('70000000-0000-0000-0000-000000000001', 'T1', 'Window 1', 'Main Hall', 2, 'available'),
  ('70000000-0000-0000-0000-000000000002', 'T2', 'Window 2', 'Main Hall', 2, 'occupied'),
  ('70000000-0000-0000-0000-000000000003', 'T3', 'Center 3', 'Main Hall', 4, 'occupied'),
  ('70000000-0000-0000-0000-000000000004', 'T4', 'Center 4', 'Main Hall', 4, 'available'),
  ('70000000-0000-0000-0000-000000000005', 'T5', 'Booth 5', 'Main Hall', 4, 'reserved'),
  ('70000000-0000-0000-0000-000000000006', 'T6', 'Booth 6', 'Main Hall', 6, 'cleaning'),
  ('70000000-0000-0000-0000-000000000007', 'F1', 'Family Lounge 1', 'Family Hall', 6, 'available'),
  ('70000000-0000-0000-0000-000000000008', 'F2', 'Family Lounge 2', 'Family Hall', 8, 'reserved'),
  ('70000000-0000-0000-0000-000000000009', 'P1', 'Patio 1', 'Outdoor Patio', 4, 'available'),
  ('70000000-0000-0000-0000-000000000010', 'P2', 'Patio 2', 'Outdoor Patio', 4, 'occupied'),
  ('70000000-0000-0000-0000-000000000011', 'P3', 'Patio 3', 'Outdoor Patio', 2, 'available'),
  ('70000000-0000-0000-0000-000000000012', 'VIP1', 'Private Dining', 'Family Hall', 10, 'available')
ON CONFLICT (id) DO NOTHING;

-- 10. Customers
INSERT INTO public.customers (id, full_name, phone, default_address) VALUES
  ('80000000-0000-0000-0000-000000000001', 'Zainab Tariq', '+92 300 8451234', 'House 12-C, Block K, Gulberg II, Lahore'),
  ('80000000-0000-0000-0000-000000000002', 'Omer Farooq', '+92 321 4456789', 'Apartment 4B, Askari XI, Lahore'),
  ('80000000-0000-0000-0000-000000000003', 'Ayesha Siddiqui', '+92 333 9123456', 'House 88, Street 7, DHA Phase 5, Lahore'),
  ('80000000-0000-0000-0000-000000000004', 'Hassan Raza', '+92 302 5566778', 'Flat 9, Cavalary Ground, Lahore'),
  ('80000000-0000-0000-0000-000000000005', 'Sana Malik', '+92 345 1122334', 'House 5-A, Model Town, Lahore')
ON CONFLICT (id) DO NOTHING;

-- 11. Riders
INSERT INTO public.riders (id, full_name, phone, vehicle_info, availability) VALUES
  ('90000000-0000-0000-0000-000000000001', 'Ali Raza', '+92 300 7711223', 'Honda CD 70 (LEB-4421)', 'busy'),
  ('90000000-0000-0000-0000-000000000002', 'Usman Khan', '+92 321 8822334', 'Honda 125 (LEA-9910)', 'available'),
  ('90000000-0000-0000-0000-000000000003', 'Bilal Ahmed', '+92 333 9933445', 'Yamaha YBR (LED-2204)', 'busy'),
  ('90000000-0000-0000-0000-000000000004', 'Hamza Tariq', '+92 301 6644556', 'Honda CD 70 (LEC-7751)', 'available')
ON CONFLICT (id) DO NOTHING;

-- 12. Reservations (upcoming today)
INSERT INTO public.reservations (
  id, reservation_code, table_id, customer_id, customer_name, customer_phone,
  reservation_date, start_time, duration_minutes, starts_at, ends_at, guests_count, status, notes
) VALUES
  (
    'a0000000-0000-0000-0000-000000000001', 'RES-101', '70000000-0000-0000-0000-000000000005',
    '80000000-0000-0000-0000-000000000003', 'Ayesha Siddiqui', '+92 333 9123456',
    CURRENT_DATE, '19:30', 90,
    (CURRENT_DATE + time '19:30') AT TIME ZONE 'Asia/Karachi',
    (CURRENT_DATE + time '21:00') AT TIME ZONE 'Asia/Karachi',
    4, 'confirmed', 'Birthday cake table setup requested'
  ),
  (
    'a0000000-0000-0000-0000-000000000002', 'RES-102', '70000000-0000-0000-0000-000000000008',
    '80000000-0000-0000-0000-000000000005', 'Sana Malik', '+92 345 1122334',
    CURRENT_DATE, '20:30', 120,
    (CURRENT_DATE + time '20:30') AT TIME ZONE 'Asia/Karachi',
    (CURRENT_DATE + time '22:30') AT TIME ZONE 'Asia/Karachi',
    7, 'confirmed', 'Family dinner — high chair needed'
  )
ON CONFLICT (id) DO NOTHING;

-- 13. Sample Orders (including the exact JazzCash Delivery example = PKR 2,400!)
INSERT INTO public.orders (
  id, order_number, invoice_number, order_type, status, kitchen_status, delivery_status, payment_status,
  preferred_payment_method, table_id, customer_id, customer_name, customer_phone,
  delivery_address, delivery_instructions, rider_id, subtotal, discount_amount, tax_rate_percent,
  tax_amount, delivery_fee, total_amount, paid_amount, balance_due,
  confirmed_at, preparing_at, ready_at, dispatched_at, created_at
) VALUES
  -- Exact prompt scenario: 2 Chicken Burgers (1700) + 1 Extra Cheese (190) + 2 Drinks (360) + delivery 150 = PKR 2,400 (JazzCash pending!)
  (
    'b0000000-0000-0000-0000-000000000001', 'BB1024', 'INV-2026-1024', 'delivery', 'ready', 'ready', 'rider_assigned', 'pending_verification',
    'jazzcash', NULL, '80000000-0000-0000-0000-000000000001', 'Zainab Tariq', '+92 300 8451234',
    'House 12-C, Block K, Gulberg II, Lahore', 'Ring bell twice, near park gate', '90000000-0000-0000-0000-000000000001',
    2250.00, 0.00, 0.00, 0.00, 150.00, 2400.00, 0.00, 2400.00,
    now() - interval '35 minutes', now() - interval '30 minutes', now() - interval '10 minutes', NULL, now() - interval '40 minutes'
  ),
  -- Dine-in order on Table T2 (preparing in kitchen)
  (
    'b0000000-0000-0000-0000-000000000002', 'BB1025', 'INV-2026-1025', 'dine_in', 'preparing', 'preparing', 'not_applicable', 'unpaid',
    'cash', '70000000-0000-0000-0000-000000000002', NULL, 'Walk-in Guest', '+92 300 1112233',
    NULL, NULL, NULL,
    2400.00, 0.00, 16.00, 384.00, 0.00, 2784.00, 0.00, 2784.00,
    now() - interval '18 minutes', now() - interval '12 minutes', NULL, NULL, now() - interval '22 minutes'
  ),
  -- Takeaway order (completed & cash verified)
  (
    'b0000000-0000-0000-0000-000000000003', 'BB1026', 'INV-2026-1026', 'takeaway', 'completed', 'ready', 'not_applicable', 'verified',
    'cash', NULL, '80000000-0000-0000-0000-000000000002', 'Omer Farooq', '+92 321 4456789',
    NULL, NULL, NULL,
    1850.00, 0.00, 16.00, 296.00, 0.00, 2146.00, 2146.00, 0.00,
    now() - interval '2 hours', now() - interval '110 minutes', now() - interval '95 minutes', NULL, now() - interval '130 minutes'
  ),
  -- Delivery order dispatched (COD collected by rider, NOT yet settled at restaurant)
  (
    'b0000000-0000-0000-0000-000000000004', 'BB1027', 'INV-2026-1027', 'delivery', 'completed', 'ready', 'delivered', 'partially_paid',
    'cash', NULL, '80000000-0000-0000-0000-000000000004', 'Hassan Raza', '+92 302 5566778',
    'Flat 9, Cavalry Ground, Lahore', 'Call on arrival', '90000000-0000-0000-0000-000000000003',
    2100.00, 100.00, 0.00, 0.00, 150.00, 2150.00, 1500.00, 650.00,
    now() - interval '3 hours', now() - interval '170 minutes', now() - interval '150 minutes', now() - interval '140 minutes', now() - interval '180 minutes'
  ),
  -- Easypaisa Pending Verification delivery order
  (
    'b0000000-0000-0000-0000-000000000005', 'BB1028', 'INV-2026-1028', 'delivery', 'preparing', 'new', 'awaiting_preparation', 'pending_verification',
    'easypaisa', NULL, '80000000-0000-0000-0000-000000000005', 'Sana Malik', '+92 345 1122334',
    'House 5-A, Model Town, Lahore', 'No onions on pizza', NULL,
    1750.00, 0.00, 0.00, 0.00, 150.00, 1900.00, 0.00, 1900.00,
    now() - interval '8 minutes', NULL, NULL, NULL, now() - interval '10 minutes'
  ),
  -- Completed dine-in order on Table T3 (Easypaisa verified)
  (
    'b0000000-0000-0000-0000-000000000006', 'BB1029', 'INV-2026-1029', 'dine_in', 'completed', 'ready', 'not_applicable', 'verified',
    'easypaisa', '70000000-0000-0000-0000-000000000003', NULL, 'Family Table T3', '+92 300 3334455',
    NULL, NULL, NULL,
    3150.00, 150.00, 16.00, 480.00, 0.00, 3480.00, 3480.00, 0.00,
    now() - interval '4 hours', now() - interval '230 minutes', now() - interval '210 minutes', NULL, now() - interval '240 minutes'
  )
ON CONFLICT (id) DO NOTHING;

-- Order Items
INSERT INTO public.order_items (
  id, order_id, menu_item_id, variant_id, item_name_snapshot, variant_name_snapshot,
  unit_price_snapshot, estimated_unit_cost_snapshot, quantity, prepared_quantity,
  kitchen_status, line_subtotal, inventory_deducted
) VALUES
  -- BB1024
  ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', NULL, 'Bella Chicken Burger', NULL, 850.00, 228.00, 2, 2, 'ready', 1700.00, true),
  ('c0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000007', NULL, 'Chilled Cola (345ml)', NULL, 180.00, 72.00, 2, 2, 'ready', 360.00, true),
  -- BB1025
  ('c0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000003', '45000000-0000-0000-0000-000000000002', 'Chicken Tikka Pizza', 'Medium (10")', 1250.00, 535.00, 1, 1, 'preparing', 1250.00, true),
  ('c0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000005', NULL, 'Chicken Alfredo Pasta', NULL, 1150.00, 321.00, 1, 1, 'preparing', 1150.00, true),
  -- BB1026
  ('c0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000001', NULL, 'Bella Chicken Burger', NULL, 850.00, 228.00, 1, 1, 'ready', 850.00, true),
  ('c0000000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000002', '45000000-0000-0000-0000-000000000006', 'Smoky Beef Smash Burger', 'Single Patty', 980.00, 255.00, 1, 1, 'ready', 980.00, true),
  -- BB1028
  ('c0000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000005', '40000000-0000-0000-0000-000000000003', '45000000-0000-0000-0000-000000000003', 'Chicken Tikka Pizza', 'Large (13")', 1750.00, 758.00, 1, 0, 'new', 1750.00, false)
ON CONFLICT (id) DO NOTHING;

-- Extra Cheese add-on on BB1024 chicken burger
INSERT INTO public.order_item_addons (
  id, order_item_id, addon_id, addon_name_snapshot, unit_price_snapshot, quantity, line_total, inventory_deducted
) VALUES
  ('c5000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'Extra Cheese', 190.00, 1, 190.00, true)
ON CONFLICT (id) DO NOTHING;

-- 14. Payments (Mix of Pending JazzCash, Pending Easypaisa, Verified Cash, Verified Easypaisa, Partial)
INSERT INTO public.payments (
  id, order_id, payment_method, amount, transaction_reference, sender_phone, sender_account_name,
  status, collected_by_rider_id, paid_at, verified_at, notes
) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'jazzcash', 2400.00, 'JC-994812034', '+92 300 8451234', 'Zainab Tariq', 'pending_verification', NULL, now() - interval '30 minutes', NULL, 'Customer shared ref on WhatsApp — awaiting manager verification'),
  ('d0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000003', 'cash', 2146.00, NULL, NULL, NULL, 'verified', NULL, now() - interval '90 minutes', now() - interval '90 minutes', 'Paid at takeaway counter'),
  ('d0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000004', 'cash', 1500.00, NULL, NULL, NULL, 'verified', '90000000-0000-0000-0000-000000000003', now() - interval '2 hours', now() - interval '1 hour', 'Partial cash handed over by Bilal Ahmed'),
  ('d0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000005', 'easypaisa', 1900.00, 'EP-773120955', '+92 345 1122334', 'Sana Malik', 'pending_verification', NULL, now() - interval '8 minutes', NULL, 'Awaiting Easypaisa portal confirmation'),
  ('d0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000006', 'easypaisa', 3480.00, 'EP-773100112', '+92 300 3334455', 'Kamran Ali', 'verified', NULL, now() - interval '3 hours', now() - interval '175 minutes', 'Verified in Easypaisa merchant app')
ON CONFLICT (id) DO NOTHING;

-- 15. Payment Follow-up Queue
INSERT INTO public.payment_followups (
  id, payment_id, order_id, status, contact_name, contact_phone, contact_type,
  channel, message_text, next_followup_date
) VALUES
  (
    'e0000000-0000-0000-0000-000000000001',
    'd0000000-0000-0000-0000-000000000001',
    'b0000000-0000-0000-0000-000000000001',
    'open',
    'Zainab Tariq',
    '+92 300 8451234',
    'customer',
    'whatsapp',
    'Hello, this is Bella Bites. We are following up on payment for order #BB1024. Our records show PKR 2,400 is still pending. Please share the transaction reference if you have already paid. Thank you.',
    CURRENT_DATE
  )
ON CONFLICT (id) DO NOTHING;

-- 16. Rider Assignments & Settlements (with a sample discrepancy!)
INSERT INTO public.rider_assignments (
  id, order_id, rider_id, is_current, delivery_status, assigned_at, dispatched_at, delivered_at,
  cash_expected, cash_collected, cash_settled, notes
) VALUES
  ('f0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', true, 'rider_assigned', now() - interval '9 minutes', NULL, NULL, 0.00, 0.00, false, 'JazzCash digital payment — rider must NOT collect cash'),
  ('f0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000004', '90000000-0000-0000-0000-000000000003', true, 'delivered', now() - interval '145 minutes', now() - interval '140 minutes', now() - interval '115 minutes', 2150.00, 2150.00, false, 'Customer paid COD; PKR 1,500 received, PKR 650 pending settlement')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.rider_settlements (
  id, settlement_number, rider_id, settlement_date, orders_count,
  expected_cash, reported_cash, received_cash, status, notes
) VALUES
  ('f5000000-0000-0000-0000-000000000001', 'STL-101', '90000000-0000-0000-0000-000000000003', CURRENT_DATE, 1, 2150.00, 2150.00, 1500.00, 'discrepancy', 'Rider handed over PKR 1,500; PKR 650 short — flagged for manager review')
ON CONFLICT (id) DO NOTHING;

-- 17. Sample Stock Movements Ledger
INSERT INTO public.stock_movements (
  ingredient_id, movement_type, previous_quantity, movement_quantity, resulting_quantity,
  unit_code, unit_cost, total_cost, reference_type, reason, created_at
) VALUES
  ('20000000-0000-0000-0000-000000000001', 'purchase', 3000, 10000, 13000, 'g', 0.92, 9200.00, 'purchase', 'Purchased 10 kg Chicken Fillet from Al-Madina Poultry', now() - interval '1 day'),
  ('20000000-0000-0000-0000-000000000001', 'recipe_consumption', 10300, -300, 10000, 'g', 0.92, 276.00, 'order_item', 'Recipe consumption for 2x Bella Chicken Burger (BB1024)', now() - interval '30 minutes'),
  ('20000000-0000-0000-0000-000000000004', 'addon_consumption', 121, -1, 120, 'slice', 42.00, 42.00, 'order_item_addon', 'Add-on (Extra Cheese) consumption for BB1024', now() - interval '30 minutes'),
  ('20000000-0000-0000-0000-000000000003', 'wastage', 20, -2, 18, 'pcs', 35.00, 70.00, 'wastage', 'Expired burger buns discarded during morning check', now() - interval '5 hours'),
  ('20000000-0000-0000-0000-000000000005', 'recipe_consumption', 1950, -150, 1800, 'g', 1.85, 277.50, 'order_item', 'Recipe consumption for 1x Medium Chicken Tikka Pizza (BB1025)', now() - interval '12 minutes');

-- 18. Sample Wastage Record
INSERT INTO public.wastage_records (
  source_type, ingredient_id, quantity, unit_code, estimated_cost, reason, notes, inventory_deducted, wastage_date
) VALUES
  ('ingredient', '20000000-0000-0000-0000-000000000003', 2, 'pcs', 70.00, 'expired', 'Found stale during morning kitchen prep', true, CURRENT_DATE);

-- 19. Sample Purchase Record
INSERT INTO public.purchases (
  id, purchase_number, supplier_id, reference_no, status, purchase_date, total_amount, notes, received_at
) VALUES
  ('f9000000-0000-0000-0000-000000000001', 'PO-1001', '10000000-0000-0000-0000-000000000001', 'INV-AMP-882', 'received', CURRENT_DATE - 1, 9200.00, 'Weekly chilled chicken batch — 10 kg received as 10,000 g', now() - interval '1 day')
ON CONFLICT (id) DO NOTHING;

-- 20. Synchronize sequences with seeded identifiers so the first live insert never collides
SELECT setval(
  'public.settlement_number_seq',
  GREATEST(
    COALESCE((SELECT MAX((regexp_match(settlement_number, '(\d+)$'))[1]::bigint) FROM public.rider_settlements), 1),
    1
  ),
  true
);

INSERT INTO public.purchase_items (
  purchase_id, ingredient_id, ordered_quantity, received_quantity, unit_code, unit_cost, total_cost
) VALUES
  ('f9000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 10, 10, 'kg', 920.00, 9200.00);
