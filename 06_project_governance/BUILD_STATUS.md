# Build Status — KPF Release 1

- **Project:** Kunal Poultry Farms Release 1
- **Updated:** 2026-12-07
- **Current phase:** Phase 0 review/remediation design.
- **Status:** Phase 0 gap resolution documents prepared. Phase 1 code foundation **not started**.
- **Git:** No repository/branch/commit/remote was supplied or accessed in this review.
- **Runtime:** No application code, MongoDB instance, Docker environment or deployment infrastructure was supplied for this task.

## Completed in this review

- Located and inspected the Phase 0 ZIP, original baseline gap report and PRD v2.0 in the prior-file Library.
- Reviewed the applicable PRD clauses for RBAC, Marketing hand-off, actual weight, invoice/payment, cash, order states, exports, offers, advertising, privacy and platform requirements.
- Reviewed the supplied Blueprint and OpenAPI artefacts sufficiently to define the remediation work order; note that the original report itself had selective Blueprint and design coverage.
- Preserved `docs/BASELINE_GAP_REPORT.md` unchanged.
- Added the gap resolution, API v1.1 remediation specification, vertical-slice plan, launch gates and source-verification notes.
- Updated decisions and security risk register; added a full 180-ID group-only PRD register.
- Expanded the test matrix. New test cases are **NOT RUN** until a code repository and CI/runtime exist.

## PRD-resolved rules now reflected in the remediation specification

- Super Admin alone records actual weight.
- Finance exports are XLSX only and Super Admin only; customer-owned invoice/statement PDFs remain allowed.
- Customer/staff may mark Collected; no pickup code or proof is required.
- Returns workflow is not in Release 1; statutory grievance/remedy obligations are not waived.
- GM/AM/Marketing privileges must be constrained by PRD §6.6; the current contract role lists are not authoritative.

## Not completed / limitations

- The canonical OpenAPI YAML/JSON v1.0.0 has **not** been edited to v1.1. The remediation specification is the work order.
- OpenAPI lint, runtime schema validation, MongoDB tests, Docker tests, Git operations, app builds, mobile-device tests, UI visual review and penetration testing were not run here.
- The source report inspected only four of fifty SVGs; Hindi copy and all design states are not fully reviewed.
- No owner/role-owner signatures were added. PRD Appendix D / Blueprint §13.3 sign-offs remain pending.
- No legal, FSSAI or accountant opinion has been obtained. External-source notes do not replace advice.
- No repository URL, branch or credentials were supplied.

## Current blockers

1. Obtain formal scope/architecture/role-owner sign-off for the production baseline.
2. Provide a Git repository/workspace for implementation; do not assume the ZIP is a source-code repository.
3. Obtain accountant sign-off on invoice trigger, cancellation/credit-note treatment and cash workflow.
4. Name Super Admin/GM recovery custodians and approve/rehearse the recovery procedure.
5. Complete counsel/FSSAI/CERT-In/DPDP/consumer grievance applicability and evidence.
6. Decide brand assets and complete light/dark/Hindi design review.
7. Complete representative device survey/pilot and verify current toolchain at implementation freeze.

## Next executable action

Create/identify the actual application Git repository and bring the remediated governance documents into its root. Begin Phase 1 foundation only; keep all work non-production until approvals and compliance gates are closed. Implement and test OpenAPI v1.1 before business-slice coding depends on it.


## Update 2026-12-07 (evening)
- Owner delegated decisions; D-0004 to D-0021 accepted; D-0025 to D-0036 added.
- Sign-off tables marked "approved by owner instruction (assumed; no signature)". See SIGNOFF_RECORD.md.
- Privacy policy draft v0.2 and review added (docs/legal, docs/PRIVACY_POLICY_REVIEW.md).
- Repository: https://github.com/go-harshal/KPF.git, empty. Not pushed (no credentials here).
- Tooling milestone M1 evidence: evidence/M1 (contract, JS-only, matrix gate, self-tests, Spectral baseline).
- NOT done: OpenAPI v1.1, any application code, TRACEABILITY regeneration. New test rows P1-008..P1-010 are NOT RUN.
- Open: FSSAI licence evidence, custodian names, legal entity facts, Hindi policy, SMS channel yes/no.


## Update 2026-12-07 (night): Phase 0 closed, Phase 1 partly done
| Phase | State | Evidence |
|---|---|---|
| 0 Planning | Closed. Gaps, decisions, errata, sign-off record (assumed), privacy review done | docs/, 06_project_governance/ |
| 1 Foundation | PARTIAL. Monorepo, API skeleton, shared package, lint, format, CI workflow, OpenAPI v1.1 draft done. Web and mobile scaffolds, DB connection, auth, RBAC engine, audit, idempotency store, outbox, uploads NOT done | evidence/M2 |
| 2 Design system | NOT STARTED | none |
| 3 MongoDB and backend | NOT STARTED (only /health exists of 233 operations) | none |
| 4 Business modules | NOT STARTED | none |
| 5 Mobile app | NOT STARTED | none |
| 6 Management web | NOT STARTED | none |
| 7 Security and testing | NOT STARTED | none |
| 8 Deployment and handover | NOT STARTED | none |
- Contract: v1.1.0-draft.1, 233 operations. Open items: docs/OPENAPI_V1.1_CHANGELOG.md.
- Tests: 22 automated tests pass locally (evidence/M2). The GitHub Actions run has not happened (P1-016 NOT RUN).
- Privacy policy: draft v0.3.

## Update 2026-12-07 (late): web and mobile scaffolds, owner decisions D-0041..D-0043 applied
| Phase | State | Evidence |
|---|---|---|
| 0 Planning | Closed (sign-offs are ASSUMED, not signed) | docs/, 06_project_governance/ |
| 1 Foundation | PARTIAL. Done: monorepo, API skeleton, shared package, lint, format, CI workflow, OpenAPI v1.1 draft (234 ops), Next.js web scaffold (build, tests, security headers), JS-only React Native scaffold (lint, Jest, Metro bundles). NOT done: DB connection and transaction helper, auth/session, TOTP MFA, rolePermissionPolicies engine, audit store, idempotency store, outbox, upload pipeline, GitHub Actions green run, native Android/iOS builds | evidence/M3 |
| 2 Design system | STARTED: tokens (light, derived AA fixes, proposed dark), generated web CSS and mobile theme, Noto fonts bundled on web with licences; NO component library, no mobile fonts yet, no screens | D-0142 |
| 3 MongoDB and backend | NOT STARTED (only GET /api/v1/health exists of 234 operations) | none |
| 4 Business modules | NOT STARTED | none |
| 5 Mobile app | NOT STARTED (one placeholder screen) | none |
| 6 Management web | NOT STARTED (placeholder home and login page; no authentication) | none |
| 7 Security and testing | NOT STARTED | none |
| 8 Deployment and handover | NOT STARTED | none |
- Contract: v1.1.0-draft.1, 234 operations. Owner decisions applied: no SMS (D-0041), audit log Super Admin only (D-0042; v1.0 was already SA-only, my earlier claim that it was wider was wrong), customer can mark Collected (D-0043).
- Tests (evidence/M3): 31 root tests, 7 web tests, 1 mobile Jest test, Spectral 0 errors and 40 warnings, `npm run ci` exit 0 on Node 22.23.5. TEST_MATRIX: 80 rows, 22 PASS, 58 NOT RUN.
- Fixed this session: JS-only guard falsely failed after `next build` because Next writes `.ts` helper files into git-ignored `.next/types`; guard now skips build output and separately fails on any git-tracked TS file.
- Open owner inputs: real application id (D-0046), confirm D-0044, D-0045, D-0048; FSSAI licence evidence before the production build; MFA custodian names; privacy-policy facts; Hindi policy text.
- Next: Phase 1 remainder (MongoDB replica-set test env, auth/MFA, RBAC engine, audit, idempotency, outbox, uploads), then Phase 2 and 3 slices per the plan.
- Honest limits: native builds, the GitHub Actions run, runtime conformance, role-action matrix tests, x-field-policy, typed settings, the 123 `pending-policy-matrix` scopes and TRACEABILITY regeneration are not done.

## Update 2026-12-07 (night 2): PR #1 merged, CI green on GitHub, app id and decisions D-0044/45/46/48 settled
- GitHub: PR #1 (scaffold) merged into main as 106e7ae. The ci workflow passed on the PR and on main: `verify` and `mobile` jobs, 0 failed steps (evidence/M4/github-actions-runs.txt). P1-016 is PASS. CI uses Node 22 only.
- Owner answers: D-0044 and D-0045 accepted; D-0048 confirmed; application id delegated to Claude; FSSAI licence, MFA custodians and privacy-policy company facts deliberately left OPEN.
- D-0046: application id is `com.kunalpoultryfarms.customer`. This is my pick under delegation, not an owner-supplied value. Domain ownership of kunalpoultryfarms.in and Play availability are unverified (SEC-026). Static consistency tests pass (P1-031); native builds with the new id were NOT run.
- Tests (evidence/M4): 34 root tests, mobile Jest 1 test, web build OK, lint and format clean. TEST_MATRIX: 81 rows, 24 PASS, 57 NOT RUN.
- Phase table is unchanged from the previous update: Phase 1 PARTIAL, Phases 2 to 8 NOT STARTED.
- Phase 1 still missing: MongoDB replica-set test environment and transaction helper, auth/session, TOTP MFA, rolePermissionPolicies engine, audit store, idempotency store, optimistic concurrency, outbox, uploads, structured logging, runtime conformance harness, native Android/iOS builds.
- Next: start Phase 1 remainder on a feature branch, beginning with the MongoDB test environment and the transaction/idempotency/audit primitives that every later slice depends on.

