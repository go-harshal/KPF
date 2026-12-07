# OpenAPI v1.1.0-draft.1 changelog

Source of truth for this change: `tools/contract/migrate-v1.1.mjs` (deterministic, re-runnable). v1.0 files are untouched.
Result: 234 operations (187 existing + 47 new), 198 paths, 312 schemas. `npm run contract:check:v1.1` and `npm run contract:lint:v1.1` pass (0 errors).
YAML was re-serialised by a different library than the one that wrote v1.0, so a textual diff is noisy. Review the change list below and the contract tests, not the raw diff.

## Status
DRAFT. Not "v1.1 complete". Open items are listed at the end. Per the remediation spec, completion needs runtime evidence that does not exist yet.

## Breaking changes
- `OrderActionRequest` removed; 19 operations now take resource-specific bodies (reason or expectedVersion are required on several).
- `AccountStatus`: `DELETED` removed, `SUSPENDED` and `DRAFT` added. `OrderStatus`: `PARTIALLY_FULFILLED` removed, `ON_HOLD` and `STOCK_EXCEPTION` added.
- `ExportRequest.format` is `XLSX` only; `POST /admin/exports` is Super Admin only.
- `POST /admin/onboarding/drafts/{id}/submit` is deprecated: staff cannot consent or submit for a customer.
- `Idempotency-Key` header is now required on 52 state-changing POST operations.
- Mobile number pattern no longer forces +91. `customerNote` and `WEIGHING_SCALE` removed. `taxInclusive` removed (GST-inclusive invariant); `gstRateBps` removed from price rules.
- `businessName` is required at registration for every customer type.

## Defect list from the spec (section 4) and how each was handled
- D01 StockCountSubmitRequest replaces OnboardingSubmitRequest on stock-count submit
- D02 OrderActionRequest removed; 19 operations use resource-specific DTOs (BREAKING). CMS restore previously had no way to name the version; versionId added
- D03 query parameters removed from product create
- D04 businessName required for all customer types (PRD G-04 says Mandatory; spec said conditional, PRD wins) ; D16 +91 pattern replaced
- D05 cash reject requires reason; D06 cash request note added
- D07 PARTIAL: settings value is now an object (was untyped); per-key typed schemas still open
- D08 customerNote removed (PRD G-23)
- D09 exports XLSX only, Super Admin only
- D10 OrderStatus and D11 AccountStatus updated (BREAKING: DELETED and PARTIALLY_FULFILLED removed)
- D12 ticket status no longer a fixed enum
- D13 pricingClassId optional; D14 taxInclusive removed everywhere (GST-inclusive invariant); gstRateBps lives on product/tax config and on immutable quote/order snapshots only
- D15 WEIGHING_SCALE removed
- D17 NEW DEFECT FOUND: customer catalogue GETs accepted only the admin session cookie; now bearer (customer) or admin session
- N00 admin onboarding submit deprecated (BREAKING intent)
- M01 x-permission-action on all operations; x-idempotency-required on 52; x-audit-event on 99
- M02 x-record-scope: set for customer-owned, public, Marketing-only, SA-only and the new operations; "pending-policy-matrix" marks operations whose per-role scope still has to be derived from the PRD 6.6 matrix
- M03 x-field-policy NOT YET ADDED

## New operations (47)
See the `added operations` list in `docs/OPENAPI_V1.1_MIGRATION_LOG.txt` and the generated index `03_api_contract/KPF_API_Endpoint_Reference_v1.1.csv`. Families: customer hand-off (7), favourites (3), offers (2), push devices (3), customer ticket detail (1), privacy requests customer (3) and admin (3), stock exceptions (3), management order edit and cancel (2), cash dispute, reverse, correct (3), coupon assignments (2), ticket escalation (1), statutory grievance admin (5), notification templates, routing and providers (7), health (1), customer collected (1).

## A defect found while doing this (not in the spec)
Customer catalogue GET operations in v1.0 accepted only the admin session cookie, so the mobile app could not call them. Fixed: customer bearer or admin session.

## Metadata added
`x-permission-action` (all operations), `x-record-scope` (all operations), `x-idempotency-required` (52), `x-audit-event` (every non-GET admin operation), `x-self-approval-policy: false` (approve, reconcile, process operations).

## Owner decisions applied 2026-12-07
SMS removed from all enums (D-0041). Audit log Super Admin only, confirmed (already true in v1.0) (D-0042). Customer collected operation added (D-0043).

## Open items (honest list)
1. `x-record-scope` is `pending-policy-matrix` on 123 admin operations. The per-role scope for General Manager and Assistant Manager must be derived from PRD 6.6 and entered in the `rolePermissionPolicies` data. Not guessed here.
2. `x-field-policy` is not added anywhere.
3. Typed, discriminated settings schemas per key (`SettingsPatchRequest.value`) are not done; needs the settings key inventory.
4. (Closed 2026-12-07) Customer "mark my order Collected" added as `post_orders_id_collected` (D-0043).
5. Hand-off email verification operation (`post_handoff_email_verify`) may overlap `/auth/email/verify`; keep or merge when the auth module is built.
6. Order-address binding for the Marketing PIN scope needs checking against the Blueprint order schema.
7. Spec section 7 items 5 to 10 (schema tests for all operations, authorisation matrix tests, idempotency replay tests, runtime conformance, security review, traceability regeneration) are NOT done.
8. (Closed 2026-12-07) Audit log operations are Super Admin only (D-0042). They already were in v1.0; the earlier claim in this changelog's first draft that they were broader was wrong.
