# Bella Bite Portal — Full Security, Financial & Operational Audit

- **Audit Date:** 2026-12-22
- **Scope:** Full static codebase and SQL migration audit (`src/`, `supabase/migrations/`, `supabase/reset_test_data.sql`, `next.config.ts`, `package.json`, git history secret scan, `npm audit`)
- **Mode:** **Report-only** — no application code was edited, no SQL was executed, no live/production database was contacted, and nothing was pushed.
- **Threat Model:** Assumes an attacker has the public `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (both necessarily exposed to the browser) and calls Supabase Auth, PostgREST, RPC, Storage, and Realtime endpoints directly, bypassing the Next.js UI.

---

## Executive Summary

| Severity | Count | Key Themes |
| --- | ---: | --- |
| **Critical** | **8** | Public signup auto-granting active `cashier` role; client-side price/total/status tampering on `orders`/`order_items`; unrestricted `payments` INSERT allowing forged `verified` payments; unrestricted `rider_assignments` `FOR ALL` (riders can erase/delete COD debt); deactivated staff (`is_active = false`) bypassing auth in login & all 4 `SECURITY DEFINER` RPCs; silent offline-order deletion on random order-number collision; client-only route/role enforcement; unguarded destructive `reset_test_data.sql` |
| **High** | **13** | Overbroad `SELECT` RLS & Realtime data leaks (customer PII, payments, staff data visible to riders/kitchen); `/payments` hiding all dine-in & takeaway digital payments; cashier blocked/partial-failure on `/riders/settlements`; double-payment verification allowed in `verify_payment_record`; kitchen raw-ingredient wastage silently failing stock deduction; non-atomic client-side inventory receiving/counts/orders/table-moves; `record_kitchen_preparation` running on cancelled orders; adding items to a paid order leaving `payment_status = 'verified'`; missing security headers & login rate limiting; CSV formula injection; `npm audit` critical dev vulnerabilities |
| **Medium** | **11** | Order cancellation leaving tables stuck occupied / skipping prepared-food wastage; no refunds UI; Dashboard & Orders `limit(300)` / `limit(200)` silent truncation & metric mismatches; `handleAddItem` tax rounding & missing variant/add-on support; unrevoked `EXECUTE` on helper SQL functions & migration drift vs live DB; latent open redirect in `/login`; double-click / concurrent read-modify-write races; `riders` / `reservations` / `counts` missing confirmations & busy guards; `localStorage` PII storage in offline queue; `record_kitchen_preparation` non-deterministic lock order (deadlock risk) |
| **Low** | **7** | Receipt reprint counter race & missing large paid/collect banner; redundant `auth.getUser()` + `profiles` queries per navigation/component; unoptimized `<img>` tags & eager Recharts bundle; missing composite DB indexes for common filters; accessibility gaps in modals (missing focus trap / Escape key / `role="dialog"`); kitchen seeing unauthorized inventory tabs; hardcoded 35% prepared-item wastage cost estimate |

---

## Direct Answers to Security Priority Questions

| Audit Question | Result | Finding(s) |
| --- | --- | --- |
| Can anyone sign up publicly, and what can they read/change? | **CRITICAL RISK** — `handle_new_user()` auto-assigns active `cashier` role to any new `auth.users` signup. Live Supabase Auth public-signup toggle is **Unverified**. | `CRIT-01` |
| Can a user change their own role in `profiles`? | **Blocked by RLS** (`role = (SELECT p.role ...)` in `20261221000003_rls_policies.sql:84`), **but** `is_active` and `email` are unlocked and deactivated users bypass login & `SECURITY DEFINER` RPC checks. | `CRIT-05`, `HIGH-02` |
| RLS on every table, view, storage bucket, and `SECURITY DEFINER` RPC | **Enabled on all 37 tables** and `v_low_stock_ingredients` uses `security_invoker = true`, **but** write policies on `orders`, `order_items`, `payments`, `rider_assignments` are critically over-permissive, `SELECT` policies over-expose PII/financials, and all 4 RPCs omit `is_active = true`. | `CRIT-02`, `CRIT-03`, `CRIT-04`, `CRIT-05`, `HIGH-01`, `MED-05` |
| Can a rider or cashier mark payments verified or settlements received directly? | **YES (Payments) / Partially (Settlements)** — Rider/Cashier/Waiter can `INSERT` a payment with `status = 'verified'` directly and `UPDATE orders.payment_status = 'verified'`; Rider/Cashier can `UPDATE`/`DELETE` any `rider_assignments` row (`cash_settled = true`). Direct `rider_settlements` writes ARE blocked to Admin/Manager. | `CRIT-02`, `CRIT-03`, `CRIT-04` |
| Can prices, totals, discounts, or order status be altered from the browser? | **YES — Completely unguarded.** No server-side price/total calculation trigger exists on `orders`/`order_items`/`order_item_addons`, and `orders` UPDATE has no column or transition checks. | `CRIT-03` |
| Does Realtime send customer or payment data to unauthorized roles? | **YES.** Realtime honors table `SELECT` RLS. Riders can subscribe to all `payments`, `rider_assignments`, and `order_items`; Kitchen can subscribe to all `orders`, `customers`, `reservations`, `restaurant_settings`. | `HIGH-01` |
| Does every API route / middleware / server action check login & role on server? | **NO.** Middleware only checks authentication (`getUser()`), never `role` or `is_active`. `/api/auth/login` ignores `is_active`. No Server Actions exist; all data mutations occur from browser client directly to Supabase. | `CRIT-05`, `CRIT-07` |
| Service role key or secrets in client code, bundle, or git history? | **None found** in `src/`, `next.config.ts`, or git commit history (`service_role`, `eyJhbGciOi`, `.env*`). Production Vercel/Supabase env vars are **Unverified**. | Verified clean locally (see Unverified section) |
| XSS, open redirects, security headers, rate limits? | **No `dangerouslySetInnerHTML`/`eval` XSS found**; **CSV formula injection** present; **latent open redirect** (`//evil.com`) in `/login`; **zero HTTP security headers** in `next.config.ts`; **no rate limiting** on `/api/auth/login`. | `HIGH-11`, `HIGH-12`, `MED-06` |
| Vulnerable dependencies (`npm audit`)? | **3 vulnerabilities (2 Critical, 1 Moderate)** — `vitest`, `tinypool`, `@vitest/mocker` (all in `devDependencies`). | `HIGH-13` |
| Destructive scripts that could hit production? | **YES** — `supabase/reset_test_data.sql` runs unguarded `TRUNCATE ... CASCADE` on 21 tables with no environment guard. | `CRIT-08` |

---

## Role-by-Table, View, Storage & RPC Access Matrix

Derived from `supabase/migrations/20261221000001_initial_schema.sql`, `20261221000002_functions_and_triggers.sql`, and `20261221000003_rls_policies.sql`.

**Legend:** `R` = SELECT, `I` = INSERT, `U` = UPDATE, `D` = DELETE, `ALL` = R+I+U+D, `own` = scoped to user/rider's own rows, `—` = denied by RLS/REVOKE, `⚠` = over-permissive / security defect.

> **Important Note on Live DB Drift:** Prior conversation history indicates two ad-hoc SQL changes were applied manually to the live Supabase project (`REVOKE EXECUTE ON handle_new_user()` and an extra `UPDATE` policy on `riders` for `cashier` / own `rider`, plus Realtime publication additions) that are **not present in `supabase/migrations/`**. This matrix reflects the committed migrations (with drift noted in `MED-05`).

### Public Tables (37 Tables)

| Table | Anon | New Signup\* | Rider | Kitchen | Waiter | Cashier | Manager | Admin |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `staff_roles` | — | R ⚠ | R | R | R | R | R | R |
| `profiles` | — | R, U(own) ⚠ | R ⚠, U(own) | R ⚠, U(own) | R ⚠, U(own) | R ⚠, U(own) | R, U(own) | ALL |
| `restaurant_settings` | — | R ⚠ | R ⚠ | R ⚠ | R ⚠ | R | R | R, U |
| `audit_logs` | — | I ⚠ | I | I | I | I | R, I | R, I |
| `measurement_units` | — | R ⚠ | R | R | R | R | R | R |
| `menu_categories` | — | R ⚠ | R | R | R | R | ALL | ALL |
| `menu_items` | — | R ⚠ | R | R | R | R | ALL | ALL |
| `menu_variants` | — | R ⚠ | R | R | R | R | ALL | ALL |
| `addons` | — | R ⚠ | R | R | R | R | ALL | ALL |
| `menu_item_addons` | — | R ⚠ | R | R | R | R | ALL | ALL |
| `recipes` | — | R ⚠ | R ⚠ | R | R | R | ALL | ALL |
| `recipe_ingredients` | — | R ⚠ | R ⚠ | R | R | R | ALL | ALL |
| `addon_ingredients` | — | R ⚠ | R ⚠ | R | R | R | ALL | ALL |
| `suppliers` | — | R ⚠ | R ⚠ | R ⚠ | R ⚠ | R ⚠ | ALL | ALL |
| `customers` | — | ALL ⚠ | R ⚠ | R ⚠ | ALL ⚠ | ALL ⚠ | ALL | ALL |
| `restaurant_tables` | — | R, U ⚠ | R | R | R, U | R, U | R, I, U | R, I, U |
| `reservations` | — | ALL ⚠ | R ⚠ | R ⚠ | ALL ⚠ | ALL ⚠ | ALL | ALL |
| `orders` | — | R, I, U ⚠ | R(own), U(own) ⚠ | R, U ⚠ | R, I, U ⚠ | R, I, U ⚠ | R, I, U | R, I, U |
| `order_items` | — | ALL ⚠ | R ⚠ | ALL ⚠ | ALL ⚠ | ALL ⚠ | ALL | ALL |
| `order_item_addons` | — | ALL ⚠ | R ⚠ | R | ALL ⚠ | ALL ⚠ | ALL | ALL |
| `order_status_history` | — | R, I ⚠ | R ⚠, I ⚠ | R, I | R, I | R, I | R, I | R, I |
| `kitchen_preparation_events` | — | R ⚠ | R ⚠ | R | R | R | R | R |
| `ingredients` | — | R ⚠ | R ⚠ | R | R | R | ALL | ALL |
| `stock_movements` | — | R ⚠ | R ⚠ | R | R | R | R, I | R, I |
| `purchases` | — | — | — | — | — | — | ALL | ALL |
| `purchase_items` | — | — | — | — | — | — | ALL | ALL |
| `stock_counts` | — | — | — | — | — | — | ALL | ALL |
| `stock_count_items` | — | — | — | — | — | — | ALL | ALL |
| `wastage_records` | — | R ⚠ | R ⚠ | R, I | R | R | R, I | R, I |
| `payments` | — | R, I ⚠ | R ⚠, I ⚠ | — | R ⚠, I ⚠ | R, I ⚠ | R, I, U | R, I, U |
| `payment_verifications` | — | R ⚠ | — | — | — | R | R | R |
| `payment_followups` | — | ALL ⚠ | — | — | — | ALL | ALL | ALL |
| `refunds` | — | R ⚠ | — | — | — | R | R, I | R, I |
| `riders` | — | R ⚠ | R (†) | R | R | R (†) | ALL | ALL |
| `rider_assignments` | — | ALL ⚠ | ALL ⚠ | R ⚠ | R ⚠ | ALL ⚠ | ALL | ALL |
| `rider_settlements` | — | R ⚠ | R(own) | — | — | R | ALL | ALL |
| `rider_settlement_items` | — | — | — | — | — | — | ALL | ALL |

