# Kunal Poultry Farms – API Contract Review Guide v1.0

## Contract files

- `KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml` – primary OpenAPI document for Swagger UI, Redoc, Postman import, API testing and code-generation tooling.
- `KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.json` – JSON equivalent.
- `KPF_API_Endpoint_Reference_v1.0.csv` – endpoint index with method, path, operationId, request/response schema, authentication and eligible-role hints.

## Coverage / structural validation

- OpenAPI version: **3.1.1**; API contract version: **1.0.0**.
- Path templates: **158**.
- Endpoint operations: **187**.
- Component schemas: **241**.
- Duplicate operation IDs: **0**.
- Path-template variables missing a declared path parameter: **0**.
- Unresolved local `$ref` references: **0**.
- Admin cookie security and CSRF policy applied to admin mutations, with explicit exceptions documented.
- Invoice download is documented as an `application/pdf` binary response.
- Initial Super Admin bootstrap is a one-time, out-of-band-token claim; exactly one account; must complete MFA before business access.

These are structural checks using YAML parsing and custom consistency checks. A full OpenAPI standards validator/linter and implementation contract tests must still run in CI before API release.

## Main API areas

### Administration (10 operations)

- `POST /admin/marketing-pin-assignments` — Assign PIN code(s) to Marketing user
- `PATCH /admin/marketing-pin-assignments/{id}` — Update assigned PINs
- `POST /admin/ledger-adjustments` — Create correction/adjustment
- `GET /admin/audit-events` — Search/export audit log
- `GET /admin/customers` — Get  admin customers
- `GET /admin/customers/{id}` — Get  admin customers record
- `PATCH /admin/customers/{id}` — Patch  admin customers record
- `POST /admin/assets/upload-intents` — Post  admin assets upload-intents
- `GET /admin/audit-events/{id}` — Get  admin audit-events record
- `POST /admin/audit-events/export` — Post  admin audit-events export

### Advertisement administration (6 operations)

- `GET /admin/ads` — Manage ad campaigns
- `POST /admin/ads` — Create/edit draft
- `PATCH /admin/ads/{id}` — Create/edit draft
- `POST /admin/ads/{id}/publish` — Publish/schedule
- `POST /admin/ads/{id}/pause` — Post  admin ads record pause
- `POST /admin/ads/{id}/archive` — Post  admin ads record archive

### Advertisements (1 operations)

- `GET /ads/active` — Resolve currently published banner

### Authentication (14 operations)

- `POST /auth/customer/register` — Create customer account in Pending Email Verification / Approval workflow
- `POST /auth/email/verify` — Consume one-time email verification token
- `POST /auth/email/resend` — Resend verification email
- `POST /auth/login` — Email + password login
- `POST /auth/password/forgot` — Start password reset
- `POST /auth/password/reset` — Consume reset token and set new password
- `POST /auth/refresh` — Rotate refresh token
- `POST /auth/logout` — Revoke current session
- `POST /auth/logout-all` — Revoke all sessions
- `POST /auth/admin/mfa/enrol` — Start management MFA enrolment
- `POST /auth/admin/mfa/confirm` — Confirm TOTP/WebAuthn enrolment
- `POST /auth/admin/mfa/challenge` — Verify management MFA challenge
- `POST /auth/admin/login` — Post  auth admin login
- `POST /auth/admin/bootstrap/claim` — Claim the initial Super Admin account

### CMS (1 operations)

- `GET /cms/{key}` — Fetch published bilingual content

### CMS administration (4 operations)

- `POST /admin/cms/{key}/draft` — Save content draft
- `POST /admin/cms/{key}/publish` — Publish version
- `GET /admin/cms/{key}/versions` — Get  admin cms {key} versions
- `POST /admin/cms/{key}/restore` — Post  admin cms {key} restore

### Cart (3 operations)

- `GET /cart` — Current cart and live server quotes
- `PUT /cart` — Replace cart items/address/type
- `POST /cart/coupons/validate` — Validate assigned coupon(s) and stacking order

### Cash collection (1 operations)

- `POST /cash-collections/{id}/customer-confirmation` — Confirm exact cash amount in customer app

### Cash collection administration (4 operations)

- `POST /admin/cash-collections` — Create cash collection request against invoice
- `GET /admin/cash-collections` — Pending cash approval queue
- `POST /admin/cash-collections/{id}/approve` — Approve exact amount, no edit
- `POST /admin/cash-collections/{id}/reject` — Reject with mandatory reason

