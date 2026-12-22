# FFJC hosted sandbox acceptance

Status: **Not yet run against hosted Supabase or Stripe.** A draft PR, a passed fixture, or a Stripe dashboard screenshot on its own is not acceptance. Use the owner-confirmed FFJC Supabase sandbox; verify its exact project reference against the private handoff before connecting. Exercise it with synthetic data only. Do not deploy to production, process live transactions, or turn off Jotform for a rehearsal.

## 1. Establish the baseline before any hosted writes

- Confirm the sandbox name and project reference in the authenticated Supabase dashboard and match the project reference in the deployed runtime. If OAuth access is used, select only that sandbox and only the approved read scopes. Stop if the target or scope is ambiguous. Read-only access is enough for inspection, not deployment.
- Capture schema-only evidence for invoice numbering and constraints, invoice/payment/reservation relationships, roles and grants, RLS and policies, trigger and routine definitions, and uniqueness for payment and webhook identifiers. Record the branch SHA and schema revision, or date and checksum of the sanitized export. Do not export table data, function secrets, customer records, or raw environment variables.
- Inventory deployed Edge Function names and versions. Review sanitized source before sharing it privately. Compare actual signatures and grants with the draft adapter contract. Record which routines are confirmed, which are missing, and which require a reviewed migration. Do not copy differences from production blindly.
- Confirm separate Stripe sandbox account identities and non-live mode: Dues for membership; Training for seminar **and** sponsorship. Verify the server's own-account binding before enabling either route. Keep credentials in the sandbox secret store, with separate API and signing secrets for each route. Use an approved test inbox or mail sink for confirmation and receipt checks.

## 2. Establish synthetic opening balances

Create distinct labels for each run, with no reused customer or transaction records. Load fixtures through the real sandbox workflows where available. Example starting amounts below are test values, not approved pricing:

| Fixture | Start | Expected route | First success |
| --- | --- | --- | --- |
| New local dues | $70.00 open | Dues | $70.00 posted; $0.00 open; eligible year activated once |
| Seminar registration | $200.00 open | Training | $200.00 posted; $0.00 open; one correct registration/roster entry |
| Sponsorship commitment | $400.00 open | Training | $150.00 posted; $250.00 open; status partial |
| Historical synthetic invoice | $30.00 already paid | No new checkout | Invoice number, date, payment row and $0.00 balance unchanged |

For each fixture compare the invoice number/prefix, line items, status, ledger, balance and any effect on eligibility, attendee roster, sponsorship reports or receipt. Confirm the actual D/E/S numbering behavior against the inspected schema, including concurrent invoices and no renumbering of historical fixtures. Record processing fees separately; they change net proceeds, not the outstanding invoice balance.

## 3. Run the hosted checks

| ID | Scenario | Evidence required |
| --- | --- | --- |
| AUTH-1 | Administrator and Treasurer vs. event staff, inactive officer, anonymous identity | Approved staff only on checkout/admin paths; no invoice details or reservation for a denied caller. Verify results on the server/database, not only button visibility. |
| AUTH-2 | Verify real role grants and RLS with sandbox identities | Direct browser-role writes denied where service-only access is required; roster access does not expose unrelated financial records. |
| PAY-1 | Pay all three invoice types through the correct sandbox account | Exact invoice amount and currency; one linked successful posting; correct report and receipt; no posting in the other account. |
| PAY-2 | Two officers request checkout for one invoice concurrently | One effective payable session; confirm in both database and Stripe sandbox. |
| PAY-3 | Reservation exists but attachment is temporarily unavailable | No usable link before durable binding; retry reconciles the same reservation or fails closed, not a second chargeable session. |
| PAY-4 | Balance changes or an unresolved attempt exists | No stale amount or replacement payable session; discrepancy visible to staff. |
| PAY-5 | Declined payment, cancel return, and genuine session expiry | No successful posting, confirmation, or activation on any of these paths. Browser cancel is not expiry; inspect the authoritative session state. A safe retry works only when eligible. |
| PAY-6 | Partial sponsorship payment, then pay the remainder | $250.00 outstanding after the $150.00 posting; $0.00 after the $250.00 posting. Two distinct successful entries; no duplicate receipt for the same payment. |
| WH-1 | Redeliver the same sandbox event; also process two relevant events for the same payment | One posting to the original invoice, no new invoice, and at most one eligible membership transition. Verify event and payment deduplication separately; receipt delivery is tested in RCPT-1. |
| WH-2 | Deliver a late failure after success, or hold the database temporarily unavailable | Failure does not undo settlement. Unconfirmed settlement requests a retry; replay closes the gap without another posting. |
| WH-3 | Account-specific route and signature acceptance | Accepted only on the intended sandbox route with its configured signature; invalid/other-account deliveries cause no ledger changes. |
| RCPT-1 | Verify FFJC receipt delivery for Dues and Training, including webhook replay and a lost mail-provider response | One queued receipt and one delivered test message per eligible applied payment, linked to the original invoice. Use a test inbox or mail sink, not the Stripe receipt URL. Recover an ambiguous send only with a verified provider lookup or deduplication key; otherwise send it to reconciliation without automatically resending. |
| RCPT-2 | Verify the intended customer-receipt sender for each account before launch | In approved configuration review, compare Stripe's Successful payments email setting with whether Checkout sets `payment_intent_data.receipt_email` and whether FFJC also sends. Record the one intended sender. A quiet Stripe test inbox cannot prove live receipt email is disabled. Do not change live settings during the rehearsal. |
| REF-1 | Partial and full refunds on synthetic Stripe payments after refund accounting is implemented | Separate successful refund entries linked to the original; gross minus refunds equals net applied; no duplicate refund posting; balance and membership/registration handling follow reviewed policy. |
| REG-1 | Test valid open registration and member/non-member pricing, then unpublished, manually closed, before open and at the closing boundary | Only an active eligible local in the event year receives member pricing. Confirm boundary and unset-date policy before testing. No registration, invoice or payment is created for an unavailable event. |
| CUT-1 | Dry-run migration and rollback | Counts and amounts reconcile by workflow, year and Stripe account. Historical rows remain unchanged. Test that a switch back to Jotform stops *new* portal submissions, while already-started payments remain traceable and recoverable without double collection. Do not change live links for this rehearsal. |

