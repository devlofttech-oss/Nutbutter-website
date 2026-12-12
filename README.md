# Satvegik — Nut & Seed Butter E-Commerce Website

A production-oriented single-page storefront for **Satvegik**, a brand of stone-ground,
savoury, gourmet nut and seed butters. The site covers the full commerce journey —
catalogue browsing, cart, authenticated checkout with online payment, order tracking,
transactional email — plus a **built-in admin panel** for running the shop.

- **Stack:** React 19 + Vite 8, React Router 7, Tailwind CSS 3, Firebase (Firestore + Auth + Cloud Storage + Cloud Functions)
- **Payments:** PhonePe
- **Shipping / fulfilment:** Shiprocket
- **Email:** Resend
- **Frontend hosting:** Vercel (`vercel.json`)
- **Backend:** Firebase — Firestore, Auth, Cloud Storage, Cloud Functions (`firebase.json`)
- **Tests:** Vitest + React Testing Library (jsdom)

---

## Table of contents

- [Brand and business details](#brand-and-business-details)
- [Features](#features)
- [Admin panel](#admin-panel)
- [Routes](#routes)
- [Project structure](#project-structure)
- [Data layer](#data-layer)
- [Supabase Edge Functions](#supabase-edge-functions)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Testing](#testing)
- [Deployment](#deployment)
- [Design system](#design-system)

---

## Brand and business details

Defined in `src/data/constants.js`:

| Field | Value |
| --- | --- |
| Brand | Satvegik |
| Tagline | Stone-Ground \| Savoury \| Gourmet \| Home-Grown |
| Email | satvegik@gmail.com |
| Phone | +91 9607195225 |
| Address | Satvegik production studio, India |
| Instagram | https://www.instagram.com/satvegik |

Product range includes classic butters (Almond, Cashew, Peanut) and savoury/gourmet
variants such as Masala Peanut, Peri Peri Almond, Herby Cashew, Zesty Cacao Almond,
Royal Pistachio, Hazelnut Nutella, Minty Pumpkin Seed and Omega Seed butter
(product imagery in `img/`). Live catalogue data is served from Supabase; the
constants file provides brand copy and static fallbacks.

Customer-facing content is data-driven via `src/data/`: `heroSlides.js`,
`aboutData.js`, `blogData.js` (recipes), `faqData.js`, `policyData.js`,
`contactData.js`, `checkoutData.js`, `cartData.js`.

## Features

**Storefront**
- Home page with hero carousel, brand story, mission/vision, process section,
  quality promise, use-case sections (breakfast, dessert, gym, kids) and a
  first-visit welcome popup
- Shop with category tabs, product cards, product detail pages by slug or id
  (ingredients and nutrition data included), related products and reviews
- About, Recipes/Blog, Contact (with map section and contact form), FAQ
  (accordion, category nav, CTA)
- Policy pages: Privacy, Terms, Shipping, Refund — reachable at both
  `/<policy>` and `/policies/<policy>`
- Floating WhatsApp button and WhatsApp CTA
- SEO meta component, scroll-to-top, skeleton loaders, error boundary,
  toast notifications

**Accounts and auth** (Supabase Auth)
- Email/password sign-up and login, Google OAuth, auth callback handling
- Forgot-password and reset-password flows (custom email template in
  `supabase/email-templates/password-reset.html`)
- Account page, order history and order detail with an order timeline
- `ProtectedRoute` guards customer-only pages

**Cart and checkout**
- Server-persisted cart (`cart_items`) via `CartProvider`
- Checkout form with delivery options, payment options, shipping estimation by
  pincode, coupon support and an order summary
- PhonePe payment creation, verification and webhook handling
- Payment success/failure pages
- Shiprocket order creation, AWB assignment and shipment tracking
- Idempotent order-confirmation and shipping emails via Resend (`email_events`)

## Admin panel

**Yes — the project ships a complete admin panel.** It lives inside the same React
app under `/admin`, is lazy-loaded, and is gated by `src/components/AdminRoute.jsx`:

1. The visitor must be signed in (otherwise redirected to `/login`).
2. Their user id must have a row in the `admin_roles` table (otherwise redirected to `/`).
3. Row-Level Security policies in `supabase/migrations/202605010004_admin_security_coupons_messages.sql`
   enforce the same rule server-side through an `is_admin()` SQL function, so
   admin data is protected even outside the UI.

Admin UI (`src/pages/admin/`, shared chrome in `src/components/AdminLayout.jsx`,
data access in `src/api/adminApi.js`):

| Page | Route | Capabilities |
| --- | --- | --- |
| Dashboard | `/admin` | Product count, order count, total revenue, open messages, active coupons, 5 most recent orders |
| Products | `/admin/products` | Create / edit / delete products — name, slug, SKU, category, price, stock, description, badge, featured and active flags, main image plus gallery URLs, image upload to the `product-images` Supabase Storage bucket |
| Orders | `/admin/orders` | Search orders; view items, totals, courier/AWB and shipment state; change status across `pending → paid → processing → shipped → delivered / cancelled` |
| Customers | `/admin/customers` | Customer list with phone, order count and total spend |
| Messages | `/admin/messages` | Read contact-form submissions and mark them resolved |
| Coupons | `/admin/coupons` | Create / edit coupons — code, percent or fixed discount, expiry date, usage limit, active flag, usage counter |

### Granting the first admin

After the user signs up, insert their Supabase user id into `admin_roles`:

```sql
insert into public.admin_roles (user_id, role)
values ('USER_UUID_HERE', 'admin');
```

## Routes

| Route | Page | Access |
| --- | --- | --- |
| `/` | Home | Public |
| `/about` | About | Public |
| `/blog` | Recipes / blog | Public |
| `/shop` | Shop | Public |
| `/product`, `/product/:slug` | Product detail | Public |
| `/cart` | Redirects to `/shop` | Public |
| `/checkout` | Checkout | Public |
| `/login`, `/signup` | Auth | Public |
| `/forgot-password`, `/reset-password` | Password recovery | Public |
| `/auth/callback` | OAuth callback | Public |
| `/logout` | Sign out | Public |
| `/contact`, `/faq` | Contact, FAQ | Public |
| `/privacy-policy`, `/terms`, `/shipping-policy`, `/refund-policy` (and `/policies/*`) | Policies | Public |
| `/account` | Profile | Signed in |
| `/orders`, `/orders/:orderId` | Order history and detail | Signed in |
| `/payment/success`, `/payment/failed` | Payment result | Signed in |
| `/admin`, `/admin/products`, `/admin/orders`, `/admin/customers`, `/admin/messages`, `/admin/coupons` | Admin panel | Admin only |
| `*` | 404 | Public |

## Project structure

```
index.html                 Vite entry document
src/
  main.jsx                 React root, providers
  App.jsx                  Route table
  pages/                   Storefront, auth and account pages
    admin/                 Admin panel pages
  components/              UI components (Header, Footer, admin layout, forms, sections)
  providers/               AuthSessionProvider, CartProvider, ToastProvider
  api/                     Supabase data access (product, cart, checkout, payment, order, shipping, auth, account, admin)
  lib/                     Supabase client and table-name map
  data/                    Static content and brand constants
  config/env.js            Typed access to Vite env vars
  styles/global.css        Tailwind entry
  test/                    Vitest setup and Supabase mock
supabase/
  migrations/              SQL schema, RLS policies, functions
  functions/               Deno Edge Functions
  email-templates/         Supabase Auth email templates
  seed.sql                 Starter categories and products
assets/, img/, public/     Logo, popup media, product and lifestyle imagery
tailwind.config.js         Design tokens
firebase.json              Firebase backend config (Firestore, Storage, Functions)
firestore.rules            Security rules (port of the Supabase RLS policies)
firestore.indexes.json     Composite indexes for the product and order queries
storage.rules              Product-image bucket rules
.firebaserc                Firebase project id
functions/                 Cloud Functions (Node 20 + TypeScript)
.env.example               Frontend environment template
DEPLOYMENT.md              Full deployment runbook
```

## Data layer

Supabase Postgres tables (see `supabase/migrations/`, names mapped in
`src/lib/supabase/tables.js`):

`profiles`, `addresses`, `categories`, `products`, `reviews`, `cart_items`,
`checkout_sessions`, `checkout_session_items`, `orders`, `order_items`,
`order_timeline_events`, `payments`, `shipments`, `coupons`, `contact_messages`,
`admin_roles`, `email_events`, `phonepe_webhook_events`.

Database functions: `is_admin`, `create_profile_for_new_user`,
`create_order_number`, `add_order_timeline_event`, `finalize_paid_checkout_session`
(atomically validates and decrements inventory and creates exactly one order per
checkout session), `refresh_product_review_stats`, `set_updated_at`.

## Cloud Functions

| Function | Kind | Purpose |
| --- | --- | --- |
| `createCheckoutSession` | callable | Builds a checkout session from the cart |
| `estimateShipping` | callable | Shiprocket shipping estimate by pincode |
| `createPhonePePayment` | callable | Starts a PhonePe payment |
| `verifyPhonePePayment` | callable | Verifies payment on return to the success page |
| `phonePeWebhook` | HTTP | Server-to-server payment confirmation (signed body) |
| `trackShipment` | callable | Shipment tracking lookup |
| `retryFailedOperations` | scheduled | Every 15 minutes: retries failed payments, Shiprocket syncs and emails |
| `syncAdminClaim` | Firestore trigger | Mirrors `admin_roles` into the `admin` custom auth claim |

Shared helpers live in `functions/src/` (`phonepe.ts`, `shiprocket.ts`,
`fulfillment.ts`, `email.ts`, `finalizeCheckout.ts`).

`phonePeWebhook` is a raw HTTP function because PhonePe posts a signed body that
a callable function would not receive; point `PHONEPE_CALLBACK_URL` at its URL.
`retryFailedOperations` is driven by Cloud Scheduler, so the old `CRON_SECRET`
shared secret is gone — only Google can invoke it.

## Getting started

```bash
npm install
```

```bash
cp .env.example .env   # if present; otherwise create .env with the vars below
```

```bash
npm run dev
```

The app runs without Supabase credentials but commerce features are disabled —
`isSupabaseConfigured` in `src/config/env.js` is false and Supabase-backed calls
will not run. For the full experience, create a Supabase project, apply the
migrations, run `supabase/seed.sql`, and deploy the Edge Functions as described in
[`DEPLOYMENT.md`](DEPLOYMENT.md).

## Environment variables

Frontend (`.env`, read through `src/config/env.js`):

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_APP_URL=
```

Edge Function secrets (set in Supabase, never in the frontend): the
`SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_URL`, the `PHONEPE_*`, `SHIPROCKET_*`
and `RESEND_API_KEY` / `EMAIL_FROM` / `EMAIL_FROM_NAME` / `SUPPORT_EMAIL`
values, and `CRON_SECRET`. The complete list, including optional PhonePe auth
overrides and Shiprocket fulfilment modes, is in [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Preview the production build |
| `npm run test` | Run the Vitest suite once |
| `npm run test:watch` | Watch mode |
| `npm run test:coverage` | Coverage report (text + HTML) |
| `npm run test:rules` | Firestore security-rules suite (needs the emulator running) |

## Testing

```bash
npm run test
```

Security rules have their own suite, which needs the emulator:

```bash
npx firebase emulators:start --only firestore --project demo-satvegik
```

```bash
npm run test:rules
```

It asserts the ported RLS behaviour: anonymous reads of active products,
inactive products hidden, cart and orders scoped to their owner, coupons and
contact messages admin-only, checkout sessions server-only, and clients unable
to create orders.

Vitest with jsdom, globals enabled and `src/test/setup.js` as the setup file;
`src/test/supabaseMock.js` stubs the Supabase client. Existing suites cover
auth, checkout and payment APIs, the order timeline component, the Shiprocket
helper and production-reliability migration behaviour.

## Deployment

The frontend deploys to **Vercel**; the backend runs on **Firebase**.

> **Build-time credentials.** Vite inlines `VITE_*` variables into the bundle at
> build time. A build run without a populated `.env` ships a bundle with no
> Firebase credentials, and every data-backed page renders "could not be loaded
> right now". Changing an environment value requires a rebuild and a redeploy.

### Frontend (Vercel)

Set the `VITE_FIREBASE_*` variables and `VITE_APP_URL` in the Vercel project
settings, then deploy. `vercel.json` pins the Vite build, rewrites every path to
`/index.html` for client-side routing, and caches hashed assets immutably.

### Backend (Firebase)

```bash
npm install -g firebase-tools && firebase login
```

Set your project id in `.firebaserc`, then deploy:

```bash
firebase deploy --only firestore:rules,firestore:indexes,storage
```

```bash
cd functions && npm install && npm run deploy
```

Cloud Functions require the **Blaze** plan. Set the backend secrets before
deploying — these are server-side only and never go in `.env`:

```bash
firebase functions:config:set   # or use Secret Manager / the console
```

`FRONTEND_URL`, `PHONEPE_BASE_URL`, `PHONEPE_AUTH_BASE_URL`, `PHONEPE_TOKEN_URL`,
`PHONEPE_CLIENT_ID`, `PHONEPE_CLIENT_SECRET`, `PHONEPE_CLIENT_VERSION`,
`PHONEPE_CALLBACK_URL`, `PHONEPE_CALLBACK_USERNAME`, `PHONEPE_CALLBACK_PASSWORD`
or `PHONEPE_SALT_KEY` and `PHONEPE_SALT_INDEX`, `SHIPROCKET_BASE_URL`,
`SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`, `SHIPROCKET_PICKUP_POSTCODE`,
`SHIPROCKET_PICKUP_LOCATION`, `SHIPROCKET_CHANNEL_ID`,
`SHIPROCKET_DEFAULT_WEIGHT_KG`, `SHIPROCKET_PACKAGE_LENGTH_CM`,
`SHIPROCKET_PACKAGE_BREADTH_CM`, `SHIPROCKET_PACKAGE_HEIGHT_CM`,
`SHIPROCKET_FULFILLMENT_MODE`, `SHIPROCKET_SKIP_AWB_ASSIGNMENT`,
`RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `SUPPORT_EMAIL`.

Set `SHIPROCKET_FULFILLMENT_MODE=order_only` for live checkout tests: the
Shiprocket order is created but no AWB is assigned, so the wallet is not charged.

Run the whole stack locally against emulators:

```bash
firebase emulators:start
```

### Granting admin access

Admin status is a custom auth claim, mirrored from the `admin_roles` collection
by the `syncAdminClaim` function. Create a document whose id is the user's uid:

```
admin_roles/{uid}  ->  { role: "admin" }
```

The claim is applied on the next token refresh; `isCurrentUserAdmin` forces one,
so the user does not need to sign out and back in.

## Migrating from Supabase

The `supabase/` directory is kept as the source of truth for the old schema and
as the reference for these scripts. Run them in order.

**1. Users first.** Firebase normally mints a new uid per user, which would
orphan every `user_id` in orders, profiles and cart items. `importUsers` lets us
set the uid explicitly, so each account keeps its Supabase uuid and all foreign
keys stay valid. Supabase stores bcrypt hashes, which Firebase imports directly,
so existing passwords keep working.

Export the auth table, which PostgREST does not expose:

```bash
psql "$DATABASE_URL" -At -c "select json_agg(row_to_json(u)) from (select id, email, encrypted_password, email_confirmed_at, phone, raw_user_meta_data, created_at from auth.users) u;" > users.json
```

```bash
GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/migrate-users.mjs users.json --dry-run
```

**2. Then the data.** Document ids reuse the Postgres uuids, and the relational
tables fan out into the subcollections the app reads.

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/migrate-to-firestore.mjs --dry-run
```

Both scripts take `--dry-run`; the data one also takes `--only=products,orders`.
Deploy functions before migrating, so `syncAdminClaim` catches the `admin_roles`
writes and grants the admin claims.

### Seeding a fresh project instead

To get the storefront working without migrating anything:

```bash
GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/seed-firestore.mjs
```

This writes the 3 categories and 6 products from `scripts/seed-data.json`,
extracted from the original `supabase/seed.sql`. It is idempotent — documents are
keyed by slug.

## Design system

Tailwind with a Material-style token palette in `tailwind.config.js`
(primary `#33210d`, secondary `#7c5639`, surface `#fff9ef`, plus full
container/variant/fixed ramps and dark-mode class support). Typography uses
Noto Serif with Material Symbols Outlined for icons, both loaded in
`index.html`.
