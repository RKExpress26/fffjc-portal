# Payment sandbox development

This branch contains server-only primitives, not a deployed Edge Function, webhook destination or ledger writer. Never use live API credentials, real customer data, or real cards for this test setup. The public website does not import these files.

## Configuration

Use a separately authorized Supabase sandbox, synthetic database records and two isolated Stripe sandboxes. Keep secrets in the owner's sandbox Edge Function secret store or an isolated test runner. Do not put secret values in Git, client scripts, command arguments, or logs. Do not give a public pull-request workflow access to them.

| Server setting | Purpose |
|---|---|
| `FFJC_PAYMENT_MODE` | Must be `sandbox`; production mode is not implemented here. |
| `FFJC_SANDBOX_PROJECT_REF` | Allowlisted sandbox project identifier. Hosted setup must match platform-provided `DENO_DEPLOYMENT_ID` and `SUPABASE_URL`. |
| `FFJC_SANDBOX_SUCCESS_URL`, `FFJC_SANDBOX_CANCEL_URL` | Two fixed HTTPS destinations on the same non-live origin. Browser return does not establish payment or expire a session. |
| `FFJC_DUES_STRIPE_ACCOUNT_ID`, `FFJC_TRAINING_STRIPE_ACCOUNT_ID` | Expected distinct sandbox account identifiers. |
| `FFJC_DUES_STRIPE_KEY`, `FFJC_TRAINING_STRIPE_KEY` | Distinct restricted test-mode Stripe API credentials. Start with Checkout Sessions write access and verify own-account retrieval succeeds. Grant no general refund, payout or customer write access. |
| `FFJC_DUES_WEBHOOK_SECRET`, `FFJC_TRAINING_WEBHOOK_SECRET` | Distinct endpoint signing secrets for the corresponding two sandbox destinations. Do not substitute a CLI listener's secret for a hosted endpoint's secret. |

Use the Stripe SDK to initialize clients and verify webhook signatures. Before serving hosted traffic, verify the expected account bindings. If own-account retrieval is denied, verify the smallest applicable read permission in the sandbox rather than weakening the binding check or using a broad key. A separate sandbox-only refund runner can be provisioned when the refund tests are ready; the checkout credentials do not need refunds write access.

The first hosted rehearsal creates USD card-only sessions, with Adaptive Pricing off. Confirm these settings in both Stripe sandboxes. Other payment methods stay out of scope until their settlement and failure behavior is tested. The offline webhook fixtures still cover delayed or out-of-order observations.

## Still required before wiring endpoints

1. Confirm fresh schema and deployed functions. Authenticate the caller and derive the staff identity server-side. Keep reservation RPCs server-only; recheck active officer and invoice requirements before every new attempt.
2. Resolve the persisted reservation and its database-generated creation timestamp. Checkout retry uses the same durable idempotency key and unchanged parameters. Atomically attach the Stripe session to that reservation before handing the URL to staff. If attaching is unconfirmed, do not give out a URL or mint a new attempt. Reconcile stale or uncertain reservations before allowing a replacement.
3. Configure distinct sandbox webhook routes. Determine the account from the trusted route; preserve the raw body, cap its size before loading it, verify the SDK signature, and locate the reservation by account, mode and session. Do not store full event payloads in application logs. A pre-attachment delivery must remain recoverable. A valid event is not yet a receipt or ledger posting.
4. Apply settlement in one database transaction with locks and uniqueness around both event identity and payment identity. Distinct events for the same payment must not post twice. An out-of-order failure must not undo a successful payment. Confirm the intended remaining balance, USD amount, account, session and payment identity before checking for activation, receipt generation or downstream status changes.
5. Review explicit expiry, cancel UX and refund reconciliation separately. Expiry is a Stripe session state; a browser cancel return is not proof of expiry. A refund is a new ledger transaction, linked to the original payment according to the verified schema. No refund command or live mutation is included here.

## Evidence levels

- `npm ci --ignore-scripts && npm test` uses a pinned Stripe SDK for offline signature verification and synthetic Stripe/Supabase-facing fixtures. It does not connect to Stripe or a hosted database.
- Before acceptance, test the hosted sandbox with both account routes and the actual RLS/grants; two concurrent staff requests; stale/changed or unresolved reservations; two deliveries and two event types for one payment; out-of-order events; declined, canceled, expired, partial, and successful payments; synthetic partial/full refunds; and a standby or shutdown exercise. Compare invoice, ledger, membership activation and receipts end-to-end. Record account label, test case and result, not credential values or real customer information.
- No SQL migration is required to review this helper. A production migration, final authorization or launch remains outside this sandbox code change.

References: [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment), [Stripe webhook verification](https://docs.stripe.com/webhooks), [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests), and [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets).

## HTTP adapter contract

The shared checkout and webhook handlers can be exercised entirely in a fixture. They have no deployed entry points and deliberately require these server-side integrations:

- **Checkout:** configure exactly one sandbox staff browser origin; verify the bearer session with the trusted Auth service; resolve the active administrator or Treasurer using server-side data. Take only an invoice ID from the caller. The reservation adapter must derive its requester from the verified identity and return the persisted reservation plus its database creation timestamp. The storage adapter must atomically bind the exact test session to that reservation before the handler shares its Checkout URL. An uncertain result returns a generic retry status and never a URL.
- **Webhook:** bind each handler to one named Stripe sandbox source in trusted code. Preserve original body bytes with a size cap before handing them to the existing SDK signature verifier. Persist successful observations atomically; an exact, previously processed payment is a successful duplicate, not a second posting. For unsettled/expired/failed observations, return success only when recorded or deduplicated; unknown or conclusively stale verified events can be ignored. A relevant event with missing binding or uncertain storage gets a retry response. The adapter does not bypass Stripe signature checks or require Stripe to send a Supabase user token.
- **Before turning on hosted routes:** set rate/timeout limits, keep request bodies and access tokens out of logs, confirm the staff Auth and service-role RPC permissions, and test the two account-specific endpoints against Stripe Test. Do not infer a durable database write from a network success alone; verify the actual persistence result and deduplication constraints.
