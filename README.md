# Satvegik — Nut & Seed Butter E-Commerce Website

A production-oriented single-page storefront for **Satvegik**, a brand of stone-ground,
savoury, gourmet nut and seed butters. The site covers the full commerce journey —
catalogue browsing, cart, authenticated checkout with online payment, order tracking,
transactional email — plus a **built-in admin panel** for running the shop.

- **Stack:** React 19 + Vite 8, React Router 7, Tailwind CSS 3, Supabase (Postgres + Auth + Storage + Edge Functions)
- **Payments:** PhonePe
- **Shipping / fulfilment:** Shiprocket
- **Email:** Resend
- **Hosting:** Firebase Hosting (config in `firebase.json`); `vercel.json` kept for Vercel deploys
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
firebase.json              Firebase Hosting config (SPA rewrite, cache headers)
.firebaserc                Firebase project id
vercel.json                SPA rewrites (Vercel)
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

## Supabase Edge Functions

| Function | Purpose |
| --- | --- |
| `create-checkout-session` | Builds a checkout session from the cart |
| `create-phonepe-payment` | Starts a PhonePe payment |
| `verify-phonepe-payment` | Verifies payment on return to the success page |
| `phonepe-webhook` | Server-to-server payment confirmation |
| `estimate-shipping` | Shiprocket shipping estimate by pincode |
| `track-shipment` | Shipment tracking lookup |
| `retry-failed-operations` | Cron-driven retry of failed payments, Shiprocket syncs and emails (`x-cron-secret` header) |

Shared helpers live in `supabase/functions/_shared/` (`phonepe.ts`,
`shiprocket.ts`, `fulfillment.ts`, `email.ts`, `cors.ts`).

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

## Testing

Vitest with jsdom, globals enabled and `src/test/setup.js` as the setup file;
`src/test/supabaseMock.js` stubs the Supabase client. Existing suites cover
auth, checkout and payment APIs, the order timeline component, the Shiprocket
helper and production-reliability migration behaviour.

## Deployment

The site is deployed to **Firebase Hosting**.

> **Build-time credentials.** Vite inlines `VITE_*` variables into the bundle at
> build time, and Firebase Hosting has no runtime environment variables. A build
> run without a populated `.env` ships a bundle with no Supabase credentials, and
> every data-backed page — shop, product, cart, orders — renders
> "could not be loaded right now". Changing an environment value therefore
> requires a rebuild *and* a redeploy; editing it anywhere else has no effect.

First-time setup:

```bash
npm install -g firebase-tools
```

```bash
firebase login
```

Set your project id in `.firebaserc` (replace `REPLACE_WITH_YOUR_FIREBASE_PROJECT_ID`),
or let the CLI write it for you:

```bash
firebase use --add
```

Every deploy:

```bash
cp .env.example .env   # first time only, then fill in the values
```

```bash
npm run build
```

```bash
firebase deploy --only hosting
```

`firebase.json` serves `dist/`, rewrites every path to `/index.html` so deep links
such as `/shop`, `/admin` and `/orders/:id` survive a direct visit or refresh,
caches hashed assets in `/assets/**` for a year, and marks `index.html`
`no-cache` so a redeploy is picked up immediately.

After deploying to a new domain, add it to **Supabase > Authentication > URL
Configuration** and set `VITE_APP_URL` to match, or OAuth sign-in and
password-reset links will redirect to the wrong origin.

If you build in CI, set the `VITE_*` variables in the CI environment — your local
`.env` is git-ignored and will not be present there.

### Vercel

`vercel.json` rewrites every path to `/index.html` for the same SPA routing. Set
the `VITE_*` variables in the Vercel project settings and redeploy, since they are
baked in at build time there too.

### Backend

The Supabase side — migrations, seed data, Edge Function deployment, secrets,
PhonePe webhook configuration, Resend domain verification, cron scheduling and
reliability notes — is covered in [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Design system

Tailwind with a Material-style token palette in `tailwind.config.js`
(primary `#33210d`, secondary `#7c5639`, surface `#fff9ef`, plus full
container/variant/fixed ramps and dark-mode class support). Typography uses
Noto Serif with Material Symbols Outlined for icons, both loaded in
`index.html`.