### Catalogue (4 operations)

- `GET /catalogue/categories` — Published bilingual category tree
- `GET /catalogue/products` — Published products filtered by address/type
- `GET /catalogue/products/{id}` — Published product detail
- `GET /catalogue/products/{id}/price` — Price quote for active customer address/type/qty

### Catalogue administration (17 operations)

- `GET /admin/catalogue/products` — Product list with drafts
- `POST /admin/catalogue/products` — Create product draft
- `PATCH /admin/catalogue/products/{id}` — Edit product draft
- `GET /admin/catalogue/products/{id}` — Get  admin catalogue products record
- `POST /admin/catalogue/products/{id}/variants` — Add/edit variants
- `POST /admin/catalogue/products/{id}/publish` — Publish immediately or schedule
- `POST /admin/catalogue/products/{id}/unpublish` — Unpublish/hide
- `POST /admin/catalogue/categories` — Create category
- `GET /admin/catalogue/categories` — Get  admin catalogue categories
- `PATCH /admin/catalogue/categories/{id}` — Edit category
- `GET /admin/catalogue/categories/{id}` — Get  admin catalogue categories record
- `POST /admin/catalogue/categories/{id}/publish` — Publish category
- `POST /admin/catalogue/categories/{id}/archive` — Post  admin catalogue categories record archive
- `POST /admin/catalogue/products/{id}/archive` — Post  admin catalogue products record archive
- `GET /admin/catalogue/units` — Get  admin catalogue units
- `POST /admin/catalogue/units` — Post  admin catalogue units
- `PATCH /admin/catalogue/units/{id}` — Patch  admin catalogue units record

### Customers (9 operations)

- `GET /customers/me` — Own customer profile and approved types
- `PATCH /customers/me` — Customer self-edit allowed fields only
- `GET /customers/me/addresses` — Own saved addresses
- `POST /customers/me/addresses` — Add address only within active service geography
- `PATCH /customers/me/addresses/{id}` — Edit own address
- `DELETE /customers/me/addresses/{id}` — Deactivate address (not physical delete if referenced)
- `POST /customers/me/grievances` — Post  customers me grievances
- `GET /customers/me/grievances` — Get  customers me grievances
- `GET /customers/me/grievances/{id}` — Get  customers me grievances record

### Dashboard (2 operations)

- `GET /admin/dashboard` — Aggregated dashboard data for current role
- `PUT /admin/dashboard/preferences` — Save selected KPI widgets

### Data import (5 operations)

- `GET /admin/imports` — Get  admin imports
- `POST /admin/imports` — Post  admin imports
- `GET /admin/imports/{id}` — Get  admin imports record
- `POST /admin/imports/{id}/validate` — Post  admin imports record validate
- `POST /admin/imports/{id}/commit` — Post  admin imports record commit

### Exports (2 operations)

- `POST /admin/exports` — Queue a permitted XLSX export
- `GET /admin/exports/{id}` — Check job / fetch short-lived file

### Geography (5 operations)

- `GET /geo/states` — List active states
- `GET /geo/districts` — Active districts
- `GET /geo/talukas` — Active talukas
- `GET /geo/villages` — Active village/city nodes
- `GET /geo/pincodes` — Active PIN codes

### Geography administration (3 operations)

- `GET /admin/geo/nodes` — Search location master
- `POST /admin/geo/nodes` — Create geo node
- `PATCH /admin/geo/nodes/{id}` — Update/activate/deactivate node

### Identity (3 operations)

- `GET /me` — Current user profile, allowed type list and feature permissions
- `GET /me/sessions` — List current user's active sessions
- `DELETE /me/sessions/{sessionId}` — Revoke selected session

### Inventory (11 operations)

- `GET /admin/inventory/balances` — Central stock levels
- `POST /admin/inventory/opening-balance` — Opening stock import/post
- `POST /admin/inventory/receipts` — Record stock receipt
- `POST /admin/inventory/adjustments` — Create adjustment draft
- `GET /admin/inventory/adjustments` — Get  admin inventory adjustments
- `POST /admin/inventory/adjustments/{id}/approve` — Approve adjustment
- `GET /admin/inventory/movements` — Movement history
- `POST /admin/inventory/stock-counts` — Create stock-count session
- `GET /admin/inventory/stock-counts` — Get  admin inventory stock-counts
- `POST /admin/inventory/stock-counts/{id}/submit` — Submit counted quantity
- `POST /admin/inventory/stock-counts/{id}/reconcile` — Post variance movements