\* **New Signup:** Any public user created via Supabase Auth `signUp()` receives `role = 'cashier'`, `is_active = true` via `handle_new_user()`, inheriting the entire `Cashier` column if public signups are enabled.
† **Live DB drift:** Ad-hoc SQL outside migrations reportedly added `UPDATE` on `riders` for `cashier` and own `rider`; in committed migrations only `admin`/`manager` can update `riders` (which breaks `"Send rider"` and `"Back at restaurant"` on fresh deployments).

### Views, Storage Buckets & Functions / RPCs

| Object | Anon | Rider | Kitchen | Waiter | Cashier | Manager | Admin | Notes |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | --- |
| View `v_low_stock_ingredients` (`security_invoker`) | — | R ⚠ | R | R | R | R | R | Inherits `ingredients`/`suppliers` RLS |
| Storage `menu-images` (`storage.objects`) | R (public) | R | R | R | R | ALL | ALL | Public read intentional for menu photos; no MIME/size restriction policy in SQL |
| RPC `record_kitchen_preparation` (`SECURITY DEFINER`) | — | Denied (runtime) | Exec ⚠ | Exec ⚠ | Exec ⚠ | Exec ⚠ | Exec ⚠ | Missing `is_active = true` check & `cancelled` order check |
| RPC `receive_purchase` (`SECURITY DEFINER`) | — | Denied | Denied | Denied | Denied | Exec ⚠ | Exec ⚠ | Missing `is_active = true` check |
| RPC `approve_stock_count` (`SECURITY DEFINER`) | — | Denied | Denied | Denied | Denied | Exec ⚠ | Exec ⚠ | Missing `is_active = true` check |
| RPC `verify_payment_record` (`SECURITY DEFINER`) | — | Denied | Denied | Denied | Denied | Exec ⚠ | Exec ⚠ | Missing `is_active = true` check, no double-verify/overpay guard |
| Func `handle_new_user` (`SECURITY DEFINER` trigger) | Public Exec ⚠ | Public Exec ⚠ | Public Exec ⚠ | Public Exec ⚠ | Public Exec ⚠ | Public Exec ⚠ | Public Exec ⚠ | No `REVOKE` in migration 002 (trigger cannot be directly called as SQL func safely, but should still be revoked in migration) |
| Func `recalculate_order_totals` (`SECURITY INVOKER`) | Public Exec ⚠ | Exec | Exec | Exec | Exec | Exec | Exec | No `REVOKE` from `PUBLIC`/`anon` in migration 002 |
| Func `generate_order_number` / `generate_invoice_number` | Public Exec ⚠ | Exec | Exec | Exec | Exec | Exec | Exec | `anon` can call via RPC to exhaust/burn sequences |
| Func `convert_unit_quantity` | Public Exec | Exec | Exec | Exec | Exec | Exec | Exec | Pure helper; low risk, still good to revoke from `anon` |
| Funcs `get_my_role` / `is_admin_or_manager` / `is_staff` | — | Exec | Exec | Exec | Exec | Exec | Exec | Properly revoked from `PUBLIC, anon` |

---

## Findings Ordered by Severity

---

### CRITICAL FINDINGS

#### CRIT-01 — Public Auth Signup Auto-Grants Active `cashier` Staff Privileges
- **Severity:** Critical | **Category:** Security | **Status:** Confirmed (trigger logic) / Unverified (live Auth signup toggle)
- **File & Line:** `supabase/migrations/20261221000002_functions_and_triggers.sql:56-88`
- **Details:** `handle_new_user()` sets `v_role public.staff_role := 'cashier'` as the default for every new `auth.users` row and inserts into `public.profiles` with `is_active = true` (table default in `20261221000001_initial_schema.sql:172`).
- **Steps to Reproduce:**
  1. Using the public Supabase URL and anon key, call the Supabase Auth signup endpoint with any email and password (if Supabase "Enable sign ups" is left at its default ON state).
  2. The `on_auth_user_created` trigger automatically creates an active `cashier` profile.
  3. Use the returned JWT to query `/rest/v1/customers`, `/rest/v1/orders`, `/rest/v1/payments`, `/rest/v1/profiles`, or mutate orders, tables, reservations, and payments.
- **Impact:** Complete compromise of restaurant data confidentiality and operational integrity by any unauthenticated internet user if public signup is enabled in Supabase Auth.
- **Suggested Fix:**
  1. Disable public signups in Supabase Dashboard → Authentication → Providers → Email (or require invite-only admin provisioning).
  2. Defense-in-depth in `handle_new_user()`: set `is_active = false` by default unless `NEW.raw_app_meta_data ? 'role'` was explicitly provisioned by an admin/service-role call, or reject uninvited signups altogether.

---

#### CRIT-02 — Direct `payments` INSERT Allows Riders, Waiters & Cashiers to Forge `verified` Payments
- **Severity:** Critical | **Category:** Security / Money | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000003_rls_policies.sql:347-350`; `src/app/orders/[id]/page.tsx:136-153`
- **Details:** The `payments` INSERT policy checks only `get_my_role() IN ('admin', 'manager', 'cashier', 'waiter', 'rider')`. It places **zero** restriction on `status`, `verified_by`, `verified_at`, `payment_method`, or `order_id` ownership.
- **Steps to Reproduce:**
  1. Sign in as a `rider`, `waiter`, or `cashier`.
  2. Call Supabase PostgREST `INSERT` on `public.payments` for any `order_id` with `payment_method = 'jazzcash'` (or `'easypaisa'` / `'cash'`), `status = 'verified'`, and `verified_by = auth.uid()`.
  3. Follow up with an `UPDATE` on `public.orders` setting `paid_amount = total_amount`, `balance_due = 0`, `payment_status = 'verified'` (permitted by `CRIT-03`).
- **Impact:** Any low-privilege staff member (including a rider) can bypass the manual Easypaisa/JazzCash verification rule, mark unpaid orders as paid/verified, and pocket customer cash or digital transfers without manager review.
- **Suggested Fix:**
  1. Restrict `payments` INSERT RLS so non-managers (`cashier`, `waiter`, `rider`) can **only** insert `status = 'pending_verification'` with `verified_by IS NULL` and `verified_at IS NULL` (and for `rider`, only for orders currently assigned to that rider).
  2. Move counter cash collection for `cashier`/`manager`/`admin` into a `SECURITY DEFINER` RPC (e.g., `record_order_payment(...)`) that enforces role rules, validates amount/order state, and atomically updates `payments` + calls `recalculate_order_totals()`.

---

#### CRIT-03 — Complete Client-Side Tampering of Prices, Discounts, Totals, Balances & Statuses
- **Severity:** Critical | **Category:** Security / Money / Order Flows | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000003_rls_policies.sql:212-249`; `supabase/migrations/20261221000002_functions_and_triggers.sql:193-263`; `src/app/orders/new/page.tsx:313-373`
- **Details:**
  - `orders` `INSERT` accepts client-supplied `subtotal`, `discount_amount`, `tax_amount`, `delivery_fee`, `total_amount`, `paid_amount`, `balance_due`, and `payment_status` with **no server-side calculation trigger**. `recalculate_order_totals()` exists in migration 002 but is only invoked inside `verify_payment_record()`.
  - `orders` `UPDATE` uses `WITH CHECK (public.is_staff())` with no column-level or role-level restriction: `kitchen`, `waiter`, `cashier`, and `rider` (on assigned orders) can overwrite `total_amount = 0`, `discount_amount = subtotal`, `paid_amount`, `balance_due = 0`, `payment_status = 'verified'`, `status = 'completed'`, or even reassign `rider_id` to another rider.
  - `order_items` (`line 232`) and `order_item_addons` (`line 244`) grant `FOR ALL` (including **`DELETE`**!) to `admin, manager, cashier, waiter` (and `kitchen` on `order_items`). Any of those roles can alter `unit_price_snapshot = 0`, flip `inventory_deducted = false`, or delete items from completed orders.
- **Steps to Reproduce:**
  1. Sign in as `cashier`, `waiter`, `kitchen`, or `rider` (with an assigned order).
  2. Call PostgREST `PATCH /rest/v1/orders?id=eq.<id>` setting `discount_amount = total_amount`, `total_amount = 0`, `balance_due = 0`, `payment_status = 'verified'`, or `DELETE /rest/v1/order_items?order_id=eq.<id>`.
  3. On order creation, modify the `POST /rest/v1/orders` request body from DevTools to send `total_amount: 1` for a PKR 5,000 order.
