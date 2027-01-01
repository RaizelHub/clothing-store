# Studio — Fashion Commerce Platform

A full-stack luxury minimalist apparel storefront and operations suite built with **React**, **TypeScript**, **Django REST Framework**, and **PostgreSQL**. Engineered for clean domain modeling, concurrency-safe checkout, modular third-party providers (PayMongo, Cloudinary, Resend/SMTP), and production-grade security.

---

## Live Demo

- **Storefront URL**: `https://studio-storefront.example.com` *(placeholder — replace with deployed Vercel / Netlify URL)*
- **API Health Endpoint**: `https://studio-api.example.com/api/health/` *(placeholder — replace with deployed Render / Railway URL)*
- **Standalone Frontend Preview**: Supports zero-backend browser mock mode (`VITE_USE_MOCKS=true`) backed by `localStorage`.

---

## Main Features

### Customer Storefront
- **Public Catalog & Discovery**: Collections, New Arrivals, Women's/Men's edits, full-text search overlay, multi-facet filtering (category, color, size, price range, in-stock), and sorting.
- **Product Detail & Variants**: Responsive color/size variant matrix, live stock counts, fit & care accordions, size guide drawer, and back-in-stock variant email subscriptions.
- **Product Comparison (`/compare`)**: Side-by-side comparison of up to 4 garments with difference highlighting, "Differences Only" toggle, live rating/pricing/stock rows, and direct variant-validated cart additions.
- **Persistent Wishlist (`/wishlist`) & Cart**: Guest session persistence (`X-Guest-Session-ID` + `localStorage`), automatic guest-to-account merge upon sign-in or registration, stock-checked Move to Bag, and atomic bulk clear.
- **Shop the Look (`/looks`)**: Curated multi-item editorial outfits with automated bundle pricing and one-click add-to-bag.
- **Verified Reviews & Ratings**: Server-verified purchase badges (`find_verifying_order`), 1–5 star distribution histograms, owner review editing/deletion, and staff moderation.
- **Checkout & Order Tracking**: Atomic inventory locking, server-side coupon/shipping/tax computation, idempotency protection, simulated portfolio checkout or PayMongo hosted checkout with webhook verification, and customer order timeline tracking & self-cancellation.

### Staff Operations Suite (`/admin`)
- **Executive Dashboard**: Revenue totals (excluding pending, cancelled, unpaid, failed, and refunded orders), 30-day KPIs, order status breakdown, top products, and low-stock/out-of-stock variant alerts.
- **Management Consoles**: Orders fulfillment & carrier tracking updates, Product & Responsive Gallery editor (Cloudinary or local storage with magic-byte/Pillow validation), Inventory Analytics & Low-Stock Monitoring (`/admin/inventory` — real-time variant KPIs, estimated stock value, configurable low-stock threshold defaulting to `10` units, search/filter/sort/pagination, inline stock adjustments triggering back-in-stock notifications, and formula-safe staff-only CSV export), Collections, Outfits, Coupons, Review Moderation, Customer CRM, and Store Settings.

#### Inventory API Endpoints (Staff Only)
- `GET /api/admin/inventory/` — Enriched variant inventory list supporting `q`, `status` (`in_stock` | `low_stock` | `out_of_stock`), `low=true`, `category`, `color`, `size`, `sort`, `threshold`, `page`, and `page_size`. Uses each variant's custom `low_stock_threshold` when set, falling back to `StoreSettings.low_stock_threshold` (default `10`). Indexed on `ProductVariant.sku` and `ProductVariant.stock`.
- `GET /api/admin/inventory/analytics/` — Aggregated product count, variant count, total available stock, in-stock/low-stock/out-of-stock counts (honoring per-variant thresholds), and estimated retail inventory value (`price_override` → `sale_price` → `base_price`). Also surfaced in `/api/admin/stats/` for the Admin Dashboard.
- `GET /api/admin/inventory/export/` — Formula-injection-safe UTF-8 CSV download of filtered inventory records with column headers, export date, and `X-Content-Type-Options: nosniff`.
- `GET /api/admin/inventory/movements/` — Paginated immutable audit trail of all stock movements (`purchase`, `cancellation`, `restock`, `adjustment`) with `product`, `variant_id`, `movement_type`, `date_from`, `date_to`, `q`, `page`, and `page_size` filters. Viewed at `/admin/inventory/history`. Deduplicated at the database level via partial unique `reference_key`.
- `GET /api/admin/inventory/adjustments/` — Immutable audit log of manual stock adjustments (previous quantity, new quantity, delta, reason, optional note, administrator, and timestamp) with `variant_id`, `reason`, `q`, and `limit` filters.
- `PATCH /api/admin/inventory/<variant_id>/` — Concurrency-safe update (`select_for_update()` + optional `expected_stock` returning `409 Conflict` on stale writes) supporting `stock`, per-variant `low_stock_threshold` (`null` resets to store default), `reason`, and `note`. Records an `InventoryAdjustment` when stock changes and preserves back-in-stock subscriber notifications.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 18, TypeScript 5.6, Vite 5.4, Tailwind CSS 3.4, TanStack Query v5, Zustand 4.5, React Hook Form, Zod, Axios, Lucide Icons |
| **Backend** | Python 3.11+, Django 5.1.2, Django REST Framework 3.15.2, SimpleJWT 5.3.1, django-cors-headers, django-environ, Gunicorn 23, WhiteNoise 6.7 |
| **Database** | PostgreSQL (`psycopg[binary] 3.2.3`) for production; SQLite for zero-config local development |
| **Integrations** | PayMongo Checkout & HMAC Webhooks, Cloudinary Image CDN + Pillow validation, Resend / SMTP / Console / Mock Email providers |