### Invoices (2 operations)

- `GET /invoices/{id}` — Get invoice metadata
- `GET /invoices/{id}/download` — Generate/download PDF invoice

### Ledgers (5 operations)

- `GET /customers/me/ledgers` — List ledgers grouped by saved address/PIN
- `GET /customers/me/ledgers/{id}/statement` — Customer statement
- `GET /admin/ledgers` — Search ledger accounts
- `GET /admin/ledgers/{id}/statement` — Statement
- `POST /admin/ledgers/{id}/opening-balance` — Add approved opening balance

### Notifications (2 operations)

- `GET /notifications` — User notification inbox
- `POST /notifications/{id}/read` — Mark read

### Onboarding (10 operations)

- `POST /admin/onboarding/drafts` — Save Marketing-assisted draft
- `GET /admin/onboarding/drafts` — Get  admin onboarding drafts
- `PATCH /admin/onboarding/drafts/{id}` — Update own draft only
- `POST /admin/onboarding/drafts/{id}/handoff` — Create secure customer hand-off link/session
- `POST /admin/onboarding/drafts/{id}/submit` — Customer confirms information/consent and submits
- `GET /admin/onboarding` — Approval queue
- `GET /admin/onboarding/{id}` — View submitted profile
- `POST /admin/onboarding/{id}/approve` — Activate account and approved type list
- `POST /admin/onboarding/{id}/reject` — Reject with mandatory reason
- `POST /admin/onboarding/{id}/override-approve` — Super Admin override of rejection

### Order administration (12 operations)

- `POST /admin/orders/{id}/approve` — Approve order
- `POST /admin/orders/{id}/reject` — Reject order with reason
- `POST /admin/orders/{id}/reprice` — Recalculate using latest active price and tax/coupon rules
- `POST /admin/orders/{id}/set-actual-quantity` — Enter actual measured quantity/weight
- `POST /admin/orders/{id}/partial-fulfilment` — Authorise partial line quantities/backorder
- `POST /admin/orders/{id}/ready-for-pickup` — Mark pickup ready
- `POST /admin/orders/{id}/collected` — Mark customer collected
- `POST /admin/orders/{id}/complete` — Complete order
- `GET /admin/orders` — Search and filter order queues
- `GET /admin/orders/{id}` — Admin order detail
- `POST /admin/orders/{id}/processing` — Post  admin orders record processing
- `POST /admin/orders/{id}/hold` — Post  admin orders record hold

### Orders (8 operations)

- `POST /orders/quote` — Server-side quote with current price, tax and discount
- `POST /orders` — Place order; state = Placed/Pending Approval
- `GET /orders` — Customer order history
- `GET /orders/{id}` — Order detail/status/invoice reference
- `PATCH /orders/{id}` — Edit while unpaid only
- `POST /orders/{id}/cancel` — Cancel before payment; apply allowed state transition
- `POST /orders/{id}/price-acceptance` — Customer accepts new order total
- `POST /orders/{id}/payments/razorpay` — Create provider order for exact server-calculated full amount

### Payment administration (2 operations)

- `POST /admin/payments/{id}/reconcile` — Query Razorpay and reconcile state
- `GET /admin/payments/reconciliation` — Mismatch/pending reconciliation queue

### Payment webhooks (1 operations)

- `POST /webhooks/razorpay` — Receive provider webhooks

### Payments (1 operations)

- `GET /payments/{id}` — Fetch payment status

### Platform (2 operations)

- `POST /assets/upload-intents` — Post  assets upload-intents
- `POST /assets/{id}/complete` — Post  assets record complete

### Pricing (8 operations)

- `GET /admin/pricing/rules` — Price matrix search
- `POST /admin/pricing/rules` — Create price rule
- `PATCH /admin/pricing/rules/{id}` — Edit draft/active rule; schedule future change
- `POST /admin/pricing/rules/{id}/publish` — Publish/schedule price
- `GET /admin/pricing/history` — Price history
- `GET /admin/pricing/classes` — Get  admin pricing classes
- `POST /admin/pricing/classes` — Post  admin pricing classes
- `PATCH /admin/pricing/classes/{id}` — Patch  admin pricing classes record