- **Impact:** Direct financial theft, silent skimming via post-sale discounts/deletions, falsified sales reports, and broken audit trail.
- **Suggested Fix:**
  1. Remove direct `DELETE` grants/policies on `order_items` and `order_item_addons` (never hard-delete financial line items).
  2. Enforce pricing and totals strictly on the server via a `create_order(...)` and `add_order_item(...)` `SECURITY DEFINER` RPC that looks up authoritative prices from `menu_items`/`menu_variants`/`addons` and `restaurant_settings` (`tax_rate_percent`, `default_delivery_fee`), and restricts discounts above a threshold to Manager/Admin.
  3. Add a `BEFORE UPDATE` trigger on `orders` (or replace direct updates with role-scoped RPCs) that prevents non-managers from modifying financial fields (`subtotal`, `discount_amount`, `tax_amount`, `total_amount`, `paid_amount`, `balance_due`, `payment_status`), restricts `kitchen` to `kitchen_status`/`status` transitions, and restricts `rider` to `delivery_status`/`delivered_at` on their own assigned orders without changing `rider_id`.

---

#### CRIT-04 — Riders & Cashiers Have Unrestricted `FOR ALL` (Including `DELETE`) on `rider_assignments`
- **Severity:** Critical | **Category:** Security / Money | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000003_rls_policies.sql:403-407`
- **Details:** Policy `"Rider assignments writable by managers/cashiers/riders"` grants `FOR ALL` (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) to `admin, manager, cashier, rider` with **no ownership check** and **no column restrictions**.
- **Steps to Reproduce:**
  1. Sign in as any `rider`.
  2. Issue a PostgREST `PATCH` on `public.rider_assignments` setting `cash_expected = 0`, `cash_collected = 0`, `cash_settled = true` on their own (or any other rider's) row — or issue a `DELETE` on their assignment rows.
- **Impact:** Any rider can completely erase their Cash-on-Delivery (COD) liability from the Cash Settlements queue or tamper with other riders' delivery records.
- **Suggested Fix:**
  1. Drop the `FOR ALL` policy on `rider_assignments`.
  2. Allow `DELETE` for **no one** (or `admin` only).
  3. Restrict `INSERT` and reassignment to `admin, manager, cashier`.
  4. Replace rider doorstep delivery updates with a `SECURITY DEFINER` RPC `record_rider_delivery(...)` that verifies `rider_id` matches the logged-in rider, enforces one-time delivery state transition, prevents editing `cash_expected` or `cash_settled`, and atomically logs `payments` + `orders` + `rider_assignments`.

---

#### CRIT-05 — Deactivated Staff (`profiles.is_active = false`) Can Still Log In and Call All 4 `SECURITY DEFINER` RPCs
- **Severity:** Critical | **Category:** Security | **Status:** Confirmed
- **File & Line:**
  - `src/app/api/auth/login/route.ts:56-63`
  - `src/lib/supabase/middleware.ts:31-51`
  - `supabase/migrations/20261221000002_functions_and_triggers.sql:301` (`record_kitchen_preparation`), `:483` (`receive_purchase`), `:567` (`approve_stock_count`), `:642` (`verify_payment_record`)
- **Details:**
  - `/api/auth/login` selects only `role` from `profiles` and never checks `is_active` (if `profileRow` is null because RLS blocks an inactive user from reading `profiles`, `route.ts:62` even falls back to `role = "cashier"` and still sets valid session cookies!).
  - Middleware never checks `profiles.is_active`.
  - Every `SECURITY DEFINER` RPC queries `SELECT role INTO v_role FROM public.profiles WHERE id = v_actor;` **without `AND is_active = true`** (unlike `get_my_role()` which does check `is_active = true`).
- **Steps to Reproduce:**
  1. Disable a manager or admin in `public.profiles` (`is_active = false`) without manually banning them in Supabase Auth.
  2. Sign in with their email/password via `/api/auth/login` (succeeds and returns valid cookies/JWT).
  3. Call `POST /rest/v1/rpc/verify_payment_record`, `receive_purchase`, `approve_stock_count`, or `record_kitchen_preparation` — all execute with full Manager/Admin privileges.
- **Impact:** Fired or disabled staff retain the ability to verify fraudulent payments, alter inventory stock counts, and trigger stock deductions indefinitely.
- **Suggested Fix:**
  1. In all 4 `SECURITY DEFINER` RPCs, replace the raw `SELECT role` lookup with `v_role := public.get_my_role();` (or add `AND is_active = true`).
  2. In `/api/auth/login`, query `role, is_active`; if no active profile is found, immediately call `supabase.auth.signOut()` and return `403 Account disabled`.
  3. When deactivating staff, also ban the user in Supabase Auth (`auth.admin.updateUserById(..., { ban_duration })`) via a server-side admin API route.

---

#### CRIT-06 — Offline Order Sync Silently Deletes New Orders on Order-Number Collision
- **Severity:** Critical | **Category:** Money / Reliability / Concurrency | **Status:** Confirmed
- **File & Line:** `src/app/orders/new/page.tsx:229-230`; `src/lib/offline/syncQueue.ts:212-217, 307-308`
- **Details:**
  - New orders generate `orderNumber` via `Math.floor(1000 + Math.random() * 9000)` (only 9,000 values per prefix `DI-`, `TA-`, `DL-`) instead of using the database sequence `generate_order_number()` or a UUID idempotency key.
  - By the birthday paradox, after just **~112 orders** of a given type, there is a >50% probability that a new random order number collides with a historical order.
  - Worse, in `syncQueue.ts:212-217`, offline sync checks `SELECT id FROM orders WHERE order_number = p.orderNumber`. If a collision occurs with an old order, `syncQueue.ts` assumes the offline order was already synced and **silently deletes it from `localStorage` without inserting it!**
- **Steps to Reproduce:**
  1. Have an existing order `#DL-4112` in `orders`.
  2. While offline, create a new delivery order that randomly draws `#DL-4112` (or replay an offline queue entry whose `orderNumber` matches an existing row).
  3. Reconnect to the internet: `syncOfflineQueue()` sees `existingOrder` is truthy, skips the insert, removes the local queue entry, and displays `"Synced 1 offline order"`.
- **Impact:** Silent, permanent loss of real customer orders and revenue with a misleading "Synced" confirmation; also causes random `UNIQUE constraint` failures online on `orders_order_number_key` and `orders_invoice_number_key` (`orders/new/page.tsx:230`).
- **Suggested Fix:**
  1. Generate a `crypto.randomUUID()` `client_order_id` on the device and add a `UNIQUE` `client_order_id` column on `orders` for true idempotency.
  2. Let PostgreSQL assign sequential `order_number` and `invoice_number` via database defaults/sequences (`generate_order_number()` / `generate_invoice_number()`), or use a timestamp + random suffix (`DL-YYMMDD-XXXX`) if client-side display numbers are needed offline.

---

#### CRIT-07 — Zero Server-Side Role Enforcement in Next.js Middleware & Client Race in `AppShell`
- **Severity:** Critical | **Category:** Security | **Status:** Confirmed
- **File & Line:** `src/lib/supabase/middleware.ts:31-53`; `src/components/AppShell.tsx:169, 396-416`
- **Details:**
  - `src/lib/supabase/middleware.ts` checks only `if (!user)` — it performs **no role check** and **no `is_active` check** on any route (`/staff`, `/settings`, `/reports`, `/payments`, `/inventory`).
  - Route restriction lives solely in the client component `AppShell.tsx:169`:
    ```ts
    const routeAllowed = !isConfigured || !roleLoaded || !role || canAccessRoute(role, pathname);
    ```
  - Because `routeAllowed` is `true` while `!roleLoaded` (or permanently `true` if `!role` for an inactive/missing profile!), every page's `children` mount immediately and execute their `useEffect` data-fetch queries **before** `AppShell` ever determines the user's role and swaps in the "Access restricted" screen.
- **Steps to Reproduce:**
  1. Sign in as `rider` or `kitchen`.
  2. Navigate directly to `/reports`, `/staff`, `/settings`, or `/payments`.
  3. Observe the page initially renders and fires Supabase `SELECT` queries during the `!roleLoaded` window (returning whatever RLS allows, e.g., all staff `profiles` on `/staff` or all `restaurant_settings` on `/settings`), flashing data before `AppShell` hides it.
- **Impact:** Defense-in-depth failure; exposes unauthorized UI briefly and triggers unauthorized page queries; combined with broad `SELECT` RLS (`HIGH-01`), leaks sensitive tables to low-privilege users.
- **Suggested Fix:**
  1. Enforce `canAccessRoute(role, pathname)` and `is_active === true` inside `src/lib/supabase/middleware.ts` (redirecting unauthorized roles to their default home route on the server before rendering the page).
  2. In `AppShell.tsx`, change the guard so `children` do **not** render while `!roleLoaded` or `!role` (render a loading skeleton until profile + active status + role are confirmed).

---

#### CRIT-08 — Unguarded Destructive Production-Wipe Script Checked Into Workspace
- **Severity:** Critical | **Category:** Security / Reliability | **Status:** Confirmed
- **File & Line:** `supabase/reset_test_data.sql:23-45`
- **Details:** `supabase/reset_test_data.sql` executes `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` across 21 transactional tables (`orders`, `payments`, `rider_settlements`, `stock_movements`, `customers`, `audit_logs`, etc.) with no environment check, no database-name guard, and comments instructing staff to paste it into the Supabase Dashboard SQL Editor.
- **Steps to Reproduce:** Run `supabase/reset_test_data.sql` in the production Supabase SQL Editor or via CLI against the wrong project ref.
- **Impact:** Instant, irreversible erasure of all orders, payments, cash settlements, customer records, stock history, and audit logs in production.
- **Suggested Fix:** Remove `supabase/reset_test_data.sql` from the repository (or move to a local-only script gated by `IF current_database() <> 'postgres' OR current_setting('app.env', true) <> 'local' THEN RAISE EXCEPTION ...` and verify host is localhost before executing).

---

### HIGH FINDINGS

