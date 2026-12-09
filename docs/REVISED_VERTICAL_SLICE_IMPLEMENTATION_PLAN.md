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

Rewritten 2026-12-08 from what is built and what CI verified; the earlier text still said the engine was wired into no route and that sign-in, MFA and the outbox did not exist. Every `[x]` below names its evidence; `[~]` is partly done and says what is missing.

- [x] Next.js (JavaScript) management web scaffold builds locally and in GitHub Actions (evidence/M3/web-build.txt, evidence/M4/github-actions-runs.txt). It has a login placeholder only; no management screen is built.
- [~] React Native (JavaScript) scaffold: lint, Jest and Metro bundles for both platforms pass (evidence/M3/mobile-ci.txt). Native Android/iOS builds NOT verified (P1-027, P1-028). The official template is TypeScript-only; see D-0044. No customer screen is built.
- [x] MongoDB replica-set test environment (CI container, MongoDB 8.0) and connection module with transaction helper (evidence/M5; production database choice still open, D-0052). The database-backed suite runs in the `api-db` CI job (105 tests on commit 3db4406, evidence/M16/github-actions-run.txt); it cannot run in this workspace.
- [x] rolePermissionPolicies engine from PRD 6.6 and its wiring: one gate per contract operation, 236 operations, deny by default, 76 of 76 mutants killed (D-0089, evidence/M16/authz-mutation.txt). Grants: PRD 54, OWNER 27, PRD-INTERPRETED 6, INFERRED 6; the 12 that are my readings are listed in docs/AUTHZ_POLICY_REVIEW.md. NOT done: per-user permission overrides.
- [~] Authentication: customer sign-in by email or mobile number, refresh rotation, lockout, management web sessions, TOTP MFA with recovery codes, re-authentication, the one-time Super Admin claim, my-sessions list and end, MFA reset by the Super Admin and by an operator script (D-0088 to D-0100, verified on a real replica set in CI; recovery steps in docs/MFA_RECOVERY_RUNBOOK.md). NOT done: WEBAUTHN, management user creation, a password reset for management users, MFA enabling for Assistant Manager and Marketing, a breached-password check, and every sign-in screen.
- [~] Audit writer (insert-only), idempotency store, optimistic concurrency, shared rate limiter and the email outbox with its worker and SMTP transport are built and proven on a real replica set (evidence/M5, M13 to M16; D-0050, D-0054, D-0090, D-0096). Structured security logging is built on the application side (D-0101; 180-day retention, tamper protection and NTP need the host, and no alert is sent). NOT done: the upload pipeline, database-level audit grants, in-app and push notifications. Real email delivery is BLOCKED until the owner supplies a provider, a sending domain and credentials.
- [~] Contract v1.1 is at draft.17 (237 operations): pending scopes closed, owner answers applied, response conformance running (D-0099: every operation through the gate, each built mapper, and every response of the database suite), and the upload operations completed (D-0102). Still open: `x-field-policy` (0 of 237 operations), typed settings, and success-body conformance for the operations that have no handler yet, 195 of 237 (counted on 2026-12-09 by building every handler factory: 42 handlers, none unknown to the contract; Slice A part 1 added 7, part 2 so far 5 (two PIN assignment operations, three draft operations); P1-017 stays NOT RUN).
- [~] Private file uploads (D-0102): intent, bytes and complete operations; quarantine and private storage on a local directory, size and type checks, pictures re-encoded, PDF and CSV checks, optional ClamAV, fail closed, abandoned-upload clean-up job. Unit tests and 126 of 126 mutants pass locally and the database-backed HTTP suite passes on GitHub Actions (run 48118366532, commit f65c9b3; evidence/M18). NOT done: any download or attach feature (no operation reads an AVAILABLE file), XLSX imports, a real ClamAV run, shared storage between API and worker, deletion of unattached files, owner approval of the caps, file types and rate limits (my proposals).
- [~] CI green on GitHub: `verify`, `mobile` and `api-db` jobs succeed on the feature branch (run 48104273188, commit b8bdc03: `verify` 191 tests, `api-db` 120 tests). Pull request #2 was opened and merged into `main` at the owner's request (merge commit b5d6c53); the `main` run 48130543853 on that commit succeeded, so the "on the PR and on main" criterion is met for that merge. Node 22 only; Node 24 untested.
- [~] Geography master (Slice B, D-0103): five-level structure, public pickers, Super Admin maintenance, chain check at registration and an operator import tool are built; local gates and the database suite in CI pass (evidence/M19, run 48127150766). The list of served PIN codes is EMPTY by owner instruction, so registration still answers 422 PIN_NOT_SERVICEABLE until a chain is imported. Query plans and a 50,000-line import are not run. NOT built: PRD 8.3 cascade and the real pending-orders check, PRD 19.1 web import, PRD 8.2 serviceability by product and customer type, Marketing PIN assignments.
- [~] Customer onboarding review and own profile (Slice A part 1, D-0104): verifying the email creates the profile, address and consent records; the approval queue, approve, reject and Super Admin override; `GET` and `PATCH /customers/me`; contract draft.15. Unit tests, contract, authz review and 247 of 247 mutants pass locally, and the real-database suites pass in GitHub Actions (run 48233954990, commit 089b879; evidence/M20) after two failed runs that found three defects of mine, now fixed. NOT built: Marketing PIN assignments, drafts and the single-use hand-off (Slice A part 2), customer address operations, admin customer and user management, every screen. Gap: PRD 7.4's re-submission route for a rejected customer does not exist in the contract (OPEN-21).
