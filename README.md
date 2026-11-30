# Studio Clothing Store

A full-stack clothing storefront with a React + TypeScript frontend and a Django REST Framework backend.

The current app includes:

- Product catalog, search, filters, collections, product variants, and reviews
- Cart, wishlist, coupons, shipping quotes, checkout, and order history
- PayMongo payment gateway integration with secure webhook verification and live PH payment methods (GCash, Maya, GrabPay, Cards, BPI, UnionBank)
- Cloudinary cloud media storage for product image galleries with responsive presets and local storage fallback
- Transactional email architecture (Mock, Resend, SMTP) for order confirmations, payment receipts, and dispatch notifications
- Complete compliance & legal storefront pages (Terms of Service, Privacy Policy under RA 10173, Shipping Policy, Returns & Refund Policy, Customer Care Concierge)
- Registration, JWT login, profile management, addresses, and password reset demo flows
- Admin dashboard, products, inventory, orders, customers, collections, discounts, reviews, and store settings
- A browser-local mock API for frontend-only demos


## Quick start on Windows

The repository is already configured with a seeded SQLite development database.

From this folder, run:

```powershell
.\start.ps1
```

Then open <http://127.0.0.1:5173>. Press `Ctrl+C` in the terminal to stop both servers.

The default `frontend/.env` uses the real Django API. To run the entire UI without Django data, use:

```powershell
.\start.ps1 -Mocks
```

## Demo accounts

These credentials are development fixtures only:

| Access | Email | Password |
| --- | --- | --- |
| Admin | `admin@studio.test` | `admin12345` |
| Customer | `elena@example.com` | `password123` |

Admin screens are available at <http://127.0.0.1:5173/admin> after signing in with the admin account.

## First-time setup

Requirements:

- Python 3.10 or newer
- Node.js 20 or newer

Set up Django:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python manage.py migrate
python manage.py seed
cd ..
```

Set up React:

```powershell
cd frontend
npm install
Copy-Item .env.example .env
cd ..
```

For the real local API, make sure `frontend/.env` contains:

```dotenv
VITE_USE_MOCKS=false
```

The backend defaults to SQLite when `DATABASE_URL` is empty. PostgreSQL can be used by setting a PostgreSQL `DATABASE_URL` in `backend/.env`.

## Run each service separately

Backend terminal:

```powershell
cd backend
.\.venv\Scripts\python.exe manage.py runserver
```

Frontend terminal:

```powershell
cd frontend
npm run dev
```

The Vite development server proxies `/api` requests to Django on port 8000.

## Verification & Quality Assurance

Run the automated test suite and deployment audits:

```powershell
# Backend automated tests (41 tests covering guest isolation, concurrency, auth, PayMongo, Cloudinary media, and emails):
cd backend
.\.venv\Scripts\python.exe manage.py test


# Django production settings & security check:
.\.venv\Scripts\python.exe manage.py check --deploy --settings=config.settings.production

# Frontend type analysis, linting, and optimized production build:
cd ..\frontend
npm run lint
npm run build
```

## Transactional Email System

Studio features a resilient, multi-provider transactional email system designed for high deliverability and strict operational safety.

### Providers & Configuration

Configure the active email backend via `EMAIL_PROVIDER` in `backend/.env`:

| `EMAIL_PROVIDER` | Description | Typical Use Case | Required Variables |
| --- | --- | --- | --- |
| `mock` | Stores sent emails in an in-memory outbox (`MockEmailProvider.outbox`) and logs summaries. Default safe mode. | Automated tests, CI/CD, offline development | None |
| `console` | Pretty-prints full email headers and plaintext body directly to terminal stdout. | Local manual verification without an external mail server | None |
| `resend` | Dispatches live emails via the Resend HTTP API (`https://api.resend.com/emails`). Lightweight zero-dependency transport. | Staging / Production | `RESEND_API_KEY` |
| `smtp` / `django` | Dispatches live emails via Django's core SMTP framework. | Production with custom SMTP relays (SendGrid, Mailgun, Amazon SES, Postmark) | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS` |

#### Environment Variables