---

## System Architecture

```mermaid
flowchart LR
    Browser["React + TypeScript SPA (Vite / Vercel)"]
    Mock["Browser Mock Adapter (Optional VITE_USE_MOCKS=true)"]
    API["Django REST API (Gunicorn + WhiteNoise)"]
    DB[("PostgreSQL / SQLite")]
    Pay["PayMongo / Mock Payment Provider"]
    Media["Cloudinary / Local Media Storage"]
    Mail["Resend / SMTP / Console / Mock Email"]

    Browser -->|"HTTPS JSON + JWT + X-Guest-Session-ID"| API
    Browser -.->|"When VITE_USE_MOCKS=true"| Mock
    API -->|"ORM + select_for_update()"| DB
    API -->|"Checkout Sessions & HMAC Webhooks"| Pay
    API -->|"Validated Image Uploads"| Media
    API -->|"Fail-Safe Transactional Dispatch"| Mail
```

---

## Database Structure & Relationships

```mermaid
erDiagram
    User ||--o{ Address : owns
    User ||--o| Cart : has
    User ||--o{ WishlistItem : saves
    User ||--o{ Order : places
    User ||--o{ Review : writes

    Category ||--o{ Category : parent
    Category ||--o{ Product : classifies
    Product ||--o{ ProductVariant : has
    Product ||--o{ ProductImage : displays
    Product ||--o{ Review : receives
    Color ||--o{ ProductVariant : styles
    Size ||--o{ ProductVariant : sizes

    Collection }o--o{ Product : curates
    Outfit ||--o{ OutfitItem : composes
    Product ||--o{ OutfitItem : included_in

    Cart ||--o{ CartItem : contains
    ProductVariant ||--o{ CartItem : selected_as

    Order ||--o{ OrderItem : includes
    Coupon ||--o{ Order : discounts
    ProductVariant ||--o{ BackInStockSubscription : notifies
```

Key integrity constraints:
- `CartItem`: unique `(cart, variant)` prevents duplicate bag lines.
- `WishlistItem`: partial unique constraints `(user, product)` and `(owner_key, product)` enforce deduplication for both authenticated and guest wishlists.
- `Review`: unique `(product, user)` prevents multiple reviews per customer per item; `verified_purchase` is calculated strictly server-side from paid/fulfilled orders.
- `Order`: unique `idempotency_key` prevents duplicate order creation during network retries.
- `PaymentWebhookEvent`: unique `event_id` enforces webhook idempotency.

---

## Local Installation

### Prerequisites
- Python 3.11 and Node.js 24 match CI.

### 1. Backend Setup
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Confirm DATABASE_URL points to local SQLite before migrating or seeding.
python manage.py migrate
python manage.py seed
```

### 2. Frontend Setup
```powershell
cd ..\frontend
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

For full-stack local mode against Django, ensure `frontend/.env` sets `VITE_USE_MOCKS=false`, then start both servers:

```powershell
# Terminal 1 (backend)
cd backend
.\.venv\Scripts\python.exe manage.py runserver

# Terminal 2 (frontend)
cd frontend
npm run dev
```

Or on Windows run `.\start.ps1` (or `.\start.ps1 -Mocks` for frontend-only mock mode).

---

## Environment Variables (Placeholders Only)

### Backend (`backend/.env` / Hosting Environment)