#### HIGH-01 — Overly Broad `SELECT` RLS Exposes Customer PII, All Payments, Staff Emails & Account Numbers (and Leaks via Realtime)
- **Severity:** High | **Category:** Security | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000003_rls_policies.sql:72, 95, 149, 158, 179, 227, 239, 251, 280, 342, 398`
- **Details:**
  - `payments` `SELECT` (`line 342`) allows **`rider`** and **`waiter`** to read **every payment in the entire restaurant** (including `sender_phone`, `sender_account_name`, `transaction_reference`, and total revenue for unrelated orders).
  - `customers` (`line 158`), `reservations` (`line 179`), `profiles` (`line 72`), `suppliers` (`line 149`), `order_items` (`line 227`), `rider_assignments` (`line 398`), `stock_movements` (`line 280`), and `restaurant_settings` (`line 95` — containing Easypaisa/JazzCash merchant account numbers) all use `USING (public.is_staff())`, allowing **riders** and **kitchen staff** to dump the entire customer directory, all reservations, all staff emails/phones, and all riders' COD balances.
  - Because Supabase Realtime evaluates table `SELECT` RLS before broadcasting row payloads, a `rider` or `kitchen` client subscribing to `postgres_changes` on `payments`, `rider_assignments`, or `orders` receives live real-time broadcasts of rows they have no operational need to see.
- **Steps to Reproduce:**
  1. Sign in as `rider` or `kitchen`.
  2. Query `GET /rest/v1/customers?select=*`, `GET /rest/v1/payments?select=*` (as rider), `GET /rest/v1/reservations?select=*`, or subscribe to Realtime changes on `public.payments`.
- **Impact:** Bulk PII exfiltration (customer names, phones, addresses), competitor intelligence (sales volume, supplier pricing, recipes), and live leakage of digital payment references over Realtime.
- **Suggested Fix:**
  - Scope `payments` SELECT for `rider` strictly to `order_id IN (SELECT id FROM public.orders WHERE rider_id IN (SELECT id FROM public.riders WHERE profile_id = auth.uid()))`, and restrict `waiter` to dine-in orders (or order totals without full payment ledger).
  - Restrict `customers` and `reservations` SELECT to `admin, manager, cashier, waiter`.
  - Restrict `rider_assignments` SELECT for `rider` to their own `rider_id`.
  - Restrict `suppliers`, `recipes`, `recipe_ingredients`, `stock_movements` to roles that need them (`admin, manager`, plus `kitchen` where needed for prep/wastage).
  - Restrict `profiles` SELECT for non-admins to `id = auth.uid()` (or expose a minimal view with only `id, full_name, role` for UI display).

---

#### HIGH-02 — `profiles` Self-Update Policy Does Not Lock `is_active` or `email`
- **Severity:** High | **Category:** Security | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000003_rls_policies.sql:79-86`
- **Details:** The `"Users can update own profile name and phone"` policy correctly prevents changing `role`, but does not constrain `is_active` or `email`. Currently, a deactivated user (`is_active = false`) is incidentally blocked from self-reactivating only because the `SELECT` policy (`is_staff()`) returns zero rows for the `WITH CHECK` subquery `(SELECT p.role ...)`. If a `"Users can read own profile"` policy is ever added without `AND is_active = true`, deactivated users immediately gain self-reactivation. Meanwhile, any active user can currently overwrite their own `email` column or set `is_active = false` on themselves.
- **Steps to Reproduce:** Sign in as any active staff member and call `PATCH /rest/v1/profiles?id=eq.<own_id>` setting `email = 'admin@bellabite.pk'`.
- **Impact:** Staff list spoofing/confusion, accidental self-lockout, and brittle protection against self-reactivation.
- **Suggested Fix:** Add `AND is_active = true` to `USING` and lock `is_active = true` and `email = (SELECT p.email ...)` in `WITH CHECK` (or restrict column updates via a `BEFORE UPDATE` trigger / RPC).

---

#### HIGH-03 — `/payments` Filters Out All Dine-In and Takeaway Digital Payments (Unverifiable in UI)
- **Severity:** High | **Category:** Money / Order Flows | **Status:** Confirmed
- **File & Line:** `src/app/payments/page.tsx:78-81`; `src/app/orders/page.tsx:419-424`; `src/app/page.tsx:161-163`
- **Details:** `src/app/payments/page.tsx:78-81` filters loaded payments to `p.orders?.order_type === "delivery"`. However, `/orders/new` and `/orders/[id]` both allow creating `pending_verification` Easypaisa, JazzCash, and Bank Transfer payments for **dine-in** and **takeaway** orders. Clicking `"Verify payment"` on a dine-in/takeaway order on `/orders` routes the manager to `/payments`, where that payment **does not appear at all**. Meanwhile, the Dashboard's `"X payments to check"` count includes dine-in/takeaway payments, causing a permanent discrepancy between Dashboard and `/payments`.
- **Steps to Reproduce:**
  1. Create a dine-in or takeaway order paid via JazzCash or Easypaisa.
  2. Open `/orders` → click `"Verify payment"` → navigates to `/payments`.
  3. The payment is completely absent from both `Pending` and `All` tabs on `/payments`.
- **Impact:** Managers cannot verify dine-in or takeaway Easypaisa/JazzCash/Bank Transfer payments from the reconciliation queue, leaving legitimate paid orders stuck as `"Pending verification"` forever.
- **Suggested Fix:** Remove the hard delivery-only filter in `/payments` (or add an Order Type filter pill defaulting to `All` with `Delivery`, `Dine-in`, `Takeaway` options so delivery can still be filtered in one tap without hiding real pending money).

---

#### HIGH-04 — Cashier Access to `/riders/settlements` Fails Mid-Flow (Silent Lost Settlement Rows & RLS Failures)
- **Severity:** High | **Category:** Money / Order Flows / Concurrency | **Status:** Confirmed
- **File & Line:** `src/lib/auth/permissions.ts:36`; `src/app/riders/settlements/page.tsx:194-269`; `supabase/migrations/20261221000003_rls_policies.sql:352, 417`
- **Details:**
  - `permissions.ts` allows `cashier` onto `/riders/settlements`.
  - In `handleCollectOrderCash`:
    - Step 1 (`lines 214-224`) updates `payments` → **denied by RLS** for `cashier` (`payments` UPDATE is Admin/Manager only).
    - If there was no pending cash payment row, Step 1 inserts a verified payment (allowed), Step 2 updates `orders` to paid/completed (allowed), Step 3 marks `rider_assignments.cash_settled = true` (allowed), and **Step 4 (`lines 252-262`) inserts into `rider_settlements` WITHOUT checking `{ error }`** — which fails silently under RLS (`rider_settlements` INSERT is Admin/Manager only)!
  - Additionally, `handleReceiveExistingSettlement` (`lines 150-192`) updates only `rider_settlements.received_cash` and **never updates the underlying `orders.paid_amount`/`balance_due`, `payments`, or `rider_assignments.cash_settled`**, leaving orders permanently showing unpaid even after a partial settlement is later completed.
  - And when a partial cash handover occurs in `handleCollectOrderCash` (`line 240`), it overwrites `orders.status` to `'ready'` even though the order was already delivered.
- **Steps to Reproduce:**
  1. Sign in as `cashier`, open `/riders/settlements`, and click `Collect` on an unsettled COD order.
  2. If a pending cash payment row exists, an RLS error aborts the action; if none exists, the order becomes paid & settled while no `rider_settlements` row is recorded.
  3. On a partial settlement row, click `Receive cash` for the remaining balance and inspect `/orders` — the order balance remains unpaid.
- **Impact:** Missing cash settlement records, broken accounting reconciliation between orders and settlements, and failed workflows for cashiers.
- **Suggested Fix:**
  1. Either remove `/riders/settlements` from `cashier` permissions (Manager/Admin only) OR implement an atomic `SECURITY DEFINER` RPC `collect_rider_cash(...)` that verifies role, updates `payments`, `orders`, `rider_assignments`, and inserts `rider_settlements` + `rider_settlement_items` in a single transaction.
  2. Link `rider_settlement_items` to `order_id` so completing a partial settlement updates the associated order(s) and payment(s) atomically.

---

