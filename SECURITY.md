# Security

## Report a vulnerability

Use the repository’s **Security → Report a vulnerability** form if private reporting is enabled. Otherwise, contact a maintainer privately and ask for a secure channel. Include the affected revision, the feature involved, the expected behavior, and the impact you observed with local test data. Keep credentials, tokens, customer data, and undisclosed vulnerabilities out of public issues.

## Security architecture

- The React storefront uses Django REST Framework’s JSON API. Django enforces customer ownership and staff permissions at the API boundary. Frontend route guards help with navigation.
- The API supports SimpleJWT bearer authentication with 15-minute access tokens and seven-day refresh tokens. Logout blacklists the submitted refresh token. The Django admin uses Django sessions and CSRF protection.
- Password reset and email verification use separate Django token generators with a one-hour timeout. Reset links expire after the password changes. Account links are tied to the address they were issued for. Authentication email bodies are omitted from console previews. The storefront reads tokens from URL fragments, which browsers omit from the HTTP request.
- Order status and checkout retries require the customer account that placed the order or the guest session that created it. Status responses use `Cache-Control: no-store`. Treat guest session IDs and checkout retry keys as sensitive.
- Checkout calculates prices and validates availability server-side. The PayMongo webhook validates its provider signature before processing. Product uploads are staff-only and validate image format, size and dimensions.
- Frontend mock mode simulates these flows in browser storage for local development and demos. Use synthetic data in mock mode.

## Configuration and deployment

- Use `config.settings.production` for a public deployment. Set a strong, unique `DJANGO_SECRET_KEY` through the host’s secret manager. Configure `DATABASE_URL`, explicit `DJANGO_ALLOWED_HOSTS`, and HTTPS origins in `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS` as applicable, and `FRONTEND_URL`. Set `VITE_USE_MOCKS=false` for a storefront backed by the API.
- Use HTTPS at the trusted reverse proxy. Overwrite forwarded scheme and client-IP headers at the proxy. Preserve HSTS, secure session and CSRF cookies, frame protection, and content-type protections. Keep Django and Vite development servers on loopback.
- Set payment, email, and media provider credentials in server-side environment variables. Values prefixed with `VITE_` are public client configuration. Keep demo mode and shared demo accounts out of customer deployments. Commit only placeholder files such as `.env.production.example`. Verify any additional environment or key files are ignored before saving secrets there.
- Keep email providers, access logs, error collection, and analytics from recording authorization headers, cookies, raw request bodies, email bodies, or token-bearing URLs. Use mock email and payment providers for automated tests. Keep publicly served media separate from the API origin where practical.
- Use the isolated test settings described in the README when running checks locally. Audit the lockfile and resolved Python environment before releasing. Release matching frontend and backend revisions for the account links, and apply and verify order migration `0006_order_guest_session_key` using the normal migration process. [CI workflow](.github/workflows/ci.yml) · [Local test setup](README.md#testing-and-continuous-integration)

## Known limitations

- Links issued before the account-token change must be requested again. Earlier guest orders lack a stored guest owner and require assistance from staff. New guest status links require the original browser’s guest session. Account orders require the original customer to sign in.
- The storefront persists bearer tokens in browser storage, where same-origin scripts can read them. Refresh rotation is disabled, issued access tokens can outlive logout, and password changes do not revoke all JWT sessions. Use a restrictive storefront Content Security Policy and treat session redesign as separate work.
- Login and password reset use DRF throttling for anonymous requests. The default cache is process-local and these throttles do not provide distributed abuse protection. Add edge limits and a shared cache before relying on throttling across workers. The API checks minimum password length. Stronger configured Django password validators are not wired into the custom API.
- Headerless requests still use a shared fallback for guest cart and wishlist data. Browser clients send a per-browser guest ID. Avoid storing private data in guest state.
- The December 2026 audits reported advisories in npm and Python dependencies. Django 5.1 is outside security support, and image decoding and JWT handling depend on flagged packages. Upgrade to supported versions and rerun the audits and tests before releasing. [Django support schedule](https://www.djangoproject.com/download/)