| Variable | Description | Example / Placeholder |
| --- | --- | --- |
| `DJANGO_SECRET_KEY` | Cryptographic signing key (50+ chars required in prod) | `replace-with-random-secret-key` |
| `DJANGO_SETTINGS_MODULE` | Settings module (`development` or `production`) | `config.settings.production` |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated hostnames | `api.your-domain.com` |
| `DATABASE_URL` | PostgreSQL or SQLite connection URI | `postgres://USER:PASS@HOST:5432/DB?sslmode=require` |
| `FRONTEND_URL` | Public storefront origin for redirects & email links | `https://your-storefront.vercel.app` |
| `CORS_ALLOWED_ORIGINS` | Allowed browser origins | `https://your-storefront.vercel.app` |
| `CSRF_TRUSTED_ORIGINS` | Trusted HTTPS origins for CSRF | `https://your-storefront.vercel.app,https://api.your-domain.com` |
| `DEMO_MODE` | Protects demo accounts & isolates real customer PII from shared demo admin | `true` |
| `DEMO_ADMIN_EMAIL` | Staff email created/recognized when seeding demo admin | `admin@your-domain.example` |
| `DEMO_ADMIN_PASSWORD` | Staff password used only by `manage.py seed` | `set-via-secure-env-var` |
| `PAYMENTS_PROVIDER` | `mock` (portfolio simulator) or `paymongo` | `mock` |
| `PAYMONGO_SECRET_KEY` | PayMongo secret API key (if `paymongo`) | `sk_test_...` |
| `PAYMONGO_WEBHOOK_SECRET` | PayMongo webhook HMAC verification secret | `whsec_...` |
| `MEDIA_STORAGE_PROVIDER` | `cloudinary` (recommended in prod) or `local` | `cloudinary` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud identifier | `your-cloud-name` |
| `CLOUDINARY_API_KEY` | Cloudinary API key | `your-api-key` |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret | `your-api-secret` |
| `EMAIL_PROVIDER` | `mock`, `console`, `resend`, or `smtp` | `console` |
| `DEFAULT_FROM_EMAIL` | Sender header on transactional emails | `Studio Atelier <no-reply@your-domain.com>` |
| `RESEND_API_KEY` | Resend API key (when `EMAIL_PROVIDER=resend`) | `re_...` |

### Frontend (`frontend/.env` / Vercel / Netlify)

| Variable | Description | Example / Placeholder |
| --- | --- | --- |
| `VITE_USE_MOCKS` | `"false"` for Django API; `"true"` for browser mock DB | `false` |
| `VITE_API_URL` | Full API base URL ending in `/api` (omit in Vite dev proxy) | `https://api.your-domain.com/api` |

---

## Database Migrations & Safe Seeding

```powershell
cd backend
python manage.py migrate --no-input

# Local development seed (wipes & repopulates sample catalog, users, wishlist, and all order statuses):
python manage.py seed

# Production / staging seed (requires explicit --force safety flag and resets PostgreSQL sequences):
python manage.py seed --force
```

---

## Demo Account Instructions

### Demo Customer Account
- **Email**: `elena@example.com`
- **Password**: `password123`
- **Quick Login**: Click **Fill Elena Demo Credentials** on `/login`.
- **Included Sample Data**: Saved NYC shipping address, curated wishlist items, and realistic order history spanning `pending`, `processing`, and `delivered` lifecycle stages. Customer role is blocked from `/admin` on both frontend and backend.

### Demo Admin Account
- **Provisioning**: Admin credentials are **never shipped in frontend JavaScript**. Set `DEMO_ADMIN_EMAIL` and `DEMO_ADMIN_PASSWORD` in your backend environment before running `manage.py seed --force` (or create a dedicated superuser via `python manage.py createsuperuser`).
- **Portfolio Safeguards (`DEMO_MODE=true`)**:
  - Prevents shared demo accounts from having their passwords, emails, or credentials altered.
  - Scopes the shared demo admin view strictly to seeded/demo customer records so newly registered user data remains isolated.
  - Blocks destructive `DELETE` calls against catalog products, images, collections, outfits, coupons, and reviews.

---

## Production Deployment Guide

### Option A: Free / Low-Cost PaaS Stack (Render / Railway + Vercel / Netlify + Neon / Supabase + Cloudinary)
1. **Provision PostgreSQL** (Neon, Supabase, or Render Managed Postgres) and copy `DATABASE_URL`.
2. **Provision Cloudinary** and copy cloud name, API key, and secret (`MEDIA_STORAGE_PROVIDER=cloudinary` ensures uploaded media persists across container restarts).
3. **Deploy Backend (`backend/`)** to Render or Railway:
   - Root Directory: `backend`
   - Build Command: `pip install -r requirements.txt && python manage.py collectstatic --no-input`
   - Start Command (`Procfile`): `gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers 3 --log-file -`
   - Release Command: `python manage.py migrate --no-input`
   - Set environment variables from `backend/.env.production.example`.
   - Seed once via platform shell: `python manage.py seed --force`.
4. **Deploy Frontend (`frontend/`)** to Vercel or Netlify:
   - Root Directory: `frontend`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - SPA routing fallback is included via `frontend/vercel.json` and `frontend/public/_redirects`.
   - Set `VITE_USE_MOCKS=false` and `VITE_API_URL=https://<your-backend-domain>/api`.