#### HIGH-05 — `verify_payment_record` Allows Double-Verification, Overpayment, and Arbitrary Status Downgrades
- **Severity:** High | **Category:** Money / Concurrency | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000002_functions_and_triggers.sql:621-677`
- **Details:** `verify_payment_record(p_payment_id, p_new_status, p_verification_notes)`:
  1. Does **not** verify that `v_payment.status = 'pending_verification'`. A payment already marked `verified` or `failed` can be verified again (or flipped to `unpaid`/`refunded`).
  2. Does **not** check whether the parent order is already paid in full (`balance_due <= 0`) or `cancelled`. If two pending payments exist for the same order (e.g., #BB1024 in earlier testing), both can be verified, causing `paid_amount` to exceed `total_amount` (double payment) and inflating `"Verified Money Received"` in reports.
  3. Does **not** check `p_new_status IN ('verified', 'failed')`.
- **Steps to Reproduce:**
  1. Create an order for PKR 2,400 with two pending payment records of PKR 2,400 each (e.g., cash + JazzCash).
  2. Verify both via `/payments` or `verify_payment_record`. Both succeed; `orders.paid_amount` becomes PKR 4,800 on a PKR 2,400 order.
- **Impact:** Overstated revenue in Payment Reports, double-counted payments, and ability to overwrite already-verified payments.
- **Suggested Fix:** Inside `verify_payment_record`:
  - Require `p_new_status IN ('verified', 'failed')`.
  - Require `v_payment.status = 'pending_verification'`.
  - Lock the parent order row (`FOR UPDATE`), reject if `order.status = 'cancelled'`, and reject verifying if `v_verified_paid + v_payment.amount > v_order.total_amount` (or require explicit manager override / refund handling).

---

#### HIGH-06 — Kitchen Raw-Ingredient Wastage Silently Fails Stock Deduction and Corrupts Ledger Invariant
- **Severity:** High | **Category:** Inventory / Security | **Status:** Confirmed
- **File & Line:** `src/app/inventory/wastage/page.tsx:76-123`; `supabase/migrations/20261221000003_rls_policies.sql:274, 285, 334`
- **Details:**
  - `kitchen` is allowed onto `/inventory/wastage` and allowed to `INSERT` into `wastage_records`, **but** `ingredients` UPDATE (`line 274`) and `stock_movements` INSERT (`line 285`) are restricted to `admin` and `manager` only.
  - `wastage/page.tsx:83-105` executes three sequential Supabase calls **without checking `{ error }` on any of them**.
  - When a kitchen user records raw ingredient wastage, `wastage_records` inserts with `inventory_deducted = true`, the `ingredients` update and `stock_movements` insert silently fail with RLS errors, and the UI shows a green `"Recorded ... and deducted from stock"` notice while actual stock is unchanged.
  - Even for Admin/Manager, `line 81` clamps `newQty = Math.max(0, current - quantity)` while logging `movement_quantity = -quantity` (`line 97`), violating `previous + movement = resulting` whenever `quantity > current_quantity`.
- **Steps to Reproduce:**
  1. Sign in as `kitchen`, go to `/inventory/wastage`, choose `Raw Ingredient`, enter a quantity, and submit.
  2. UI reports `"deducted from stock"`, but `ingredients.current_quantity` and `stock_movements` remain unchanged.
- **Impact:** Silent inventory drift, missing wastage ledger rows, false audit flag (`inventory_deducted = true`), and broken stock accounting.
- **Suggested Fix:** Create a `SECURITY DEFINER` RPC `record_wastage(...)` authorized for `admin, manager, kitchen` that atomically locks the ingredient (`FOR UPDATE`), validates quantity (preventing negative stock unless allowed), inserts `wastage_records`, updates `ingredients.current_quantity`, and writes the matching `stock_movements` row. Always inspect and surface Supabase `{ error }` in the UI.

---

#### HIGH-07 — Inventory Receiving & Physical Stock Counts Bypass Transactional RPCs and Ignore Errors
- **Severity:** High | **Category:** Inventory / Concurrency | **Status:** Confirmed
- **File & Line:** `src/app/inventory/receiving/page.tsx:70-136`; `src/app/inventory/counts/page.tsx:41-79`
- **Details:**
  - Migration 002 already defines atomic, row-locking RPCs `receive_purchase()` and `approve_stock_count()`, **but neither page calls them!**
  - `inventory/receiving/page.tsx` runs 4 separate client queries (`purchases` → `purchase_items` → `ingredients` → `stock_movements`), **never checks `{ error }` on the last 3 queries**, uses client-side read-modify-write (`selectedIng.current_quantity + baseQty`), and has **no `submitting` disabled state** (double-clicking creates duplicate purchases and doubles stock).
  - `inventory/counts/page.tsx` skips creating `stock_counts` / `stock_count_items` records altogether, **never checks `{ error }`** on `ingredients.update` or `stock_movements.insert`, and has no `submitting` lock or confirmation dialog.
- **Steps to Reproduce:**
  1. Open `/inventory/receiving` while kitchen simultaneously starts preparing an order using the same ingredient.
  2. Kitchen deducts 500 g via `record_kitchen_preparation`; receiving page overwrites `current_quantity` using its stale pre-deduction value + received qty, wiping out the kitchen's deduction.
  3. Double-click `"Record Received Stock"` → creates two POs and adds stock twice.
- **Impact:** Lost stock deductions under concurrent kitchen usage, double-counted stock on double-click, and empty `stock_counts` audit history.
- **Suggested Fix:** Wire `/inventory/receiving` to create a `draft` purchase + items and invoke `receive_purchase(p_purchase_id)`, and wire `/inventory/counts` to create `stock_counts` + `stock_count_items` and invoke `approve_stock_count(p_stock_count_id)`. Add `submitting` button locks, confirmation modals, and strict error checking.

---

#### HIGH-08 — `record_kitchen_preparation` Can Deduct Stock on Cancelled Orders and Ignores Cancelled Line Items
- **Severity:** High | **Category:** Inventory / Order Flows | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000002_functions_and_triggers.sql:296-445`
- **Details:** `record_kitchen_preparation()` never checks the parent order's `status` before deducting ingredients and setting `kitchen_status = 'preparing'` (`lines 433-437`). Nor does it filter out `order_items` where `kitchen_status = 'cancelled'` (`lines 312-319`).
- **Steps to Reproduce:**
  1. Cancel an unprepared order (`status = 'cancelled'`).
  2. Call `record_kitchen_preparation(p_order_id)` (e.g., from a stale Kitchen Display tab that had not yet refreshed, or via RPC).
  3. Ingredients are deducted from inventory and `orders.kitchen_status` is overwritten from `'cancelled'` back to `'preparing'`.
- **Impact:** Phantom stock depletion and corrupted order/kitchen state for cancelled orders.
- **Suggested Fix:** Lock the parent `orders` row (`SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;`), raise an exception if `v_order.status IN ('cancelled', 'completed')`, and add `AND kitchen_status <> 'cancelled'` to the `order_items` query.

---

#### HIGH-09 — Adding Items to an Already-Paid Order Leaves `payment_status = 'verified'` (Displays as "Paid" Despite Unpaid Balance)
- **Severity:** High | **Category:** Money / Order Flows | **Status:** Confirmed
- **File & Line:** `src/app/orders/[id]/page.tsx:171-208`; `src/app/orders/page.tsx:119-121`
- **Details:** When staff adds an item to an open order via `handleAddItem`, `orders/[id]/page.tsx:195-204` updates `subtotal`, `tax_amount`, `total_amount`, and `balance_due`, **but does not update `payment_status`**. If the order was previously paid (`payment_status = 'verified'`), `balance_due` becomes `> 0` while `payment_status` remains `'verified'`. On `/orders`, `getAmountLabel` checks `if (order.payment_status === "verified" || due <= 0)` and labels the order **"Paid"**!
- **Steps to Reproduce:**
  1. Pay an open dine-in order in full (`payment_status = 'verified'`, `balance_due = 0`).
  2. Before completing the order, click `Add Item` on `/orders/[id]` and add another burger.
  3. Open `/orders`: the row displays `"Paid"` even though `balance_due` is positive.
- **Impact:** Staff let customers leave without collecting payment for newly added items.
- **Suggested Fix:** Compute `payment_status` server-side via `recalculate_order_totals(order_id)` after adding any item (turning `'verified'` into `'partially_paid'` when `balance_due > 0`), and check `due <= 0` strictly in `getAmountLabel`.

---

#### HIGH-10 — Non-Atomic Multi-Step Client Writes on Order Creation, Doorstep Delivery & Move Table
- **Severity:** High | **Category:** Concurrency / Reliability / Order Flows | **Status:** Confirmed
- **File & Line:**
  - `src/app/orders/new/page.tsx:313-402`
  - `src/app/deliveries/page.tsx:310-393`
  - `src/app/tables/page.tsx:346-416`
- **Details:**
  - **Order creation** makes 5–10 sequential HTTP requests (`orders` → loop of `order_items` → `order_item_addons` → `restaurant_tables` → `payments` → `order_status_history`). A mid-flight failure leaves an orphan order with partial/zero items or missing payment record, and can double-occupy a table when two waiters tap `"Send to kitchen"` for the same table simultaneously.
  - **Doorstep delivery** (`deliveries/page.tsx:321-383`) updates `orders`, increments `rider_assignments.cash_collected` via read-modify-write (`existing.cash_collected + amt`), and inserts `payments` with no duplicate check for cash. Two simultaneous submissions (e.g., rider on phone + cashier manually clicking `"Mark delivered manually"`) double `cash_collected` and insert duplicate cash `payments` rows.
  - **Move table** (`tables/page.tsx:359-407`) re-checks the destination table from the client, then runs 3 separate HTTP updates (`orders` → dest table → source table) with best-effort client rollback. Two waiters moving different tables onto the same destination simultaneously both pass the client check and merge two parties' orders onto one table; a network drop mid-rollback leaves tables half-moved.
- **Steps to Reproduce:** Simulate a network drop after step 1 of order creation or table move, or trigger `"Delivered"` from two devices simultaneously.
- **Impact:** Orphaned/incomplete orders, doubled rider cash liability, merged table orders, and inconsistent table states.
- **Suggested Fix:** Wrap each multi-table mutation in a PostgreSQL `SECURITY DEFINER` RPC (`create_order`, `record_rider_delivery`, `move_table_orders`) using `SELECT ... FOR UPDATE` row locks so every workflow succeeds atomically or rolls back cleanly.

---

#### HIGH-11 — Missing HTTP Security Headers and Missing Rate Limiting on `/api/auth/login`
- **Severity:** High | **Category:** Security | **Status:** Confirmed
- **File & Line:** `next.config.ts:1-17`; `src/app/api/auth/login/route.ts:5-95`
- **Details:**
  - `next.config.ts` defines no `headers()` function. Responses lack `Content-Security-Policy`, `X-Frame-Options: DENY` / `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security`.
  - `/api/auth/login` proxies `signInWithPassword` directly with no per-IP or per-account throttling, lockout, or CAPTCHA fallback (relying solely on Supabase Auth's default limits, which are unverified).
  - `/api/auth/login:48-50` forwards raw Supabase error messages directly to the client.
- **Steps to Reproduce:** Inspect response headers from Next.js (`curl -I http://localhost:3000/login`) — none of the standard security headers are set by the app; repeatedly POST to `/api/auth/login` and note no application-level throttling.
- **Impact:** Clickjacking risk (framing the portal to trick managers into clicking `"Payment received"`), MIME-sniffing exposure, and heightened password-spraying risk against predictable staff emails (`admin@bellabite.pk`, etc.).
- **Suggested Fix:**
  1. Add `async headers()` in `next.config.ts` with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security`, and a strict `Content-Security-Policy` (`frame-ancestors 'none'`).
  2. Add rate limiting (e.g., Upstash Redis / Vercel Firewall / edge rate limiter) on `/api/auth/login` and return generic `"Invalid email or password"` on auth failures.

---

#### HIGH-12 — CSV Formula Injection (Excel / LibreOffice DDE Injection) on All Exported Reports
- **Severity:** High | **Category:** Security | **Status:** Confirmed
- **File & Line:** `src/lib/domain/workflows.ts:75-85`; used by `src/app/payments/page.tsx:167`, `src/app/reports/page.tsx:64`, `src/app/inventory/movements/page.tsx:46`
- **Details:** `buildCsvContent()` quotes commas/newlines/quotes, but does **not** neutralize leading formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`). User-controlled fields such as `customer_name`, `transaction_reference`, `notes`, and `reason` are exported verbatim.
- **Steps to Reproduce:**
  1. Enter a customer name or transaction reference beginning with `=1+1` (or `=HYPERLINK(...)`).
  2. Export CSV from `/payments`, `/reports`, or `/inventory/movements` and open it in Excel or Google Sheets.
  3. The spreadsheet evaluates the cell as a formula.
