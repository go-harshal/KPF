# KPF Release 1 — Revised Vertical-Slice Implementation Plan

**Status:** Phase 0 closed 2026-12-07 (owner-delegated decisions D-0025 to D-0040). Phase 1 is partly done; see BUILD_STATUS.md.  
**Constraint:** JavaScript / JSX only. No TypeScript. No production changes without explicit release approvals.

## 1. Why the original phase order must change

The original sequence put implementation of all 187 API operations before vertical features and then placed the mobile and web screens in separate phases. That can create endpoints and data models that are not proven by a complete user workflow. It also delays detection of API/UI mismatch and does not respect the user's preference for end-to-end feature completion.

The new sequence builds shared foundations first, then each feature as a tested vertical slice. The build should not implement all API operations as an isolated batch.

## 2. Phase 1 — engineering foundation (non-production)

1. Confirm repository root, branch policy, Git remote, CI and local setup.
2. Pin and verify supported Active/Maintenance LTS Node and compatible JS-only React Native/Next.js/Express toolchain at implementation freeze.
3. Add format/lint/test/build scripts, lockfiles, dependency and licence scan, secret scan, CI.
4. Establish environment validation; no production credentials in source or prompts.
5. Add server error model, request validation, typed DTO conventions and API response envelopes.
6. Implement authentication/session lifecycle and TOTP MFA for management roles; prepare documented offline recovery.
7. Implement the PRD §6.6 `rolePermissionPolicies` engine, object/field/geographic scope and a role/action test harness.
8. Implement immutable audit events, transaction helpers, idempotency store and optimistic concurrency.
9. Implement notification outbox/worker and provider abstraction.
10. Implement private file-upload storage, safe type validation, size limits, safe image handling and malware scanning where applicable.
11. Implement structured security logging, alerting hooks, NTP time synchronisation plan and India-resident log retention.
12. Correct OpenAPI v1.0 defects; deliver and validate v1.1.

No business feature should be declared complete solely because its generic framework exists.

## 3. Feature vertical slices

For every slice deliver API + database + authorization + UI + audit + notifications + tests + traceability + documentation together.

| Slice | Scope | Exit evidence |
|---|---|---|
| A | Customer registration, email verification, password setup, Marketing draft and single-use customer hand-off, approval/rejection/resubmission | Mobile and responsive Marketing flow works end-to-end; no Marketing password access; token replay tests pass; RBAC passes. |
| B | Geography, serviceability, address and customer/user management | Active location rules, duplicate checks, safe deactivation guard, multi-address review and rollback tests pass. |
| C | Product catalogue, variants, units, user-type/PIN eligibility, bilingual content, price rules and coupon-only customer discounts | Pricing matrix and field permissions pass; no invalid/hidden products can be ordered. |
| D | Inventory receipts/issues/counts/wastage/adjustments, exception queue, partial fulfilment/backorder | Atomic stock changes, no negative stock, exception audit and concurrency tests pass. |
| E | Order quote/place/review/approval/reject, Super Admin actual weight, repricing, customer price acceptance, status transitions and customer pickup | No auto-accept; actual weight is SA-only; price acceptance precedes payment; no pickup code; state transition tests pass. |
| F | Razorpay, cash against invoice, customer confirmation, cash approval/dispute/reversal, refunds, invoice and customer ledgers | Verified webhook signature, replay protection, three-business-day pending-payment checks per PRD, immutable ledger, SA-only refunds, accountant-approved invoice rules. |
| G | Offers/coupons, assignment/revoke/redemption, one active ad, CMS and brand settings | No default coupon, configured offers only, eligibility/stacking/revocation tests, one active ad globally. |
| H | In-app/push/SMS/email notifications, templates, event routing and device-token registration | No secret leakage, language preference respected, retry/dedup tests pass. |
| I | Tickets, escalation, consumer grievance process | Configured SLA/state workflow; grievance legal timings and complaint copies evidence. |
| J | Dashboards, KPIs, reports, XLSX exports, imports, customer statements, privacy/data-subject requests | Role-scoped data and exports; formula injection mitigated; watermark/audit; DSAR retention safeguards. |

## 4. Cross-cutting hardening and release

