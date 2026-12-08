# KPF OpenAPI Contract v1.1 — Remediation Specification

**Status:** Required changes; not yet applied to the canonical YAML/JSON.  
**Baseline:** `KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml` / `.json`  
**Authority:** PRD v2.0 §§6–19 and GAP_RESOLUTION_AND_IMPLEMENTATION_CLARIFICATIONS.md  
**Rule:** Do not silently edit an API contract until the changes are reviewed against the full schema/model inventory. This specification is the controlled work order for Phase 1.

## 1. Contract governance

- Canonical source is OpenAPI YAML. Generate JSON mirror and endpoint index from YAML in CI; do not hand-edit mirrors independently.
- Bump the contract to v1.1.0 when the approved changes are applied.
- Preserve operationId uniqueness; update operation index and traceability in the same change.
- Add a changelog and migration notes. Breaking changes must be called out.
- The PRD permission matrix and backend `rolePermissionPolicies` are authoritative. `x-required-roles` cannot express resource scope, action-level privileges or field visibility.

## 2. New operation families required

These are required capabilities; exact URL spelling can be selected during implementation so long as semantics and security match.

### Customer hand-off
- Redeem a single-use staff-created token.
- Retrieve a minimal draft bound to the redeemed hand-off session.
- Customer edits permitted profile fields.
- Customer completes/consumes email verification.
- Customer records consent/terms versions and submits.
- Expire/revoke hand-off and query current hand-off state for authorised Marketing staff.

No hand-off endpoint may expose a reusable bearer token in logs. Staff roles cannot set passwords or complete customer consent.

### Customer app
- List/add/remove favourites.
- List eligible offers and personally assigned offers.
- Register/rotate/revoke push device tokens.
- Read customer ticket detail/thread.
- Mark own order Collected where supported by the workflow.
- Submit privacy/data-subject requests and check their status.

### Admin/operations
- List and resolve stock exceptions/holds/backorders.
- Management order edit/cancel actions with reasons and `If-Match`/version checks.
- Cash disputed/reversed transitions and Super Admin correction/resubmission.
- Coupon assignment list and revoke/unassign.
- Ticket escalation and customer/admin detail.
- Typed notification provider/template/event-routing configuration.
- Admin-side privacy request processing and statutory consumer grievance handling.

Before adding a collection or endpoint, compare the entire Blueprint §5.3 inventory and current 187-operation contract to avoid duplicates.

## 3. Per-operation authorization metadata

For each operation add:
- `x-permission-action`: stable action identifier, e.g. `orders:approve`, `pricing:base-price:update`, `cash-collections:create`, `cash-collections:approve`, `reports:financial-export`, `onboarding:review`.
- `x-record-scope`: customer-owned, Marketing-owned-and-assigned-PIN intersection, team/subordinate, assigned region, global, or other explicit scope.
- `x-field-policy`: allowed/hidden/masked fields for the operation response/request.
- `x-self-approval-policy`: whether the actor may approve the initiating transaction (default false).
- `x-idempotency-required`: true for durable non-idempotent state changes.
- `x-audit-event`: mandatory event name and fields for privileged/financial actions.

The server must reject an operation if the action policy or record/field scope fails, even when the caller's role appears in `x-required-roles`.

## 4. Existing contract defects to correct

| Defect | Required v1.1 correction |
|---|---|
| Stock-count submit references `OnboardingSubmitRequest` | Create dedicated `StockCountSubmitRequest` with only stock-count fields and validation. |
| `OrderActionRequest` reused for ~19 unrelated operations | Replace with resource-specific request DTOs. |
| Product-create operation has list query parameters | Remove `status`, `categoryId`, `visibility` from create; keep them on collection GET. |
| Customer `businessName` missing from required fields | Conditional required rule by customer type, aligned to PRD §7.1. |
| Cash reject reason optional | Make `reason` required when decision is REJECTED. |
| Cash request omits `note` | Add note field and validation. |
| Settings `value: {}` | Replace with typed discriminated config schemas and reject unknown keys. |
| `customerNote` | Remove per PRD G-23. |
| Financial export is CSV/XLSX and not SA-only | XLSX only, Super Admin only, server-checked. |
| Order enum | Include On Hold/Stock Exception; do not add PARTIALLY_FULFILLED top-level state. |
| Account state enum | Cover Draft, Submitted/Pending Approval, Active, Rejected, Suspended and Deactivated; deletion is a separate controlled workflow. |
| Ticket status enum fixed | Read current published ticket configuration; no immutable hard-coded SLA/state set. |
| `pricingClassId` always required | Optional when no pricing class applies. |
| Duplicate `taxInclusive` and `gstRateBps` | GST-inclusive invariant; one authoritative tax configuration plus immutable snapshots. |
| `WEIGHING_SCALE` enum | Remove; manual Super Admin actual-weight entry only. |
| Phone regex locks +91 | Do not impose a country restriction not specified by PRD. **Superseded 2026-12-08 17:57 IST (D-0086):** the owner ruled Indian numbers only (10 digits, optional +91); draft.8 applies it. |

## 5. Idempotency and concurrency

Use an `Idempotency-Key` for durable state-changing POSTs with external or internal side effects. Store the key, actor, operation/resource scope, canonical request hash, result reference and expiry. Repeated identical requests return the stored result; same key with a different payload returns conflict. Use optimistic concurrency/`If-Match` for editable entities and state transitions. Razorpay webhooks must be deduplicated by provider event ID after signature verification.

Cover, at minimum: onboarding hand-off/submit/review; order approval/rejection/reprice/price acceptance; payment creation and webhook posting; inventory stock receipt/issue/count/adjust/reconcile/exception resolution; cash request/customer confirmation/approve/reject/dispute/reverse/correct; refunds; coupon assignment/revoke/redemption; management order edit/cancel; notification job enqueue where duplicate sends would be harmful; import/export job creation.

Do not apply idempotency to GET/HEAD. Define intended idempotent semantics for PUT/PATCH/DELETE and use version checks where concurrent edits could overwrite another actor.

## 6. Response and schema quality

- Keep a common problem response model but tailor status codes to the operation.
- Do not claim every endpoint can return upstream, locked, gone or unavailable errors if that is not true for the operation.
- Add concise human-authored summaries, field descriptions and success/error examples.
- Define money as integer minor units or an exact decimal-string representation consistently; never binary floating point for money.
- Define quantity/weight precision, unit, rounding and boundaries explicitly.
- Define pagination, filtering, sorting and stable ordering per collection operation.
- Use explicit state-transition operations and reject invalid transitions server-side.
- Do not expose internal IDs, sensitive fields, auth state or financial details beyond field policy.

## 7. Required contract validation

Before v1.1 can be declared complete:
1. YAML parse and OpenAPI 3.1.1 schema validation.
2. Spectral/Redocly (or equivalent) lint with documented rules and zero unaccepted errors.
3. Every `operationId` unique; all `$ref`s resolve; all path variables declared.
4. YAML/JSON mirror parity and generated CSV parity.
5. Request/response schema tests for all operations, including conditional validation.
6. Role × action × object-scope × field-scope authorization matrix tests.
7. Idempotency replay and same-key/different-body tests.
8. Contract-to-runtime integration tests, including negative/forbidden cases.
9. Security review of public hand-off endpoints, export files and file-upload paths.
10. Update `API_OPERATION_TRACEABILITY`, `TRACEABILITY`, `TEST_MATRIX`, `DECISIONS`, and changelog.

**Exit condition:** Do not change the package status to “OpenAPI v1.1 complete” until the canonical YAML and generated JSON have actually been changed and all checks above have evidence paths.
