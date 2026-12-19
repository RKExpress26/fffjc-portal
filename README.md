# fffjc-portal
## Isolated verification

The browser smoke tests use synthetic data and intercept every network request.
They do not create records or connect to an FFJC database, Jotform, or Stripe.
Do not use the live site to test submissions or payments.

- `npm ci --ignore-scripts`, then `npm test` (includes local Stripe SDK signature verification with synthetic events).
- With Python Playwright and Chromium installed: `python tests/admin-smoke.py` and `python tests/public-smoke.py`.
- Set `CHROMIUM_PATH` only if using a separately installed Chromium binary.

These checks verify the frontend against fixtures. They do not certify hosted permissions,
database migrations, financial reconciliation, or payment processing.

For backend integration boundaries and acceptance checks, see [payment sandbox development](docs/payment-sandbox-development.md).
