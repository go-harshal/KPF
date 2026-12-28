# OpenAPI v1.1.0-draft.18 changelog

Source of truth for this change: `tools/contract/migrate-v1.1.mjs` (deterministic, re-runnable). The v1.0 files were edited only for stale rule text on 2026-12-08 (D-0081): a supersession banner, eight `x-data-scope` strings and one commercial rule; the migration output did not change.
Result: 237 operations (187 existing + 50 new), 201 paths, 322 schemas. `npm run contract:check:v1.1` and `npm run contract:lint:v1.1` pass (0 errors).
YAML was re-serialised by a different library than the one that wrote v1.0, so a textual diff is noisy. Review the change list below and the contract tests, not the raw diff.

## draft.18 (2026-12-09, abandoned drafts; D-0108)
Description only: `POST /admin/onboarding/drafts` says an unsubmitted draft is deleted 30 days after it was made (owner 2026-12-09 12:42 IST; a setting), unless a link is waiting or a session is open.

## draft.17 (2026-12-09, the Marketing hand-off; D-0107)
Descriptions only; no schema or path changed. The eight hand-off operations (three staff, five customer) and `PATCH /admin/onboarding/drafts/{id}` now say how they behave:
- **The link** is shown once at issue (256-bit single-use token, stored only as a hash, never returned again). The issue answer is therefore not replayed and `Idempotency-Key` is accepted but unused; a second request while a link waits or a session is open is `409 HANDOFF_ACTIVE`.
- **Every unusable link answers one `410 HANDOFF_LINK_INVALID`** (unknown, used, expired, revoked, replaced), so the answer does not say which. The contract also lists 404 for redeem; it is not used.
- **The session** is a bearer token for one draft and only for the four `/handoff` routes; 60 minutes (proposed). Ended, revoked or submitted sessions are `401 HANDOFF_SESSION_ENDED`.
- **The lock:** while a link waits or a session is open staff cannot change the draft: `409 HANDOFF_ISSUED` on `PATCH /admin/onboarding/drafts/{id}`. Revoke unlocks.
- **Email confirmation:** an email with a link is queued when the link is redeemed (if the address is not confirmed) and again when the customer changes the address; `410 HANDOFF_EMAIL_LINK_INVALID` for a wrong, used, expired or out-of-date token. The text is bilingual because the draft has no language.
- **Submit:** the customer's own password, `409 EMAIL_NOT_VERIFIED`, `412`, consent source `MARKETING_HANDOFF`, account to `PENDING_APPROVAL`; a repeat is `401`.
- **Still missing, not invented (D-0107):** no operation sends the confirmation email again (revoke and re-issue is the way); the draft has no `language`; the contract gives no default link lifetime (60 minutes proposed), no session lifetime (60 proposed), and no limits for the customer routes (proposed, per address per hour: redeem 20, read 120, change 60, confirm email 20, submit 10).