- **Impact:** When managers or accountants open exported CSV files in Excel, untrusted customer or reference text can execute malicious formulas or exfiltrate spreadsheet data via `HYPERLINK`.
- **Suggested Fix:** In `buildCsvContent()`, prefix any cell string matching `/^[=+\-@\t\r]/` with a leading single quote (`'`) before CSV quoting.

---

#### HIGH-13 — `npm audit` Reports 2 Critical & 1 Moderate Vulnerabilities in Dev Dependencies
- **Severity:** High (Dev / CI) | **Category:** Security | **Status:** Confirmed
- **File & Line:** `package.json:28` (`"vitest": "^3.2.7"`)
- **Details:** Running `npm audit` reports:
  - `tinypool` (**Critical**, GHSA-8535-h45j-4287): Prototype Pollution gadget in worker options / `run()` options leading to RCE.
  - `@vitest/mocker` (**Moderate**, GHSA-8v97-644f-v58x): Path traversal / arbitrary file read & code injection via unauthenticated manual mock registration.
  - `vitest` (**Critical**): transitively pulls vulnerable `tinypool` and `@vitest/mocker`.
- **Steps to Reproduce:** Run `npm audit` in the project root.
- **Impact:** Affects developer machines and CI runners (not bundled into production Next.js server/client runtime, since `vitest` is in `devDependencies`).
- **Suggested Fix:** Upgrade `vitest` to a patched release (`>=4.x` or latest patched minor per `npm audit fix --force` after verifying test compatibility).

---

### MEDIUM FINDINGS

#### MED-01 — Order Cancellation Does Not Release Occupied Tables, Free Assigned Riders, or Handle Prepared-Food Wastage
- **Severity:** Medium | **Category:** Order Flows / Inventory | **Status:** Confirmed
- **File & Line:** `src/app/orders/[id]/page.tsx:75-100`
- **Details:**
  - Cancelling a dine-in order sets `orders.status = 'cancelled'`, **but never resets `restaurant_tables.status` back to `'available'`** (only `completed` sets `'cleaning'`). The table remains stuck as `"Occupied — No active order"`.
  - Cancelling a dispatched delivery order does **not** close `rider_assignments` (`is_current = false`) or update `riders.availability`.
  - Cancelling an order where items already have `inventory_deducted = true` does **not** warn staff or record a `wastage_records` entry (`cancelled_prepared_order`), nor does it block cancelling an order that already has verified payments without guidance on refunds.
  - No confirmation dialog is shown before clicking `"Cancel"` (`orders/[id]/page.tsx:314`), contradicting the destructive-action confirmation rule.
- **Steps to Reproduce:** Create a dine-in order for Table T1, start cooking, then click `Cancel` on `/orders/[id]`. Check `/tables` (T1 stays occupied) and `/inventory/wastage` (no wastage entry).
- **Impact:** Stuck floor tables, stuck riders, inaccurate wastage accounting, and accidental single-tap order cancellations.
- **Suggested Fix:** Add a confirmation modal on Cancel; if `items.some(i => i.inventory_deducted)`, automatically log prepared-item wastage (`inventory_deducted = false` to avoid double deduction); release the table if no other active orders remain on it; and close any active `rider_assignments`.

---

#### MED-02 — Refunds Workflow Missing from UI & `OrderDetails` Exposes All Controls to All Roles
- **Severity:** Medium | **Category:** Money / Order Flows / Security | **Status:** Confirmed
- **File & Line:** `src/app/orders/[id]/page.tsx:266-322, 372-383`; `src/lib/auth/permissions.ts:56-68`
- **Details:**
  - `public.refunds` table and `recalculate_order_totals` refund math exist in SQL, and `/reports` displays `Refunds Issued`, **but there is no UI anywhere in the app to record a refund**.
  - Riders are allowed by `permissions.ts:62-66` to open `/orders/[id]` for their assigned orders, yet `/orders/[id]` renders `"Add Item"`, `"Start Prep & Deduct Stock"`, `"Mark Ready"`, `"Complete Order"`, `"Cancel"`, and `"Record Payment"` to **every** role (including riders and waiters) without hiding unauthorized actions.
  - `handleRecordPayment` (`orders/[id]/page.tsx:120-169`) has no `submitting` state (double-click creates duplicate payments), allows paying on cancelled or already-paid orders, and uses client read-modify-write (`Number(order.paid_amount) + amt`).
- **Steps to Reproduce:** Sign in as `rider`, open `/orders/<assigned-order-id>`, and observe `Add Item`, `Cancel`, and `Record Payment` buttons are visible and active.
- **Impact:** Confusing/broken UI for riders, accidental duplicate cash entries on double-click, and inability to process real customer refunds.
- **Suggested Fix:** Scope action buttons on `/orders/[id]` by user role, disable payment recording on cancelled/fully-paid orders with a `submitting` lock, and add a Manager/Admin-only `"Record Refund"` modal inserting into `public.refunds` + recalculating totals.

---

#### MED-03 — Dashboard & Orders Silently Truncate Data at `limit(300)` / `limit(200)` and Have Metric Mismatches
- **Severity:** Medium | **Category:** Money / Performance / Reliability | **Status:** Confirmed
- **File & Line:** `src/app/page.tsx:88-102, 161-171`; `src/app/orders/page.tsx:252-265`; `src/app/reports/page.tsx:31-35`
- **Details:**
  - Dashboard (`page.tsx:91, 96`) queries the latest `300` orders and `300` payments with **no date filter**. Once the restaurant averages >43 orders/day, a 7-day window exceeds 300 rows and silently drops earlier days from `"Sales, 7 days"`, the bar chart, and `"Money to collect"`.
  - Dashboard `lateOrdersCount` (`page.tsx:166-171`) checks `!["completed", "cancelled"].includes(o.status)` without checking `delivery_status === "delivered"`. A delivered COD order awaiting rider cash settlement (`status = 'ready'`, `delivery_status = 'delivered'`) is permanently counted as a **Late order**!
  - `/reports` (`reports/page.tsx:31-35`) loads **every row ever created** from `orders`, `payments`, `ingredients`, and `rider_settlements` with **no date filter** (PostgREST defaults to max 1,000 rows per query unless paginated!), so after 1,000 orders all Reports silently stop including older/newer rows and cannot filter by Daily/Weekly/Monthly ranges.
  - `/orders` (`orders/page.tsx:257`) uses `limit(200)` with no pagination or filter pushdown to Supabase.
- **Steps to Reproduce:** Create >300 orders over 7 days (or >1,000 orders total for `/reports`) and compare totals against SQL `SUM(total_amount)`.
- **Impact:** Silent financial under-reporting on Dashboard and Reports once order volume grows; false "Late orders" red alert for delivered COD orders waiting on rider cash.
- **Suggested Fix:** Push date-range filters (`gte("created_at", ...)`) and server-side aggregation RPCs into Dashboard and Reports; add date-range selectors to `/reports`; exclude `delivery_status === "delivered"` from `lateOrdersCount`.

---

#### MED-04 — `handleAddItem` Rounds Tax Differently, Ignores Variants & Add-Ons, and Uses Stale Client Totals
- **Severity:** Medium | **Category:** Money / Order Flows | **Status:** Confirmed
- **File & Line:** `src/app/orders/[id]/page.tsx:171-208`
- **Details:**
  - `orders/new` computes tax to 2 decimals via `roundMoney(...)`, whereas `orders/[id]/page.tsx:193` uses `Math.round(...)` (whole PKR), causing tax discrepancies when `verify_payment_record` later runs `recalculate_order_totals()` (which uses `round(..., 2)`).
  - `handleAddItem` selects only `menuItem.base_price` with no variant selector (e.g., Small/Medium/Large pizza) and no add-on selector.
  - It uses client read-modify-write (`Number(order.subtotal) + newSubtotal`), vulnerable to lost updates if two waiters add items to the same table at once.
- **Steps to Reproduce:** Open a dine-in order, add an item with 16% GST where tax has paisa (e.g., PKR 240 × 16% = 38.40 → rounded to 38 instead of 38.40), or try adding a Large Pizza variant.
- **Impact:** Inconsistent bills, wrong price when adding multi-variant items, and lost item totals under concurrent edits.
- **Suggested Fix:** Move item addition to a server-side `add_order_item(...)` RPC with variant + add-on support and call `recalculate_order_totals()` inside the transaction.

---

#### MED-05 — Schema & Security Drift Between `supabase/migrations/` and Live Database + Unrevoked Helper Functions
- **Severity:** Medium | **Category:** Security / Reliability | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000002_functions_and_triggers.sql:56-125, 725-737`; `supabase/migrations/20261221000003_rls_policies.sql:392-396`
- **Details:**
  - Committed migration `003` only allows `admin` and `manager` to `UPDATE public.riders`. Yet `deliveries/page.tsx:249, 405` expects **cashiers** (on `"Send rider"` / `"Mark back at shop"`) and **riders** (on `"Back at restaurant"`) to update `riders.availability`. A manual SQL patch was run on the live DB earlier, but **never added as a migration file** — so any fresh staging/local DB or disaster recovery restore will break rider dispatch and check-in.
  - Similarly, `order_status_history`, `rider_settlements`, `reservations`, and `riders` were added to `supabase_realtime` manually outside migration `002`.
  - Migration `002` never revokes `EXECUTE` from `PUBLIC, anon` on `handle_new_user()`, `recalculate_order_totals()`, `generate_order_number()`, `generate_invoice_number()`, and `convert_unit_quantity()`. `anon` can invoke `generate_order_number()` / `generate_invoice_number()` over RPC to burn sequence numbers.
- **Steps to Reproduce:** Apply the 3 committed migrations to a clean local Supabase instance and test `"Back at restaurant"` as a rider or `"Send rider"` as a cashier — both fail with RLS error.
- **Impact:** Broken staging/recovery environments and unauthenticated sequence exhaustion.
- **Suggested Fix:** Add a new migration `20261222000001_security_and_drift_fixes.sql` capturing all RLS/Realtime changes cleanly and revoking `PUBLIC, anon` execute on all helper functions.

---

#### MED-06 — Latent Open Redirect in `/login` (`//evil.com` Passes `startsWith("/")`)
- **Severity:** Medium | **Category:** Security | **Status:** Confirmed (Latent)
- **File & Line:** `src/app/login/page.tsx:9, 39-43`
- **Details:** `nextPath.startsWith("/") ? nextPath : "/"` accepts protocol-relative URLs such as `//attacker.example`. Currently mitigated only because `/api/auth/login` always returns a truthy `payload.redirectTo`, which takes precedence (`payload.redirectTo || ...`). If `redirectTo` is ever omitted or changed to respect `nextPath`, open redirect becomes immediately exploitable.
- **Steps to Reproduce:** Visit `/login?next=//example.com`; if `payload.redirectTo` is absent, `window.location.href` navigates to `https://example.com`.
- **Impact:** Phishing redirect after legitimate staff sign-in if `redirectTo` fallback is ever triggered.
- **Suggested Fix:** Validate `nextPath` strictly with `nextPath.startsWith("/") && !nextPath.startsWith("//") && !nextPath.startsWith("/\\")`.