- Full role/action/object/field/geographic authorization matrix; negative tests for every role.
- OpenAPI lint and runtime conformance; all operationIds and schemas validated.
- Security review: ASVS/MASVS, API tests, SAST, SCA, secret scanning, secure uploads, session/MFA recovery, dependency audit.
- Payment, ledger, invoice and inventory reconciliation tests, including concurrency/replay/retry.
- Performance test at the PRD target (run AT 100 concurrent authenticated users, the PRD design point of up to 100) against realistic data; record machine/environment and results.
- Accessibility, light/dark theme, English/Hindi review, representative device OS/browser tests.
- Backup/restore drill, log retention, incident response, CERT-In POC and consumer grievance contact readiness.
- UAT sign-off from business roles; legal/FSSAI/accountant evidence; owner acceptance of residual risks.
- Store submission checks and release/rollback runbook.

## 5. Definition of done for each vertical slice

A feature is not done until:
- requirements are linked to PRD section and requirement ID (derived statements marked derived);
- happy-path, negative-path, boundary, permission and concurrency tests pass;
- user-facing UI reflects actual API states and failure modes;
- audit and notification events are correct and deduplicated;
- no test or sample data is silently promoted to production seed data;
- design references and text are reviewed;
- implementation docs, decision log, test matrix and traceability are updated;
- security issues are triaged; no open critical/high risk is concealed.

## 6. Stop conditions

Stop before production when any of the following is missing: formal PRD/architecture sign-off, legal/consumer terms, valid FSSAI permissions, accountant-approved invoices, production MFA recovery process, log/incident readiness, unresolved critical/high security findings, release UAT, or rollback evidence.

## 6. Owner-approved order corrections (ER-02, 2026-12-07)
1. Foundation (Phase 1) also includes minimal email templates and the email sender, because registration needs verification and reset emails.
2. Slice B (geography and serviceability) runs BEFORE Slice A (registration needs the State to PIN selector and the serviceability check).
3. The coupon eligibility and price engine core moves from Slice G to before Slice E (order quote needs it). Slice G keeps campaigns, ads and CMS.
4. Everything else keeps the order shown in section 3.

## 7. Phase 1 exit checklist (what remains before Phase 2 may start)
- [x] Next.js (JavaScript) management web scaffold builds locally and in GitHub Actions (evidence/M3/web-build.txt, evidence/M4/github-actions-runs.txt).
- [~] React Native (JavaScript) scaffold: lint, Jest and Metro bundles for both platforms pass (evidence/M3/mobile-ci.txt). Native Android/iOS builds NOT verified (P1-027, P1-028). The official template is TypeScript-only; see D-0044.
- [x] MongoDB replica-set test environment (CI container, mongo:8.0.38) and connection module with transaction helper (evidence/M5; production DB choice still open, D-0052).
- [~] rolePermissionPolicies engine from PRD 6.6: DRAFT done (packages/shared/src/authz, all 235 operations mapped, 123 pending scopes closed, evidence/M6). Owner answers of 2026-12-08 are applied and the PRD was amended (Appendix E). Of 91 grants, 12 are still my reading (6 PRD-INTERPRETED, 6 INFERRED); 1 review item remains open: OPEN-13, counter cash reconciliation (docs/AUTHZ_POLICY_REVIEW.md). It is not wired into any route. NOT done: auth/session, TOTP MFA, route middleware (P1-053).
- [~] Audit writer (insert-only), idempotency store and optimistic concurrency are done and proven on a real replica set (evidence/M5; D-0050, D-0054 proposed/partial). NOT done: notification outbox, upload pipeline, structured logging, DB-level audit grants.
- [ ] Contract v1.1 open items closed, runtime conformance harness running. (2026-12-08: pending scopes closed in draft.2; owner answers applied in draft.3; x-field-policy, typed settings, runtime conformance still open, draft.4 on 2026-12-08 defines the adminSession behaviour on the six customer operations, D-0068; draft.5 gives the customer price quote its inputs, D-0076.)
- [x] CI green on GitHub: `verify` and `mobile` jobs, on the PR and on main (P1-016). Node 22 only; Node 24 untested.