```dotenv
# Transactional Email Provider Selection (mock | console | resend | smtp)
EMAIL_PROVIDER=mock
DEFAULT_FROM_EMAIL=Studio Atelier <concierge@studio-atelier.ph>

# Resend API Key (when EMAIL_PROVIDER=resend)
RESEND_API_KEY=

# Standard SMTP relay configuration (when EMAIL_PROVIDER=smtp)
EMAIL_HOST=smtp.example.com
EMAIL_PORT=587
EMAIL_HOST_USER=
EMAIL_HOST_PASSWORD=
EMAIL_USE_TLS=true
EMAIL_USE_SSL=false
EMAIL_TIMEOUT=10
```

### Event Triggers & Lifecycle

Emails are strictly triggered by real domain events across the store lifecycle:

1. **Order Confirmation (`build_order_confirmation_email`)**: Triggered immediately upon order creation at checkout. Includes order number, date, line items with variant sizes & colors, pricing breakdown (subtotal, shipping, discount, taxes, total), delivery address, and a direct link to the customer order details page.
2. **Payment Confirmation (`build_payment_receipt_email`)**: Triggered exclusively upon verified payment clearance (immediate card capture, manual staff audit note in admin, or PayMongo webhook settlement). Never dispatched for pending or failed payments.
3. **Atelier Preparation (`build_order_processing_email`)**: Triggered when order status transitions to `processing`. Notifies the customer that pieces are undergoing inspection, tailored folding, and dust-resistant packaging.
4. **Order Dispatched (`build_order_shipped_email`)**: Triggered when status transitions to `shipped`. Contains carrier name, tracking waybill number, transit estimate, and tracking link.
5. **Order Delivered (`build_order_delivered_email`)**: Triggered when status transitions to `delivered`. Confirms arrival and provides concierge fit guarantee and care advisory.
6. **Order Cancelled (`build_order_cancelled_email`)**: Triggered when an order is cancelled by the customer or staff. Explains payment release/refund scheduling and stock restoration.
7. **Password Reset (`build_password_reset_email`)**: Triggered upon requesting password reset, containing a secure reset link with 24-hour expiration.
8. **Account Verification (`build_account_verification_email`)**: Triggered upon registration or resend verification.
9. **Concierge Contact Acknowledgement (`build_contact_acknowledgement_email`)**: Triggered when customer submits an inquiry via the concierge contact form.

### Reliability & Idempotency Guarantees

- **Fail-Safe Dispatch (`dispatch_email_safely`)**: Email dispatch calls are completely isolated from database transactions. Provider errors, connection drops, or malformed email syntax will log safe warnings but will **never** roll back an order, abort a checkout submission, or return an uncaught 500 error to the client.
- **Webhook Idempotency**: Payment webhook retries check order state and webhook event records, preventing duplicate payment receipt emails.
- **Recipient Validation**: All recipient addresses are syntax-checked prior to transmission. Missing or invalid emails are skipped cleanly with structured audit logs.
- **Credential Hygiene**: Sensitive secrets, credentials, and passwords are strictly excluded from email payloads and logs.

### Testing Emails Locally

1. **Terminal Inspection (Console Mode)**:
   Set `EMAIL_PROVIDER=console` in `backend/.env`. Place an order or update an order's status in admin; the complete email layout and body will print directly in your backend console.
2. **Automated Unit Testing**:
   Run the dedicated email test suite:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe manage.py test apps.orders.tests_emails
   ```

## Production & Container Deployment

### Docker Compose
Run the entire production stack (PostgreSQL + Django API + Nginx SPA) with:

```powershell
docker compose up -d --build
```

### PaaS Deployment (Render / Railway / Heroku)
- **Backend**: Uses `backend/Procfile` with Gunicorn and automatic `release: python manage.py migrate --no-input`.
- **Static files**: Handled natively by WhiteNoise with compressed manifest storage (`collectstatic`).
- **Frontend**: Served with Nginx or static hosting (Vercel / Cloudflare Pages) with SPA routing fallback.

Useful URLs:

- Storefront: <http://127.0.0.1:5173>
- API health: <http://127.0.0.1:8000/api/health/>
- Django admin: <http://127.0.0.1:8000/admin/>

Do not use the included secret key, SQLite database, fixture passwords, or simulated payment/email flows in production.