## draft.16 (2026-12-09, PIN assignments and Marketing drafts; D-0105, D-0106)
Defects found while building Slice A part 2 (none was in the Blueprint's list of defects):
- **The customer details of a draft had no limits.** `CustomerRegistrationProfile` (inside `OnboardingDraftRequest`) accepted any text, while the database refuses a name over 120 characters, a business name over 150 or a GSTIN over 15, so a long value would have passed validation and then failed as a 500. It now has the limits self-registration already has: `fullName` 2 to 120, `businessName` 2 to 150, `mobile` and `alternateMobile` as in the registration, `email` at most 254, `gstin` 15 capital letters or digits, `additionalInformation` at most 1000.
- **Refusals, scope and versioning were not described** for `POST`, `GET` and `PATCH /admin/onboarding/drafts` and for `POST` and `PATCH /admin/marketing-pin-assignments`. They are now: the Marketing scope (own drafts, assigned PIN codes), 409 `DRAFT_DETAILS_IN_USE`, 422 `PIN_MISMATCH` and `PIN_NOT_SERVICEABLE`, 409 `DRAFT_NOT_EDITABLE`, 409 `PIN_ASSIGNMENT_EXISTS`, the fixed 422 codes of an assignment, the ETag on create and update, and that an unchanged update writes nothing.
- **Still missing, not invented (D-0105):** no operation lists or reads PIN assignments, none revokes one (access ends by sending an `effectiveTo` that is not in the future), `PATCH` requires `marketingUserId` although the path names the record, `effectiveTo` is a date-time and so cannot be cleared, the assignment operations have no `reason` and no `Idempotency-Key`, and their answer is the generic `ActionResult`.
- **Still open for the owner (D-0106):** a draft holds a customer's mobile number and email address until the customer submits it or it is removed, and nothing removes an abandoned draft yet.
- No operation, path or schema added or removed: 237 operations, 201 paths, 322 schemas. Lint: 0 errors, 40 warnings. The migration script's note N09 carries the same list.

## draft.15 (2026-12-09, the review queue and the customer's own profile; D-0104)
Defects found in the contract while building Slice A part 1 (none was in the Blueprint's list of defects):
- **A rejected customer could not be shown the reason.** PRD 7.4 says a rejected user sees the reason, but `CustomerResource` had nowhere to carry it. It now has `rejectionReason` (read-only, at most 1000 characters, present only while the account is REJECTED). It is shown to the customer in `GET /customers/me` and to reviewers; it is never put in an email.
- **`GET /admin/onboarding/{id}` carried the list filters** (`status`, `pinCodeId`, `limit`, `cursor`) as query parameters. Removed; only the path parameter remains.
- **Approve asked for the version twice.** `POST /admin/onboarding/{id}/approve` required an `If-Match` header and `expectedVersion` in the body, while reject and override-approve use the body only. The header parameter is removed; `expectedVersion` is the one carrier for all three decisions.
- **Values the contract accepted could be refused by the database.** `profileImageAssetId` is now at most 64 characters in the five schemas that carry it, `termsVersion` and `privacyNoticeVersion` are 1 to 40 characters, and the GSTIN of `CustomerProfilePatch` is the same 15 capital letters or digits (`^[0-9A-Z]{15}$`) as in the registration request. Without these a long value would have passed validation and then failed as a 500.
- **Refusals were not described.** The queue, the three decisions and both `/customers/me` operations now list their fixed refusal codes (404 NOT_FOUND, 412 VERSION_MISMATCH, 409 ONBOARDING_STATE_INVALID, 422 STATUS_NOT_VALID, ID_NOT_VALID, TYPES_NOT_VALID, TYPE_NOT_REQUESTED, REMARKS_NOT_VALID, REASON_REQUIRED).
- **A Marketing caller's refusal is described:** `GET /admin/onboarding/{id}` answers 403 SCOPE_DENIED to a Marketing caller for a registration outside their scope and for one that does not exist, so the two cannot be told apart; a General Manager or Super Admin gets 404 NOT_FOUND for a missing one.
- **Still missing, not invented:** no operation lets anyone correct a rejected profile and resubmit it (PRD 7.4 speaks of "the available re-submission route"). The only way out of REJECTED is the Super Admin override, which approves the profile as submitted. Recorded as OPEN-21; the override description says so.
- No operation, path or schema added or removed: 237 operations, 201 paths, 322 schemas. Lint: 0 errors, 40 warnings. The migration script's note N08 carries the same list.

## draft.14 (2026-12-08, the location master; D-0103)
Defects found in the contract while building the geography master (none was in the Blueprint's list of defects):
- **`GeoNodeResource.level` said `PINCODE`**, while the request and the Blueprint say `PIN_CODE`. The resource enum is now STATE, DISTRICT, TALUKA, VILLAGE_CITY, PIN_CODE.
- **The resource had no `version`, although PATCH needs If-Match**, and no `sortOrder`. Both added; the quoted version is also returned in the `ETag` header of create and update. The public pickers leave out `version`, `createdAt` and `updatedAt`.
- **`POST /admin/geo/nodes` and `PATCH /admin/geo/nodes/{id}` carried the list filters** (`level`, `parentId`, `status`) as query parameters, which mean nothing for a write. Removed from both.
- **No limits and no refusals were described.** `GeoNodeRequest` now has `sortOrder` (0 to 99999, optional), code 1 to 20 characters, names 1 to 150 characters (both names required), and the descriptions of all eight geography operations list the fixed refusal codes (for example `PARENT_CANNOT_CHANGE`, `GEO_NODE_EXISTS`, `GEO_AREA_HAS_PENDING_ORDERS`). `POST /auth/customer/register` states that an address is accepted only when its five places exist, form one chain and are all ACTIVE, so an empty master answers 422 `PIN_NOT_SERVICEABLE`.
- No operation, path or schema added or removed: 237 operations, 201 paths, 322 schemas. Lint: 0 errors, 40 warnings. The limits (150, 20, 99999) and the 300-a-minute limit on the public pickers are proposals, not owner-approved. The migration script's note N07 carries the same list.

## draft.13 (2026-12-08, the private upload pipeline; D-0102)
Four gaps found in the contract while building uploads (none was in the Blueprint's list of defects):
- **No operation received the bytes.** `POST /assets/upload-intents` handed out an address and `POST /assets/{id}/complete` finished the upload, but nothing in between accepted the file. Added `PUT /assets/{id}/content` (`put_assets_id_content`): the raw file, `Content-Type` equal to the type declared in the intent, header `X-Upload-Token` (new parameter `UploadToken`), media types image/jpeg, image/png, image/webp, application/pdf, text/csv; answers 413, 415, 410, 403 `UPLOAD_TOKEN_INVALID`, 409, 503. Security: bearer or management session, like the other dual-auth operations; only the account that created the intent may send the bytes.
- **Nothing returned the token that `AssetCompleteRequest.uploadToken` requires.** The one-time token now travels in `requiredHeaders['X-Upload-Token']` of the intent answer and is copied into the complete request.
- **The management intent (`POST /admin/assets/upload-intents`) answered `ActionResult`**, which cannot carry `uploadUrl`. It now answers `AssetUploadResourceEnvelope`, as the customer intent does.
- **Refusals were not described.** Intent and complete now document 422 `UPLOAD_REJECTED` with a fixed `meta.reason` code, 409 `UPLOAD_NOT_RECEIVED`, 503 `SCANNER_UNAVAILABLE`; the descriptions of `requiredHeaders`, `status` and `checksumRequired` were completed.
- 237 operations (one added). Lint: 0 errors, 40 warnings. This is a seventh operation with the dual-auth rule beyond the six the owner named in Q-11 (D-0102 records why).

## draft.12 (2026-12-08, customer sign-in by email or mobile number; D-0100)
- `POST /auth/login`: the request field `email` is replaced by `identifier` (required, 6 to 254 characters): an email address, or an Indian mobile number (10 digits, optionally +91). Text with an "@" is read as an email, anything else as a mobile number; only the main mobile counts. The old `email` field is now an unknown field and answers 422. Summary and description updated. Every failure still answers the same 401 `INVALID_CREDENTIALS`.
- `POST /auth/admin/login` is unchanged (email only). No operation added or removed. 236 operations. Lint: 0 errors, 40 warnings.

## draft.11 (2026-12-08, found by the response-conformance check; D-0099)
- `CashCollectionResource` now declares `version` (integer). The bank-number operation has always returned it, because the next change must send it back as `expectedVersion` (412 otherwise), but the schema forbids extra fields and did not list it, so a real answer did not match the contract. The conformance check flagged it by name against draft.10.
- No operation, path or status was added or removed. 236 operations. Lint: 0 errors, 40 warnings.

## draft.10 (2026-12-08, 19:08 IST owner answers; D-0095 to D-0098)
- One operation added: `POST /admin/users/{id}/mfa/reset` (`post_admin_users_id_mfa_reset`), Super Admin only, critical re-authentication, `Idempotency-Key` required, request `MfaResetRequest` (`reason`, 3 to 500 characters, nothing else), answer `UserResource` of the person reset. It removes the authenticator and recovery codes, ends that user's sessions, audits the reason and queues a notice; it does not change the password. Refusals: 403 `SELF_MFA_RESET_REFUSED` (the Super Admin's own reset is an operator script that needs database access), 404 for an id that is not a management user, 409 `MFA_NOT_ENROLLED`. Audit event name `auth.admin.mfa.reset`.
- No other contract text changed. `get_me_sessions` and `delete_me_sessions_sessionId` were already in the contract; the server now serves them as written (list answers with the page envelope `items`, `nextCursor`, `requestId`; the optional `ipMasked` and `platform` are not filled).
- 236 operations. Lint: 0 errors, 40 warnings.

## draft.9 (2026-12-08, sign-in, sessions and management MFA built; D-0088 to D-0093)
Found while writing the handlers, not owner rulings; each is a correction of text that could not describe a working server.
- `bearerAuth` was described as a JWT. Access tokens are opaque random strings stored as hashes (revocable at once, nothing to forge); `bearerFormat` is now `opaque`.
- `POST /auth/admin/mfa/enrol` returned a challenge with nowhere to put the authenticator seed: new `MfaEnrolResource` (adds `provisioning.secret` and `otpauthUri`, shown once). `POST /auth/admin/mfa/confirm` could not return recovery codes: new `MfaConfirmResource` (adds ten `recoveryCodes`, shown once). WEBAUTHN is accepted by the schema but answers 422 `MFA_METHOD_UNSUPPORTED` (not built).
- `POST /auth/admin/mfa/challenge` now documents both uses: finishing a sign-in (answer `AdminLoginResult`, which carries the session) and re-authentication with `challengeId: "reauth"` under a management session (answer `AuthChallengeResource`). There is no separate re-authentication endpoint.
- Bank-number operation: the 412 text referred to an `If-Match` header the operation does not have; it now refers to `expectedVersion`.
- Registration documents its two 422 refusals made before anything is stored: `PASSWORD_REJECTED` and `PIN_NOT_SERVICEABLE` (no PIN is served until the geography master exists).
- No operation added or removed (235). Lint: 0 errors, 40 warnings.

## draft.8 (2026-12-08, 17:57 IST owner answers)
- Mobile numbers are Indian only (D-0086): every mobile input (registration mobile and alternate, hand-off draft patch, address create and patch, customer profile patch alternate, management user create and patch) takes 10 digits with an optional `+91`, pattern `^(\+91)?[0-9]{10}$`. The last four inputs took any string before. Spaces, dashes, other countries and other lengths are refused. **This reverses the draft.1 to draft.7 rule below ("Mobile number pattern no longer forces +91"), which is superseded.**
- Registration: only the main mobile is checked for duplicates, compared on the 10 digits; `alternateMobile` is not compared with any other account (D-0087). No operation added or removed (235).

## draft.7 (2026-12-08, 17:46 IST owner answers)
- Bank transaction number: a number can be used once (D-0083). `post_admin_cash_collections_id_bank_transaction_number` now says a number already recorded on any entry, including a replaced one, is refused with 409, numbers differing only in case, spaces or separators are the same, and fewer than 4 letters or digits gives 422. The earlier text that accepted repeats is gone.
- Public routes: the rate limits and link lifetimes are marked owner-accepted (`x-public-route-policy.status` is `owner-accepted-2026-12-08`; `x-rate-limit` text says so). Registration states the no-duplicate-mobile rule: no account is created for a number or email already in use and the answer stays the identical 202 (D-0084, SEC-044).
- No operation added or removed (235).

## draft.6 (2026-12-08, 17:08 IST owner answers)
- New operation `POST /admin/cash-collections/{id}/bank-transaction-number` (`post_admin_cash_collections_id_bank_transaction_number`): Super Admin types the bank transaction number against an approved counter-cash entry (D-0079). Standard re-authentication, idempotent, audited with old and new value. Not a bank check.
- `CashCollectionResource` gains `reconciliationStatus` (`CashReconciliationStatus`: NOT_APPLICABLE, AWAITING_BANK_NUMBER, BANK_NUMBER_RECORDED), `bankTransactionNumber`, `bankNumberRecordedAt`, `bankNumberRecordedBy`; `GET /admin/cash-collections` gains the `reconciliationStatus` filter. New schema `CashBankNumberRequest`.
- Public account routes (register, verify, resend, password forgot, password reset): one fixed answer (`PublicAcknowledgement`, request id and a fixed message only) whether or not an account exists; one token failure (`LINK_INVALID_OR_EXPIRED`, 400); the statuses 401, 403, 404, 409, 410, 412, 423 and 428 are removed from these five operations (BREAKING for any client that relied on them); `x-rate-limit` is now derived text with numbers, plus `x-uniform-answer` and `x-public-route-policy` (D-0080). The numbers are my recommendations, not owner values. `RegistrationAcknowledgement` and `ActionResult` are no longer used by these routes.
- Operations 234 to 235; lint 0 errors, 40 warnings (39 before; the extra one is an unused schema left by the change).

## Status
DRAFT. Not "v1.1 complete". Open items are listed at the end. Per the remediation spec, completion needs runtime evidence that does not exist yet.

## Breaking changes
- `OrderActionRequest` removed; 19 operations now take resource-specific bodies (reason or expectedVersion are required on several).
- `AccountStatus`: `DELETED` removed, `SUSPENDED` and `DRAFT` added. `OrderStatus`: `PARTIALLY_FULFILLED` removed, `ON_HOLD` and `STOCK_EXCEPTION` added.
- `ExportRequest.format` is `XLSX` only; `POST /admin/exports` is Super Admin only.
- `POST /admin/onboarding/drafts/{id}/submit` is deprecated: staff cannot consent or submit for a customer.
- `Idempotency-Key` header is now required on 52 state-changing POST operations.
- Mobile number pattern no longer forces +91 (superseded in draft.8: Indian numbers only). `customerNote` and `WEIGHING_SCALE` removed. `taxInclusive` removed (GST-inclusive invariant); `gstRateBps` removed from price rules.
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
- M02 (draft.1) x-record-scope: set for customer-owned, public, Marketing-only, SA-only and the new operations; "pending-policy-matrix" marked 123 operations whose per-role scope was still to be derived. CLOSED in draft.2, see below.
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
1. (Closed 2026-12-08 as a DRAFT) The per-role scope is now derived from PRD 6.6 into `packages/shared/src/authz/policy.js`. 30 of its 86 grants are readings or inferences, and 19 questions are open: `docs/AUTHZ_POLICY_REVIEW.md`. Not approved by the owner.
2. `x-field-policy` is not added anywhere.
3. Typed, discriminated settings schemas per key (`SettingsPatchRequest.value`) are not done; needs the settings key inventory.
4. (Closed 2026-12-07) Customer "mark my order Collected" added as `post_orders_id_collected` (D-0043).
5. Hand-off email verification operation (`post_handoff_email_verify`) may overlap `/auth/email/verify`; keep or merge when the auth module is built.
6. Order-address binding for the Marketing PIN scope needs checking against the Blueprint order schema.
7. Spec section 7 items 5 to 10: authorisation matrix tests now exist (engine and contract consistency, 2026-12-08). Schema tests for all operations, idempotency replay tests, runtime conformance, security review and traceability regeneration are NOT done.
8. (Closed 2026-12-07) Audit log operations are Super Admin only (D-0042). They already were in v1.0; the earlier claim in this changelog's first draft that they were broader was wrong.
9. Six customer operations list an adminSession alternative with no defined meaning (D-0058, Q-11). Owner answer 2026-12-08: do NOT remove it, behaviour still undefined (D-0062); the engine denies management users there.

## draft.2 changes (2026-12-08)
- `x-required-roles` on 150 management operations is derived from the policy table. 75 operations changed: 67 had listed a role the PRD does not give, 8 had omitted a role it gives (full list: section 5 of `docs/AUTHZ_POLICY_REVIEW.md`). The old lists are frozen in `docs/generated/contract-roles-v1.1.0-draft.1.json`.
- `x-record-scope` has no pending values left: `role-policy` (scope per role in `x-authz-scope`), `global` (Super Admin only), `own-account`, `customer-owned`, `catalogue-filtered-by-customer-type-and-pin`, `public`, `handoff-session-bound`, `deprecated-disabled`. Counts: role-policy 109, global 42, customer-owned 50, public 19, own-account 5, catalogue-filtered 4, handoff-session-bound 4, deprecated-disabled 1.
- New extensions on every operation: `x-authz-kind`; on management operations `x-authz-function`, `x-authz-level`, `x-authz-scope`, `x-authz-conditions`; on customer operations `x-authz-gate`, `x-authz-owned-object`, `x-authz-filter`, `x-authz-customer-purposes`; `x-authz-step-up` on 8 operations.
- `x-self-approval-policy: false` now on 16 operations (was 9): adds onboarding reject, order reject, inventory exception resolve, cash reject, dispute, reverse and correct.
- DEFECT FIXED: `post_admin_onboarding_drafts_id_submit` was declared public (`security: []`) with all four roles. Now adminSession, no roles, `deprecated-disabled`.
- The six customer operations that still list adminSession: behaviour defined in draft.4 (see below).

## draft.5 changes (2026-12-08, owner answers of 16:29 and 16:42 IST)
- `post_admin_pricing_rules_id_publish` roles are `SUPER_ADMIN, GENERAL_MANAGER` (the General Manager publishes base prices too, D-0073); the eight base-price `x-data-scope` strings and the `commercialRules` note say so.
- `get_catalogue_products_id_price` (D-0072 fixed, D-0076): new query parameters `variantId`, `quantity` (decimal string), `unitCode`, `addressId`, `customerType`; the 200 response is `PriceQuoteResourceEnvelope` (was `ProductResourceEnvelope`). A customer sends the selection and never a PIN; the PIN comes from the saved address. A management preview may also send `variantId`, `quantity` and `unitCode`. No configured price answers 409 with no price fields (my mapping). Existing preview parameters unchanged.
- No change to Draft and Pending-email handling in the contract (D-0077): no customer session; the public and hand-off routes already exist.
- Version is `1.1.0-draft.5`. Still draft: `x-field-policy`, typed settings and runtime conformance are open. `npm run contract:lint:v1.1`: 0 errors (39 unused-component warnings).

## draft.4 changes (2026-12-08, owner second round)
- Base prices (owner Q-02, PRD amended): `x-required-roles` now `SUPER_ADMIN, GENERAL_MANAGER` on `post_admin_pricing_rules`, `patch_admin_pricing_rules_id`, `post_admin_pricing_classes`, `patch_admin_pricing_classes_id`. Publishing (`post_admin_pricing_rules_id_publish`) is `SUPER_ADMIN, GENERAL_MANAGER` (owner, 2026-12-08 16:29 IST, D-0073) and stays a critical step-up operation. Eight `x-data-scope` strings that said "Super Admin only; no GM base-price modification" and the `commercialRules` note "only Super Admin manages base prices" were rewritten (migration step M-Q02).
- Read parity (owner: Assistant Manager and General Manager read equal data): `get_admin_audit_events`, `get_admin_audit_events_id` and `get_admin_geo_nodes` now list `GENERAL_MANAGER` as well. Export stays Super Admin only.
- Two-tier re-authentication (Q-13, D-0066): new `x-authz-step-up-tier` (`critical` or `standard`). 22 operations carry step-up: 20 critical, 2 standard (`post_auth_logout_all`, `post_admin_onboarding_id_override_approve`). `x-authz-step-up: true` is now on 22 operations (was 11).
- Counter cash (owner): `x-approval-waived-for: [SUPER_ADMIN]` on `post_admin_cash_collections`; new schema `CashApprovalMode` and `CashCollectionResource.approvalMode` (`APPROVER_REQUIRED`, `WAIVED_SUPER_ADMIN_COUNTER`). The customer in-app confirmation is kept (my baseline).
- Six dual-auth operations (Q-11, D-0068): `adminSession` stays; each now carries `x-authz-management` with the roles and behaviour. Catalogue reads give a customer-view preview; the price read takes `previewCustomerType` and `previewPin` for a management session; uploads follow the admin upload rules; completing an upload is limited to the uploader.
- Found, NOT fixed (D-0072): the customer price-quote operation lists no input parameters for variant, quantity, unit, address or customer type, and its response schema is the product resource, not `PriceQuoteResource`. The owner answered that Super Admin defines the input parameters in the web application; that does not say what the customer sends, so the contract is unchanged (OPEN-12).
- Version is `1.1.0-draft.4`. Still draft: `x-field-policy`, typed settings and runtime conformance are open.

## draft.3 changes (2026-12-08, owner answers Q-01..Q-19)
- `x-required-roles` changed on 3 operations: `post_admin_cash_collections` now `SUPER_ADMIN, MARKETING` (Q-03); `get_admin_audit_events` and `get_admin_audit_events_id` now `SUPER_ADMIN, ASSISTANT_MANAGER` (Q-17; `post_admin_audit_events_export` stays Super Admin only). Descriptions of the two audit read operations updated to match.
- `x-authz-gate` is `rights` (was `active`) on the 6 customer grievance and privacy-request operations, so Pending, Rejected and Suspended customers can use them (Q-07, my reading, D-0064).
- `x-authz-step-up: true` added to the three archive operations (products, categories, advertisements), which are delete-level (Q-05, Q-13 reading, D-0063). 11 operations now carry it.
- Condition `gmCreatedOffer` renamed `adminOffer` (offers created by Super Admin or General Manager, Q-15) in `x-authz-conditions`.
- NOT changed, on purpose: `adminSession` stays on the six customer operations (revised Q-11, D-0062). Base-price create/edit stays Super Admin only because Q-02's "GM can create/edit" contradicts the PRD (D-0061).
- Grant counts in `docs/AUTHZ_POLICY_REVIEW.md`: PRD 55, OWNER 22, PRD-INTERPRETED 6, INFERRED 6 (89).

## draft.19 (D-0114, owner answers 2026-12-09 15:04 IST)
- `get_catalogue_categories` and `get_catalogue_products` answered a single-item envelope although they are lists: they now answer `CategoryResourcePageEnvelope` / `ProductResourcePageEnvelope` and take `limit` and `cursor`. The products list and the product detail take optional `customerType` and `addressId`; the list also takes `categoryId`.
- The pricing class has two sources (owner): `pricingClassId` on `ApprovalRequest` (set when the account is approved; shown on `CustomerResource`), and a default per customer type and PIN code through two new operations, `get_admin_pricing_class_defaults` and `put_admin_pricing_class_defaults` (239 operations). The account class wins over the default.

## draft.20 (D-0115, inventory and stock)
- New operations `get_admin_inventory_location` (Super Admin, General Manager, Assistant Manager) and `put_admin_inventory_location` (Super Admin only, critical step-up) keep the single central stock location (`CENTRAL`) with its name, address and a `validated` confirmation. PRD 11 says the Super Admin validates the physical location before opening stock is migrated; the contract had no operation for it (241 operations).
- Opening stock (`post_admin_inventory_opening_balance`) is refused with 409 `LOCATION_NOT_VALIDATED` until the location is validated. Its description and the adjustments description now say so, and that adjustments are created waiting for approval.
- New schemas `InventoryLocationRequest`, `InventoryLocationResource` and `InventoryLocationResourceEnvelope`.

## draft.22 (D-0121, coupons)
- `CouponMutationRequest` gains optional `perCustomerLimit` and `maxDiscountPaise` (PRD 15.2 requires both before publish). `CouponResource` now returns `usageLimit`, `perCustomerLimit`, `maxDiscountPaise`, `productIds`, `stackingPolicy`, `redeemedCount` and `createdByRole`. `discountValue` units are stated (basis points for percentages, paise for fixed amounts). Create, publish and assign descriptions state the decided behaviour.

## draft.23 (D-0122, coupons on cart, quote and order; offer lists; code validation)
- `OfferResource` gains `code` (a customer has to see what to type). `stackingPolicy` on `CouponMutationRequest` and `CouponResource` is now an enum, `STACKABLE` or `EXCLUSIVE` (it was free text with no defined values).
- Cart, quote and place-order descriptions: coupon codes (at most 5) are applied in the order sent; unusable codes are 422 with the code and reasons; place order re-checks them (409 `QUOTE_STALE`, 409 `COUPON_CAP_REACHED`). `post_cart_coupons_validate`, `get_offers` and `get_customers_me_offers` describe what they return and how a refusal is reported (the cart resource has no place for reasons, so a refusal is 422 with `codes[n]`).

## draft.24 (D-0123, D-0124: stock counts; stock exception reads)
- Descriptions only, no schema change: the four stock count operations state the decided behaviour (variance against the books at the count time, creator cannot reconcile, one COUNT_VARIANCE movement per line), and the stock exception list states that resolve is not available yet.

## draft.25 (D-0125: favourites)
- Descriptions only, no schema change: the list, add and remove operations state the decided behaviour (own list only, add needs a product visible to the customer, idempotent add and remove, 200 favourites at most with 409 `FAVOURITES_LIMIT_REACHED`).

## draft.26 (D-0126: push devices)
- Descriptions only, no schema change: register (201 also on a repeat of the same token), rotate, and remove state the decided behaviour (token write-only, one device per token across customers, 10 devices at most, dropped on logout, remove always 204).

## draft.27 (D-0127: grievances)
- `GrievanceResource` gains optional `category`, `priority`, `orderId` and `resolution` (a customer has to be able to read the answer they are owed); `status` is now the enum `OPEN`, `ACKNOWLEDGED`, `RESOLVED` (it was free text); `dueAt` says which deadline it is. The eight grievance operations describe the decided behaviour (D-0127), including the new errors `TOO_MANY_OPEN_GRIEVANCES`, `GRIEVANCE_NOT_OPEN`, `GRIEVANCE_NOT_ACKNOWLEDGED`, `GRIEVANCE_CLOSED` and `MAX_ESCALATION_LEVEL`.

## draft.28 (D-0128: privacy requests)
- `PrivacyRequestResource` gains optional `reason` (the person has to be told why a request was rejected or only partly met); `dueAt`, `status` and the six operations describe the decided behaviour, including `PRIVACY_REQUEST_ALREADY_OPEN`, `IDENTITY_NOT_VERIFIED` and `PRIVACY_REQUEST_STATE`.

## draft.28 correction (shared-object defect in the migration script)
- The migration script reused small schema objects (`dt` for a date-time, `ev`, `reasonReq`, `notes`, `dec`) in many places, so a description written for one field was also written on every other field that used the same object: the privacy request `dueAt` text had spread to 21 unrelated date-time fields (for example the ticket message `createdAt`, the coupon assignment `assignedAt` and the health `time`). The script now gives every use its own copy and the v1.0 document is copied before editing; the 21 stray descriptions are gone and a contract test fails if a description of this kind appears on more than one field. No other part of the contract changed (the before and after files were compared field by field: only those 21 descriptions differ). The earlier draft.27 grievance text was not affected.

## draft.29 (D-0130: support tickets)
- Defect fixes: `post_tickets` and `post_admin_tickets` carried list filters (`status`, `priority`, `assigneeUserId`) as query parameters and `get_admin_tickets_id` carried the list's filters and paging; all removed. The two create operations now require an `Idempotency-Key`. `get_admin_tickets_id` now returns `TicketThreadResource` (ticket plus messages): in v1.0 it returned the ticket alone, so staff could not read the conversation. **Still missing and not added: an operation for staff to reply in the thread** (staff speak only through the resolution text).
- `TicketResource.status` documents the built-in default states; all eleven ticket operations describe the decided behaviour, including `TOO_MANY_OPEN_TICKETS`, `TICKET_RESOLVED`, `TICKET_THREAD_FULL`, `TICKET_NOT_RESOLVED` and `LEVEL_NOT_HIGHER`.

## draft.30 (D-0131: order edits)
- `patch_orders_id` loses a stray `status` query parameter; both order edit operations gain `Idempotency-Key` and describe the decided behaviour (customer edit sends the order back to review; management edit works through the customer's price acceptance; paid orders are refused).

## draft.31 (D-0132: advertisements)
- `AdvertisementResource` gains optional `description` (PRD 17.1 lists it as an ad field); `status` documents that SCHEDULED, ACTIVE and EXPIRED are derived from the dates. `post_admin_ads` and `patch_admin_ads_id` lose a stray `status` query parameter. All seven operations describe the decided behaviour (selection of the one banner, locked fields once published, AD_NOT_READY reasons).

## draft.32 (D-0133: CMS content)
- New schema `CmsContent` (English required, Hindi may be empty, plain text up to 50000 characters each) used by `CmsDraftRequest` and `CmsResource` (the draft request accepted any JSON for en and hi while the resource said text, a contradiction). `CmsResource` gains `versionId` and `missingTranslation`. `get_admin_cms_key_versions` now returns a page of resources (it returned one). All five operations describe the decided behaviour.

## draft.33 (D-0134: serving stored pictures)
- New operation `get_assets_id_content` (GET `/assets/{id}/content`, 242 operations): returns a stored JPEG, PNG or WebP from the server's own storage (owner ruling 2026-12-10). The uploader, management with catalogue read (product pictures and banners) and a customer (a picture of a published product, or the banner currently shown to them) may read it; everything else is 404.

## draft.34 (D-0135: staff reply to a ticket)
- New operation `post_admin_tickets_id_messages` (POST `/admin/tickets/{id}/messages`, 243 operations): staff add a message to a ticket thread. Same level rule as resolve (Assistant Manager level 1, General Manager up to 2, Super Admin any; Marketing refused). Closes the gap recorded in D-0130 (owner approved 2026-12-10).

## draft.35 (D-0137: dashboard, KPI list, sales reports)
- `get_admin_dashboard` loses `limit` and `cursor` (it returns one dashboard, not a page) and gains `range`, `from`, `to`; `dateRange` is typed. `get_admin_reports_kpi_catalogue` returned a sales-report page by mistake; it now returns a page of the new `KpiDefinitionResource`, and loses `role`, `limit`, `cursor`. The sales reports lose `limit` and `cursor` (one report, not a page); `year`, `month`, `financialYear` and `customerType` are constrained; `SalesReportResource` gains `basis` and a typed `breakdown`, and its required list now names the fields the server always sends.

## draft.36 (D-0139: Excel exports)
- New operation `get_admin_exports_id_download` (GET `/admin/exports/{id}/download`, 244 operations) sends the Excel file of a READY export. `post_admin_exports` and `get_admin_exports_id` lose stray `status`, `limit` and `cursor` parameters; descriptions state the built types (SALES_MONTHLY, SALES_YEARLY), the 15 minute file life and the access rules.

## draft.37 (D-0164: CMS version list carries the key version)
- `get_admin_cms_key_versions` answers with an `ETag` header holding the current version of the content key (quoted). It is what `If-Match` (publish) and `expectedVersion` (save draft, restore) carry. Before this a key with no draft had no readable version, so it could not be edited again. No path, schema or operation count changed.

## draft.38 (D-0165: the staff product read carries the unit id and GST rate)
- `ProductResource` gains `unitId` and `gstRateBps`, and `VariantResource` gains `isActive` (the staff screen cannot tell which variants are switched off without it). Editing a product (`patch_admin_catalogue_products_id`) takes the whole product and replaces the unit and the GST rate with what is sent, but the read returned neither, so a screen could not send them back and any edit would have erased the GST rate (and so blocked every price publish with GST_RATE_MISSING). Customer reads are unchanged (they use their own shape).
- `UnitResource` gains `version`. Editing a unit needs it as `If-Match`, and nothing returned it, so a screen could never save an edit to a unit.

## draft.39 (D-0171: price history entries say who changed what and when)
- `PriceRuleResource` gains four optional fields that appear on `get_admin_pricing_history` entries only: `changedAt`, `changeAction` (CREATE, UPDATE, END_DATE_CHANGE, PUBLISH), `changedByUserId` and `changeReason`. Before this the history showed rules with no change time or person. No path, operation or required field changed.

## draft.40 (D-0186: the import job carries the commit token)
- `ImportJobResource` gains four optional fields: `importType`, `fileAssetId`, `committedRows` and `validationToken` (shown only while the job is VALIDATED). The commit has always required a `validationToken`, but no response returned one, so no client could commit. No path, operation or required field changed. Descriptions of the three import operations state the decided behaviour: only OPENING_STOCK is built (other types answer 422 `IMPORT_TYPE_NOT_AVAILABLE`), validation is always a dry run, and commit needs a recent second check.

## draft.41 (D-0188: staff are invited by a one-time e-mailed link)
- `post_admin_users` could not work: the contract gave the new person no way to set a first password, and `UserCreateRequest.status` allowed `PENDING_ACTIVATION`, a value `AccountStatus` did not have. `AccountStatus` now includes `PENDING_ACTIVATION`; `UserCreateRequest.status` allows only that value; `permissions` and `assignedPinCodeIds` are documented as refused (the role matrix is fixed; PIN assignment has its own operations); `UserResource` gains optional `activationExpiresAt`. The operation gains `Idempotency-Key`, loses three stray query parameters and describes the decided behaviour.
- New operation `post_admin_users_id_activation_resend` (POST `/admin/users/{id}/activation/resend`, 247 operations): a new link for someone who has not activated. New public operation `post_auth_admin_activation_claim` (POST `/auth/admin/activation/claim`, 248 operations): the person sets their password with the link; no session is created.

## draft.42 (D-0189: staff password recovery by an e-mailed link)
- PRD 7.2 says a forgotten password is reset with a single-use, expiring link to the verified e-mail. The customer reset refuses management accounts (D-0093) and pointed to a "documented admin process" that did not exist, so a staff member who forgot a password had no way back.
- Two new public operations (250 operations): `post_auth_admin_password_forgot` (POST `/auth/admin/password/forgot`, request `EmailAddressRequest`, answer `PublicAcknowledgementEnvelope`, always 200 with the same fixed message) and `post_auth_admin_password_reset` (POST `/auth/admin/password/reset`, new `AdminPasswordResetRequest` with `resetToken` and `newPassword`, new `AdminPasswordResetResource` `{ reset: true }`). One unusable-link answer, 400 `LINK_INVALID_OR_EXPIRED`; a refused password is 422 `PASSWORD_REJECTED` and does not use the link up.
- Limits are the numbers the owner accepted for customers (D-0082): 10 an hour per IP address and 3 an hour per e-mail address with 60 seconds between two requests for forgot; 10 an hour per IP address for reset. The link lasts 30 minutes (`PASSWORD_RESET_TTL_MINUTES`).
- No path, schema or field that existed was changed.

## draft.43 (D-0190: Super Admin requires two-step verification of Assistant Manager and Marketing)
- PRD 7.2: "MFA is mandatory for Super Admin and General Manager. MFA for Assistant Manager and Marketing Team can be enabled by Super Admin." The account flag existed but no operation set it.
- New operation `post_admin_users_id_mfa_requirement` (POST `/admin/users/{id}/mfa/requirement`, 251 operations): body `MfaRequirementRequest` `{ required, reason }`, answer `UserResource`. Super Admin only, critical re-authentication, `Idempotency-Key`. Either change ends the person's sessions; switching on makes them set up an authenticator at the next sign-in; switching off is refused while an authenticator is set up (reset it first). Super Admin and General Manager always use it (409 `MFA_ALWAYS_REQUIRED`).
- `UserResource` gains `mfaRequired` and `mfaEnrolled`, present only in the answers Super Admin gets from the staff list, one staff member, an edit, deactivate, reactivate and the switch (not in /me, not in the answers to inviting or sending a new link).
- No path, schema or field that existed was changed.

## draft.44 (D-0191: cart and order lines say which option was chosen)
- The customer app shows each line of a cart, a quote and an order with its selling option (for example "Live bird, Large"). The server knows the option name (a cart reads it from the product; an order keeps it with the line when it is placed) but `CartLineResource` and `OrderLineResource` carried only `variantId`, so a client could show an id and nothing else.
- Both resources gain an optional `variantName` (`BilingualText`), present only on a line that has an option. `OrderQuoteResource.lines` and `PendingPrice` lines use `OrderLineResource`, so they gain it too.
- No path, operation (still 251) or required field changed.

## draft.45 (D-0192: the buyer's GSTIN at checkout)
- `OrderQuoteRequest` gains an optional `gstin`; a wrong shape is 422 `GSTIN_NOT_VALID`. The shape is 15 capital letters and digits; no checksum or registry check is made or claimed.
- `OrderResource` gains an optional `buyerGstin`, present only when one was given. The order keeps the GSTIN from its quote.
- No path, operation (still 251) or required field changed.

## draft.46 (D-0202: what a notification link may hold)
- `NotificationResource.actionUrl` is limited by a pattern to `app:/orders/{id}`, `app:/tickets/{id}`, `app:/grievances/{id}` and the lists `app:/orders`, `app:/offers`, `app:/favourites`, `app:/support`.
- No path, operation (still 251) or required field changed. No server code writes in-app notices yet; this fixes the format they must use.

## draft.47 (D-0205: the staff notification inbox)
- New `GET /admin/notifications` (`get_admin_notifications`, optional `unreadOnly`) and `POST /admin/notifications/{id}/read` (`post_admin_notifications_id_read`), both self operations of any signed-in management user; operations 251 to 253.
- New `AdminNotificationResource`: like the customer's, with `actionUrl` limited to `/portal/orders/{id}`, `/portal/tickets/{id}` or `/portal/inventory`.

## draft.48 (D-0207: customer account status)
- New `POST /admin/customers/{id}/suspend`, `/deactivate` and `/reactivate` (`post_admin_customers_id_suspend`, `_deactivate`, `_reactivate`), Super Admin and General Manager; operations 253 to 256. Request `UserStatusChangeRequest`, answer `CustomerResource`.

## draft.49 (D-0209: preview of a Taluka or PIN code deactivation)
- New `GET /admin/geo/nodes/{id}/deactivation-preview` (`get_admin_geo_nodes_id_deactivation_preview`), Super Admin only; operations 256 to 257. Answer `GeoDeactivationPreview`: counts of customers to deactivate, kept (other active address) and not active, whether pending orders or more than 500 customers would refuse the change, and up to 50 kept customers by name.

## draft.50 (D-0210: a customer changes their own password)
- New `POST /customers/me/password` (`post_customers_me_password`), customer only, answers 204; operations 257 to 258. Request `PasswordChangeRequest` (`currentPassword`, `newPassword` 12 to 256). 422 `CURRENT_PASSWORD_WRONG` or `PASSWORD_REJECTED`.

## draft.51 (D-0211: staff notices may open a complaint)
- `AdminNotificationResource.actionUrl` may also be `/portal/grievances/{id}`. No path, operation (still 258) or required field changed.

## draft.52 (D-0213: choose kept customers to deactivate with a place)
- `GeoNodeRequest` gains optional `alsoDeactivateCustomerIds` (at most 50 customer ids). No path, operation (still 258) or required field changed.

## draft.53 (D-0214: switching a Taluka or PIN code back on, with its customers)
- New `GET /admin/geo/nodes/{id}/reactivation-preview` (`get_admin_geo_nodes_id_reactivation_preview`) and `POST /admin/geo/nodes/{id}/reactivate-customers` (`post_admin_geo_nodes_id_reactivate_customers`, needs a recent second step), both Super Admin only; operations 258 to 260. New `GeoReactivationPreview`, `GeoReactivateCustomersRequest`, `GeoReactivateCustomersResult`.

## draft.54 (D-0215: the customer reads back their own optional details)
- `CustomerResource` gains optional `alternateMobile`, `gstin` and `additionalInformation`, returned in the customer's own view only. No path, operation (still 260) or required field changed.

## draft.55 (D-0216: correct the e-mail of a staff account that has not activated)
- New `POST /admin/users/{id}/email` (`post_admin_users_id_email`, needs a recent second step and an Idempotency-Key) and `StaffEmailChangeRequest`; operations 260 to 261. Only for a status PENDING_ACTIVATION account; the new link goes to the new address.

## draft.58 (D-0243: the WhatsApp button)
New public `GET /contact` (the click-to-chat number and first message, or `null`) and the `WHATSAPP_CONTACT` setting (Super Admin).
263 operations.

## draft.57 (D-0237: read the Marketing PIN assignments)
New `GET /admin/marketing-pin-assignments` (Super Admin; `marketingUserId`, `limit`, `cursor`), each entry with the PIN codes, period and state. `MarketingPinAssignmentRequest.effectiveTo` may now be `null`, which removes the end date; left out keeps the stored one as before. 262 operations.

## draft.56 (D-0218: switch a place back on and reactivate its customers in one save)
- `GeoNodeRequest` gains optional `alsoReactivateCustomerIds` (1 to 500 ids) and `alsoReactivateReason` (3 to 500). The PATCH then needs a recent critical re-authentication and commits the switch-on and the reactivations together or not at all. No path or operation (still 261) changed; `post_admin_geo_nodes_id_reactivate_customers` stays for a place that is already on.

## draft.59 (D-0245: allowed types and pricing class after approval)

- New `PUT /admin/customers/{id}/classification` (Super Admin, recent second step): `approvedCustomerTypes`, `pricingClassId` (null removes
  it), `reason`, `expectedVersion`. 264 operations.


## draft.60 (D-0249: the chosen language follows the account)

- New `PUT /me/language` (`en` or `hi`), the signed-in person only, customers and staff. `UserResource.preferredLanguage` is returned by
  sign-in and `GET /me` when saved. 265 operations.

## draft.61 (D-0252: where and when to collect)

- `GET /contact` also returns `pickup` (collection hours, and the farm's name and address once validated). New setting `PICKUP_HOURS`
  (Super Admin). No new operation.

## draft.62 (D-0253: staff search)

- Optional `q` on `GET /admin/customers` (name, business, e-mail, mobile digits) and `GET /admin/orders` (order number).

## draft.63 (D-0256: closure dates)

- `GET /contact` `pickup` may carry `closedOn` and `notice`; new setting `FARM_CLOSURES`.

## draft.64 (D-0257: support request categories)

- `GET /contact` may carry `ticketCategories`; new setting `TICKET_CATEGORIES`.

## draft.65 (D-0259: masking for Assistant Managers)

- New setting `AM_MASKING`. Chosen details are masked in the responses given to an Assistant Manager. No schema changes.

## draft.66 (D-0260: sales report dimensions)

- Sales report `breakdown` rows may have the dimensions PRODUCT, CATEGORY, CUSTOMER, DISTRICT, TALUKA, MARKETING_MEMBER and MANAGER, and an `id`.

## draft.67 (D-0261: files on support tickets)

- `TicketResource` may carry `attachmentAssetIds`; the two request lists are limited to 5.
- `GET /assets/{id}/content` also serves ticket files to those who may read the ticket; a PDF is sent as a download.


## draft.68 (D-0262: support ticket report)

- New operation `GET /admin/reports/tickets` (`get_admin_reports_tickets`), 266 operations.

## draft.69 (D-0265: delete a staff account)

- `POST /admin/users/{id}/delete` answers `DeletedUserResourceEnvelope` (`id`, `deletedAt`) instead of the user record, which no longer exists after deletion.

## draft.70 (D-0266: delete a customer account)

- New operation `POST /admin/customers/{id}/delete` (`post_admin_customers_id_delete`), 267 operations.

## draft.71 (D-0267: ticket targets)

- Staff `TicketResource` gains `responseDueAt`, `responseOverdue`, `resolutionDueAt`, `resolutionOverdue`.
- New setting `TICKET_TARGETS`.

## draft.72 (D-0268: restrictions on a staff member)

- New: `GET` and `PUT /admin/users/{id}/permissions` (critical re-authentication on PUT).
- `GET /me` may carry `restrictions`.

## draft.73 (D-0269: account details and rejected sign-up correction)

- New: `POST /admin/customers/{id}/account-details`.

## draft.74 (D-0275: waiting changes, timed publication and earlier versions of products and categories)

- Six operations (270 to 276): `discard`, `history` and `restore` under `/admin/catalogue/products/{id}` and `/admin/catalogue/categories/{id}`. Restore is Super Admin only.
- `ProductResource` and `CategoryResource` gain `pendingChanges`, `scheduledPublishAt`, `scheduledBy` and `scheduleProblems`.
- **Behaviour change:** `PATCH` and `.../variants` on a PUBLISHED product or category no longer change what is live; the change waits until it is published. `publish` accepts `publishAt` (it was refused before).

## draft.75 (D-0276: dashboard figures per role)

- No new operation. `PATCH /admin/settings/{key}` takes the key `KPI_ROLE_WIDGETS` (Super Admin only): the dashboard figures a role does not get.
- `GET /admin/reports/kpi-catalogue`, `GET /admin/dashboard` and `PUT /admin/dashboard/preferences` leave those figures out for that role.

## draft.76 (D-0278: support policy)

- New: `POST /tickets/{id}/reopen` (customer, own resolved ticket, only while the published policy allows it).
- `PATCH /admin/settings/{key}` takes the key `TICKET_POLICY` (Super Admin only).
- `TicketResource` gains `escalatesAt` (staff) and `reopenableUntil` (customer).

## 1.1.0-draft.77 (D-0281) — counter cash
- New `POST /admin/cash-collections/{id}/withdraw` (Super Admin): takes back an entry the customer has not answered. 278 operations.
- `CashCollectionRequest`: `invoiceId` and `customerId` are no longer required; `orderId` added. `CashCollectionResource`: `invoiceId` no longer required; `orderNumber`, `customerName` added.
- `OrderResource.paymentStatus` uses `OrderPaymentStatus`, which adds `CASH_AWAITING_CONFIRMATION` and `CAPTURED_REFUND_REQUIRED` (the server already sent the second one, which the old list did not allow). New `OrderResource.cashConfirmation`.
- Setting `COUNTER_CASH { enabled }`.

- draft.78 (N67): coupons carry `categoryIds` (request and response); an offer can cover whole product categories.
- draft.78 (N69): statements carry the address label and customer name; the customer statement takes `limit` and `cursor` and returns `nextCursor`.
- draft.79 (N70): import type `LEDGER_OPENING`, the opening balance of customer delivery addresses (D-0286).
- draft.80 (N71): stock change `category` (adjustment, wastage, stock issue) and movement types `WASTAGE`, `STOCK_ISSUE` (D-0287).
- draft.81 (N72): dashboard figures may be whole percentages (`PERCENT`); six more cards (D-0289).
- draft.82 (N73): cash, bank, expense and supplier statements (`/admin/books`, four operations) and export type `BOOK` (D-0290).

## v1.1.0-draft.83

Two read operations for a customer's statements viewed together (`GET /customers/me/statement`, `GET /admin/customers/{id}/statement`), a `ConsolidatedStatementResource` and the `CONSOLIDATED_STATEMENT` setting. 284 operations.

## draft.84

- `CustomerResource.profileImageAssetId` in the customer's own view. PATCH refuses a file that is not a checked profile photograph of the customer or the editing staff member (422 ASSET_NOT_USABLE); an empty value removes it (D-0294).

## draft.85

- Coupons of type BUNDLE and FREE_ITEM can be published. New fields `requiredProductIds` and `freeQuantity` (D-0295).

## draft.86

- New field `orderable` on products (request and resource): shown and orderable are separate settings (D-0297). A line for a product that cannot be ordered answers 422 `NOT_ORDERABLE`.
- A saved cart line for such a product carries `orderable: false` and keeps its name.

## draft.87

- Import type `SUPPLIER_OPENING`: historical opening balances of suppliers (D-0298).

## draft.88

- `GET /brand/logo` (public), `logo` on `GET /contact`, the `BRAND_LOGO` setting and upload purpose (D-0300).

## draft.89

- `GET /admin/dashboard?compare=PREVIOUS`: `previous` on each figure of the period and `comparedWith` (D-0301).

## draft.90

- A profile photograph id is accepted only from whoever uploaded it. `POST /auth/customer/register` refuses one (`422 ASSET_NOT_USABLE`);
  staff drafts and hand-off changes refuse a new id that is not their own picture (SEC-063, D-0303).

## draft.91

- Approve and override-approve answer `409 AREA_NOT_SERVED` when no active address of the customer is in a served area (D-0304).

## draft.92

- `POST /admin/geo/nodes/{id}/remove`: take out a switched-off place that nothing has ever used (D-0305).

## draft.114 (2026-12-28, GST credit notes; D-0353)

- `POST /admin/refunds/{id}/credit-note`, `GET /admin/credit-notes/{id}/download`, `GET /credit-notes/{id}/download`; `Invoice.creditNotes`; `Refund` gains `invoiceNumber`, `creditNoteId`, `creditNoteNumber`, `creditNoteDue`.

## draft.115 (2026-12-28, closing an account with records; D-0355)

- `POST /admin/customers/{id}/delete` takes `keepRecords`; 409 `CUSTOMER_HAS_OPEN_ITEMS`; the answer carries `recordsKept`.