## Update 2026-12-07 (night 3): DB core slice (branch phase1/db-core)
- Built in apps/api/src/db: connection with replica-set check and URI redaction, `runInTransaction`, idempotency store, insert-only audit writer, If-Match versioned updates, collection validators and indexes, `npm run db:ensure --workspace=@kpf/api`. Env now has MONGODB_URI and MONGODB_DB (TLS and non-local required in staging and production).
- Verification: 15 unit tests pass locally. 12 integration tests need a real replica set; no mongod is reachable from the authoring workspace, so they SKIP locally. They ran in GitHub Actions job `api-db` on mongo:8.0.38 as a single-node replica set and passed on 3 consecutive attempts, 32 of 32 tests each with 0 skipped (evidence/M5). The job sets KPF_REQUIRE_DB=1, so a missing database fails the job instead of skipping.
- The integration tests were NOT mutation-checked (P1-042) and TTL deletion was not observed (P1-041). The stock-race test proves a MongoDB primitive, not the order or payment flow, which does not exist yet.
- Proposed decisions needing owner approval: D-0050 (new `idempotencyRecords` collection, not in the Blueprint collection map), D-0051 (error code names), D-0052 (transaction defaults; production MongoDB product and version OPEN), D-0054 (audit immutability is application-level only; DB grants open). D-0053 (CI also runs on phase1/** pushes) is applied and can be reverted.
- Corrections: the first commit message of this branch says 14 integration tests; the correct number is 12.
- Test matrix: 93 rows: 32 PASS, 60 NOT RUN, 1 BLOCKED (P1-043, production DB undecided).
- Phase table unchanged: Phase 1 PARTIAL, Phases 2 to 8 NOT STARTED. Phase 1 still missing: auth/session, TOTP MFA, rolePermissionPolicies engine, notification outbox, upload pipeline, structured logging, runtime conformance harness, native Android/iOS builds, DB-level audit grants.
- Next: rolePermissionPolicies engine (needed to close the 123 pending-policy-matrix scopes), then auth/session and MFA.

## Update 2026-12-08: authorisation engine (branch phase1/authz-engine)
- Owner answers recorded: D-0050 and D-0051 approved; D-0052, D-0053, D-0054 "Do the recommended" (recorded in DECISIONS.md with what the recommendation was). Nothing was provisioned: no MongoDB Atlas account or cluster exists; P1-043 stays BLOCKED.
- Built `packages/shared/src/authz`: policy table (86 grants), explicit map of all 234 operations (151 management, 51 customer, 19 public, 8 self, 4 hand-off, 1 deprecated), pure deny-by-default engine, `canGrant`. Contract v1.1.0-draft.2 now carries the map (`x-authz-*`), derives `x-required-roles` from the policy and has no `pending-policy-matrix` left. `docs/AUTHZ_POLICY_REVIEW.md` is generated and drift-checked.
- Verified locally (evidence/M6): 36 authz tests pass (26 in packages/shared incl. an exhaustive 150-operation x 4-role check, 8 contract-consistency, 2 review-drift); mutation check 21 of 21 broken rules make the tests fail; contract v1.1 check, lint, format check pass. GitHub Actions on commit 7664cbb: `verify`, `mobile` and `api-db` all succeeded (api-db: 32 pass, 0 fail, 0 skipped), evidence/M6/github-actions-run.txt.
- What this is NOT: the policy is my reading of the PRD, not an approved policy. 30 of 86 grants are interpreted or inferred and 19 questions are open for the owner (Q-01..Q-19). No HTTP route exists, so the engine protects nothing yet (SEC-030). No auth/session, TOTP MFA, audit-event wiring or route conformance test.
- Findings for the owner: (1) the draft.1 `x-required-roles` disagreed with PRD 6.6 on 75 of 150 management operations, 67 of them too wide (for example Assistant Manager and Marketing could write catalogue, inventory and settings); (2) the deprecated staff submit operation was declared unauthenticated; (3) six customer operations list an admin session with no defined meaning (D-0058); (4) PRD 7.4 text blocks Pending and Rejected customers from privacy and grievance operations (D-0059); (5) nobody may record counter cash in the PRD as written (Q-03); (6) the re-authentication window is not defined anywhere (SEC-033).
- Test matrix: 104 rows: 41 PASS, 62 NOT RUN, 1 BLOCKED. Phase table unchanged: Phase 1 PARTIAL, Phases 2 to 8 NOT STARTED.
- Next: owner answers on Q-01..Q-19 and D-0058/D-0059; then auth/session and TOTP MFA, then the route middleware that calls the engine.

## Update 2026-12-08 (afternoon): owner answers Q-01..Q-19 applied (branch phase1/authz-owner-answers)
- Owner answered all 19 questions (file QA_for_Builing_Poultry_App.txt) and revised Q-11 ten minutes later. Recorded as D-0060..D-0065; nothing is signed off by an outside party, the owner is the authority here.
- Applied: policy table (89 grants: PRD 55, OWNER 22, PRD-INTERPRETED 6, INFERRED 6), new `invoices` function (Super Admin uploads invoice files), Super Admin records counter cash, Super Admin create/write on inventory, Marketing assigns Super Admin- or GM-created offers (condition `adminOffer`), Assistant Manager reads the audit log, customer `rights` gate for grievances and privacy requests, step-up on the three archive operations, API env `STEP_UP_MAX_AGE_SECONDS` (default 86400), web navigation matrix cells, contract v1.1.0-draft.3 (3 role lists, 6 gates, 3 step-up flags changed; JSON mirror and CSV regenerated), review document with a new "owner answers applied / still open" section.
- Verified locally, evidence/M7: 55 shared+tool tests pass, 14 web+API tests pass, 25 of 25 mutants killed, contract check passes, review document current, `npm run ci` exit 0 (84 tests, 0 fail). GitHub Actions on commit b942a1a: `verify`, `mobile` and `api-db` all succeeded (evidence/M7/github-actions-run.txt).
- NOT settled, nothing guessed (docs/AUTHZ_POLICY_REVIEW.md 4b): OPEN-1 Q-02 says General Manager may create/edit base prices, which contradicts PRD 6.3/6.6 and the "Super Admin alone edits base prices" rule (applied: read only); OPEN-2 adminSession stays on six customer operations but nobody defined what a management user gets (engine denies); OPEN-3 which actions are "critical" and whether refunds, keys and price publication need a shorter window than 24 hours; OPEN-4/5 my readings of Q-07 and Q-12; OPEN-6 Assistant Manager now reads more audit data than General Manager; OPEN-7 counter cash entered by Super Admin can only be approved by General Manager; OPEN-8 Draft and Pending-email accounts; OPEN-9 the PRD file is not edited.
- Still not done: engine wired into no HTTP route (SEC-030); no auth/session or TOTP MFA; audit-event wiring; x-field-policy, typed settings and runtime conformance in the contract; TRACEABILITY.csv not regenerated; native Android/iOS builds; TTL deletion; DB-level audit grants; production MongoDB (P1-043 BLOCKED). Phase table unchanged: Phase 1 PARTIAL, Phases 2 to 8 NOT STARTED.
- Test matrix: 115 rows: 51 PASS, 63 NOT RUN, 1 BLOCKED. The branch is stacked on phase1/authz-engine (no PR opened for that one), so merging it brings in both.

## Update 2026-12-08 (evening): owner second round, PRD edited (branch phase1/authz-owner-answers-2)
- Owner answered the six flagged items (15:58 IST): General Manager may create/edit/view/read base prices and the PRD should change (D-0067); the six customer operations are mine to define (D-0068); re-authentication range 60..86400 confirmed and the critical setting is mine to define (D-0066); Q-07 and Q-12 readings confirmed; Assistant Manager and General Manager read equal data (D-0069); counter cash entered by Super Admin needs no approval (D-0071); the PRD file is to be edited (D-0070).
- Built: GM base-price create/edit with Super Admin alone publishing (my reading, OPEN-10); two-tier re-authentication (20 critical operations, 15 minute default, env `STEP_UP_CRITICAL_MAX_AGE_SECONDS`); counter-cash waiver flag; management behaviour on the six customer operations (customer-view preview, base-price preview, upload rules); GM audit-log and area/PIN read. Policy now 91 grants: PRD 54, OWNER 25, PRD-INTERPRETED 6, INFERRED 6. Contract is 1.1.0-draft.4 (234 operations).
- PRD edited: sections 1, 6.3 to 6.6, 7.2, 7.4, 7.6, 9.4, 10.1, 13.3, 19.2, settings table, G-03 note, revision row and new Appendix E. Details I added beyond the owner's words are labelled "Recommended baseline" in the text.
- Found and fixed while checking: eight pricing operations in the contract still said "Super Admin only; no GM base-price modification" (now rewritten and pinned by a test); the mutation check had two targets that no longer matched the engine; one guard in the engine was reachable only through a map entry that does not exist (now covered by a custom-map test).
- Found, NOT fixed: D-0072, the customer price-quote operation has no input parameters.
- Verified locally (evidence/M8): `npm run ci` exit 0 with 93 tests, 0 failed, 0 skipped; mutation check 35 of 35 killed; contract check and review document current; TEST_MATRIX 122 rows: 56 PASS, 65 NOT RUN, 1 BLOCKED. GitHub Actions on commit 7f715cb: `verify`, `mobile` and `api-db` all succeeded (evidence/M8/github-actions-run.txt; P1-073). TEST_MATRIX is now 123 rows: 57 PASS, 65 NOT RUN, 1 BLOCKED. The follow-up commit that records this result was not itself run through Actions when this was written.
- Still stale and NOT edited: CLAUDE.md invariant "Super Admin alone edits base prices", `.claude/skills/kpf-nextjs-admin` ("GM cannot modify base prices"), Blueprint v1.0, OpenAPI v1.0, design SVGs (SEC-039). They need an owner-approved edit or regeneration.
- Open for the owner: OPEN-8 (Draft/Pending-email accounts), OPEN-10 (may General Manager publish base prices), OPEN-11 (is the 15 minute critical window and the 20-operation list right), OPEN-12 (customer price-quote inputs). Counter cash now has no approver (SEC-037): decide how counter cash is reconciled to banked cash.
- Still not done (unchanged): the engine is wired into no HTTP route (SEC-030); no auth/session or TOTP MFA; audit-event wiring; x-field-policy, typed settings and runtime conformance; TRACEABILITY.csv not regenerated; native Android/iOS builds; TTL deletion; DB-level audit grants; production MongoDB (P1-043 BLOCKED). Phase table unchanged: Phase 1 PARTIAL, Phases 2 to 8 NOT STARTED.

## Update 2026-12-08 (16:29 IST answers): General Manager publishes, CLAUDE.md edited (branch phase1/authz-owner-answers-2)
- Owner answers: General Manager publishes base prices too (D-0073); the 15 minute critical window and 20-operation list accepted, "Do the recommended" (D-0074); edit CLAUDE.md (D-0075); the price-quote input answer is recorded but does not name the customer inputs (D-0072, OPEN-12); no answer yet on counter-cash reconciliation (OPEN-13).
- Built: General Manager holds base-price publish (decide); the non-grantable rule for publish is Super Admin or General Manager; contract text and `x-required-roles` on the publish operation follow; web matrix cell updated; PRD 1, 6.3, 6.6, 10.1, 7.2, settings table and Appendix E updated; CLAUDE.md two lines edited; new test pins CLAUDE.md and the PRD (tools/tests/instruction-files.test.mjs).
- Verified locally (evidence/M9): 64 shared and tool tests and 31 web and API tests pass; mutation check 35 of 35 killed; contract check and review document current. `npm run ci` exit 0 with 95 tests, 0 failed. GitHub Actions on commit f723fb2: `verify`, `mobile` and `api-db` all succeeded (evidence/M9/github-actions-run.txt, P1-076). TEST_MATRIX: 126 rows, 59 PASS, 66 NOT RUN, 1 BLOCKED. The commit that records this result was not itself run through Actions when written.
- Open: OPEN-8 (Draft and Pending-email accounts), OPEN-12 (customer price-quote inputs), OPEN-13 (counter cash reconciliation). SEC-038: one General Manager can now create and publish a price alone. Still stale and not edited: `.claude/skills/kpf-nextjs-admin/SKILL.md`, Blueprint v1.0, OpenAPI v1.0, design SVGs (SEC-039).
- Unchanged: engine wired into no route (SEC-030); no auth/session or TOTP MFA; Phases 2 to 8 NOT STARTED.

## Update 2026-12-08 (16:42 IST answers): skill edited, price-quote inputs, Draft/Pending-email (branch phase1/authz-owner-answers-2)
- Owner answers: edit the skill (D-0078); price-quote reading confirmed (D-0072, D-0076); Draft and Pending-email accounts: do the recommended (D-0077).
- Built: `kpf-nextjs-admin` skill edited; contract 1.1.0-draft.5 gives the customer price quote variantId, quantity, unitCode, addressId and customerType and returns the price-quote resource (the response was the product resource before); Draft and Pending-email accounts keep no session and no customer operation, now pinned by an exhaustive test and two more mutants (37 in all); PRD 7.4 and Appendix E updated.
- Open: OPEN-13 (counter cash reconciliation). Purge period for unverified registrations and the privacy/grievance contact are not supplied by the business (SEC-041). The price-quote handler checks (address owned, type approved, no price gives 409) and the uniform public-route answers do not exist yet (P1-078, P1-079). Still stale and not edited: the kpf-payment-ledger cash line, Blueprint v1.0, OpenAPI v1.0, design SVGs (SEC-039).
- Unchanged: engine wired into no route (SEC-030); no auth/session or TOTP MFA; Phases 2 to 8 NOT STARTED.
- Verified (evidence/M10): `npm run ci` exit 0 with 97 tests, 0 failed; mutation check 37 of 37 killed; contract lint 0 errors (39 warnings). GitHub Actions on commit 478bb14: `verify`, `mobile` and `api-db` all succeeded (P1-080). TEST_MATRIX: 130 rows, 62 PASS, 67 NOT RUN, 1 BLOCKED.

## Update 2026-12-08 (17:08 IST answers): bank transaction number, public routes, purge, stale files (branch phase1/authz-owner-answers-2)
- Owner answers: counter cash is checked against cash banked by the Super Admin typing the bank transaction number (D-0079); purge of unverified registrations after 30 days and "do the recommended" for the public routes (D-0080); privacy and grievance contact stays a placeholder until the owner supplies it; "update all the required files" (D-0081).
- Built: policy function `cashBankReference` (Super Admin only, non-grantable to anyone else), operation `post_admin_cash_collections_id_bank_transaction_number`, contract 1.1.0-draft.6 fields, filter and schema; shared public-route policy module with an in-memory rate limiter; settings `UNVERIFIED_REGISTRATION_PURGE_DAYS` (30), `EMAIL_VERIFICATION_TTL_MINUTES` (1440), `PASSWORD_RESET_TTL_MINUTES` (30); PRD 6.6, 7.4, 13.3 and Appendix E (R4-1 to R4-5); web matrix cell.
- Files updated for stale rules: kpf-payment-ledger skill, Blueprint v1.0 (also the SMS removal and Collected rule that had never been applied there), OpenAPI v1.0 text, four design screen sentences and the admin overview sheet; `04_design_reference/DESIGN_DELTAS_2026-12-08.md` lists layout changes not drawn.
- My values, NOT owner or PRD values: the rate limits, the 60 second cooldown, the two link lifetimes, the bounds of the three settings, the standard re-authentication tier of the bank-number operation, the number format (4 to 64 characters). They are labelled in the contract, the policy module and DECISIONS D-0079/D-0080.
- Open: OPEN-14 (one bank number on several entries; accepted for now), OPEN-15 (privacy and grievance contact, owner will supply), OPEN-16 (duplicate mobile at registration; my recommendation is to accept and flag at approval; link lifetimes to confirm). SEC-043: the bank number is a manual record, not a bank check.
- Not built (unchanged): no handler for the bank-number operation, the five public routes or the purge job; the shared limiter store; equal work and timing; engine wired into no HTTP route (SEC-030); no auth/session or TOTP MFA; audit-event wiring; x-field-policy (so "the number is not shown to Marketing" is only a contract statement); typed settings; runtime conformance; TRACEABILITY.csv not regenerated; native builds; Phases 2 to 8 NOT STARTED.
- Verified locally (evidence/M11): `npm run ci` exit 0 with 117 tests, 0 failed; mutation check 46 of 46 killed (9 new mutants for the bank number and the public-route policy); contract check v1.0 and v1.1 pass; contract lint 0 errors, 40 warnings; review document current; TEST_MATRIX 138 rows: 70 PASS, 67 NOT RUN, 1 BLOCKED. GitHub Actions on commit 3add87a: `verify`, `mobile` and `api-db` all succeeded (P1-089, evidence/M11/github-actions-run.txt).

## Update 2026-12-08 (17:46 IST answers): numbers accepted, no repeat bank number, no duplicate mobile (branch phase1/authz-owner-answers-2)
- Owner answers: the numbers I proposed are accepted (D-0082); a bank transaction number can be used once (D-0083); no duplicate mobile numbers (D-0084); wait for the privacy and grievance route (D-0085).
- Built: `packages/shared/src/security/uniqueness-keys.js` (`bankNumberKey`, `mobileKey`) with tests; contract 1.1.0-draft.7 text (409 and 422 for the bank number, no-duplicate rule on registration, owner-accepted labels); PRD 7.4, 13.3 and Appendix E (R5-1 to R5-4); Blueprint index note for a reservation collection; review document (R5-1 to R5-4; open items now OPEN-15 and OPEN-17 only).
- My additions the owner did not state: replaced bank numbers stay reserved; numbers differing only in case, spaces or separators count as the same; an email notice goes to the address entered when a mobile number or email is already registered.
- Open: OPEN-15 (privacy and grievance contact, waiting); OPEN-17 (what counts as the same mobile number: country code, alternate mobile). SEC-044: the mailbox can still be used to probe whether a number is registered.
- Not built (unchanged): no handler, users collection, unique index or reservation collection exists; the bank-number operation, the five public routes and the purge job are contract and policy only; engine wired into no HTTP route (SEC-030); no auth/session or TOTP MFA; Phases 2 to 8 NOT STARTED.
- Verified locally (evidence/M12): `npm run ci` exit 0 with 123 tests, 0 failed; mutation check 51 of 51 killed (5 new mutants for the two uniqueness keys); contract check v1.0 and v1.1 pass; contract lint 0 errors, 40 warnings; review document current; TEST_MATRIX 143 rows: 74 PASS, 68 NOT RUN, 1 BLOCKED. GitHub Actions on commit 8680fc3: `verify`, `mobile` and `api-db` all succeeded (P1-093).

## Update 2026-12-08 (17:57 IST answers): Indian numbers only, main mobile only (branch phase1/authz-owner-answers-2)
- Owner answers: the app is for Indian numbers only (+91, 10 digits) and numbers are compared on the 10 digits (D-0086); the alternate mobile number is not checked against other accounts (D-0087). Closes OPEN-17. Open items now: OPEN-15 only (privacy and grievance contact, waiting).
- Built: `mobileKey` on 10 digits and `MOBILE_PATTERN` in `uniqueness-keys.js`; contract 1.1.0-draft.8 with the Indian pattern on all nine mobile inputs (four of them took any string before); registration text says only the main mobile is checked; PRD 7.1 and Appendix E (R6-1, R6-2); review document; design delta note for the "+91 98XXX XXXXX" mock; the gap-resolution and remediation-spec lines that allowed other countries are annotated as superseded.
- Contradiction found and recorded (D-0086): this reverses the earlier remediation defect D16, which had removed the +91 pattern because the PRD set no country rule. The owner's ruling now sets it.
- My choices, not the owner's: a bare `91` prefix and spaces are refused; the first digit is not checked.
- Not built (unchanged): no handler, users collection, unique index or reservation collection exists; the bank-number operation, the five public routes and the purge job are contract and policy only; engine wired into no HTTP route (SEC-030); no auth/session or TOTP MFA; Phases 2 to 8 NOT STARTED.
- Verified locally (evidence/M13): `npm run ci` exit 0 with 124 tests, 0 failed; mutation check 54 of 54 killed (3 new mobile mutants; one first survived on a space inside 10 characters and was killed after I added test inputs); contract check v1.0 and v1.1 pass; contract lint 0 errors, 40 warnings; review document current; TEST_MATRIX 144 rows: 75 PASS, 68 NOT RUN, 1 BLOCKED. GitHub Actions on commit 2bae9fb: `verify`, `mobile` and `api-db` all succeeded (P1-095, evidence/M13/github-actions-run.txt); TEST_MATRIX now 145 rows: 76 PASS, 68 NOT RUN, 1 BLOCKED.

## Update 2026-12-08 (18:30 IST answers): sign-in, MFA, public routes, purge, bank number built (branch phase1/authz-owner-answers-2)
- Owner: "All the suggestions given by you are approved. Do the recommended for all the above-mentioned 6 points. Take the decisions on the best of your knowledge." Decisions D-0088 to D-0094; risks SEC-045 to SEC-047; PRD Appendix E R7-1, R7-2; contract 1.1.0-draft.9.
- Built (all new code is JavaScript): users collection with unique indexes on email, mobile and one Super Admin, plus ten sign-in collections; shared TOTP, lockout, password and session-settings modules; Argon2id, token hashing and sealed MFA seeds; customer login, refresh with rotation and reuse detection, logout; management login, TOTP enrol/confirm/challenge and re-authentication, Super Admin one-time claim script; the HTTP gate for all 235 contract operations (D-0089); the shared Mongo rate limiter; the five public account routes with an email queue and English and Hindi draft texts; the worker with the 30-day purge and the email sender; the bank-number operation with its reservation collection; a composition root and server entry; `.env.example` names only.
- Not built or blocked: Amazon SES adapter (needs an AWS account and verified domain; production cannot start until it exists, by design); PIN check (no geography master, so registration answers 422 until Phase 3); sign-in by mobile number; user and device session list; MFA reset process and custodian (OPEN-18); WEBAUTHN; breached-password check; per-user permission overrides; management user creation; Phases 2 to 8 NOT STARTED. 220 of 235 operations answer 501 after authorisation.
- Contradictions found and recorded: Blueprint users status list vs PRD (no SUSPENDED, still has DELETED) (D-0088); contract said JWT, tokens are opaque (D-0091); contract 423 Locked vs engine 403 (D-0089); contract had no re-authentication endpoint, nowhere for the MFA seed or recovery codes, and a challenge response that could not carry a session (D-0092, draft.9); PRD 7.2 sign-in identifiers (username, email, mobile) vs email only as built; PRD 7.2 "users can see and end sessions" not built.
- Verified (evidence/M14): `npm run ci` exit 0, 148 tests, 0 failed; mutation check 70 of 70 killed (16 new); contract check and lint (0 errors, 40 warnings); review document current. GitHub Actions on commit a6a56fd: `verify`, `mobile` and `api-db` all succeeded; the api-db job ran 68 tests with 0 skipped on a real MongoDB 8.0 replica set, including the 23 new database tests in `apps/api/test/accounts.integration.test.js` (public routes, sign-in, lockout, refresh theft, Super Admin bootstrap, MFA replay, bank number races, purge, email queue); all passed on the first run (P1-101 to P1-106, P1-109). Limits: no MongoDB exists in this workspace (an attempt to install one from the conda-forge channel was refused by the session's safety check, and I did not work around it), so I could not debug locally; the database-backed services have no mutation check, so these tests are not proven to catch a broken service; email delivery, PIN coverage, MFA recovery, WEBAUTHN and sign-in by mobile number are still not built.
- TEST_MATRIX 159 rows: 88 PASS, 69 NOT RUN, 2 BLOCKED (SES delivery, and the earlier one).

## Update 2026-12-08 (19:08 IST answers): SMTP email, my sessions, MFA reset (branch phase1/authz-owner-answers-2)
- Owner answers (D-0095): no AWS account or sending domain yet, host "not necessarily AWS", supplied at deployment; MFA reset custodian is the Super Admin; privacy and grievance contact to be updated before deployment (placeholders stay); bank number "4 to 24 random characters, do not tighten your guess" (rule unchanged); Hindi wording "suggest the best you could and proceed".
- Built (all JavaScript): provider-neutral SMTP transport with nodemailer 10.6.4 (D-0096; replaces the unbuilt SES setting); Hindi email wording polished and a new MFA-reset notice template; `get_me_sessions` and `delete_me_sessions_sessionId` served, with the contract's page envelope in the router (D-0097); `post_admin_users_id_mfa_reset` with policy function `managementMfaReset` (Super Admin only, critical re-authentication, not grantable), service, handler and the operator script `apps/api/scripts/reset-management-mfa.js` (D-0098); contract 1.1.0-draft.10 (236 operations); PRD Appendix E R7-2 to R7-4 and the consequences list updated; SEC-046 to SEC-048.
- Contradictions and gaps found, not resolved: PRD 20.4 and 20.5 name AWS Mumbai while the owner now says any server (OPEN-19: must data stay in India?); the owner's bank number answer asks for both a 4 to 24 range and "do not tighten" (OPEN-20); the Super Admin cannot reset their own MFA through the API (operator script only); no management password reset exists; the Hindi wording has not been read by a native speaker.
- Still open: OPEN-15 (privacy and grievance contact: before deployment), OPEN-19, OPEN-20. Not built or blocked: real email delivery (needs provider, domain, credentials); PIN check (no geography master, so registration answers 422 until Phase 3); sign-in by mobile number; management user creation and management password reset; MFA enabling for Assistant Manager and Marketing; a breached-password check; Phases 2 to 8 not started.
- Verified locally (evidence/M15): `npm run ci` exit 0 (164 tests counted, 0 failed; the two MongoDB suites were SKIPPED because this workspace has no MongoDB); mutation check 73 of 73 killed (3 new for MFA reset; covers pure and gate logic only, not DB-backed services); contract check and lint (0 errors, 40 warnings); review document current; 6 SMTP transport tests against an in-process server. The new database tests (my sessions, MFA reset) have NOT run yet; results of GitHub Actions are recorded below once read.
- **First CI run on commit 99e7d08 FAILED** (api-db job; `verify` and `mobile` passed). The real database found two defects that could not show locally: (1) a session id that does not exist answered 403 instead of 404, because the authorisation engine treats an empty owner id as "record not loaded" (fixed with a non-empty `NO_OWNER` value; a router test now covers it); (2) the MFA reset audit event used a field name the audit module refuses as secret-looking (`unusedRecoveryCodes`; renamed `unusedBackups`, and the payload is now a tested function). The failure also hid the later steps of two tests, so the fix commit is the first real run of those steps. Result of the fix commit is recorded below.
- **CI result on the fix commit 2af33a1: all three jobs succeeded** (`verify`, `mobile`, `api-db`); `api-db` ran 91 tests, 0 skipped, 0 failed, on a real MongoDB 8.0 replica set, including the 3 sessions tests and 4 MFA reset tests added here (evidence/M15/github-actions-run.txt, P1-117). Not covered by any test: real email delivery, a native Hindi read, the operator script run as a command-line program (its service function is tested; the argument handling is not), the SMTP STARTTLS path against a server that offers TLS (only the refusal when it does not offer it).
- TEST_MATRIX 167 rows: 96 PASS, 69 NOT RUN, 2 BLOCKED.

## Update 2026-12-08 (21:17 IST, "Continue"): response conformance check (branch phase1/authz-owner-answers-2)
- Built (D-0099): a test-only check that compares every API answer with the v1.1 contract (declared status, media type, schema), the router records the operation id, and `createApp`/`buildApp` take an optional `responseCheck` that only tests pass in. Three layers: all 236 operations swept through the real gate (472+ responses), each real mapper checked with realistic documents (no database needed), and a last test in the database-backed suite that asserts every response it provoked matched the contract and none was a 501.
- It found one real mismatch: `CashCollectionResource` did not declare the `version` the server returns. Contract is now `1.1.0-draft.11` (236 operations; lint 0 errors, 40 warnings). The check flags that field against the draft.10 contract.
- Verified: locally `npm run ci` exit 0 and the conformance tests pass; **GitHub Actions run 48099856294 on commit 2d05b6b: `verify`, `mobile` and `api-db` all succeeded; `api-db` ran 102 tests, 0 skipped, 0 failed on a real MongoDB 8.0 replica set, including the new database-suite conformance test (P1-120 PASS, evidence/M16/github-actions-run.txt)**.
- Limits: 213 of 236 operations have no handler, so their success bodies cannot be checked; the check only sees what the tests provoke and is not a runtime guard (SEC-049). Noticed, not changed: the re-authentication answer's `expiresAt` is the current time (matches the schema, means nothing as an expiry); the contract declares no 501.
- P1-017 (runtime conformance for every operation) stays NOT RUN, with a note: 213 operations have no handler yet.

## Update 2026-12-08 (21:17 IST, "Continue"): sign-in by mobile number (branch phase1/authz-owner-answers-2)
- Built (D-0100): customers sign in with an email address or an Indian mobile number in one field `identifier` (contract draft.12; the old `email` field is refused with 422). An "@" means email; anything else must be a mobile number (10 digits, optional +91, outer spaces ignored). Only the main number counts; every failure gives the same 401; failures by number and by email share one lockout. Management sign-in stays email only; no username. PRD Appendix E row R7-5 and the sign-in consequence note updated.
- Recorded, not resolved: the Blueprint's sign-in row still says "Email + password login" (PRD ranks above it; left unedited); mobile numbers are unverified, so the first registrant owns a number as a login name (SEC-050, OPEN: how a person whose number is taken is helped); no sign-in screen exists yet.
- Verified locally (evidence/M16): `npm run ci` exit 0, 177 tests counted, 0 failed (the two MongoDB suites are SKIPPED here: no MongoDB in this workspace); mutation check 76 of 76 killed (3 new); contract check and lint (0 errors, 40 warnings); authz review current. **GitHub Actions run 48100841871 on commit 3db4406: `verify`, `mobile` and `api-db` all succeeded; `api-db` ran 105 tests, 0 skipped, 0 failed on a real MongoDB 8.0 replica set, including the three new mobile sign-in tests (P1-122 PASS, evidence/M16/github-actions-run.txt).**
- TEST_MATRIX 173 rows: 102 PASS, 69 NOT RUN, 2 BLOCKED.

## Update 2026-12-08 (21:17 IST, "Continue"): Phase 1 checklist and MFA recovery runbook (branch phase1/authz-owner-answers-2)
- `docs/REVISED_VERTICAL_SLICE_IMPLEMENTATION_PLAN.md` section 7 rewritten to match what is built and verified. It had still said the engine was wired into no route and that sign-in, MFA and the outbox did not exist. Its honest summary: Phase 1 is NOT finished. Open: upload pipeline, structured security logging, database-level audit grants, `x-field-policy` and typed settings in the contract, success-body conformance for 213 operations without a handler, native app builds, a pull request and `main`, and the geography master (so registration can pass the PIN check).
- New `docs/MFA_RECOVERY_RUNBOOK.md`: three cases (a user other than the Super Admin, the Super Admin resets them; the Super Admin loses the authenticator, only the operator script helps), what each step does, and what has no procedure (management password reset). Findings that matter: a recovery code lets a person sign in but NOT set up a new authenticator (setup answers 409 while one is active), so a new phone always needs a reset; with one Super Admin and nobody holding database access there is no way back in. Steps marked "suggested" are my recommendations, not owner rulings.
- Not rehearsed on any production system (none exists).
- Next foundation items per the plan: upload pipeline, structured security logging and alert hooks, then Slice B (geography and PIN master). Open for the owner: OPEN-15, OPEN-19, OPEN-20, SEC-050 (people whose number is taken).

## Update 2026-12-08 (21:42 IST, "Continue with the next plan"): structured security logging (branch phase1/authz-owner-answers-2)
- Built (D-0101, Phase 1 item 11, application side): one JSON line per call; secrets, emails, mobile numbers and tokens masked; an access line per request and security events (`access.refused`, `auth.account_locked`, `mfa.reset`); the audit writer and the logger now share one definition of a secret field name. **Leak found and fixed:** the 500 handler logged raw error messages, and a database duplicate-key message quotes the stored email or mobile number; errors are now logged by name and code only.
- Contradiction recorded, not resolved: the plan says "alerting hooks"; the PRD (20.5) says alerting was not requested. No alert is sent; the only hook is the security tag.
- NOT done and not provable yet: 180-day India retention, tamper protection, collecting logs from every system, NTP sync to NIC or NPL (docs/LOGGING_RETENTION_AND_CLOCK_PLAN.md; P1-010 stays NOT RUN; SEC-052). Needs the host (OPEN-19), and the owner has not named a CERT-In contact or who would notice an incident (D-0028 6-hour duty).
- Verified locally (evidence/M17): `npm run ci` exit 0, 191 tests counted, 0 failed (the two MongoDB suites are SKIPPED here); mutation check 83 of 83 killed (7 new for logging); prettier and contract gates pass. GitHub Actions run 48104273188 on commit b8bdc03: `verify` 191 tests, `api-db` 120 tests on a real replica set, 0 skipped, 0 failed, `mobile` green (evidence/M17/github-actions-run.txt); that run is what proves the database-suite leak check (P1-125).
- TEST_MATRIX 175 rows: 104 PASS, 69 NOT RUN, 2 BLOCKED.

## Update 2026-12-08 ("Continue with the next plan", part 2): private upload pipeline (branch phase1/authz-owner-answers-2)
- Built (D-0102, Phase 1 item 10): intent, bytes (`PUT /assets/{id}/content`, new in contract draft.13) and complete; quarantine then checked files in a private local directory; token, size, checksum, type-from-content, picture re-encoding, PDF and CSV checks; optional ClamAV (`UPLOAD_SCANNER=clamd`), fail closed; every state change is one conditional update; hourly clean-up job in the worker; management intents audited; `.env.example` lists the new settings.
- Contract gaps found and fixed in draft.13: no operation received the bytes, nothing returned the token that complete requires, the management intent answered a type that cannot carry the address, refusals were undocumented. Seventh dual-auth operation beyond the owner's six (Q-11), recorded in D-0102.
- **Decisions for the owner (my proposals, not approved):** size caps (5 MiB pictures and invoices, 10 MiB ticket attachments and import files, 25 MiB ceiling), accepted types (JPEG, PNG, WebP; PDF for ticket attachments and invoices; CSV for imports), 15-minute upload address, 24-hour abandonment, rate limits (60, 120 and 120 per account per hour), scanner choice. Also: XLSX refused (PRD names it for imports), HEIC not accepted, no retention period for uploaded files.
- NOT built: any download or attach feature (no operation reads an AVAILABLE file and who may read which file depends on unbuilt features), serving with attachment and nosniff, a real ClamAV run, a shared directory for API and worker, object-storage adapter, deletion of unattached files. Risks SEC-053 to SEC-058.
- Verified locally (evidence/M18): `npm run ci` exit 0, 223 tests counted, 0 failed (the three MongoDB suites are SKIPPED here); upload unit tests 30 of 30; mutation check 126 of 126 killed (43 new; the first full run killed 122 of 127, two of the 127 runs hung because a test helper kept a fake server open and the endless-stream test never ended, five survived and four tests were strengthened, one mutant was shown to be redundant and dropped); contract check and lint (0 errors, 40 warnings); authz review current; test-matrix gate passes. The database-backed suite `assets.integration.test.js` ran on GitHub Actions: the first run (48117729480, commit 08001e4) failed one test on a wrong expectation of mine (403 for an intent body without a purpose, not 422; fixed in the test, D-0102 item 10); the second run (48118366532, commit f65c9b3) is green: `verify` 223 tests, `api-db` 156 tests on a real replica set, 0 skipped, 0 failed, `mobile` green (evidence/M18/github-actions-run.txt; P1-133 PASS).
- TEST_MATRIX 187 rows: 114 PASS, 71 NOT RUN, 2 BLOCKED.
- Next: Slice B (geography and PIN master) so customer registration can pass the PIN check; it needs the owner's PIN serviceability data, which must not be assumed.

## Update 2026-12-08 (23:07 IST, "Proceed with the Next Plan, Slice B"): geography and PIN master, structure and import tool only (branch phase1/authz-owner-answers-2)
- Built (D-0103): five-level places (State, District, Taluka, Village/City, PIN code) in one collection; five public pickers (only places whose whole chain is active); Super Admin creates and edits, General Manager and Assistant Manager read; the registration address check now needs five places that form one active chain; an operator import tool (`npm run geo:import`, dry run by default, see docs/GEOGRAPHY_IMPORT.md). Contract draft.14 fixes five defects (changelog).
- **The list of served PIN codes is EMPTY, as the owner instructed.** `data/geography/geo-master.csv` is a header only; nothing is seeded. Registration therefore still answers 422 PIN_NOT_SERVICEABLE for everyone until a chain is imported.
- **Contradiction for the owner:** PRD 8.1 says the initial live service PIN is 455001, Dewas, Madhya Pradesh. Your instruction says empty. I followed the instruction (PRD 20.5 also forbids placeholder coverage). Tell me if 455001 should be loaded, and give me the district, taluka and village/city names and Hindi names for it.
- Limits to know: a PIN is stored once, under one Village/City; a place created under the wrong parent cannot be moved or re-created (its code stays taken); the pending-orders guard is a stand-in that always says "none" (SEC-059); the operator name in the audit is typed, not verified (SEC-061).
- NOT built: PRD 8.3 cascade to customers, Marketing assignments, products and carts; PRD 19.1 web import screens; PRD 8.2 serviceability by product and customer type and Marketing PIN assignments.
- My proposals, not owner-approved (D-0103): 300 requests a minute per address on the pickers, names up to 150 characters, codes up to 20, sort order 0 to 99,999, import file up to 10 MiB and 50,000 lines, batches of 500.
- Count corrected: operations with no handler are 207 of 237, counted by building every handler factory (30 handlers). The earlier figures 213 and 210 were derived by subtraction and did not match; P1-017 and the plan are corrected.
- Verified locally (evidence/M19): 22 rule tests and 13 database-free API tests pass; mutation check 201 of 201 killed (75 new); contract check and lint (0 errors, 40 warnings); authz review current; `npm run ci` exit 0, 258 tests counted, 0 failed, the four MongoDB suites SKIPPED here (suite-level SKIP lines; the TAP summary's `skipped 0` does not count them).
- **GitHub Actions run 48127150766 on commit 6e57577: `verify`, `mobile` and `api-db` all succeeded.** `verify` 258 tests; `api-db` 203 tests on a MongoDB 8.0 replica set, 0 failed, none skipped; the new location-master suite (11 groups: empty master, who may do what, create, pickers, admin list, update, registration chain, guard, import service, import command, contract conformance) passed on its first real run (evidence/M19/github-actions-run.txt). P1-142 and P1-143 are PASS. Still NOT RUN: query plans on a realistic volume (P1-144) and a 50,000-line import (P1-145). No pull request has been opened and `main` is unchanged.
- TEST_MATRIX 195 rows: 120 PASS, 73 NOT RUN, 2 BLOCKED.
- Next: the owner decides the open items (OPEN-15, OPEN-19, OPEN-20, SEC-050, SEC-052, the 455001 question, wrong-parent moves) and the next plan item.

## Update 2026-12-09 ("Proceed with the Next Plan", Slice A part 1): onboarding review and the customer's own profile (branch phase1/slice-a-registration)
- Slice B was merged into `main` by pull request #2 at the owner's request (merge commit b5d6c53); CI on `main` (run 48130543853) succeeded. Slice A is on its own branch and is not merged.
- Built (D-0104): email verification now creates the profile, address and consent records in the same transaction as the status change; the approval queue (oldest first, status and PIN code filters, paging); approve, reject and Super Admin override, one transaction each with Idempotency-Key and `expectedVersion`; approval and rejection emails in English and Hindi that never carry the reason; `GET` and `PATCH /customers/me`; contract draft.15 (rejection reason, list parameters and If-Match removed where meaningless, three unbounded values bounded so the database cannot refuse what the contract accepted, refusals documented).
- **Gap for the owner (OPEN-21):** PRD 7.4 promises a rejected customer "the available re-submission route", but the contract has no operation to correct a rejected profile and resubmit it. Today the only way out of REJECTED is the Super Admin override, which approves the profile as submitted. The rejection email was reworded so it does not promise a next step that does not exist. Which route do you want?
- **Marketing:** a Marketing user sees only registrations they onboarded in a PIN code assigned to them. Assignments, drafts and the hand-off are not built (Slice A part 2) and nothing assigns PIN codes yet, so Marketing sees an empty queue and a 403 SCOPE_DENIED on any single registration (the same whether it exists or not). That is deliberate (SEC-065) and its allowed path is untested on real data (P1-153 BLOCKED).
- My proposals, not owner-approved (D-0104): approved types must be a subset of what the customer asked for; an override approves exactly the requested types; the customer is not shown who decided; the email only says a decision was made; the profile PATCH has no If-Match.
- Found and fixed while testing: the profile PATCH accepted a GSTIN of any length while the database allows 15 characters (a 500 waiting to happen); the contract now requires the same 15 capital letters or digits as registration. Two geography mutants had lost their targets after I refactored the address check; they are repaired and four more cover the new address resolver.
- NOT built: Marketing PIN assignments, drafts and hand-off (part 2); customer address operations; admin customer and user management; every screen. Operations without a handler: 200 of 237 (37 handlers, counted by building every handler factory).
- Verified locally (evidence/M20): 15 rule tests and 22 database-free service and handler tests pass; contract check and lint (0 errors, 40 warnings); authz review current; `npm run ci` exit 0, 304 tests counted, 0 failed, the five MongoDB suites SKIPPED here (the TAP summary's `skipped 0` does not count suite-level skips); mutation check 247 of 247 killed (46 new, 2 repaired).
- **GitHub Actions run 48233954990 on commit 089b879: `verify`, `mobile` and `api-db` all succeeded** (`verify` 304 tests; `api-db` 255 tests on a MongoDB 8.0 replica set, 0 failed, none skipped; evidence/M20/github-actions-run.txt). The first two runs on this branch failed (15 and then 5 tests in `api-db`) and found three defects of mine that no local test could: the engine refuses an approval unless the handler loads the record; it returns a list scope as an array of groups (a Marketing list was a 500); and reads inside a transaction must not run in parallel on one session (every profile PATCH was a 500). All fixed, each now covered by a database-free test that uses the real engine, and 8 more mutants.
- Observation for the owner: the re-authentication window for step-up actions (including the Super Admin override) defaults to 24 hours. It is existing configuration, not something I changed; say if you want it shorter.
- TEST_MATRIX 204 rows: 127 PASS, 73 NOT RUN, 4 BLOCKED.
- Still open for the owner: OPEN-15, OPEN-19, OPEN-20, OPEN-21, SEC-050, SEC-052, SEC-063 to SEC-066, the 455001 question, wrong-parent geography moves, the Slice A and Slice B proposals above.
- Next: Slice A part 2 (Marketing PIN assignments, drafts, single-use hand-off); the branch is pushed and not merged.

## Update 2026-12-09 (11:20 IST, Slice A part 2, first piece): Marketing PIN assignments (branch phase1/slice-a-registration)
- Owner instruction this turn: use no connector (Graphify was offered; not connected and not used). Ponytail was not found in the plugin catalogue or the connector registry; the owner has not yet said what it is.
- Built (D-0105): `POST` and `PATCH /admin/marketing-pin-assignments`, Super Admin only; one assignment per Marketing user; the Marketing principal now carries `assignedPins`, read on every request. Operations without a handler: 198 of 237.
- Verified locally: 6 rule tests, 16 of 16 new mutants killed, lint clean, 310 tests pass. NOT verified: the 5 database tests (`pin-assignments.integration.test.js`); there is no MongoDB here and CI has not run them yet. The mutants for the service and the principal change cannot be killed locally (their tests need the database), so they are not written.
- Contract gaps for the owner (D-0105): no list/read/revoke operation, `marketingUserId` required in PATCH, no reason, no idempotency key. Contract text unchanged; a draft.16 will document the refusals once all of part 2 is built.
- Still not built in part 2: Marketing drafts (3 operations), hand-off (create, read state, revoke) and the five public hand-off operations. P1-153 stays BLOCKED until drafts and hand-off exist.
- TEST_MATRIX 207 rows: 128 PASS, 75 NOT RUN, 4 BLOCKED.
- CI run 48238521752 (commit f7abad8): `verify` and `mobile` passed; `api-db` failed 2 of 5 new tests. One was a test bug (an unauthenticated call used the default token). One was a real defect of mine: an update with no `effectiveFrom` reset the start to now. Fixed (omitted dates keep their stored value) and covered by a rule test and 2 more mutants; awaiting the next CI run.
- **GitHub Actions run 48239052685 on commit df881e6: `verify`, `mobile` and `api-db` all succeeded** (`api-db` 260 tests, 0 failed, none skipped; the 5 PIN assignment tests pass; evidence/M21). TEST_MATRIX 207 rows: 130 PASS, 73 NOT RUN, 4 BLOCKED.

## Update 2026-12-09 (Slice A part 2, second piece): Marketing drafts (branch phase1/slice-a-registration)
- Built (D-0106): `POST`, `GET`, `PATCH /admin/onboarding/drafts`. A draft is a DRAFT account with no password, session or consent, a DRAFT profile that is never in the review queue, and an address; it reserves the mobile number and email. Marketing only in an assigned PIN code and only their own drafts; a maker (even a General Manager) cannot approve their own draft. Operations without a handler: 195 of 237.
- Contract draft.16: the draft's customer details finally have limits (they had none, so a long name would have been a 500); refusals described for drafts and PIN assignments. Contract check, lint (0 errors, 40 warnings) and authz review pass.
- Found and fixed while testing: the engine does not enforce the DRAFT condition for Super Admin and General Manager (the policy puts it on Marketing's grant only), so the service refuses an edit of a submitted record itself; the engine accepts a Super Admin or General Manager update with no record loaded, so the handler loads it for every writing role.
- Verified locally: 12 draft tests, 3 rule tests, 25 of 25 new draft mutants killed (the filter also runs one older hand-off mutant: 26 of 26), lint clean, `npm run ci` exit 0 (324 tests). NOT verified: the 7 database tests (`drafts.integration.test.js`); CI has not run them.
- For the owner (D-0106): staff learn that a number is taken (SEC-069); abandoned drafts hold the number for ever until a purge is built (SEC-070); no hand-off lock yet (SEC-071); SA and GM may create drafts (policy) though the PRD describes drafts as Marketing's; the draft has no language until the hand-off.
- Still not built in part 2: hand-off (create, read state, revoke) and the five public hand-off operations; P1-153 stays BLOCKED.
- TEST_MATRIX 210 rows: 132 PASS, 74 NOT RUN, 4 BLOCKED.
- **GitHub Actions run 48243843493 on commit afded96: `verify`, `mobile` and `api-db` all succeeded**; the 7 drafts database tests pass (evidence/M21/github-actions-drafts.txt). Full mutation check 290 of 290 killed (evidence/M21/authz-mutation.txt); `npm run ci` exit 0, 325 tests. TEST_MATRIX 210 rows: 133 PASS, 73 NOT RUN, 4 BLOCKED. Two older customer-records mutants had stale target text after the drafts change and were updated.

## Update 2026-12-09 (Slice A part 2, third piece): the hand-off (branch phase1/slice-a-registration)
- Built (D-0107): `POST/GET /admin/onboarding/drafts/{id}/handoff`, `POST .../handoff/revoke`, `POST /handoff/redeem`, `GET/PATCH /handoff/draft`, `POST /handoff/email/verify`, `POST /handoff/submit`. Handlers: 50 of 237 operations now have one (187 without, counted by building every handler factory).
- New: collection `onboardingHandoffs`; a hand-off session principal in the resolver; the draft lock (409 `HANDOFF_ISSUED`); the customer's own change path in the draft service; a bilingual confirmation email; `buildConsentRecord` extracted so registration and hand-off build consent the same way; contract draft.17 (descriptions only; check, lint 0 errors and 40 warnings, authz review current).
- Verified locally: 10 rule tests, 15 DB-free hand-off tests, 29 new mutants killed (30 with the older binding one), draft and customer-record mutants re-run after the refactor, email template tests, lint. The 9 database tests (`handoff.integration.test.js`) passed in CI on the second run (see the last line).
- For the owner (D-0107): the proposed lifetimes and limits; nothing proves the person opening the link is the customer (SEC-074); link and session theft (SEC-072, SEC-073); no way to resend the confirmation email; no draft language; the link's domain.
- Still not built in part 2: the purge of abandoned drafts (SEC-070) and any screen. P1-153 (Marketing allowed path on real data) can now be written: drafts and hand-off exist.- Measured: `npm run ci` exit 0 with 350 tests (evidence/M22/ci-local.txt); full mutation check 319 of 319 killed (evidence/M22/authz-mutation.txt); TEST_MATRIX 215 rows before the CI result (137 PASS, 74 NOT RUN, 4 BLOCKED).
- **GitHub Actions run 48247370926 on commit 455f0d7: `verify`, `mobile` and `api-db` all succeeded** (`api-db` 303 tests, 0 failed, none skipped; the 9 hand-off tests pass; evidence/M22/github-actions-run.txt). The first run (48246918367, commit de0cafd) failed 2 of the 9: both were mistakes in my tests (a wrong queue status value, and Marketing is refused 403 before the service's 409), not in the code. TEST_MATRIX 215 rows: 138 PASS, 73 NOT RUN, 4 BLOCKED.
- **P1-153 (Marketing scope on real data) now PASS:** GitHub Actions run 48247895479 on commit c5f95cc, all three jobs succeeded; the new test takes a real draft through the hand-off and shows that only the Marketing user who onboarded the customer, in an assigned PIN code, sees it, and that it leaves scope when the assignment shrinks or ends. TEST_MATRIX 215 rows: 139 PASS, 73 NOT RUN, 3 BLOCKED (P1-043, P1-107, P1-154), counted from the file.

## Update 2026-12-09 (owner answers; draft purge) (branch phase1/slice-a-registration)
- Owner answers recorded (D-0108): SEC-074 accepted as it is; the proposed hand-off figures confirmed; gap decisions taken (no resend operation, bilingual email, Hindi wording stays a pre-launch item, OPEN-22); 30 days for abandoned drafts; "Ponytail" ignored.
- Built: `purgeAbandonedDrafts` (hourly in the worker, `DRAFT_PURGE_DAYS`, default 30); contract draft.18 (one sentence on POST drafts); SEC-070 mitigated in code.
- Verified locally: 8 purge tests and the setting's env test, 10 of 10 purge mutants killed (evidence/M23/purge-local.txt). The database test (11th in `handoff.integration.test.js`) is NOT yet run.
- For the owner (D-0108): the 30 days are counted from the day the draft was made, not from the last edit.
- Measured: `npm run ci` exit 0 with 358 tests (evidence/M23/ci-local.txt); full mutation check 329 of 329 killed (evidence/M23/authz-mutation.txt).
- **GitHub Actions run 48251254894 on commit 829595f: `verify`, `mobile` and `api-db` all succeeded** (`api-db` 313 tests, 0 failed, none skipped; the purge database test passes). TEST_MATRIX 217 rows: 141 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file.

## Update 2026-12-09 ("Continue with the Next Plan"): Slice B remainder, customer addresses (branch phase1/slice-a-registration)
- Built the four `/customers/me/addresses` operations (list, add, edit, deactivate): `shared/addresses/address-rules.js`, `services/address-service.js`, `handlers/address-handlers.js`, wired in `compose.js`. 54 handlers now, 183 of 237 operations without one.
- Local `npm run ci` exit 0, 362 tests, 0 failed (evidence/M24/ci-local.txt). The new database test (P1-169) is written but NOT yet run: no MongoDB here, so it counts only after a CI run. No mutation run was done for this code.
- D-0109 holds six proposals and two contract gaps (no If-Match, no Idempotency-Key); SEC-075 and SEC-076 stay open until P1-169 passes. TEST_MATRIX 219 rows: 142 PASS, 74 NOT RUN, 3 BLOCKED, counted from the file.
- Next: push, read the CI run; then admin customer and user management (Slice B remainder: get_me, admin users, admin customers) or Slice C (catalogue, units, pricing classes).
- **GitHub Actions run 48252568057 on commit de07b22: `verify`, `mobile`, `api-db` all succeeded** (api-db 322 tests, 0 failed, none skipped; the nine address tests pass). P1-169 is now PASS: TEST_MATRIX 219 rows, 143 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file.

## Update 2026-12-09 (13:19 IST "Build admin customer and user management, then Slice C"): users and customers (branch phase1/slice-a-registration)
- Built 9 operations: `get_me`; admin customers list, read, edit; admin users list, read, edit, deactivate, reactivate. 63 handlers now, 174 of 237 operations without one. NOT built: `post_admin_users` and `post_admin_users_id_delete` (D-0110 e: the contract has no first-password or MFA-enrolment step for a new management user, and no erasure rule).
- Local `npm run ci` exit 0, 367 tests (evidence/M25/ci-local.txt). **GitHub Actions run 48255991232 on commit da7e3bc: `verify`, `mobile`, `api-db` all succeeded** (api-db 327 tests, 0 failed, none skipped). TEST_MATRIX 221 rows: 145 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file. No mutation run was done for the address or user code.
- Next: Slice C structure (units, pricing classes, categories, products), no prices or tax codes.

## Update 2026-12-09 (Slice C, part 1): catalogue masters, structure only
- Built 12 operations: units (3), pricing classes (3), categories (6: list, read, create, edit, publish, archive). 75 handlers now, 162 of 237 without one. No unit, class, price or tax value was invented; the lists start empty.
- Local `npm run ci` exit 0, 373 tests (evidence/M26/ci-local.txt). **GitHub Actions run 48257028336 on commit 6614dfb: `verify`, `mobile`, `api-db` all succeeded** (api-db 336 tests, 0 failed, none skipped). TEST_MATRIX 223 rows: 147 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file.
- D-0111 lists seven proposals for the owner. Next: products and variants (create, edit, variants, publish, unpublish, archive), blocking publication when mandatory data is missing.

## Update 2026-12-09 (Slice C, part 2): products and variants, structure only
- Built 8 operations: product list, read, create, edit, variants, publish, unpublish, archive. 83 handlers now, 154 of 237 without one. Publishing is blocked (reasons listed) until tax code, GST rate, served PIN code, customer type, published category and active unit are in place; nothing is defaulted.
- Local `npm run ci` exit 0, 378 tests (evidence/M27/ci-local.txt). **GitHub Actions run 48259212163 on commit ea77a23: `verify`, `mobile`, `api-db` all succeeded** (api-db 341 tests, 0 failed, none skipped). Two earlier runs of this slice failed for real reasons (a test sent a field the contract does not allow; MongoDB error 171, a compound index over two arrays) and were fixed. TEST_MATRIX 225 rows: 149 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file.
- D-0112 lists eight proposals and five contract gaps for the owner. Not built in Slice C: public catalogue reads and the price quote (need price rules and eligibility), price rules and history, scheduled publication, the FSSAI product-information check.

## Update 2026-12-09 (Slice C, part 3): price rules and history, structure only
- Built 5 operations: price rule list, create, edit, publish, and the price history (88 handlers; 149 of 237 operations without one). No price, GST rate or class is invented; publishing is blocked with listed reasons; overlaps are refused under a per-product lock; a published rule can only change its end date.
- Local `npm run ci` exit 0, 383 tests (evidence/M28/ci-local.txt). **GitHub Actions run 48263031912 on commit 31e0c9e: `verify`, `mobile`, `api-db` all succeeded** (api-db 346 tests, 0 failed, none skipped). Four earlier runs failed for my own mistakes, including reading the v1.0 contract instead of v1.1 (see evidence/M28/github-actions-run.txt). TEST_MATRIX 227 rows: 151 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file.
- Owner question raised by D-0113: how does a customer get a pricing class? Nothing in the PRD or contract says, so the quote cannot be built until it is decided. Also open: proposals (a)-(h) in D-0113.

## Update 2026-12-09 (Slice C, part 4): customer catalogue, the price line, pricing class sources, contract draft.19
- Owner answers (15:04 IST) recorded in D-0114: pricing class from both the account (at approval) and a default per customer type and PIN; list defect left to me; selection confirmed; D-0113 proposals decided as written.
- Contract now `1.1.0-draft.19`, 239 operations (two new: class defaults). Built 6 more operations plus the approval class: catalogue categories, products, product, price; class defaults list and set. 94 handlers; 145 of 239 operations have none.
- Local `npm run ci` exit 0, 389 tests (evidence/M29/ci-local.txt). **GitHub Actions run 48274340423 on commit 2bbf741: `verify`, `mobile`, `api-db` all succeeded** (api-db 353 tests, 0 failed, none skipped). One earlier CI run failed on a test assertion of mine. TEST_MATRIX 231 rows: 155 PASS, 73 NOT RUN, 3 BLOCKED, counted from the file.
- Next: inventory and stock, then cart and order quote/place, which use this price line.

## Update 2026-12-09 (Slice D, part 1): inventory and stock, contract draft.20
- Contract now `1.1.0-draft.20`, 241 operations (two new: the central stock location, read and set). Built 9 operations: location read and set, balances, opening balance, receipts, adjustments create, list and approve, movements; plus the `deductSale` primitive for checkout (not an endpoint). 103 handlers; 138 of 241 operations have none. Decisions in D-0115; risk SEC-081.
- Local `npm run ci` exit 0, 394 tests (evidence/M30/ci-local.txt). **GitHub Actions run 48277928732 on commit 3309aa3: `verify`, `mobile`, `api-db` all succeeded** (api-db 372 tests, 0 failed, none skipped). One earlier CI run failed on two mistakes of mine (an int64 field written as a plain number; the clock passed as a date); fixed.
- No farm name, address, product, quantity or unit is assumed anywhere: the Super Admin validates the location and enters opening stock.
- Not built: stock counts and stock exceptions (5 operations), the customer availability label, and the cart and order quote and place that will call `deductSale`. Next: cart, order quote and order place (use the price line and `deductSale`), then payments.

## Update 2026-12-09 (Slice D, part 2): cart, quote, place order, approve and reject, contract draft.21
- Contract now `1.1.0-draft.21`, still 241 operations (OrderResource gains `statusReason` and `pendingPrice`; draft.20 location text corrected to match the built behaviour). Built 12 operations: cart read and save, quote, place order, my orders (list, one), cancel before payment, price acceptance, staff orders (list, one), approve, reject. 115 handlers; 126 of 241 operations have none. Decisions in D-0116; risk SEC-082.
- Local `npm run ci` exit 0 (evidence/M31/ci-local.txt). **GitHub Actions run 48282566493 on commit 30dea2d: `verify`, `mobile`, `api-db` all succeeded** (api-db 386 tests, 0 failed, none skipped). Three earlier CI runs failed on mistakes of mine, fixed.
- No price, GST rate, order terms text or business hours are assumed: every number comes from published price rules and products. Coupons and a separate billing address are refused with a clear error until built.
- Not built: payments (Razorpay online and cash against invoice), stock deduction on payment (the `deductSale` primitive is ready), order edits, admin reprice, actual quantity, partial fulfilment, hold, processing, ready for pickup, collected, complete, admin cancel, coupons, invoices. Next: payments. Razorpay needs the owner's keys, so cash collection and the payment record model come first; the Razorpay create/verify/webhook code is written against the contract and tested with a fake gateway only.

## Update 2026-12-09 (Slice D, part 3): Razorpay payments (D-0117)
- Built 3 operations: create a Razorpay payment, read a payment, and the provider webhook (handlers 118 of 241). Contract unchanged (`1.1.0-draft.21`). Local `npm run ci` exit 0. **GitHub Actions run 48288230700 on commit 15ec067: `verify`, `mobile`, `api-db` all succeeded** (api-db 400 tests, 0 failed, none skipped). An earlier run failed on a wrong location code in my test seed.
- **Nothing has run against the real Razorpay.** No account, keys or webhook secret exist: tests use a fake provider, and without keys the payment operations answer 503. Owner to create the Razorpay account, then keys and the webhook secret go into a secrets manager (never Git).
- Gaps recorded in D-0117: PaymentResource has no key id for Checkout; the price hash is not readable from an order resource.
- Not built: cash collection and invoices (need the owner legal details: supplier name, address, GSTIN, invoice numbering), refunds, admin reconcile and reconciliation list, the three-business-day pending-payment check, order processing steps (hold, ready for pickup, collected, complete), stock counts and exceptions screens, coupons and the other modules.

## Update 2026-12-09 (Slice D, part 4): staff pickup steps (D-0118)
- Built 4 operations: ready for pickup, collected, complete, staff cancel before payment (handlers 122 of 241; contract unchanged). **GitHub Actions run 48303688858 on commit 2911027: all three jobs succeeded.** An earlier run failed on one wrong expectation in my test.
- Not built: `processing`, `hold`, reprice, actual quantity, partial fulfilment (contract gaps in D-0118), refunds, cash, invoices.

## Update 2026-12-09 (Slice D, part 5): the five open order operations defined and built (D-0119)
- Owner asked me to define rules for hold, processing, reprice, actual quantity and partial fulfilment; built all five (handlers 127 of 241; contract unchanged). **GitHub Actions run 48315344309 on commit 98165ad: all three jobs succeeded.** An earlier run failed on one status code in my code (422 vs 409), fixed.
- Contract weaknesses worked around by stated rules, not hidden: no release-from-hold operation (processing does it), no line id and no version on actual quantity and partial fulfilment.

## Update 2026-12-09 (audit reads, D-0120)
- Built `get_admin_audit_events` and `get_admin_audit_events_id` (handlers 129 of 241). **GitHub Actions run 48316641489 on commit 742b1c7: all three jobs succeeded.** Settings are blocked: the contract has no settings key inventory (owner to supply). Next candidates: coupons (admin structure, then checkout use), notifications, tickets, ads, CMS.

## Update 2026-12-09 (coupons, admin side, D-0121)
- Contract `1.1.0-draft.22` (coupon request gains `perCustomerLimit` and `maxDiscountPaise`). Built 6 coupon operations (handlers 136 of 241). **GitHub Actions run 48331781923 on commit 13efbc2: all three jobs succeeded.** Two earlier runs failed on my own mistakes (the contract PATCH is a whole-coupon body; the engine needs a record for a Marketing list).
- Next: apply coupons in cart, quote and order (percentage, fixed amount, product-specific, caps, per-customer limit, stacking), then customer offers and code validation; then notifications, tickets, ads, CMS. Still waiting on the owner: Razorpay account and keys, legal business details for invoices and cash, settings key list, notification wording.

## Update 2026-12-09 (coupons on cart, quote and order; offer lists; code validation, D-0122)
- Contract `1.1.0-draft.23` (`OfferResource.code`; `stackingPolicy` is STACKABLE or EXCLUSIVE). Built the coupon maths (percentage, fixed amount, product-specific; maximum discount; stacking in the order sent; exclusive), per-customer and total caps counted in the order transaction, release on reject or cancel before payment, consume on verified payment, snapshots re-applied on repricing, `post_cart_coupons_validate`, `get_offers` and `get_customers_me_offers` (handlers 139 of 241). **GitHub Actions run 48335777053 on commit c697d73: all three jobs succeeded, api-db 436 tests, 0 failed, 0 skipped** (evidence/M37). An earlier run on 59614e1 failed on one of my own test lines (wrong response key) and was fixed.
- The HELD to CONSUMED change on verified payment, the discounted payment amount and "a paid order keeps its use" are tested in the payments suite (**run 48336531187 on ae5cb88: all three jobs succeeded**). Owner to confirm D-0122 (1), (3), (4): eligibility by assignment, stack order, and counting at placement.
- Next candidates: notifications (need owner wording), settings (blocked), refunds and reconcile, stock counts, inventory exceptions, tickets, ads, CMS, grievances, favourites, privacy requests, imports and exports, dashboards and reports; invoices and cash collection are blocked on the owner's legal details.

## Update 2026-12-09 (stock exceptions list and read, D-0123)
- Built `get_admin_inventory_exceptions` and `get_admin_inventory_exceptions_id` (handlers 141 of 241); closing an exception by restoring stock now records `ADJUST_AND_FULFIL` and `resolvedAt`. **GitHub Actions run 48337404762 on commit 7a9e366: all three jobs succeeded** (evidence/M38). Resolve is blocked on the refund path and an owner decision (D-0123).

## Update 2026-12-09 (stock counts, D-0124)
- Contract `1.1.0-draft.24` (descriptions). Built stock count create, list, submit and reconcile (handlers 145 of 241). **GitHub Actions run 48339684455 on commit a571079: all three jobs succeeded** (evidence/M39). The earlier run failed on my own int64 write-back bug and was fixed.
- Recorded gaps: no wastage, stock issue or transfer operations in the contract (PRD 11.2); stock exception resolve blocked (D-0123).

## Update 2026-12-09 (favourites, D-0125)
- Contract `1.1.0-draft.25` (descriptions). Built favourites list, add and remove (handlers 148 of 241). Local `npm run ci` exit 0; the database tests skip locally, GitHub Actions run 48341947545 on fb6af86 succeeded in all three jobs (evidence/M40). A window-edge flake in the geography rate-limit test was fixed on the way.

## Update 2026-12-09 (push devices, D-0126)
- Contract `1.1.0-draft.26` (descriptions). Built device register, rotate and remove (handlers 151 of 241); logout drops devices. GitHub Actions run 48344681481 on 36fc0d7 passed all three jobs, 450 tests, 0 failed (evidence/M41); the first run failed on my missing owner loader and was fixed. Residual: tokens unencrypted until a key service exists (SEC-086).

## Update 2026-12-09 (grievances, D-0127)
- Contract `1.1.0-draft.27` (GrievanceResource gains category, priority, orderId, resolution; status enum). Built all 8 grievance operations (handlers 159 of 241), a deadline setting pair and the `grievance_copy` email draft. GitHub Actions run 48348430210 on 5203eb3 passed all three jobs (evidence/M42); two earlier runs failed on my missing owner loader and test stubs. Owner and counsel: confirm the 48 hour and 30 day periods, the email wording and the grievance officer contact.

## Update 2026-12-09 (privacy requests, D-0128)
- Contract `1.1.0-draft.28` (PrivacyRequestResource gains reason). Built all 6 privacy request operations (handlers 165 of 241) and the empty-by-default `PRIVACY_REQUEST_DUE_DAYS` setting. GitHub Actions run 48350157571 on 3ea6e0a passed all three jobs (evidence/M43). Owner and counsel: supply the statutory period, the retention and erasure rules, and the notice wording.

## Update 2026-12-09 (contract defect, D-0129)
- Fixed a defect in my contract migration script (a description spread to 21 unrelated fields). Local `npm run ci` exit 0; GitHub Actions run 48351648714 on b227a9e succeeded in all three jobs.

## Update 2026-12-09 (tickets, D-0130)
- Contract `1.1.0-draft.29`. Built all 11 ticket operations (handlers 176 of 241). Local `npm run ci` exit 0; DB suites skip locally, GitHub Actions run 48355514130 on e1cac69 passed all three jobs, 472 of 472 api-db tests (evidence/M44). Owner: approve the limits and decide on a staff reply operation.

## Update 2026-12-10 (order edits, D-0131)
- Contract `1.1.0-draft.30`. Built `patch_orders_id` and `patch_admin_orders_id` (handlers 178 of 241). Fixed a retry defect in the existing revise path (a finished request retried got 412). Local `npm run ci` exit 0; DB suites skip locally, GitHub Actions run 48489331095 on 0f3dbba passed all three jobs, 477 of 477 api-db tests (evidence/M45). Owner: confirm an edited order returns to review.

## Update 2026-12-10 (advertisements, D-0132)
- Contract `1.1.0-draft.31`. Built all 7 advertisement operations (handlers 185 of 241). Local `npm run ci` exit 0; DB suites skip locally, GitHub Actions run 48491726272 on 52e9e36 passed all three jobs, 484 of 484 api-db tests (evidence/M46). Owner: confirm how overlapping banners are handled (D-0132 point 1).

## Update 2026-12-10 (CMS content, D-0133)
- Contract `1.1.0-draft.32`. Built all 5 CMS operations (handlers 190 of 241). Local `npm run ci` exit 0; DB suites skip locally, GitHub Actions run 48496168255 on 2abc234 passed all three jobs, 490 of 490 api-db tests (evidence/M47). Owner: confirm limits; supply real legal page text when ready (nothing is seeded).
- D-0132 confirmed by the owner: overlapping banners allowed, one shown per customer. Images will be served from the server's own storage; the serving operation is still to be added to the contract.

## Update 2026-12-10 (serving stored pictures, D-0134)
- Contract `1.1.0-draft.33`, 242 operations; handlers 191 of 242. Added the read operation for product pictures and banners. Local `npm run ci` exit 0; the DB suite skips locally; GitHub Actions run 48503594982 on 5b2ca61 passed all three jobs, 493 of 493 api-db tests (evidence/M48). Two earlier runs failed on my mistakes: a missing rate-limit policy for the new read (500) and test stubs without distinct SKUs.

## Update 2026-12-10 (staff ticket reply, D-0135)
- Contract `1.1.0-draft.34`, 243 operations; handlers 192 of 243. Owner confirmed customers may read all pictures of published products and approved the staff reply. Local `npm run ci` exit 0; the DB tests skip locally; GitHub Actions run 48507680346 on d51a5c4 passed all three jobs, 495 of 495 api-db tests (evidence/M49).

## Update 2026-12-10 (customer collected, D-0136)
- No contract change (243 operations); handlers 193 of 243. Owner answered No on idempotency for ticket replies. Inventory exception resolve is still blocked on the owner (D-0123). Built the customer collected operation. Local `npm run ci` exit 0; the DB tests skip locally; GitHub Actions run 48511294005 on 1de582b passed all three jobs, 497 of 497 api-db tests (evidence/M50).

## Update 2026-12-10 (dashboard, KPI list and sales reports, D-0137)
- Contract `1.1.0-draft.35`, 243 operations; handlers 198 of 243 (dashboard, preferences, KPI list, monthly and yearly sales reports). Owner answered Yes on customer collected. Local `npm run ci` exit 0 (423 tests including the new date-range unit tests); the DB tests skip locally; GitHub Actions run 48519228920 on 3edb1de passed all three jobs, 507 of 507 api-db tests (evidence/M51). Owner to confirm the card list, definitions and basis; invoiced and collected values and Excel export wait for invoices, cash and exports.

## Update 2026-12-10 (notification inbox, D-0138)
- No contract change (243 operations); handlers 200 of 243. Owner confirmed the KPI card list. Built the customer inbox (list and mark read); it is empty until the sender is built. Local `npm run ci` exit 0; the DB tests skip locally; GitHub Actions run 48520882507 on f4b5840 passed all three jobs (evidence/M52).

## Update 2026-12-10 (Excel exports, D-0139)
- Contract `1.1.0-draft.36`, 244 operations; handlers 203 of 244 (create, read, download). Worker gains the export job and the expiry sweep. New dependency fflate (no advisories). Local `npm run ci` exit 0; the DB tests skip locally; GitHub Actions run 48524966621 on a28e00e passed all three jobs (evidence/M53). Owner to approve the 15 minute life, the 5-job limit and the watermark wording; the file has not been opened in real Excel.

## Update 2026-12-10 (hardening: mutation check)
- Full authz mutation check run against the current 244-operation tree: 329 of 329 mutants killed, 0 survived, unmutated sources pass, exit 0 (evidence/M54/authz-mutation.txt). No new mutation targets were added for the operations built since the last count (storage, dashboard, notification inbox, export); the map is unchanged, so those handlers' authorisation is covered by the engine-level mutants and the integration tests, not by mutants of their own.
- Process note: the first foreground run was killed by the shell timeout mid-mutant and left one mutated line in `onboarding-service.js`; it was restored from HEAD (no work lost) before the clean background run. Run this check in the background only.
- Still to do under the approved hardening: stock-race load-test scripts and a security review pass.

## Update 2026-12-10 (hardening: stock-race load test, D-0140)
- `tools/loadtest/stock-race.mjs` runs in the api-db CI job. GitHub Actions run 48528057051: `verify` and `mobile` passed; `api-db` first failed because the MongoDB container stopped at start-up (before any test ran) and passed on re-run: 516 of 516 tests, and the load test passed every check (200 buyers for 50 units, 3 rounds, exactly 50 sales each time, balance 0, one movement per order, retries deduct nothing; two-line orders in opposite order finished with no negative balance). Evidence in evidence/M54.
- Limit: it exercises the stock primitive, not the full HTTP checkout and payment path; a one-node CI database is not production load. A start-up flake in the CI MongoDB step is possible and is not yet guarded against.
- Still to do under the approved hardening: a security review pass.

## Update 2026-12-10 (hardening: security review pass, D-0141)
- Router start-up check for rate-limit policies (SEC-099) plus a DB-free wiring test; review observations recorded as SEC-100. The review was targeted (new code plus mechanical searches), not a full threat model. Local results are in evidence/M55; GitHub Actions run 48529821221: all three jobs passed, 519 of 519 api-db tests, and the stock-race load test passed again. The approved hardening list (mutation check, load test, review pass) is now done; remaining limits are in D-0140 and D-0141.

## Update 2026-12-10 (design system start, D-0142)
- One token source (`packages/shared/src/design/tokens.js`) generates `apps/web/app/tokens.css` and `apps/mobile/src/theme/tokens.js`; `npm run verify` fails if they drift. Web base styles now use tokens only, with Noto Sans and Noto Sans Devanagari (self-hosted, OFL-1.1, notices in `licenses/`), light and dark (device setting or `data-theme`), 2px focus ring, 48px controls, a skip link, Hindi line-breaking rules and reduced motion. Local `npm run ci` exit 0, 434 tests.
- Contradiction for the owner: three pairs in the supplied provisional palette miss WCAG 2.2 AA (see D-0142). Source values are untouched; derived values were added beside them.
- NOT done: mobile fonts (need native asset linking), a language and theme switcher, any component or screen, a visual check in a browser (nothing was rendered or looked at), a Hindi glyph check on a device.

## Update 2026-12-10 (management web sign-in, D-0143)
- Built the portal's session layer (`apps/web/lib/bff.js`, routes under `app/bff/`), a sign-in screen with the two-step code, a signed-in portal page that shows name and role, sign-out, a language and theme switcher, and English and Hindi strings. 15 unit tests; local `npm run ci` exit 0, 449 tests. A manual smoke test against a stand-in API is in evidence/M57; it was not run against the real API.
- Contradiction to know: the Blueprint wants an HttpOnly BFF cookie but the API never set one; the web server now does (D-0143). Also `.env.example` had no web setting; `KPF_API_ORIGIN` was added.
- NOT done: Super Admin first-claim screen, two-step setup screen, step-up prompt, password reset, session list, nonce CSP, a real-browser look, accessibility testing, Hindi review.

## Update 2026-12-10 (portal shell and menu, D-0144)
- Portal layout (header, language and theme, user and role, sign-out, menu) and a menu built from the authorisation policy; 22 entries, only the dashboard exists. Found that screen A07 has no read operation in the contract (proposal in D-0144). Local: nav tests 5 of 5; CI: GitHub Actions run 48534801923 passed (all three jobs).
- NOT done: any real screen, a look in a browser, keyboard and screen-reader testing.

## Update 2026-12-10 (staff users list and browser check, D-0145)
- Built the read-only staff users list (A03), a collapsible menu for phones, and a manual real-browser check (`tools/browser-smoke`, evidence/M59). The browser check found and fixed four defects; axe-core reports 0 violations on 6 page states. Everything was checked against a stand-in API, not the real one.
- NOT done: user create, edit and deactivate screens; keyboard-only and screen-reader testing; Safari and Edge; a favicon; running the real API behind the portal.

## Update 2026-12-10 (dashboard A02, D-0146)
Dashboard cards with period choice built; chart, action queue and recent orders NOT built (API does not provide them; owner decision needed). Browser run on stand-in API passed (evidence/M60). Format tests await CI.
CI run 48538371848 on 376fef9: verify, mobile, api-db passed (api-db after a re-run; first attempt hit the MongoDB container start-up flake).

## Update 2026-12-10 (dashboard extras, D-0147)
Owner approved new API operations. Added trend and action queue (contract 246 operations) and the chart, queue and recent orders on the dashboard. Low stock and payments needing review NOT built (no threshold setting, no payment review): owner input needed. Backend integration test awaits CI. Browser run on stand-in API passed (evidence/M61).
CI run 48570096585 on 7cc90aa: verify, mobile, api-db passed (first run b3f0c00 failed on my removed role field; fixed).

## Update 2026-12-10 (orders list A15, D-0148)
Read-only orders list with status and date filters and Load more. No detail page or actions yet. Browser run on stand-in API passed (evidence/M62). Date-filter unit test awaits CI.
CI run 48571652691 on 84f1713: verify, mobile, api-db all passed.

## Update 2026-12-10 (settings, queue lines, customer name, approvals; D-0149, D-0150)
Settings module for the low-stock number, queue gains payments needing review and low stock, staff orders carry customer name, Settings screen built. Owner approved Hindi text, D-0139 and D-0122 (D-0150). DB tests await CI. Browser run passed on the stand-in API (evidence/M63).
CI run 48579769110 on fb4eb21: verify, mobile, api-db all passed.

## Update 2026-12-10 (tickets list A21, D-0151)
Read-only tickets list with status and priority filters and Load more. No detail, reply, assign or resolve screens yet. Browser run on stand-in API passed (evidence/M64).
CI run 48581306139 on 40d60de: verify, mobile, api-db all passed (tickets list).

## Update 2026-12-10 (order detail, ticket customer name; D-0152)
Read-only order detail screen; staff ticket views carry customer name. No order history timeline or actions. Ticket integration test awaits CI. Browser run on stand-in API passed (evidence/M65).
CI run 48586181009 on 278a1db: verify, mobile, api-db all passed (order detail, ticket customer name).

## Update 2026-12-10 (ticket detail, D-0153)
Read-only ticket detail with thread. No actions yet. Browser run on stand-in API passed (evidence/M66).

## Update 2026-12-10 (order approve and reject, D-0154)
Approve and reject on the order detail page with confirmation, reason, version and one-time key. Checked in a browser against a STAND-IN decision rule only; the real approval logic (price re-read, stock) is tested by the API integration tests, not by this screen test. Role-gate unit test awaits CI. Browser run passed (evidence/M67).

CI for the ticket detail and the order approve/reject commits: GitHub Actions runs 48588824775 and 48589579814, all three jobs (verify, mobile, api-db) passed. P1-322 is PASS.

## Update 2026-12-10 (customer approval queue, D-0155)
Screen A04: list by status with Load more, registration detail (types, addresses, Marketing owner, decision history), approve (choose which requested types to allow) and reject (reason the customer sees), with version and one-time key. Local `npm run ci`: 467 tests, 0 fail, web build lists the two new routes. Browser run on the STAND-IN API passed (evidence/M68), axe 0 violations. NOT built: Super Admin override of a rejection (needs a step-up sign-in screen) and the pricing class choice on approve. The nav role-gate test (P1-324) awaits the CI run.

CI for the customer approval queue commit: GitHub Actions run 48591319647, all three jobs passed. P1-324 is PASS.

## Update 2026-12-10 (audit log, D-0156)
Screen A23: audit event list (module, action, date filters; Load more) and event detail with fingerprints only. Read only; no export. Browser run on the STAND-IN API passed (evidence/M69), axe 0 violations. The nav test (P1-326) awaits the CI run. Open: contract text for the audit operations still says Super Admin only (policy lets General and Assistant Manager read).

CI for the audit log commit: GitHub Actions run 48592396869, all jobs passed. P1-326 is PASS.

## Update 2026-12-10 (ticket actions, D-0157)
Ticket page now has reply, resolve, escalate, assign and reopen, shown by role and ticket level (rules read from the policy table; unit-tested against the real engine). Browser run on the STAND-IN API passed (evidence/M70), axe 0 violations on every panel. Unit rows P1-328 and P1-329 await the CI run. Open: SEC-103 (no idempotency key on replies), attachments and staff-created tickets not built.

CI for the ticket actions commit: GitHub Actions run 48594153344, all jobs passed. P1-328 and P1-329 are PASS.

## Update 2026-12-10 (products screen, D-0158)
Screen A08: products list with filters, product detail with variants, publish (If-Match) and unpublish (reason). A blocked publish lists what is missing; no tax code or GST rate is ever filled in by the portal. Browser run on the STAND-IN API passed (evidence/M71), axe 0 violations. P1-331 awaits the CI run. Open: create and edit product, variants, images, archive, categories and units screens; the product resource has no GST-rate field.

CI for the products commit: GitHub Actions run 48595663112, all jobs passed. P1-331 is PASS.

## Update 2026-12-10 (areas and PIN codes, D-0159)
Screen A06: browse the location master level by level; Super Admin adds and edits places (If-Match with the read version); others read. Browser run on the STAND-IN API passed (evidence/M72), axe 0 violations. P1-333 awaits the CI run. Correction recorded: the earlier ticket-action and product browser runs were signed in as General Manager, not Super Admin (headers fixed). Open: the PIN-code name question (D-0159), the import screen, PIN assignments (A07).

CI for the areas and PIN codes commit 667f6b2: GitHub Actions run 48598355953, all three jobs passed. P1-333 is PASS.

## Update 2026-12-10 (stock screens, D-0160)
Screen A14, read only: stock levels, movement history, stock exceptions and exception detail, with product names loaded from the catalogue. Local `npm run ci` after the work: 480 tests, 0 fail, matrix gate PASS, web build lists the four new routes. Browser run on the STAND-IN API passed (evidence/M73, signed in as General Manager), axe 0 violations on 38 page states in that run. P1-335 and P1-336 await the CI run. Not built: receipt, opening stock, adjustments, stock counts, exception resolve, location, summary tiles.

CI for the stock screens commit 8580057: GitHub Actions run 48600685317, all three jobs passed. P1-335 and P1-336 are PASS.

## Update 2026-12-10 (stock receipt, D-0161)
The Record receipt form on the stock levels page (Super Admin and General Manager): product, variant, quantity, source, reference, reason; one Idempotency-Key per set of typed values. Browser run on the STAND-IN API passed, including a simulated lost answer where Save again added stock once (evidence/M74); the run found and fixed one accessibility defect (a list inside role=alert). P1-338 and P1-339 await the CI run. Not built: opening stock, adjustments, stock counts, location.

CI for the receipt commit f516213: GitHub Actions run 48602242680, all three jobs passed. P1-338 and P1-339 are PASS.

## Update 2026-12-10 (customers, D-0162)
Screen A05: customers list, customer detail with addresses, and an edit form for Super Admin and General Manager (name, alternate mobile, GSTIN, notes; If-Match). Browser run on the STAND-IN API passed (evidence/M75), axe 0 violations on 46 page states. P1-341 and P1-342 await the CI run. Finding: the API does not return the saved alternate mobile, GSTIN or notes, so they cannot be shown or cleared. Not built: search or filter (none in the API), suspend or reactivate, CRM tabs.

CI for the customers commit 30ac63e: GitHub Actions run 48603769582, all three jobs passed. P1-341 and P1-342 are PASS.

## Update 2026-12-11 (customer mobile app, first slice, D-0163)
Screens M01 to M08 are written in `apps/mobile`: start-up (including the honest 'not connected to a server' and 'no connection' states), welcome, sign-up in three steps (details with password, service area from the public geography lists, Terms and Privacy from the content store), verify email (paste the link or code; the email link cannot open the app until a domain exists), account status (pending, rejected, suspended; an active account sees a note because ordering is not built), sign-in and password reset. English and Hindi (Hindi is an unreviewed draft) and light and dark themes. Locally: 62 Jest tests passed, ESLint clean, Metro bundles for Android and iOS built. NOT verified: any run on a phone or emulator, screen readers, Hindi glyph shaping, the real Keychain/Keystore, the real API. The API address is not set (no domain), so the app cannot talk to a server yet. P1-344 to P1-351 await the CI run. Fonts: Noto Sans is not bundled (deviation, D-0163). Next for mobile: M09 to M25 (home, catalogue, cart, checkout and orders) once the owner supplies a server address, or against the stand-in; the web screens still unbuilt are listed in the earlier update.

CI for the mobile commit d17a97d: GitHub Actions run 48711550960, all three jobs passed (the mobile job ran Jest, ESLint and both Metro bundles). P1-344 to P1-351 are PASS.

## Update 2026-12-11 (content screens, D-0164)
Screen A13: a list of the two texts the customer app reads (Terms, Privacy) and a box for any other key, and an editor with English and Hindi text, save draft, publish now or at a date, version history and restore. Found and fixed an API gap: a key without a draft had no readable version, so it could not be edited again; the version list now returns it in the ETag (contract 1.1.0-draft.37, headers only). Browser run on the STAND-IN API passed (evidence/M76), axe 0 violations. P1-352 to P1-354 await the CI run. Until the owner supplies the Terms and Privacy texts and someone publishes them here, the app's sign-up stays blocked ('not available yet').
CI for fafc769 (run 48713742943): verify, mobile and api-db all success; P1-352 to P1-354 now PASS.

## Update 2026-12-11 (step-up prompt, product read fix, D-0165)
Shared 'confirm it is you' prompt for the 26 operations that need a fresh authenticator code (not yet used by a screen). Fixed a relay bug (a mistyped code signed the person out). Contract draft.38: the staff product read returns unitId, gstRateBps and each variant isActive; without them any product edit from a screen would have erased the GST rate. Next: catalogue masters (categories, units), product create/edit with variants, then prices (A10). P1-356 to P1-358 await CI.

## Update 2026-12-11 (catalogue editing on the web, D-0166)
CI for 7a27efc (run 48714843289): verify, mobile and api-db all success; P1-356 to P1-358 now PASS.
Built: categories (list, create, edit, publish, archive), units (list, create, edit), the product form (create and edit, bilingual texts, GST rate as percent, customer types, variants) and product archive from the product page, all using the shared step-up prompt. Contract draft.38 now also gives `UnitResource.version` (without it no unit could have been edited). The browser stand-in gained these routes; its ids are now 24-hex like the real ones (short fake ids had hidden nothing but made the form refuse valid-looking data).
Checked: real-Chrome run as Super Admin against the stand-in, exit 0, 66 axe runs with 0 violations in the whole script (evidence/M77/catalogue-browser.txt). Web unit tests for the form logic: 9. One unexplained flake: in one earlier run the older Content screen's Save draft stayed disabled after a dev-server restart; two later runs passed.
NOT checked: the new unit and API integration rows until the CI run of this commit is read; nothing on the real API; General Manager and Assistant Manager views of these screens in a browser; screen reader; keyboard-only walk-through; Safari and Edge; Hindi wording (unreviewed draft).
Not built (needs the owner): PIN code assignment to a product (D-0144 and the owner's PIN list; the served-PIN list is empty by instruction D-0103, so no product can be published yet), picture upload.
Data-quality note: 22 older rows of TRACEABILITY.csv (REQ-marketing-draft and REQ-payments to REQ-sales-export) are in an older layout (6 or 8 columns, status written inside the notes) while the header has 7; no gate reads this file; to be normalised.
Next: Prices (A10) with pricing classes, class defaults, price rules and history; then coupons and offers, ads, the Super Admin first-claim and user screens, further order actions, stock opening balance and adjustments.
CI for 101775b (run 48720640081): verify, mobile and api-db all success; P1-359 and P1-360 now PASS.

## Update 2026-12-11 (price rules and pricing classes on the web, D-0167)
Built: price rules (`/portal/prices`: list with filters, create, edit a draft, change the end time of a published rule, publish through the authenticator re-check with the server's reasons listed when refused) and pricing classes (`/portal/prices/classes`: list, create, edit); the prices menu item is built; rupees to paise and India time helpers with 10 unit tests; shared `fill` helper; 131 new Hindi/English words (Hindi is an unreviewed draft).
Checked: real-Chrome run as Super Admin against the stand-in, exit 0, 79 axe runs with 0 violations in the whole script (evidence/M78/prices-browser.txt). Web unit tests: price-form 10 pass, nav 13 pass. eslint on the web app: clean. Two earlier runs of this block failed because of my test data (short fake ids, a missing re-check step in the script, a PIN that the older smoke also adds), not because of a defect found in the screens.
NOT checked: nothing on the real API (no price rule has ever been made against it from the web); General Manager and Assistant Manager views in a browser; screen reader; keyboard-only walk-through; Safari and Edge; Hindi wording.
Findings for the owner: a price rule needs a PIN code that the product serves, the served-PIN list is empty by instruction (D-0103) and PIN assignment to a product is not built (D-0144), so no real price can be created yet; the price history read returns no change time, actor, action or reason (a contract draft.39 extension would be needed for a useful history screen); per-gram pricing is refused by the API; design A10's 'Preview by customer context' and 'tax-inclusive flag' have no API support.
Not built: price history, class defaults, preview.
Next: coupons and offers (A11), ads (A12), the Super Admin first-claim and user screens, further order actions, stock opening balance and adjustments; PIN assignment once the owner decides D-0144.
CI for d123fca (run 48723930952): verify, mobile and api-db all success; P1-362 and P1-363 now PASS.

## Update 2026-12-11 (offers and coupons on the web, D-0168)
Built: `/portal/offers` with filters, new offer and edit draft (name in both languages, code, discount type and value, customer types, PIN codes, named customers, new customers only, products, dates, limits, stacking), publish (every missing item listed), change the end time of a live offer, give an offer to customers and take it back with a reason; the offers menu item is built; shared long-list reader and a tick-list component; 10 new unit tests (coupon form 9, nav 1 more); 158 new Hindi/English words (Hindi is an unreviewed draft).
Checked: real-Chrome run as Super Admin against the stand-in, exit 0, 92 axe runs with 0 violations in the whole script (evidence/M79/offers-browser.txt). Web unit tests pass (coupon-form, nav, price-form); eslint on the web app clean. The run found one real defect in my screen (the give form listed a customer who already had the offer, because it showed before the list of holders loaded) and it is fixed; other failures were my stand-in or test-script races and are listed in the evidence file, including the older Content screen's disabled 'Save draft' flake that has now appeared a second time (cause still not found).
NOT checked: the new unit rows until the CI run of this commit is read; nothing on the real API; Marketing, General Manager and Assistant Manager views in a browser; screen reader; keyboard-only walk-through; Safari and Edge; Hindi wording.
Findings for the owner: publishing an offer has no authenticator re-check in the policy (a price rule does); there is no pause or delete, an offer is stopped by setting its end to now; the API has no customer search, so the pick list reads up to 500 customers; the design's minimum quantity or value is refused by the API; an offer can only name PIN codes that exist in geography (the served-PIN list is empty by instruction D-0103).
Not built: preview of the offer copy, bundle, free item and delivery discounts, minimums.
Next: advertisements (A12), price history and class defaults, Super Admin first-claim and user screens, further order actions, stock opening balance and adjustments; PIN assignment once the owner decides D-0144.
CI for 9faf420 (offers, A11), GitHub Actions run 48728558791: verify, mobile and api-db all passed. P1-365 and P1-366 are now PASS.
Advertisements (A12) and portal picture upload built (D-0169): list, details with picture, create and edit drafts, publish, pause, resume, change end time, archive. Unit tests pass locally (bff, upload, ad-form, nav); browser run on the stand-in passed with 0 accessibility violations (evidence/M80/ads-browser.txt). P1-368 and P1-369 passed in GitHub Actions run 48776424565 (a1ae66a: verify, mobile, api-db); P1-370 is manual. Not checked: real API, GM and AM views, screen reader. Next: price history, class defaults, Super Admin user screens, further order actions, stock opening balance and adjustments.
Default pricing classes screen built (D-0170); browser run on the stand-in passed with 0 accessibility violations (P1-371, manual). Next: price history (needs the contract to carry change time and actor), Super Admin user screens, further order actions, stock opening balance and adjustments.
Price history screen built (D-0171, contract 1.1.0-draft.39): history entries now carry change time, action, person and reason. Browser run on the stand-in: 0 accessibility violations on the screen (P1-373, manual); the API check P1-372 awaits the CI run. Next: Super Admin first-claim, user create and password reset screens, further order actions, stock screens.
CI for dd41dd4 (run 48960477216) and e2c5ee8 (run 48964026167, with the real-database API test for price history): verify, mobile and api-db all passed. P1-372 is now PASS.
Staff account detail screen built (D-0172): view, edit, deactivate, reactivate and Super Admin two-step reset. Browser run on the stand-in passed with 0 accessibility violations (P1-375, manual); unit tests P1-374 await the CI run. Creating and deleting users stay blocked. Next: stock opening balance and adjustments, further order actions.
CI for 489894a and cf821c3 (run 48966603747): verify, mobile and api-db all passed. P1-374 is now PASS.
Opening stock and stock adjustment screens built (D-0173). Browser run on the stand-in passed with 0 accessibility violations (P1-377, manual); unit tests P1-376 await the CI run. Not built in the web: stock counts, adjustment evidence pictures. Next: stock counts, further order actions.
CI for 164334f (run 48970018689): verify, mobile and api-db all passed. P1-376 is now PASS. (Run 48966941982 for eefd1aa also passed.)
Stock counts screen built (D-0174). Also fixed a real accessibility fault found by the browser run: lists of problems were inside an element with role=alert, which strips the list meaning; they are now wrapped in a plain alert region on the opening stock, adjustment and count screens. Next: further order actions.
CI for 01343b8 (run 48991485627): verify, mobile and api-db all passed. P1-378 is now PASS.

Further order actions built (D-0175): edit quantities, cancel, hold, resume, ready for pickup, collected and complete, on the order detail page for Super Admin and General Manager. Tested with unit tests and a browser run against the stand-in API (122 accessibility checks, 0 violations); not tried on the real API in a browser. Price again added. Not built: actual quantity, partial fulfilment, refunds.

Actual quantity and partial fulfilment built (D-0176). Open for the owner: PRD 11.3 says a paid order with a stock problem is resolved by partial fulfilment, but the API only changes unpaid orders.

Grievances and data-rights requests screens built (D-0178). Owner ruling D-0177 recorded: paid stock problems are settled manually outside the app. Customer suspend and reactivate has no API operation and no PRD rule, so it stays unbuilt.

Sales exports screen built (D-0179). Notification templates, routing and providers and the imports have no API yet, so no screen: owner decision on events, placeholders and wording is needed first.

Sales reports screen built (D-0180).

First-time Super Admin set-up screens built (D-0181): claim, authenticator key, confirm code, recovery codes. Also fixed a real fault found in the browser run: a wrong code while confirming the authenticator signed the person out. No QR code is drawn (no library added). Not tried against the real API.

Dashboard card chooser built (D-0182): choose, order and save KPI cards. Browser run found and fixed a button-name fault and a lost-focus fault. Not tried against the real API.

Customer app: catalogue and product screens built, browse only (D-0183). Cart, checkout and orders (M12 onward) are not built. Not run on a phone.

Notification set-up built (D-0184, D-0185): wording, channels per event and providers, Super Admin only. Nothing sends messages yet; providers cannot be switched on until a secret manager exists; SMS not built (contract conflict). PRD 11.3 amended. Browser run: 0 accessibility violations incl. Hindi narrow; fixed an error text that was too pale. Integration test runs in CI only.

Data imports built for opening stock (D-0186): upload, column match, check (writes nothing), post with a second authenticator check. Contract draft.40 adds the commit token the commit always needed. Customers, products, prices, ledgers, Excel files, reject-file download and rollback are not built. Browser run: 0 accessibility violations incl. Hindi narrow. Database test runs in CI only.

Android fonts (D-0187): Noto Sans and Noto Sans Devanagari files and licences added; app text and text boxes use them by language. NOT checked on a device (no Android SDK here); SemiBold and iOS not done. Mobile Jest 78 pass locally; JS bundle builds.

Staff invitation built (D-0188, contract draft.41, 248 operations): Super Admin and General Manager invite staff; the person gets a one-time link by e-mail (24 hours, works once) and sets their own password; no password is made, sent or shown. Portal: invite form, waiting status with link end, new link, deactivate and reactivate while waiting, public activation page. Browser run on the stand-in API: 0 accessibility violations incl. Hindi narrow; it found one real fault (a link pasted into an already open page was ignored), fixed. NOT done: e-mail cannot be sent until a sender exists (OPEN-19); no password recovery for management users; e-mail of a waiting account cannot be changed. Database tests run in CI only.

Staff password recovery built (D-0189, contract draft.42, 250 operations): a staff member who forgot the password asks for a link at /forgot-password (same answer for every address; link only to the registered e-mail, works once, 30 minutes) and chooses a new password at /reset-password; a reset ends every session, clears the lock, e-mails a notice and makes no session (Super Admin and General Manager still need the authenticator). Browser run on the stand-in API: 0 accessibility violations incl. Hindi narrow; the activation page was re-run after it started sharing the link reader and still passes. Contradiction recorded: PRD R7-2 says 12 characters (14 for Super Admin) but the invitation and the reset use 14 for every management role. NOT done: no e-mail can be sent until a sender exists (OPEN-19); Assistant Manager and Marketing have no second step unless switched on; e-mail of an account cannot be changed. Database tests run in CI only.

Two-step verification switch built (D-0190, contract draft.43, 251 operations): Super Admin can require or stop requiring two-step verification for an Assistant Manager or Marketing user on the staff account page (PRD 7.2). Switching on ends the person's sessions and they must set up an authenticator at the next sign-in; switching off is refused while an authenticator is set up (reset it first); Super Admin and General Manager always use it; only Super Admin is shown who has an authenticator; an audit event and a notice e-mail (queued, no link or secret) are written. Browser run on the stand-in API: 0 accessibility violations incl. Hindi narrow and dark. NOT done: it is off by default and not mandatory for Assistant Manager and Marketing; no e-mail can be sent until a sender exists (OPEN-19). GitHub Actions run 50136582767 (commit f7f45cd): `verify`, `mobile` and `api-db` all succeeded; the api-db log shows the new database suite (12 scenarios) running and passing, 591 tests, 0 failed. Local `npm run ci` exit 0 with 648 tests.

Customer ordering journey built (D-0191, contract draft.44, 251 operations): the customer app now has Add to cart (M11), Cart (M12), Checkout (M13), Order submitted (M14) and Order status (M15), with every price read from the server; cart and order lines now carry the chosen option name. Local: app tests 111 pass, app lint clean, Android and iOS bundles build. NOT done: accept-new-price (M16), payment, orders list, cancel, offers, home, account screens, bottom tab bar; billing address and GSTIN capture; Hindi unreviewed; nothing run on a device or against the real API from the app. Database and CI results pending the next run.

Accept-new-price, order cancel and GSTIN at checkout built (D-0192, D-0193, contract draft.45, 251 operations). The order page shows old and new totals with an accept button and a cancel with a reason; checkout takes an optional GSTIN that the order keeps (shape check only). Owner approved the order-time Terms wording. Local: app tests 116 pass, lint clean. NOT done: payment, orders list, offers, home, account screens, bottom tab bar, Hindi review, any run on a device. CI run 50660254475 passed.

Customer orders list built (D-0194, M20): "My orders" lists the customer's own orders newest first, opens each, reloads on return. App tests 121 pass, lint clean. NOT done: status filter, favourites, payment, offers, home, notifications, support, account screens, tab bar. CI run 50660254475 passed.

Customer account and addresses built (D-0195, M25): account page, personal details (name), address list/add/edit/default/remove, language and documents. App tests 132 pass, lint clean, Android and iOS bundles build. NOT done: password change, alternate mobile and GSTIN editing (server does not return them), account deletion, offers, home, notifications, support, payment, tab bar. CI run 50660254475 passed.

Customer Home and Offers built (D-0196, M09 and M21): Home is now the landing page of an approved customer, with banner, address, offers link and categories; Offers lists what the customer may use. App tests 143 pass, lint clean, Android and iOS bundles build. NOT done: tab bar, favourites, notifications screen, support, payment, device checks. CI run 50660254475 passed.

Customer notifications built (D-0197, M23): inbox grouped by day, unread marked New in words, tap marks read, Home shows the unread count. App tests 150 pass, lint clean, Android and iOS bundles build. NOT done: following notice links (contract does not define actionUrl values), mark-all-read (no operation), push/e-mail delivery. CI run 50660254475 passed.

Customer support and grievance screens built (D-0198, M24): help list, new-request form (ticket or formal complaint), ticket thread with replies, read-only grievance page with statutory dates. App tests 164 pass, lint clean, Android and iOS bundles build. NOT done: attachments (server refuses them), order-page shortcut, bottom tab bar. CI run 50661637428 passed.

Customer favourites built in the app (D-0199): saved-products list with names read from the catalogue, remove, and a Save button on the product page. App tests 174 pass, lint clean, Android and iOS bundles build. NOT done: add to cart from the list, batch name read. CI run 50662812447 passed.

Customer mark-collected built (D-0200): confirm-once button on a ready order. App tests 177 pass, lint clean, bundles build. CI run 50662812447 passed.

Customer Devices page built (D-0201): sessions list, sign out one, sign out of all. App tests pass, lint clean, bundles build. CI run 50663983278 passed.

Notification links built (D-0202, contract draft.46): the app opens the order, ticket or complaint a notice is about. Owner answers recorded (D-0203). Server still writes no in-app notices. App tests 184 pass, lint clean, bundles build. CI run 50712092265 passed.

In-app notice writer built (D-0204, SEC-119): orders, tickets and complaints write the customer's notice from the Super Admin's published wording, with links, after commit, without duplicates. New event GRIEVANCE_UPDATED. NOT done: staff, account, payment and coupon notices; push and e-mail. CI run 50713591350 passed.

Staff notices and staff inbox built (D-0205, SEC-120, contract draft.47): Super Admin and General Manager get in-app notices for orders awaiting review, escalated tickets and low stock, with a bell and an inbox page in the portal. NOT done: cash-request notices (no cash module), push and e-mail. CI run 50716183854 passed.

Customer account and coupon notices built (D-0206, SEC-121): account approved or rejected, coupon assigned, coupon ending within three days. NOT done: payment and cash notices (modules not built), registered and deactivated notices. CI run 50718353924 passed.

Customer suspend, deactivate and reactivate built (D-0207, SEC-122, contract draft.48): three operations, buttons with a reason on the customer page, e-mail notices. NOT done: handling of open orders (owner question), PIN cascade, in-app deactivated notice (the customer cannot open an inbox). CI run 50720516842 passed.

Held orders, PIN cascade and suspended/deactivated popup built (D-0208, SEC-123): open orders go on hold, switching a Taluka or PIN off deactivates the customers who live only there (real pending-orders check replaces the stand-in), and the app shows a popup. NOT done: automatic release of held orders on reactivation, a pre-cascade review screen. CI run 50726830136 passed.

Deactivation preview (D-0209, contract draft.49): the Edit form of a Taluka or PIN code now shows, before Save, how many customers would be deactivated, how many are kept because they have another active address (up to 50 named, with links), and whether pending orders or the 500-customer limit would refuse the change. Read only, Super Admin only. No per-customer include or exclude choice was built. Not rendered in a browser. CI run 50733473397 passed.

Customer password change (D-0210, contract draft.50): `POST /customers/me/password` and a Change password page under Account in the app. Current password required (wrong answers count toward the lockout), new one must pass the password rules and differ, other devices are signed out, an e-mail notice is queued. Not covered: management passwords, push devices of ended sessions, a way in for Suspended or Pending customers inside the app. Not run against a real API or a real e-mail. CI run 50735937864 passed.

Coupon-revoked and complaint-escalated notices (D-0211, contract draft.51): `COUPON_REVOKED` (customer, code only) and `GRIEVANCE_ESCALATED` (Super Admin and General Manager, link to the complaint page) are written after the revoke and the escalate commit. Both start switched off until the Super Admin publishes wording; suggested wording in both languages is on the notification screen. The customer is not told about escalation. Not run end to end against a real database. CI run 50744982922 passed.

Password change for customers who are not approved (D-0212): the status screen has a Change password button for waiting, rejected and suspended customers. The full Account page was not opened for them (it shows data the API keeps for approved customers). Mobile only; no API change. CI run 50747918673 passed.

Choose kept customers (D-0213, contract draft.52): in the Edit form's preview the Super Admin can tick kept customers (another active address) to be deactivated with the Taluka or PIN code; the ticks go in the same save. Kept customers not ticked stay active. Up to 50 can be listed and ticked. Not rendered in a browser. CI run 50750916260 passed.

Switching a place back on with its customers (D-0214, contract draft.53): customers a Taluka or PIN code deactivates are now marked with that place. The Edit form of an inactive place shows them (all ticked) with a reason; Save switches the place on, then reactivates the ticked ones after the authenticator code. Two calls, not one transaction. Not rendered in a browser. CI run 50757689232 passed.

Alternate mobile and GSTIN read back (D-0215, contract draft.54): the customer own view returns the alternate mobile, GSTIN and extra note; Personal details in the app shows and edits the first two (they cannot be emptied once given). Staff views unchanged. CI run 50759764175 passed.

Complaint escalation notice and staff e-mail correction (D-0217, D-0216, contract draft.55): the customer is now told when their complaint is passed to a senior; a staff account that has not activated can have its e-mail corrected, which ends the old link and sends a new one to the new address (Super Admin or General Manager, second step required). CI run 50763135272 passed.

One-step place reactivation and inviter notice (D-0218, D-0219, contract draft.56): the place switch-on and the ticked customers now commit in one transaction (nothing changes if any customer cannot come back; the authenticator code is needed only when customers are named); the person who invited a staff member can be told in-app when the address is corrected (event off until wording is published). CI run 50766807635 passed.

Customer app bottom tab bar (D-0220, Blueprint 7.2): Home, Catalogue, Orders, Offers, Account, words only, on the five main pages of an approved customer; the persistent header is not built. App tests 205 pass, lint clean. CI run 50768589274 passed.

Customer app header and tab bar on every page (D-0220 changed, D-0221): the bottom bar now shows on every page of an approved customer and marks the page's own tab; a persistent header carries the mark, language switch, cart with line count and the pickup address with a saved-address chooser (locked on cart and checkout). WhatsApp button waits for the number. App tests 215 pass, lint clean. CI run 50771666340 passed.

Unread notices count in the header (D-0222): the header shows a Notifications button with the number of unread notices. App tests 216 pass, lint clean. CI run 50775159806 passed.

Header reads less (D-0223): the header reads cart, account and unread notices on first show, after a change it can see, or when 30 seconds old, not on every page change; placing an order now updates the cart count at once. App tests 217 pass, lint clean. CI run 50780007411 passed.

Order page help shortcut (D-0224): the order page has a Get help with this order button that opens the support form with the order chosen. App tests 219 pass, lint clean. CI run 50794212813 passed.

Sign-up note on the Personal page (D-0225): read-only display. App tests 220 pass, lint clean. CI run 50795185706 passed.

Readable device names (D-0227). App tests 221 pass, lint clean. CI run 50797680683 passed.

Pull-down refresh (D-0228) on Orders, Notifications, Support. App tests 224 pass, lint clean. CI run 50799322268 passed.

Order these items again (D-0229). App tests 227 pass, lint clean. CI run 50840160520 passed.

Orders list status filter (D-0230). App tests 228 pass, lint clean. CI run 50851398795 passed.

Empty cart control (D-0231). App tests 230 pass, lint clean. CI run 50977453566 passed.

Public customer web pages and fixed e-mail links (D-0232). Local tests pass, web build ok. CI run 51000675913 passed.

"Privacy and my data" page in the customer app, with account deletion request (D-0233). Local mobile tests pass. CI run 51001331529 passed.

Deployment package in `deploy/` (images, compose, HTTPS proxy, settings template, runbook). Not run on a real server. CI run 51002659267 passed.

Android release build settings and signing (D-0236). No signed build made yet. CI run 51002659267 passed.

Marketing PIN assignment screen A07 with a read operation, contract draft.57 (D-0237). Local tests pass. CI run 51004261154 passed.

**D-0239 (2026-12-22).** First end-to-end run on the real stack. Two launch blockers found and fixed: a product could not be published
(no way to choose served PIN codes), and the farm location could not be saved the first time. Product pictures added to portal and app.
The journey now runs from an empty database up to an approved order and is a CI job. It stops at "payment pending" (cash and invoices not
built). CI run 51009024463 passed.

**D-0240 (2026-12-22).** Third fault found end to end and fixed: a customer could not set a new password from the reset e-mail link in a
browser. The journey now also covers coupon, advertisement, support ticket and customer password reset. CI run 51015715585 passed.


**D-0241 (2026-12-22).** Staff screen for assisted sign-up added. Two more faults found end to end and fixed: the customer's final step of
an assisted sign-up was always refused, and the refusal shown to a person approving their own draft did not say why. CI run 51018206791 passed.

**D-0242 (2026-12-22).** Contact and complaints page added to the app and website; the text is written in the portal. CI run 51019442343 passed.

**D-0243 (2026-12-22).** WhatsApp button (PRD 17.4) built: Super Admin setting, public read, app button. Contract draft.58. CI run 51021301581 passed.

**Deployment plan (2026-12-22).** `docs/DEPLOYMENT_PLAN_2027.md`: what works, what is missing, owner inputs and dates to 5 January.

**D-0244 (2026-12-22).** Product availability label (PRD 9.3) built in the catalogue read and the app. CI run 51022278362 passed.

**D-0245 (2026-12-22).** Super Admin can change an approved customer's types and pricing class. Contract draft.59 (264 operations). CI run 51023457998 passed.

**D-0246 (2026-12-22).** Signed-in devices page for staff in the portal. CI run 51024098167 passed.

**D-0247 (2026-12-22).** Staff can create a support ticket in the portal. CI run 51027244178 passed.

**D-0248 (2026-12-22).** The Super Admin can export the audit log to Excel from the data centre screen. CI run 51027244178 passed.

**D-0249 (2026-12-22).** The chosen language is saved to the account and follows it to other devices (app and portal). Contract draft.60 (265 operations). CI run 51029690483 passed.

**D-0250 (2026-12-22).** Each view of the audit log is now itself recorded (PRD 19.2). CI run 51029690483 passed.

**D-0251 (2026-12-22).** Preview of page content before publishing. CI run 51031609931 passed.

**D-0252 (2026-12-22).** The app shows where and when an order is collected; the Super Admin sets the hours. Contract draft.61. CI run 51031609931 passed.

**D-0253 (2026-12-22).** Staff can search customers (name, business, e-mail, mobile) and orders (number). Contract draft.62. CI run 51032721454 passed.

**D-0254 (2026-12-22).** Prices can be imported from a CSV file (check, confirm, publish). CI run 51034614400 passed.

**D-0255 (2026-12-22).** Opening a customer record is recorded in the audit log. CI run 51034614400 passed.

**D-0256 (2026-12-22).** Closed days and a customer message. Contract draft.63. CI run 51035937197 passed.

**D-0257 (2026-12-22).** The Super Admin sets the support request categories. Contract draft.64. CI run 51036941460 passed.

**D-0258 (2026-12-22).** Eight more dashboard cards (customers, coupons, tickets). CI run 51037948890 passed.

**D-0259 (2026-12-22).** Masking of personal details for Assistant Managers; settings response shape fixed. Contract draft.65. CI run 51039675645 passed.

**D-0260 (2026-12-22).** Sales reports by product, category, customer, District, Taluka, Marketing member and manager. Contract draft.66. CI run 51041928426 passed.

**D-0261 (2026-12-22).** Files on support tickets: portal view and upload, photos from the customer app. Contract draft.67. CI run 51044020910 passed.

**D-0262 (2026-12-22).** Support ticket report in the portal. Contract draft.68, 266 operations. CI run 51045736284 passed.

**D-0263 (2026-12-22).** Product import from CSV, and a column guide for all import files. CI run 51046812104 passed.

**D-0264 (2026-12-22).** Eight more dashboard figures. CI run 51047471377 passed.

**D-0265 (2026-12-22).** Delete a staff account (contract 1.1.0-draft.69). CI run 51048969386 passed.

**D-0266 (2026-12-22).** Delete a customer account, for accounts with nothing to keep (contract 1.1.0-draft.70, 267 operations). CI run 51051039491 passed.

**D-0267 (2026-12-22).** Support response and resolution targets (PRD 18.3; contract 1.1.0-draft.71). The Super Admin enters hours per priority in Settings; staff see due times and overdue labels on the ticket list and ticket. Nothing is built in, nothing escalates by itself. API ticket tests 11/11, web rule tests 5/5 and the browser subset ran locally. CI run 51052915695 passed.

**D-0268 (2026-12-22).** Restrictions on one staff member (PRD 6.3, 6.6; contract 1.1.0-draft.72, 269 operations): view only or no access per area, set on the staff account page. Extra grants beyond a role are not built. Restriction tests 5/5, dashboard 15/15, web 238 and the browser subset ran locally. CI run 51054901773 passed.

**D-0269 (2026-12-22).** Staff can change a customer's mobile number and business name, the Super Admin can correct the address on a rejected sign-up, and the portal now has the Super Admin's "approve despite the rejection" button (PRD 7.4, 7.5; contract 1.1.0-draft.73, 270 operations). The e-mail address cannot be changed yet. Onboarding tests 49/49, web 242/0 and the browser subset (both new flows) ran locally. CI run 51057591654 passed.

**D-0270 (2026-12-22).** Security checks in CI (PRD 21.1): secrets scan, static analysis, a check of every pattern-match expression, dependency audit of both lock files and a list of all dependencies (SBOM). Local run: no secrets in the files or the history (only made-up test addresses), no code findings, 11 slow-on-long-input patterns reviewed as bounded, 0 known vulnerabilities. Also removed an empty iOS location permission text. These are our own checks, not an independent assessment. CI run 51064630685 passed.

**D-0271 (2026-12-22).** A content security policy on every portal and public page (PRD 21.1), and the home address now goes to the portal instead of the old placeholder page. A real build was checked and the whole browser journey passed under the policy; 735 tests and 0 failures locally. CI run 51064630685 passed.

**D-0272 (2026-12-22).** A load test for 100 concurrent users (PRD 22, 23.1): `npm run loadtest`, described in `docs/PERFORMANCE_TEST.md` and in the deployment guide. With 20,500 orders on the development machine no request failed and every target was met, after one fix that made the yearly sales report faster. It has to be run again on the real server.

**D-0273 (2026-12-22).** Automated accessibility checks (PRD 23.1) on the portal and signed-out web pages in light and dark, part of the browser journey. The first run found no failures. Keyboard and screen-reader checks by a person are still open. CI run 51066994208 passed.

**D-0274 (2026-12-22).** Accessibility checks on every customer-app screen the tests open, and picture descriptions fixed. App tests 253/253 locally. A try with a screen reader on a real phone is still open. In CI run 51067725716 the app tests passed; the Android build of that run failed because a build plugin could not be downloaded.

**D-0275 (2026-12-22).** Changes to a published product or category now wait for Publish (PRD 9.4), can be published at a set India time by the background worker, discarded, and earlier versions restored by the Super Admin. Staff need to know: Save no longer makes a change visible. CI run 51076892456 passed.

**D-0276, D-0277 (2026-12-22).** The Super Admin chooses which dashboard figures each role sees (PRD 16.1). Fixed a fault of mine: six setting screens could not save 15 minutes after signing in because they never asked for the authenticator code. CI run 51080033178 passed.

**D-0278 (2026-12-22).** Support policy (PRD 18.3): the Super Admin sets escalation times, reopening limits and working hours in Settings. Nothing is switched on until saved. Ticket states and closure rules stay fixed. CI result pending.

**D-0279, D-0280 (2026-12-22).** Handover documents in `docs/handover/`, database backup and restore tools, daily log copy in the runbook, and Excel upload on the import page. Open before launch: no order can be completed until online payment or cash recording exists (asked the owner); security self-score 8.05 against a 9.0 gate. CI result pending.

**D-0281 (2026-12-22).** Counter cash by the Super Admin (PRD 13.3), switched off until turned on in Settings: record, customer confirmation in the app, withdraw, cash list, bank number. With it an order can be completed without online payment. No invoice or ledger entry is created. CI result pending.

**D-0283 (2026-12-22).** Offers can be aimed at product categories; contract draft.78. Customers are told in the app when a changed order total waits for them (D-0282). Full local check: 763 passed, 0 failed. CI result pending.

**D-0284 (2026-12-22).** Offers can be aimed at districts. Full local check: 764 passed, 0 failed. CI result pending.

**D-0285 (2026-12-22).** Customer statements per delivery address (PRD 14) in the API, web portal (with Super Admin Excel export) and customer app; contract draft.78. Not built: cash, bank, expense and supplier statements, consolidated view, opening-balance import. The posting rule needs the accountant's check. CI result pending.

**D-0286 (2026-12-22).** Customer opening balances can be imported (PRD 19.1); contract draft.79. The end-to-end journey, with new statement steps, passed on the D-0285 code. CI result pending.

**D-0287 (2026-12-22).** Wastage and stock issue can be recorded (PRD 11.2); contract draft.80. CI result pending.

**D-0288 (2026-12-22).** Passwords from public breach lists are refused at every place a password is set (SEC-045), switched by `PASSWORD_BREACH_CHECK`. Security self-score 8.15 against the 9.0 gate. CI result pending.

**D-0289 (2026-12-22).** Six more dashboard figures (PRD 16.2); contract draft.81. CI for D-0286 passed. CI result pending.

**D-0290 (2026-12-22).** Cash, bank, expense and supplier statements (PRD 14.1) with Excel export, Super Admin only; contract draft.82. CI for D-0287 and D-0288 passed. CI result pending.

**D-0290 fix (2026-12-22).** The end-to-end run showed that the Excel download of a business statement never finished: the worker built its export service without the statements. The export service now builds these itself. API tests had passed because they passed it in by hand; they now build it as the worker does. CI result pending.

**D-0291 (2026-12-22).** Seven more dashboard figures (PRD 16.2). The full end-to-end journey passed on the D-0290 code. CI result pending.

**D-0292 (2026-12-22).** Customers can edit their additional information in the app. TRACEABILITY.csv rewritten from evidence: see its status column for what is built, partial, not built or blocked. CI result pending.

**D-0293 (2026-12-22).** Optional view of all a customer's addresses together (PRD 14.3), switched by the Super Admin; contract draft.83 (284 operations). CI result pending.

**D-0294 (2026-12-22).** Profile photograph in the app (PRD 7.1); the server now accepts only the customer's own profile photograph as the id. The full end-to-end journey passed on the D-0293 code. Contract draft.84. CI result pending.

**D-0295 (2026-12-22).** Bundle and free-item offers (PRD 15.1) as discounts on the cart; contract draft.85. CI run 51130085119 passed.

2026-12-22: In-app notices can be switched on in one step with the suggested wording (D-0296). Before this a new installation sent no notice until each text was saved and published by hand. CI result pending.

2026-12-22: Products have a can-be-ordered setting separate from visibility (D-0297, contract draft.86). The portal's unread-inbox link got an accessible name that matches its visible words; the end-to-end run found it once staff notices existed. CI result pending.

2026-12-23: Supplier historical opening balances can be imported from a file (PRD 19.1, D-0298, contract draft.87). CI result pending.

2026-12-23: The import page gives a reject file of the refused rows, and every refused row is listed (D-0299). CI result pending.

2026-12-23: The Super Admin can set the logo from the portal; website and app show it (PRD 17.2, D-0300, contract draft.88). CI result pending.

2026-12-23: Dashboard figures can be compared with the period before (PRD 16.3, D-0301, contract draft.89). CI result pending.

2026-12-23: The browser journey also opens the sign-in-free pages in WebKit and Firefox (D-0302). CI result pending.

2026-12-23: A photograph id is accepted only from whoever uploaded it, and account deletion cannot remove another customer's picture (D-0303, SEC-063, contract draft.90). CI result pending.

2026-12-23: A registration cannot be approved into an area that is no longer served (D-0304, SEC-064, contract draft.91). CI result pending.

2026-12-23: The Super Admin can remove a switched-off place that nothing has used, to correct a wrong PIN list entry (D-0305, contract draft.92). CI result pending.

2026-12-23: Malware scanner client checked against a real ClamAV daemon (D-0306); CI job `scanner` added. CI result pending.


2026-12-23: GAP-18-01 test added (apps/api/test/idempotency-coverage.test.js): every built operation that requires an Idempotency-Key hands it to its service. No gap found. CI result pending.

2026-12-23: Old planned tests (GAP rows) checked against what exists; added role-matrix, recovery-code, wrong-code and Marketing hand-off cases. No defect found. CI result pending.

2026-12-23: Least-privilege database role (D-0307). The restricted end-to-end run found that the worker rebuilt collections at start-up; fixed. Journey passed under the role here. CI result pending.

2026-12-23: Contract rule tests (GAP-05, GAP-06, GAP-15-02) and contract lint added to CI. CI result pending.

2026-12-23: Product preview in the portal (D-0308). CI result pending.

2026-12-23: CI security job failed on new advisories in domutils, which came only with the test-only package mailparser. The package is removed; a small reader in tools/e2e/read-mail.mjs serves the mail test and the browser journey. Added: nobody outside management is allowed any management operation (P1-018), and Marketing pages at phone width in the journey (GAP-08-01). CI result pending.

2026-12-23: Sales report and export also break down by variant and by pricing class (D-0309); load test with 20,000 orders: report p95 1.8 s against 5 s. CI result pending.

2026-12-23: Staff opening a customer ledger statement is audited (D-0310). CI result pending.

2026-12-23: Fixed: the General Manager could record the actual weight, against PRD 10.4 (D-0311; contract draft.94). CI result pending.

2026-12-23: Fixed: the General Manager could set tax codes and GST rates, against PRD 10.6 and 25 (D-0312). Fixed a test that failed by chance on random ids. CI result pending.

2026-12-23: Stock adjustments now carry photographs, checked by the server, with a Super Admin switch that requires one (D-0313; contract draft.95). CI result pending.

2026-12-23: Advertisements have a customer preview (D-0314). CI result pending.

2026-12-23: An offer can be given from the customer's page (D-0315). Local browser journey passed. CI result pending.

2026-12-23: Variant attributes can be typed in the portal and show in the app (D-0316). CI result pending.

2026-12-23: Audit entries now carry the staff username and the browser or app (D-0317). Local API database suite run. CI result pending.

2026-12-23: Customers can be imported as drafts (D-0318). CI result pending.

2026-12-23: The two brand colours are set from the portal and reach the website and the app (D-0319). CI result pending.

2026-12-23: An optional same-day cut-off time is set with the collection hours and shown to customers (D-0320). CI result pending.

2026-12-23: Signed-in portal pages are opened in Safari's engine, Firefox and Edge in the browser journey (D-0321). CI result pending.

2026-12-23: `deploy/backup.sh` makes an encrypted backup of the database and uploaded files; the deployment check restores from it (D-0322). CI result pending.

2026-12-23: Staff set the collection date of an approved order; the customer sees it in the app and is told (D-0323). The dashboard states that orders are counted by the day placed. 50,000 made-up places import in seconds.

2026-12-23: CI run 51214826375 (commit 3bef479) passed in full; it covers D-0317 to D-0323, so the "CI result pending" notes above are closed.

2026-12-23: Advance orders: the Super Admin can let customers ask for a collection date a set number of days ahead; off until switched on (D-0326). CI result pending.

2026-12-23: Staff can put a stage named by the Super Admin on an open support request (D-0328). CI result pending.

2026-12-23: One command checks a filled deploy/.env, the database and the e-mail login before the first start (D-0329). CI result pending.

2026-12-23: A signed Android build can be made on GitHub from the owner's key; CI builds one with a throwaway key (D-0330). The signed build passed in CI run 51237336489.

2026-12-23: An OWASP ZAP scan of the running stack is part of the deployment check (D-0331); CI run on b3862af had no finding rated medium or high that is not explained. Signed-in pages and operations are not scanned.

2026-12-23: The signed Android build was opened on an Android 14 emulator in CI (run 51258692641): welcome, sign-up, sign-in with no server, Hindi, dark mode, reopen. No crash. Screens after sign-in and real phones are untested.

2026-12-23: Online payment, refunds and reconciliation (D-0334), GST invoices (D-0335), Marketing cash with approval (D-0336) and Hindi variant attributes are built in the server, portal and app; CI run 51286261715 (commit 3f32a6f) passed in full. Not tried: real Razorpay keys, a real phone, an accountant's check of an invoice. Not built: credit notes, receipt numbering and approver routing for cash.

2026-12-23: Notices are e-mailed when switched on (D-0337); the app file is served from the farm's site (D-0338). CI result pending. Push and SMS are not built.

**Needed from the owner before testing:** Razorpay test keys and webhook secret, e-mail (SMTP) account, server and domain, the company details for invoices (typed in Settings), product GST rates, HSN codes and prices, legal texts, the signing key in GitHub secrets.
2026-12-23 (later): Push messages built for Android, server and app (D-0341); they need the owner's Firebase project and have not been tried on a phone. One earlier Android test run crashed at start (run 51289235603, commit 8dcd68a, no app code change); later runs passed and the cause is unknown. The phone test now starts the app 15 more times and prints the crash report. Run 51299169661 (the first with the push packages) passed the screens and then stalled during the repeated starts until the step's time limit; no log of the cause. Run 51304155859 passed all jobs, with 16 starts. Both the one crash and the one stall are unexplained: try the app on real phones before release.

2026-12-23 (evening): **Crash found and fixed.** Android starting the screen again (a font size change, or bringing back an app it had closed) crashed the app: react-native-screens was missing its one line in `MainActivity` (build run 51315023076 has the report). It most likely also explains the earlier unexplained start-up crash, though that run kept no stack to prove it. The phone test now does both on purpose. Also built: the Razorpay clearing statement (D-0345, draft.110).

2026-12-23 (night): all eight build jobs passed on commit 09a1205 (run 51323295002), including the Android emulator test with the font-size and killed-in-background checks. Also since the note above: the invoice PDF keeps masked details masked (D-0346) and checkout takes an optional billing address (D-0347, draft.111). Waiting on the owner: Razorpay, e-mail, server and Firebase values; company details, prices, legal texts; the Android signing key; an accountant's check of a sample invoice; review of the Hindi wording added after the owner's answers.

2026-12-23 (22:10): the owner named the domain, `kunalpoultryfarms.in`; it is set in the server and Android release templates, the guides and the contract (D-0349). DNS, server, database and e-mail account are still needed.

2026-12-25: API answers are now checked against the contract in every API test, which found and fixed payment, refund, ticket and notice mismatches (D-0350). Invoice prints the buyer State and the CGST/SGST rates (D-0351); an unpriced cart shows a dash, not zero (D-0352); the deploy test draws an invoice inside the production image. All eight build jobs passed on 11917e3 (run 51776516510, second attempt: the attack scanner did not start the first time). **Open:** the Android emulator test twice failed to show the app after its data was cleared (runs 51773496656 and 51775292297), with no crash logged; the cause is not known and the test now prints more when it happens.

2026-12-28: Before this day `main` did not hold the application and the runbook would have deployed it; the runbook now clones the working branch, and the server is set up with `deploy/setup.sh` and `deploy/first-admin.sh`. GST credit notes (D-0353), closing an account while keeping its records (D-0355), an access check over every operation that closed one gap (D-0356), customer requests in the attack scan (D-0357), and the signed-in Android app ordering against a running system on an emulator, which found that a second release build kept the first build's server address (D-0358). The quantity field on a product now selects its starting number, so typing 2 no longer gives 12. CI run 52252099699 (commit 9615711) passed in full. Security self-score 8.35 against the 9.0 gate.

**Still not tried:** the live server, real payment and e-mail providers, a physical phone, a screen reader, a restore and load test on the server. **Waiting on the owner:** server, database and e-mail account, Razorpay keys, Android signing key, company details, products with prices and tax codes, legal texts, review of `docs/handover/HINDI_REVIEW.md`, and approval to merge the working branch into `main`.

2026-12-29: Owner approved the Hindi screen wording (D-0359). `HINDI_REVIEW_2.md` (invoice, credit note, dashboard figure names, one notice word) is waiting for review.