### Promotions (5 operations)

- `GET /admin/coupons` — Coupon list
- `POST /admin/coupons` — Create promotion/coupon
- `PATCH /admin/coupons/{id}` — Edit draft
- `POST /admin/coupons/{id}/publish` — Publish after required config validation
- `POST /admin/coupons/{id}/assign` — Assign to user/type

### Refunds (2 operations)

- `POST /admin/refunds` — Create refund request/execute Razorpay refund
- `GET /admin/refunds` — Refund history/queue

### Reports (3 operations)

- `GET /admin/reports/sales/monthly` — Monthly sales report
- `GET /admin/reports/sales/yearly` — Yearly sales report
- `GET /admin/reports/kpi-catalogue` — List selectable KPI cards

### Settings (3 operations)

- `GET /admin/settings` — Read allowed configuration
- `PATCH /admin/settings/{key}` — Update configurable settings
- `GET /admin/settings/{key}` — Get  admin settings {key}

### Support (3 operations)

- `POST /tickets` — Customer ticket
- `GET /tickets` — User's permitted tickets
- `POST /tickets/{id}/messages` — Add message

### Support administration (6 operations)

- `POST /admin/tickets` — Marketing/AM create escalation ticket
- `GET /admin/tickets` — Get  admin tickets
- `POST /admin/tickets/{id}/assign` — Reassign/escalate
- `POST /admin/tickets/{id}/reopen` — Reopen
- `POST /admin/tickets/{id}/resolve` — Resolve/close
- `GET /admin/tickets/{id}` — Get  admin tickets record

### User administration (7 operations)

- `GET /admin/users` — Management/customer user search
- `POST /admin/users` — Create management user below GM or end user
- `PATCH /admin/users/{id}` — Update allowed profile/status/role/scope fields
- `GET /admin/users/{id}` — Get  admin users record
- `POST /admin/users/{id}/deactivate` — Deactivate account, revoke sessions, lock assigned actions
- `POST /admin/users/{id}/reactivate` — Reactivate account
- `POST /admin/users/{id}/delete` — Controlled deletion/anonymisation workflow

## Required implementation controls

1. Authentication and authorisation must run in middleware and in the service layer. Do not trust client-supplied roles, customer types, PIN codes, prices, amounts, discounts, GST, payment status or stock availability.
2. Apply record ownership and assigned-PIN scope inside database queries. Marketing sees only own onboarded customers, assigned PIN codes and related order/ledger records. Assistant Manager masking is server-side and Super-Admin-configurable.
3. Use `Idempotency-Key` for logical retries on payments, order placement, cash postings, refunds, stock postings and imports. A reused key with a different request payload must be rejected.
4. Use ETags/`If-Match` for versioned updates. A stale version returns 412; do not overwrite a newer record silently.
5. Verify Razorpay webhook signatures against the raw request body; deduplicate provider event IDs; do not infer payment success from a browser redirect or mobile deep link.
6. Store money as integer INR paise and quantities as decimal strings/Decimal128. Never use JavaScript binary floating-point for currency or measured-weight arithmetic.
7. Keep audit, payment, ledger and inventory postings append-only. Corrections must be compensating transactions, not edits to historic entries.
8. There are no inventory reservations. Following approved order and provider-verified payment, re-check stock and post sale issue atomically. If stock is no longer available, use the documented stock exception/refund flow; never allow negative stock.
9. Do not expose numeric stock quantity in customer APIs; return availability labels only.
10. Replace `api.example.invalid` only after the Business Owner approves the actual API hostname, DNS and TLS.
11. Never email a plaintext/reusable password for the first Super Admin. Send a short-lived single-use activation link/token; the owner sets the password and completes mandatory MFA.
12. Do not interpret `x-required-roles` alone as an allow decision. The backend permission registry must enforce module, action, record, field and assigned-PIN scope on every request.

## Before sprint commitment

The API owner should review each operation, permission, request schema, response DTO, error behaviour and pagination/filter. Add realistic examples for all critical payment/order/stock/ledger workflows, then run a full OpenAPI 3.1.1 validator, security lint, contract tests and backwards-compatibility checks in CI. The generated contract is a design baseline; it is not proof that the running service implements it correctly.