---

#### MED-07 — `record_kitchen_preparation` Locks Ingredients in Non-Deterministic Order (Deadlock Risk)
- **Severity:** Medium | **Category:** Concurrency / Inventory | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000002_functions_and_triggers.sql:337-345, 374-386`
- **Details:** `record_kitchen_preparation` locks rows in `public.ingredients` via `SELECT ... FOR UPDATE` in arbitrary recipe-ingredient iteration order. If two kitchen staff simultaneously tap `"Start cooking"` on two orders whose recipes share Ingredient A and Ingredient B in opposite order, PostgreSQL raises a deadlock error (`40P01`).
- **Steps to Reproduce:** Concurrently execute `record_kitchen_preparation` on two orders whose recipes reference overlapping ingredients in different row orders.
- **Impact:** Spurious `"deadlock detected"` errors during peak dinner rush on the Kitchen Display.
- **Suggested Fix:** Add `ORDER BY ri.ingredient_id` (and pre-lock all required `ingredient_id`s across recipe + add-ons in ascending `id` order before iterating) inside `record_kitchen_preparation`.

---

#### MED-08 — Missing Double-Submit Guards & Destructive Confirmation Prompts Across Several Modules
- **Severity:** Medium | **Category:** Concurrency / Reliability & UX | **Status:** Confirmed
- **File & Line:**
  - `src/app/staff/page.tsx:37-46` (role `<select>` changes role immediately on `onChange` with no confirmation modal and no `busy` guard)
  - `src/app/settings/page.tsx:136-143` (`allow_negative_stock` checkbox saves with no confirmation warning)
  - `src/app/inventory/counts/page.tsx:41-79` (stock adjustment executes immediately with no confirmation modal and no `busy` lock)
  - `src/app/inventory/wastage/page.tsx:66-127` (wastage submission has no confirmation modal and no `busy` lock)
  - `src/app/reservations/page.tsx:64-131` (creating/cancelling reservations has no `submitting` lock; double-click can create duplicate booking or clash; cancelling a reservation unconditionally sets table to `'available'` even if another guest is currently seated there!)
  - `src/app/recipes/page.tsx:83-87` (deleting a recipe ingredient has no confirmation and ignores `{ error }`)
  - `src/app/menu/page.tsx:52-56, 58-76` (`toggleAvailability` ignores `{ error }`, no `submitting` lock on create)
  - `src/app/riders/page.tsx:85-104` (Add rider has no `submitting` lock)
  - `src/app/suppliers/page.tsx:43-65` (Add supplier has no `submitting` lock)
- **Steps to Reproduce:** Double-click submit buttons on `/reservations`, `/inventory/wastage`, `/inventory/receiving`, `/suppliers`, `/riders`, or accidentally tap a role dropdown on `/staff` on a tablet.
- **Impact:** Duplicate database rows, unintended privilege escalation/demotion from an accidental tap on `/staff`, or freeing an occupied table when cancelling an unrelated future reservation (`reservations/page.tsx:125-126`).
- **Suggested Fix:** Add `submitting`/`busy` disabled states on all mutation forms, add confirmation modals for staff role change, wastage, stock adjustment, cancel, delete, and allowing negative stock, and check active orders before `reservations/page.tsx` sets a table to `'available'`.

---

#### MED-09 — Offline Queue & Catalog Store Sensitive Customer Data Unencrypted in `localStorage` and Lack Multi-Tab Lock
- **Severity:** Medium | **Category:** Security / Concurrency | **Status:** Confirmed
- **File & Line:** `src/lib/offline/syncQueue.ts:12-13, 121-168, 179-335`
- **Details:**
  - `bb_offline_queue_v1` stores full customer names, phone numbers, delivery addresses, and digital payment references in plaintext `localStorage`, which persists across staff sign-outs (`/api/auth/logout` never clears it!).
  - `syncInProgress` (`line 179`) is an in-memory variable scoped to a single browser tab. If two tabs on the same tablet come back online simultaneously, both run `syncOfflineQueue()` at the same time; because the random `orderNumber` isn't inserted until the first `INSERT` completes, both can race and duplicate `order_items`/`payments` or fail mid-sync.
  - `syncOfflineQueue()` runs **no role check** before uploading — if a `cashier` queues orders offline, logs out, and a `rider` logs in on the same shared tablet, the queue tries to sync under the rider's session and marks all orders `failed` (which the rider can delete via the `Remove` button in `OfflineSyncBar.tsx:194`!).
- **Steps to Reproduce:** Queue an offline order in tab 1, open tab 2, reconnect internet — both tabs trigger `online` and invoke `syncOfflineQueue()` concurrently.
- **Impact:** Cross-user data exposure on shared restaurant tablets, race-condition sync failures, and accidental deletion of queued orders by another role.
- **Suggested Fix:** Scope offline queue keys by `userId` (or require matching staff role before syncing/clearing), use `navigator.locks.request("bb-offline-sync", ...)` for cross-tab locking, and clear catalog/queue caches appropriately on sign-out (warning if unsynced orders remain).

---

#### MED-10 — Reservations Timezone Hardcodes `+05:00` and Uses Local UTC Date (`toISOString().slice(0,10)`)
- **Severity:** Medium | **Category:** Order Flows / Reliability | **Status:** Confirmed
- **File & Line:** `src/app/reservations/page.tsx:28, 69`; `src/app/inventory/receiving/page.tsx:33`
- **Details:** `new Date().toISOString().slice(0, 10)` uses UTC date, **not** `Asia/Karachi` (`UTC+5`). Between midnight and 05:00 AM Pakistan time (late-night dinner service), default reservation dates and purchase dates default to **yesterday**!
- **Steps to Reproduce:** Open `/reservations` or `/inventory/receiving` between 00:00 and 04:59 PKT and inspect the prefilled date input.
- **Impact:** Late-night staff accidentally book reservations or log purchases on the wrong date.
- **Suggested Fix:** Extract a shared `getKarachiDateKey(date)` utility using `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" })` and use it for all default date inputs.

---

#### MED-11 — `reservations/page.tsx` Creates Table Status Conflict on Future Bookings
- **Severity:** Medium | **Category:** Order Flows | **Status:** Confirmed
- **File & Line:** `src/app/reservations/page.tsx:107, 125-126`
- **Details:** Creating a reservation for next week immediately runs `UPDATE restaurant_tables SET status = 'reserved'`, even if guests are currently eating at that table right now! Similarly, cancelling any reservation immediately sets `restaurant_tables.status = 'available'`, overwriting `'occupied'` or `'cleaning'`.
- **Steps to Reproduce:** Have an occupied Table T2, create a reservation for T2 for tomorrow evening on `/reservations` → `restaurant_tables.status` is overwritten from `'occupied'` to `'reserved'`.
- **Impact:** Floor view state corruption during busy service.
- **Suggested Fix:** Do not blindly mutate `restaurant_tables.status` when booking or cancelling future reservations; compute imminent reserved status (within 2 hours in `Asia/Karachi`, as `/tables` already does) and only mark `'available'` if the table has no active order and is currently `'reserved'`.

---

### LOW FINDINGS

#### LOW-01 — Receipt Reprint Counter Race & Missing Prominent Paid / Collect Header
- **Severity:** Low | **Category:** Reliability & UX / Money | **Status:** Confirmed
- **File & Line:** `src/app/orders/[id]/receipt/page.tsx:39-48, 72-100`
- **Details:** `handlePrint()` increments `reprint_count` via client read-modify-write without updating local `order` state (so printing twice without reload writes `1` twice instead of `2`) and ignores `{ error }`. Additionally, the receipt does not display a large top banner (`PAID` vs `COLLECT Rs [balance]`) as previously specified in the UI simplification rules.
- **Suggested Fix:** Use a small atomic RPC `increment_receipt_reprint(p_order_id)` that returns the updated count, update local state before `window.print()`, and add the large top payment status banner.

---

#### LOW-02 — Redundant `supabase.auth.getUser()` + `profiles` Queries Across Components on Every Page Load
- **Severity:** Low | **Category:** Performance | **Status:** Confirmed
- **File & Line:** `src/components/AppShell.tsx:150-165`; `src/components/SectionTabs.tsx:21-33`; `src/app/orders/page.tsx:226-238`; `src/app/deliveries/page.tsx:113-128`
- **Details:** `AppShell`, `SectionTabs`, and individual pages (`orders`, `deliveries`) each independently call `supabase.auth.getUser()` and `SELECT role FROM profiles` on mount — producing 3 duplicate auth + profile round-trips on every page navigation (especially slow on 3G/4G mobile connections for riders).
- **Suggested Fix:** Provide a React Context (`StaffAuthProvider`) in `AppShell` (or RootLayout) that fetches the user + profile once and exposes `{ user, profile, role }` to `SectionTabs` and child pages.

---

