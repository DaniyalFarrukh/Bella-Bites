# Bella Bites — Restaurant Inventory & Order Management System

A complete Next.js (TypeScript) + Tailwind CSS + Supabase (PostgreSQL, Auth, Realtime, Storage) operations system built for **Bella Bites** in Pakistan (**PKR** currency).

## Tech Stack
- **Frontend:** Next.js App Router + TypeScript + Tailwind CSS
- **Backend / Database:** Supabase PostgreSQL (no Prisma or separate DB)
- **Authentication & Security:** Supabase Auth + Row Level Security (RLS) on every table
- **Real-time Updates:** Supabase Realtime with automatic polling fallback
- **Charts:** Recharts
- **Tests:** Vitest

## Modules Included
1. **Dashboard** (`/`) — Live KPIs, 7-day sales trend, order type breakdown, inventory consumption chart, low-stock alerts, unverified Easypaisa/JazzCash counts, outstanding rider settlements
2. **Orders** (`/orders`, `/orders/new`, `/orders/[id]`) — Dine-in, takeaway, delivery; add items to open orders as separate kitchen batches; configurable GST tax; discounts
3. **Billing & Receipts** (`/orders/[id]/receipt`) — Print-friendly 80mm thermal layout; safe reprint tracking (never duplicates orders/payments)
4. **Dine-in Tables** (`/tables`) — Visual floor view (Available, Reserved, Occupied, Cleaning)
5. **Reservations** (`/reservations`) — Booking workflow with both client-side and PostgreSQL trigger overlap prevention
6. **Kitchen Display** (`/kitchen`) — Real-time board with idempotent single-shot atomic stock deduction (`record_kitchen_preparation`)
7. **Deliveries** (`/deliveries`) — Rider assignment/reassignment, dispatch & delivery timestamps
8. **Riders & Settlements** (`/riders`, `/riders/settlements`) — Rider directory, partial COD settlements, discrepancy flagging, digital payments kept separate
9. **Payment Reconciliation** (`/payments`, `/payments/followups`) — Manual Easypaisa/JazzCash/bank verification queue, duplicate transaction reference prevention, ready-to-copy reminder messages & WhatsApp drafts
10. **Inventory** (`/inventory`, `/inventory/receiving`, `/inventory/movements`, `/inventory/wastage`, `/inventory/counts`) — Automatic unit conversion (`kg ↔ g`, `l ↔ ml`), stock ledger, wastage (no double deduction on prepared items), physical stock counts
11. **Menu & Recipes** (`/menu`, `/recipes`) — Categories, variants (Small/Medium/Large), add-ons, live ingredient costing & gross profit
12. **Purchases & Suppliers** (`/purchases`, `/suppliers`)
13. **Reports** (`/reports`) — Sales, Payments, Inventory, and Rider reports with CSV export (separates sales totals from verified money received)
14. **Staff & Settings** (`/staff`, `/settings`)

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Create & Configure Supabase Project
1. Create a new Supabase project at [supabase.com](https://supabase.com).
2. In the **SQL Editor**, run these files in exact order:
   1. `supabase/migrations/20261221000001_initial_schema.sql`
   2. `supabase/migrations/20261221000002_functions_and_triggers.sql`
   3. `supabase/migrations/20261221000003_rls_policies.sql`
   4. `supabase/seed.sql` (realistic Bella Bites PKR sample dataset)
3. Copy `.env.example` to `.env.local` and fill in:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

### 3. Demo Staff Accounts Setup
In **Supabase Dashboard → Authentication → Users → Add User**, create staff accounts (e.g.):
- `admin@bellabites.pk` (set `app_metadata`: `{"role": "admin"}`)
- `manager@bellabites.pk` (set `app_metadata`: `{"role": "manager"}`)
- `cashier@bellabites.pk` (set `app_metadata`: `{"role": "cashier"}`)
- `waiter@bellabites.pk` (set `app_metadata`: `{"role": "waiter"}`)
- `kitchen@bellabites.pk` (set `app_metadata`: `{"role": "kitchen"}`)
- `rider@bellabites.pk` (set `app_metadata`: `{"role": "rider"}`)

The `on_auth_user_created` database trigger automatically creates the corresponding row in `public.profiles`. You can also change roles later in `/staff` as Admin.

### 4. Run Locally
```bash
npm run dev
```

### 5. Run Automated Tests & Build Check
```bash
npx vitest run
npx tsc --noEmit
npm run build
```

## Manual Payment Verification (Easypaisa / JazzCash)
Official merchant APIs are **not** connected by default, and no fake auto-verification is simulated.
1. Cashier/waiter selects **Easypaisa**, **JazzCash**, or **Bank Transfer** and records any customer-provided transaction reference.
2. Payment stays strictly in `pending_verification` status — order `balance_due` is not reduced yet.
3. Manager opens the official Easypaisa/JazzCash merchant portal to confirm funds actually arrived.
4. In `/payments`, manager clicks **Verify** (calls `verify_payment_record` RPC, logs `payment_verifications`, resolves follow-ups, updates order balance) or **Reject**.
5. If missing, manager clicks **Follow-up** to generate a ready-to-copy reminder in `/payments/followups` (never auto-sent).

## Future Official Payment Gateway Integration
Implement `OfficialPaymentGatewayAdapter` in `src/lib/payments/gateway.ts` once official credentials are approved:
- Easypaisa: `EASYPAISA_STORE_ID`, `EASYPAISA_HASH_KEY`
- JazzCash: `JAZZCASH_MERCHANT_ID`, `JAZZCASH_PASSWORD`, `JAZZCASH_INTEGRITY_SALT`

Keep all keys strictly server-side (never prefix with `NEXT_PUBLIC_`).

## Deployment (Vercel + Supabase)
1. Push repository to GitHub.
2. Import into Vercel and add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in Environment Variables.
3. Ensure Supabase Auth Site URL & Redirect URLs include your Vercel domain.
4. Deploy.