5. **Domain & HTTPS**: Bind custom domains on Vercel/Netlify and Render/Railway (`SECURE_SSL_REDIRECT=true`, `SECURE_HSTS_SECONDS`, and `CSRF_TRUSTED_ORIGINS` are preconfigured in `config/settings/production.py`).

### Option B: Docker Compose (Local Staging)
```powershell
$env:DJANGO_SECRET_KEY = "replace-with-50-char-cryptographic-secret-key"
docker compose up -d --build
```

---

## Testing and continuous integration

Run each block from the repository root in a fresh PowerShell window after local setup. Close the window afterward to discard the test settings.

### Frontend

```powershell
cd frontend
$env:VITE_USE_MOCKS = "true"
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` runs every top-level `test_*.mjs` script serially using Node’s test runner. These scripts check source contracts and exercise the Vite mock storefront. They need no live API or browser. The build also checks the TypeScript project references.

### Backend

CI needs no `.env` file or repository secrets. Django requires a signing key. Generate a temporary one and set the following overrides so local database and provider settings cannot select live services.

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
$env:DJANGO_SETTINGS_MODULE = "config.settings.development"
$env:DJANGO_SECRET_KEY = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:DATABASE_URL = "sqlite:///:memory:"
$env:DEMO_MODE = "False"
$env:EMAIL_PROVIDER = "mock"
$env:PAYMENTS_PROVIDER = "mock"
$env:MEDIA_STORAGE_PROVIDER = "local"
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test
```

Django creates and discards its own test data. SQLite does not exercise PostgreSQL row locks or concurrent checkout behavior. No database server or seed step is needed.

### GitHub Actions

[CI](.github/workflows/ci.yml) runs independent frontend and backend jobs on pushes and pull requests. Each Ubuntu job has read-only repository access and a 15-minute limit. The jobs install with `npm ci` and `python -m pip install -r requirements.txt` respectively, then run the checks above. A failed command fails its job. Nothing is deployed.

### Troubleshooting

- If `npm ci` reports mismatched dependencies, check the Node version and reconcile `package.json` with `package-lock.json` using `npm install` in `frontend`. Review both files and retry `npm ci`.
- If a frontend assertion fails, run the named file directly, such as `node test_size_guide.mjs`. Check the component and related tests for conflicting assumptions.
- If Django reports missing settings, activate the virtual environment and run the entire backend block in the same shell.
- If migration checks fail, run `python manage.py makemigrations` locally with the test settings, review the generated files and rerun the checks.

### Optional production settings check

In the same backend test shell, run the deployment checks against the temporary settings.

```powershell
$env:DJANGO_ALLOWED_HOSTS = "api.example.com"
python manage.py check --deploy --settings=config.settings.production
```

---

## Security Considerations

- **No Client-Exposed Admin Secrets**: Admin login credentials are removed from frontend source; staff authorization is enforced server-side (`_require_staff`) on every `/api/admin/*` view.
- Verification and password-reset links expire after one hour. The API returns development-only links when `DEBUG=True`. See [SECURITY.md](SECURITY.md) for deployment requirements and known limitations.
- **Server-Authoritative Checkout & Payments**: Totals, coupons, shipping, and taxes are computed strictly on the server under `transaction.atomic()` + `select_for_update()`. Clients cannot override `PAYMENTS_PROVIDER=paymongo` to `"mock"`.
- **Rate Limiting & XSS/Upload Hygiene**: DRF throttling limits auth, contact, checkout, and general endpoints (`THROTTLE_*_RATE`); contact form HTML emails escape user inputs; image uploads verify leading magic bytes and Pillow image decoding (rejecting SVGs, scripts, and decompression bombs).
- **Portfolio Simulation Transparency**: When `PAYMENTS_PROVIDER=mock`, checkout and order confirmation explicitly disclose that payments are simulated and no real card charge occurred.

---

## Screenshots

| Home Editorial Hero | Product Detail & Variants | Cart Drawer |
| --- | --- | --- |
| ![Home Hero](img/01_home_hero.png) | ![Product Detail](img/05_product_detail.png) | ![Cart Drawer](img/06_cart_drawer.png) |

| Checkout Flow | Admin Analytics Dashboard | Admin Order Fulfillment |
| --- | --- | --- |
| ![Checkout Payment](img/08_checkout_payment.png) | ![Admin Dashboard](img/11_admin_dashboard.png) | ![Admin Orders](img/14_admin_orders.png) |

---

## GitHub Repository Information

- **Repository**: `https://github.com/<your-username>/studio-commerce-platform` *(replace with your repository URL)*
- **Branch Strategy**: `main` (production-ready portfolio branch)
- **License**: Portfolio & Demonstration Project