#### LOW-03 — Missing Composite Database Indexes & Over-Fetching on Hot Queries
- **Severity:** Low | **Category:** Performance | **Status:** Confirmed
- **File & Line:** `supabase/migrations/20261221000001_initial_schema.sql:762-800`; `src/app/kitchen/page.tsx:125-130`; `src/app/deliveries/page.tsx:130-146`; `src/app/orders/page.tsx:251-265`
- **Details:**
  - `order_status_history` is queried by `WHERE field_changed = 'kitchen_board' ORDER BY created_at DESC` on every Kitchen Board refresh (`kitchen/page.tsx:128`), but only `(order_id, created_at DESC)` is indexed — causing sequential scans as history grows.
  - `rider_assignments` is frequently queried with `WHERE is_current = true` (`orders/page.tsx:261`, `deliveries/page.tsx:139`, `riders/settlements/page.tsx:78`), but has no partial index `WHERE is_current = true`.
  - `payments` is queried with `ORDER BY paid_at DESC` on Dashboard, Payments, and Reports, but `paid_at` is unindexed.
  - `deliveries/page.tsx:142` and `orders/page.tsx:263` fetch **all** historical rows from `payments` and `rider_assignments` without filtering by the loaded `order_id`s!
- **Suggested Fix:** Add composite/partial indexes:
  - `idx_order_status_history_field_created ON public.order_status_history (field_changed, created_at DESC)`
  - `idx_rider_assignments_current ON public.rider_assignments (order_id, rider_id) WHERE is_current = true`
  - `idx_payments_paid_at ON public.payments (paid_at DESC)`
  - Filter `payments` and `rider_assignments` queries by `.in("order_id", loadedOrderIds)`.

---

#### LOW-04 — Accessibility Gaps in Shared `Modal`, Forms, and Status Badges
- **Severity:** Low | **Category:** Reliability & UX | **Status:** Confirmed
- **File & Line:** `src/components/ui/DataTableStates.tsx:66-103`; `src/app/tables/page.tsx`
- **Details:**
  - The shared `Modal` component lacks `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, Escape-to-close keyboard handling, click-outside backdrop dismissal, and focus trapping/restoration.
  - Several legacy pages (`reservations`, `inventory/receiving`, `inventory/wastage`, `inventory/counts`, `menu`, `recipes`, `suppliers`, `staff`, `settings`) still use small `< 36px` tap targets (`py-1`, `py-1.5`) and `text-xs` tables that do not meet the 44px touch target guideline on tablets/phones.
- **Suggested Fix:** Upgrade `Modal` in `DataTableStates.tsx` with `role="dialog"`, `aria-modal="true"`, Escape handling, and focus management; standardize interactive controls to `min-h-[40px]` / `min-h-[44px]` on touch breakpoints.

---

#### LOW-05 — Kitchen Role Sees Inaccessible Inventory Tabs on `/inventory/wastage` Briefly & Unoptimized Logo Images
- **Severity:** Low | **Category:** Reliability & UX / Performance | **Status:** Confirmed
- **File & Line:** `src/components/SectionTabs.tsx:35-37`; `src/app/login/page.tsx:55`; `src/app/orders/[id]/receipt/page.tsx:83`
- **Details:**
  - `SectionTabs.tsx:35-37` renders **all** tabs (`INVENTORY_TABS`) while `role` is still `null` (before its redundant `getUser()` finishes), causing a brief flash of unauthorized Inventory tabs for Kitchen staff before they disappear.
  - `<img>` is used instead of Next.js `<Image>` for `/bella-bite-logo.png`, and `recharts` is imported eagerly on `/` (Dashboard) rather than dynamically loaded, increasing initial JS payload on the home route.
- **Suggested Fix:** Consume role from a shared Auth context so `SectionTabs` never flashes unauthorized tabs; consider `next/image` or lightweight SVG/WebP for the logo and lazy-load the chart component if bundle size becomes an issue on mobile.

---

#### LOW-06 — Hardcoded 35% Cost Multiplier for Prepared-Item Wastage Instead of Recipe Cost
- **Severity:** Low | **Category:** Inventory / Money | **Status:** Confirmed
- **File & Line:** `src/app/inventory/wastage/page.tsx:113`
- **Details:** Prepared-item wastage calculates `estimated_cost: quantity * Number(item.base_price) * 0.35` instead of summing the item's actual recipe ingredient costs.
- **Suggested Fix:** Compute actual recipe ingredient cost from `recipes` + `recipe_ingredients` + `ingredients.cost_per_base_unit` inside the proposed `record_wastage` RPC (falling back to 0 or manager input only if no recipe exists).

---

#### LOW-07 — `zod` Dependency Installed But Unused for Input Validation
- **Severity:** Low | **Category:** Security / Performance | **Status:** Confirmed
- **File & Line:** `package.json:19` (`"zod": "^4.6.7"`)
- **Details:** `zod` is included in `dependencies` (increasing install/bundle footprint) but is never imported anywhere in `src/`. Meanwhile, API route `/api/auth/login` and client forms rely on ad-hoc string/number coercion with no schema validation (e.g., negative numbers, NaN, oversized notes/strings, invalid phone formats).
- **Suggested Fix:** Either use `zod` consistently for validating `/api/auth/login` and form payloads, or remove it if server-side PostgreSQL constraints + lightweight checks are preferred.

---

## Live Read-Only Verification Results (2026-12-22)

With user approval, read-only checks were run against live Supabase project `qfmyhdyzzcsujychiuuu` (`SELECT`-only queries + Security Advisors) and live Vercel headers (`curl -sI https://bella-bites-lilac.vercel.app/login`). No data or configuration was modified.

1. **Storage `menu-images` Bucket (`HIGH`, Confirmed):** `public = true`, **`file_size_limit = null`**, **`allowed_mime_types = null`**. Any Manager/Admin can upload unlimited file sizes or arbitrary MIME types (e.g., `text/html`, `image/svg+xml`) into a publicly readable bucket. **Fix:** Set `file_size_limit` (e.g., `5242880` = 5 MB) and `allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp']`.
2. **Supabase Auth Security Advisor (`MEDIUM`, Confirmed):** **Leaked Password Protection (HaveIBeenPwned)** is currently **disabled** ([remediation docs](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)).
3. **Live DB vs. Migration Drift (`MED-05`, Confirmed):**
   - `supabase_realtime` live publication has **11 tables** (adds `order_status_history`, `reservations`, `rider_settlements`, `riders` beyond migration `002`).
   - `public.riders` has a live-only policy `"Riders availability updatable by cashier or own rider"` (`UPDATE`, `get_my_role() = 'cashier' OR profile_id = auth.uid()`) missing from migration `003`. Because it has no column restriction, a rider or cashier can modify `is_active`, `profile_id`, `phone`, or `full_name` on `riders` (not just `availability`).
   - `handle_new_user()` already has `anon_exec = false, auth_exec = false` live, whereas `generate_order_number()`, `generate_invoice_number()`, `recalculate_order_totals()`, and `convert_unit_quantity()` all have **`anon_exec = true`** live.
   - All critical RLS gaps (`orders` `WITH CHECK (is_staff())`, `payments` unrestricted `INSERT`, `rider_assignments` `FOR ALL` for riders/cashiers, broad `SELECT` policies) are **confirmed active in production**.
4. **Live Vercel Response Headers (`HIGH-11`, Confirmed):**
   - `strict-transport-security: max-age=63072000; includeSubDomains; preload` is present (managed by Vercel).
   - **Confirmed missing:** `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`.

---

## What Still Could Not Be Checked (Unverified — Do NOT Assume Safe)

1. **Supabase Auth Public Sign-Up Toggle:** Not exposed via Postgres SQL/MCP — check manually in Supabase Dashboard → **Authentication → Sign In / Providers → Email** and verify **"Allow new users to sign up"** is **OFF** (`CRIT-01`).
2. **Vercel Production Environment Variables:** Check manually in Vercel Dashboard → Project → **Settings → Environment Variables** that no secret key (`SUPABASE_SERVICE_ROLE_KEY`, etc.) has a `NEXT_PUBLIC_` prefix.
3. **Runtime JWT Policy Tests Against Local/Staging Supabase:** Not executed (requires local Docker Supabase stack with test accounts per role).
4. **Production Query Plans (`EXPLAIN ANALYZE`):** Not run against production workload.

---

## Recommended Remediation Order (Awaiting Your Approval)

No changes have been made yet. Once you approve, the safest fix sequence is:

1. **Phase 1 — Emergency Security Lockdown (DB Migration + Auth):**
   - Disable public signups in Supabase Auth + harden `handle_new_user()` (`CRIT-01`).
   - Patch all 4 `SECURITY DEFINER` RPCs + `/api/auth/login` + `middleware.ts` to enforce `is_active = true` and server-side role routing (`CRIT-05`, `CRIT-07`).
   - Lock down `payments` INSERT, `orders`/`order_items` UPDATE/DELETE, `rider_assignments` `FOR ALL`, `profiles` self-update, and overbroad `SELECT` RLS (`CRIT-02`, `CRIT-03`, `CRIT-04`, `HIGH-01`, `HIGH-02`, `MED-05`).
   - Remove `supabase/reset_test_data.sql` (`CRIT-08`).
2. **Phase 2 — Atomic Financial & Operational RPCs:**
   - Server-side RPCs for `create_order`, `add_order_item`, `record_order_payment`, `record_rider_delivery`, `collect_rider_cash`, `move_table_orders`, `record_wastage`, and `cancel_order` (`CRIT-03`, `CRIT-06`, `HIGH-04`, `HIGH-05`, `HIGH-06`, `HIGH-08`, `HIGH-09`, `HIGH-10`, `MED-01`, `MED-04`, `MED-07`).
   - Wire `/inventory/receiving` and `/inventory/counts` to their existing RPCs (`HIGH-07`).
   - Fix `/payments` filtering so dine-in & takeaway digital payments can be verified (`HIGH-03`).
3. **Phase 3 — Hardening, Reliability & Performance:**
   - Security headers in `next.config.ts`, login rate limiting, CSV formula sanitization, `/login` redirect validation, `vitest` upgrade (`HIGH-11`, `HIGH-12`, `HIGH-13`, `MED-06`).
   - Fix Dashboard/Reports date filtering & row limits, offline queue UUID idempotency + tab lock, Karachi timezone helper, confirmation modals, composite DB indexes, and shared Auth context (`MED-03`, `MED-08`–`MED-11`, `LOW-01`–`LOW-07`).