Record separately which cases are **implemented**, **fixture-tested**, **hosted-verified**, or **blocked**. Capture UTC time, source branch/commit, schema version, account label (Dues or Training), synthetic fixture label, expected and actual amounts in cents, and pass/fail. Keep raw webhook bodies, checkout URLs, identifiers that grant access, and secrets out of Git, reports, and screenshots.

### Legacy dues reconciliation: one-record preflight

Before designing an importer or pulling a full export, have an authorized finance reviewer use the existing private bookkeeping workspace to check **one already-known dues payment**. This is a read-only check, not a new payment or a membership update.

1. In the existing dues form, inspect the selected record and confirm whether the form export includes a stable submission identifier and an actual processor transaction reference. `Transaction ID` is a candidate, not a guaranteed header or object type. It may be necessary to inspect the payment field separately.
2. In the intended **Dues** Stripe account, determine whether that exact reference resolves to a successful payment. The itemized Balance summary offers optional `source_id` and `payment_intent_id` columns; verify which field, if any, carries the same identifier. Multiple ledger entries can share a payment intent; do not count refunds or fees as separate dues payments. Cross-check gross amount, currency, status, refund state and the correct dues year. A form submission, bank payout, customer name or matching date and amount alone is not payment evidence.
3. Report the verified headers, identifier type and match/no-match result only. Keep all record values in the restricted finance workspace. If the reference is missing, maps to multiple unresolved payments, or appears in the wrong account, record an exception; don’t infer the match or activate a member.
4. After the mapping is confirmed, test the planned import with synthetic repeated submissions, repeated processor references, wrong accounts, partial/refunded payments, and missing identifiers. Use the exact account plus confirmed processor payment identity to prevent duplicate credits; retain form and submission identities for audit. Keep the legacy route running and avoid opening a second collection path while doing this review.

References: [Jotform submission export](https://www.jotform.com/help/73-how-to-download-form-submissions-as-excel-csv-pdf/), [Jotform Stripe payment reference guidance](https://www.jotform.com/answers/42506561-stripe-payment-integration-how-to-access-payments-and-connect-to-crm), and [Stripe Balance summary report](https://docs.stripe.com/reports/balance).

## 4. Go/no-go

- No approval request while there are unexplained balance differences, duplicate postings, cross-account results, unresolved authorization gaps, or no verified rollback. Waiting for access is not a test failure and is not a pass.
- Treat continuity for the next dues cycle separately from readiness for native payments. If acceptance or rollback evidence is missing, leave approved Jotform links and payments operating; do not let a target date force a cutover.
- Record the migration review, backup/restore evidence, and the successful synthetic cutover rehearsal. Keep Jotform available until Mike explicitly approves a staged transition. Plan how to track in-flight payments and receipt delivery through any switch or rollback.
- Ask Mike and Jack to independently repeat the key acceptance checks, and obtain Mike's explicit authorization before any production change.

References: [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment) and [Stripe webhook delivery](https://docs.stripe.com/webhooks), and [Stripe test and live receipt behavior](https://docs.stripe.com/receipts).
