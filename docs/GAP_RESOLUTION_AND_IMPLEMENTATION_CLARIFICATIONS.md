# KPF Release 1 — Gap Resolution & Implementation Clarifications

**Document version:** 1.1  
**Prepared:** 7 December 2026  
**Authority:** `Kunal_Poultry_Farms_PRD_v2.0_Final.md`  
**Review input:** `BASELINE_GAP_REPORT.md`, Phase 0 governance files, Technical Blueprint v1.0, OpenAPI 3.1.1 contract v1.0.0  
**Purpose:** Resolve findings where the approved PRD supplies an answer; define conservative engineering defaults where necessary; isolate matters that still require the Business Owner, accountant, legal counsel, FSSAI adviser, or implementation evidence.

---

## 1. Executive assessment — what is and is not fixed

The Phase 0 report found real release risks. The most serious is that the OpenAPI contract is not a safe implementation authority for role permissions: its `x-required-roles` lists are materially broader than PRD §6.6. There are also gaps in customer hand-off onboarding, data scope, operations, request schemas, financial workflows, idempotency, and launch compliance.

This review **does not claim the application or API is fixed**. It resolves the business-rule interpretation and provides a controlled remediation specification. The OpenAPI YAML/JSON v1.0.0 remain the existing contract and must be revised, linted, and retested in Phase 1 before feature implementation relies on them.

### Status definitions

- **PRD-resolved:** the final PRD already states the rule. The contract/design must be brought into line; no new business decision is needed.
- **Implementation decision:** a conservative technical interpretation has been selected to make the workflow buildable. It must be recorded in the implementation documents and tested.
- **External sign-off required:** the implementation direction is clear, but law/accounting/food-safety applicability or operational facts must be confirmed before production.
- **Owner sign-off still open:** the source package records approvals as pending. This review does not invent a signature or pretend that a chat instruction completed the formal approval tables.

## 2. Decision precedence

1. `Kunal_Poultry_Farms_PRD_v2.0_Final.md` is the business-rule authority for Release 1.
2. The Technical Blueprint is the technical design reference only where consistent with the PRD.
3. The OpenAPI contract, screen SVGs, build prompts, and generated traceability are implementation artefacts. They do not override the PRD.
4. Where the PRD itself is silent, use the conservative defaults in this document. Label them as derived implementation decisions, not as text copied from the PRD.
5. Applicable law and official platform submission rules supersede conflicting project text. Counsel/accountant/adviser must verify applicability and final wording.

## 3. Resolutions for GAP-01 to GAP-21

### GAP-01 — Approval status and source-of-truth sign-off

**Resolution:** The Business Owner's instruction in this review establishes PRD v2.0 as the working business baseline for this remediation. It does **not** prove that the separate approval checklist in PRD Appendix D or Blueprint §13.3 has been signed. Those artefacts remain pending until the relevant people record their approval.

**Build boundary:** Phase 1 may prepare non-production foundations, repository structure, CI, validators, audit, and security scaffolding once a real repository and toolchain are available. Do not release a production build, process real payments, import live customer data, or run destructive migrations until the outstanding sign-offs and launch gates are recorded.

### GAP-02 — RBAC contract is broader than the PRD

**PRD-resolved rule:** PRD §6.6 is authoritative. Backend authorization must enforce module/action, record, field, and geographic scope. Deny by default. `x-required-roles` is not sufficient to express the PRD permission matrix and must not be used as the only authorization decision.

**Required implementation:**
- Create a versioned, machine-readable `rolePermissionPolicies` matrix from PRD §6.6.
- Every protected operation must have an action identifier and a test for every role.
- Enforce authorization in the service/repository layer; hiding a button is not authorization.
- Enforce object and field-level scope in database queries and response projection.
- Preserve no-self-approval rules for onboarding, cash, inventory, and other approval actions.
- Treat endpoint role metadata as a coarse authentication/route guard only; the action policy decides whether the principal may perform the requested operation.

**Non-negotiable role baseline:**
- **Super Admin:** full authority, including base prices, geography, final refunds, audit export, financial export, and Super Admin-only weight entry.
- **General Manager:** only actions explicitly allowed by §6.6; can create users below GM and edit permitted subordinate accounts, but cannot delete users or edit base prices; may approve onboarding/orders/cash and manage offers/ads/CMS within PRD limits.
- **Assistant Manager:** read-only in business modules except ticket actions expressly permitted by the configured ticket policy; no product publication, price changes, money movement, reconciliation, onboarding approval, or cash approval.
- **Marketing Team:** create/save onboarding drafts and initiate customer hand-off; assign/use GM-created offers only; collect and submit cash requests against an issued invoice; view only its permitted customer/order/ledger data; no approval decisions and no post-submission customer-profile editing.

### GAP-03 — Marketing-assisted onboarding hand-off is not implementable as written in v1.0

**PRD-resolved flow:** Marketing creates a draft, but the customer must complete the final step on the customer's own app/device, review/correct the data, verify email, read the notice/terms, record consent, and submit. Marketing must never know or set the customer's password.

**Required implementation:**
- Keep Marketing draft creation/editing in the staff-management channel.
- Create an opaque, high-entropy, single-use, time-limited hand-off token bound to one draft and one intended customer flow.
- Provide customer-side token redemption/review/submit operations; do not expose customer completion as an unauthenticated admin operation.
- Redact personal data from URLs, logs, analytics, and referrers. Never place a customer password or full customer profile in a QR payload.
- Token redemption, verification, consent and submission must have explicit state transitions, throttling, expiry, replay protection, and audit events.
- Reuse the customer's normal email verification/credential creation path; Marketing cannot complete those steps on behalf of the customer.

**Contract correction:** move the customer-facing operations into the customer/public onboarding namespace. Keep only staff draft and hand-off creation under `/admin`. The public hand-off endpoints must be restricted by the one-time token, not by a staff role list.

### GAP-04 — PRD/screen capabilities absent from the API or persistence model

Add the missing capabilities below to the v1.1 contract and data model. Exact route names are proposed semantics, not mandatory URL spellings.

| Capability | Required outcome |
|---|---|
| Customer favourites | Customer can add/remove/list permitted catalogue products; scope limited to the current customer. |
| Customer offers | Customer can list generally eligible and personally assigned offers; server recalculates eligibility at checkout. |
| Push device tokens | Register, rotate, revoke and scope push tokens to authenticated devices/users. |
| Notification configuration | Typed provider, sender, template, language and event-routing configuration; do not use untyped arbitrary settings for security-sensitive values. |
| Privacy/data-subject requests | Submit and administer consent withdrawal, access, correction, erasure/anonymisation and request status with legal-retention safeguards. |
| Inventory exceptions | List, inspect, resolve and audit stock-hold/exception/backorder cases; resolution must record the decision, quantities and customer consent where applicable. |
| Management order changes | Authorised management can edit/cancel/hold/revise an order within the PRD state machine, with reason and audit history. |
| Customer collection confirmation | Customer may mark an order Collected; staff may also do so under scoped policy. No pickup code/proof is required in Release 1. |
| Cash dispute/reversal | Implement Disputed and Reversed transitions, reason/evidence, and Super Admin correction/resubmission. Do not silently mutate prior ledger postings. |
| Coupon assignment lifecycle | List assignments and support authorised revoke/unassign/change operations; preserve redemption history. |
| Ticket details/escalation | Customer-scoped ticket detail, thread, escalation, reassignment, reopen and history under configured policy. |
| Support/grievance separation | Keep internal support tickets, but provide a legally reviewed consumer grievance workflow with its own SLA, complaint copy and escalation evidence. |

Add persistence for favourites, device tokens, inventory exceptions, privacy/data-subject requests, coupon assignment/redemption lifecycle, and statutory grievances where the existing model does not already provide equivalent collections. Do not create duplicate collections before checking the Blueprint's full §5.3 schema inventory.

### GAP-05 — OpenAPI schema defects

Correct all of the following in the contract and runtime validators:

1. `post_admin_inventory_stock_counts_id_submit` must use a stock-count submission schema, not `OnboardingSubmitRequest`.
2. Replace the generic `OrderActionRequest` on unrelated user/catalogue/ad/CMS/inventory operations with resource-specific request DTOs. A small shared `ReasonRequest` may be used only where the semantics and validation are genuinely identical.
3. Remove collection-list filters from the product-create operation.
4. Make `businessName` required for the business/customer types required by PRD §7.1; encode the type-specific condition instead of accidentally allowing blank business name.
5. Require a rejection reason conditionally whenever the cash decision is `REJECTED`.
6. Add the required cash-collection `note` field.
7. Replace the arbitrary `{}` setting payload with typed setting schemas or a discriminated setting union. Invalid/unrecognised keys must be rejected.
8. Add explicit examples and server validation for every money, quantity, state transition, and conditional requirement.

### GAP-06 — API values contradict PRD v2.0

Apply the following exact corrections:

- Remove `customerNote` from order placement/edit request and resource where it is not required; PRD G-23 excludes customer order notes.
- Financial exports are **XLSX only and Super Admin only**. Do not allow CSV financial-ledger exports or expose them to GM/AM/Marketing. This does not prohibit a customer from downloading their own invoice/statement PDF.
- Add `On Hold / Stock Exception` to the order workflow. Do not add `PARTIALLY_FULFILLED` as a new top-level order status; represent partial quantities/backorders in line-level fulfilment and exception records.
- Account states must include Draft, Submitted/Pending Approval, Active, Rejected, Suspended, and Deactivated as applicable to the PRD flow. Do not model permanent deletion as an ordinary account status; implement a separately authorised, reasoned privacy/deletion workflow subject to statutory retention.
- Ticket statuses/priorities/SLA states must be driven by the Super Admin-published ticket configuration. Recommended labels in the PRD are editable defaults, not hard-coded immutable enums.
- Make `pricingClassId` optional when no pricing class applies; do not require an invented/default class.
- GST-inclusive pricing is an invariant under PRD G-15. Do not allow `taxInclusive=false`. Avoid duplicating mutable tax truth on both product and price rule; define one authoritative tax configuration and store immutable tax snapshots on the order/invoice.
- Remove `WEIGHING_SCALE` integration as a measurement source; actual weight is entered manually by Super Admin.
- Do not regex-lock all mobile numbers to Indian `+91` unless a separate approved India-only requirement is added. Validate and store internationally formatted numbers consistently; default the UI country selection to India without rejecting other valid numbers solely because of country code.
  - **Superseded 2026-12-08 17:57 IST (D-0086):** the owner added exactly that requirement ("The app is for Indian numbers only (+91, 10 digits)"). Mobile numbers are now 10 digits with an optional +91, and other countries are refused. Read the line above as the earlier position.

### GAP-07 — Who records actual weight

**Closed from PRD:** Super Admin only. PRD §10.4 and G-13 name Super Admin as the responsible role; the contract's GM permission is wrong and must be removed. The single-Super-Admin bottleneck is a real operational risk, but it is not permission to expand GM privileges silently. Mitigate with operating hours, queue visibility, notifications, and a documented escalation/availability procedure. A future GM delegation requires a formal PRD change.

### GAP-08 — Marketing application channel

**Implementation decision:** Marketing is a management role, not an end customer. Build Marketing onboarding and cash-collection screens as a **mobile-responsive mode of the Next.js management web application**, with camera/GPS permissions where the PRD captures evidence/location. Do not add Marketing to the React Native customer-app authentication model for Release 1.

This best preserves the four-role management model and the contract's management session/CSRF boundary while allowing staff to use a phone. Add explicit Marketing screens for draft onboarding, QR/link hand-off, customer hand-off status, cash collection, customer in-app confirmation status, and own-scope customer activity. If the Business Owner later requires a native Marketing app, treat it as a scope/authentication change.

### GAP-09 — Invoice timing and cash operations

**Proposed operating workflow (accountant and operations sign-off required):**
1. Customer order is submitted and manually approved by Super Admin or GM.
2. Where applicable, Super Admin records actual weight/quantity.
3. Server reprices; customer accepts the final amount.
4. The system creates the invoice/financial document only when the order has a final accepted billable amount and is proceeding to collection/payment. This avoids issuing a sales invoice for an unreviewed/unweighed draft amount.
5. Online payment or cash-against-invoice may then proceed.
6. Cash can be collected only by an authenticated Marketing Team member, only against the issued invoice, and only with customer in-app confirmation. GM/Super Admin may approve/reject but cannot collect.
7. The order/ledger remains on hold until cash has been approved/validated; inventory is deducted once under the approved payment/stock transaction.

**Cash at farm/pickup:** Do not broaden the collecting role. A cash option is available only when an authorised Marketing collector is operationally available at the farm/counter and can complete the prescribed customer confirmation. If no authorised collector is available, the app must not offer a cash collection path; use the configured online payment method. This does not assume that Marketing staff are already stationed at the farm—management must arrange and confirm that operating model.

**Accountant gate:** Confirm whether the proposed invoice issue point, invoice numbering, cancellation/void/credit-note treatment, GST time-of-supply, and bilingual invoice content are valid for the business. Invoice numbers must never be reused or deleted. If an issued invoice is cancelled, retain the record and apply the accountant-approved statutory correction document/workflow.

### GAP-10 — Single Super Admin MFA recovery

**Security implementation decision:**
- Require TOTP-based MFA for Super Admin and General Manager. Do not use SMS-only MFA.
- Generate single-use recovery codes at enrolment; show them once; store only protected hashes; log code use and force re-enrolment after recovery.
- Store TOTP secrets encrypted with a managed key; never store authenticator secrets in plaintext.
- No ordinary email reset, support override, undocumented admin route, or hidden MFA bypass.
- Publish an offline break-glass runbook based on verified business ownership, two-person custody/approval, infrastructure-account recovery, evidence capture, immediate alerting, session revocation, and mandatory MFA re-enrolment. This emergency process is outside the product UI and must be rehearsed before go-live.
- The Business Owner must name the recovery custodians and store offline recovery material securely. Do not invent the identity of those people.

If the only recovery material is lost and the business cannot prove ownership through the documented infrastructure recovery route, the system remains locked. That is safer than an undocumented backdoor.

### GAP-11 — General Manager permission-edit guardrails

Preserve the GM's role-management capability under PRD G-07, but constrain it as follows:

- GM cannot edit their own role, permissions, field masking, region scope, or approval limits.
- GM cannot create/edit/delete the Super Admin account or modify another GM's authority.
- GM may manage only subordinate accounts within their organisational scope.
- GM may grant only permissions no broader than the GM's own permitted authority and the recipient's assigned role ceiling.
- Super Admin-only actions must never be delegated through a GM role edit.
- Require fresh authentication/MFA for permission changes, capture before/after snapshots, reason, actor, target and time in append-only audit, and revoke affected sessions when privileges are reduced.
- Any explicit Super Admin exception must be narrow, time-bound where possible, and audited.

### GAP-12 — Marketing customer/data-scope predicate

**Implementation decision:** use the intersection predicate:

`customerProfiles.createdByMarketingUserId == authenticatedMarketingUser.id`
**AND**
the PIN code of the address bound to that record (a `customerAddresses` entry, or the address attached to an order) `IN authenticatedMarketingUser.activeAssignedPinCodeIds`, evaluated per record. *(Corrected 2026-12-07 per ER-01; the earlier field names did not exist in Blueprint v1.0. Verify the order-address binding when authoring OpenAPI v1.1.)*

Only records related to those customers are visible (orders and customer ledger context). A PIN assignment does not by itself expose other Marketing users' customers. A Super Admin can explicitly grant additional access; that grant must be represented as an auditable policy exception, not an implicit OR condition. When a PIN assignment is removed, the user's access to records outside any remaining permitted scope is removed immediately; historical financial/audit records remain retained.

### GAP-13 — Smaller PRD ambiguities

| Item | Resolution / handling |
|---|---|
| One active ad vs target audiences | Interpret “one active advertisement at a time” globally: one published/active ad total, which may target a defined audience. Do not create one active ad per audience without a PRD amendment. |
| Meaning of “pending orders” for geo deactivation | Conservative guard: block if any non-terminal order references the area, including Pending Approval, Confirmed, Payment Pending, Processing, Ready for Pickup, and On Hold. Complete/reject/cancel the affected orders first. This is a safety interpretation, not a quote from PRD. |
| Deactivation cascade vs no destructive cascade | Soft-deactivate reversible records and relationships only. Never hard-delete orders, invoices, payments, ledgers, consent history or audit. For multi-address customers, review whether another active serviceable address exists before account deactivation. Invalidate affected carts without deleting historical records. |
| Rejected-customer resubmission | Super Admin may correct the profile; the customer must review the corrected data, re-confirm required notice/consent, and submit/resubmit through the customer app. Do not allow Marketing to submit on the customer's behalf. Retain rejection reason/history. |
| Coupon redemption timing | Reserve capacity atomically when the checkout/order flow commits to use the coupon; finalise redemption only after successful online payment or approved cash collection. Release abandoned/failed/cancelled reservations according to a documented expiry rule. After a completed redemption later refunded/cancelled, do not auto-restore the coupon; Super Admin may issue a replacement under PRD §15.2. |
| Free-item/bundle stock and GST | Represent free/bundle items as explicit order lines; check stock and deduct atomically with the rest of the order. Block publication until the accountant-approved tax/invoice treatment and all stock/eligibility rules are configured. Do not hard-code zero-tax treatment. |
| Customer invoice/statement PDF vs finance export | A customer may view/download their own invoice and own account statement. This is not a bulk finance export. Admin financial exports remain XLSX and Super Admin-only. |
| Excel watermark | Apply a visible header/footer or sheet watermark containing `Kunal Poultry Farms`, `Confidential`, requesting authorised user ID/display name, generation timestamp in IST, and selected filter/date range. Also write an export audit event. Do not expose records outside the requester's scope. |
| Incorrect cross-reference to Section 18 | Correct the reference in PRD/implementation documentation to the applicable Super Admin credentials/MFA/initial-account setup sections (primarily §7.2 and the authentication/security section); verify the intended target with the source author before altering the canonical PRD text. |
| Order sequence omits weigh/reprice/acceptance and adds pickup code | Update Blueprint sequence to include Super Admin weight entry, server repricing, customer price acceptance, final billing/payment, and customer/staff Collected action. Remove pickup-code generation/verification. |
| MFA method unspecified | Use TOTP as the Release 1 default for SA/GM, with recovery codes as above. WebAuthn/passkeys may be added as an additional factor after library/platform validation; do not make it a release dependency. |

### GAP-14 — Legal, food-safety and security launch gates

Do not interpret “no returns workflow” as “no statutory remedy”. PRD §12.3/G-25 removes a product-return and inventory-return workflow from Release 1; it does not permit the business to reject valid statutory consumer complaints or remedies.

**Consumer e-commerce:** The 2026 amendment to the Consumer Protection (E-Commerce) Rules is published in the Gazette on 9 September 2026 and comes into force on **1 January 2027**. It adds, among other things, prominent display of the e-commerce entity's legal name, principal/branch addresses and contact/grievance details; acknowledgement of consumer complaints within 48 hours; a copy of the complaint; resolution within one month; participation in National Consumer Helpline convergence; clear identification of sponsored listings; prior price as the lowest price in the previous 30 days when a price reduction is declared; seller/entity name prominence on invoice; and annual dark-pattern self-audit/certificate requirements. Counsel must confirm applicability to KPF's own-brand app and implement all applicable provisions before launch after the commencement date.

**FSSAI:** FSSAI's official licensing FAQ says an FBO selling its own products through its own e-commerce/online platform is also required to obtain an FSSAI licence under the e-commerce category. KPF must not publish/accept food orders until the business's relevant food-business permissions are valid. The precise e-commerce, manufacturing, slaughtering, storage, retail and premise classifications, and which licence numbers/disclosures apply to the farm and platform, must be confirmed with FoSCoS/FSSAI adviser. Add a controlled business regulatory profile and publication guard; do not invent a licence number or put a fictitious value in product data.

**CERT-In:** Do not implement the PRD's “no monitoring/alerting requested” as a waiver of mandatory obligations. The CERT-In Directions require covered entities to synchronise ICT clocks to prescribed NTP sources, report listed cyber incidents within six hours of noticing/being informed, designate and maintain a Point of Contact, and securely maintain ICT logs for a rolling 180 days within Indian jurisdiction. Legal/security lead must confirm the entity's coverage and reporting playbook. Build the minimum alerting, India-resident secure log storage, retention and incident runbook needed to meet applicable obligations.

**DPDP:** The official Digital Personal Data Protection Rules, 2025 were published on 13 November 2025. Under their commencement clause, Rules 1, 2 and 17–21 commenced on publication; Rule 4 commences one year later; Rules 3, 5–16, 22 and 23 commence eighteen months later, on **13 May 2027**. As of this review (7 December 2026), the eighteen-month provisions are not yet in force, but the application should be designed now for clear purpose-specific privacy notices, consent withdrawal and rights requests, safeguards/logging, processor controls and breach response. Counsel must verify subsequent notifications and the exact commencement/application to KPF before launch. Statutory record-retention obligations must override deletion requests where applicable.

**Penetration test:** PRD G-44 says independent penetration testing is not required, while the Blueprint recommends it. Preserve the PRD position but make the risk visible: perform internal threat modelling, SAST/SCA/secret scanning, API/MASVS checks and security tests; require zero open Critical/High findings and the PRD security score before release. If no independent penetration test is commissioned, record a signed Business Owner risk acceptance. Do not report an independent test as completed when it was not.

### GAP-15 — Design assets and screen coverage

- Build both light and dark modes because PRD §20.4 requires dark mode. Use semantic tokens so contrast and component states are consistent; do not fabricate the approved brand logo, final brand palette or typography.
- Keep provisional design tokens clearly labelled pending brand approval. Apply neutral accessible fallback tokens only to development previews.
- `WELCOME` and `VOLUME` are demo/sample coupon strings in design assets, not production defaults. Do not seed or publish them.
- Add missing designs for Marketing draft/handoff/cash capture, stock exception queue, management user create/edit, customer-side hand-off review, privacy request/consent withdrawal, and consumer grievance handling.
- The original gap report inspected only four of fifty SVGs and did not review Hindi copy. A complete visual/translation review remains required before design sign-off.

### GAP-16 — PRD §26 requirement IDs are ranges, not individual statements

Do not manufacture 180 detailed requirements and attribute them to the PRD. §26 gives 17 ID ranges and minimum group coverage, but no text for each individual ID. This package therefore adds `PRD_REQUIREMENT_ID_REGISTER.csv` with all 180 identifiers marked `GROUP_ONLY_UNALLOCATED`. During Phase 1, derive an individual acceptance statement for each identifier only from explicit PRD section content, label it **derived**, cross-reference the source section, and submit it for Business Owner/QA review. Tests must not be linked to invented statements.

### GAP-17 — Implementation phase order

Replace “all 187 endpoints, then all UI” with vertical feature slices. Build shared foundations once, then implement each feature end to end (API, data, authorization, mobile/web UI, notifications, tests, audit and documentation) before moving to the next slice.

**Foundation first:** repository/CI, JS-only toolchain, config/secrets, error model, validation, authentication/MFA, RBAC policy engine, audit trail, transaction/idempotency primitives, notification outbox, secure file uploads, logging/monitoring, data migration/seed policy.

**Suggested vertical slices:** (1) auth/customer self-registration and Marketing hand-off; (2) geography and customer approval; (3) catalogue, product eligibility and pricing; (4) stock and stock exceptions; (5) order review, weight, repricing, customer price acceptance and pickup statuses; (6) Razorpay/cash, invoice and ledger; (7) offers/coupons and ads/CMS; (8) notification preferences/templates; (9) tickets and grievance workflow; (10) dashboards/reports/import/privacy requests; then cross-cut security, load, accessibility, UAT and release hardening.

Dependencies such as email outbox and secure uploads are foundation components, not reasons to implement all business endpoints before any vertical slice. Maintain one release gate and no production cutover until the PRD's release criteria are met.

### GAP-18 — Idempotency coverage

Add idempotency protection to every state-changing POST with durable side effects, not only the current 18 operations. At minimum cover order approval/rejection, price acceptance, payment creation, webhook processing, cash creation/customer confirmation/approval/rejection/dispute/reversal, refunds, inventory receipt/issue/adjustment/reconciliation, coupon assignment/revoke, onboarding hand-off/submit/approve/reject, and exports/import jobs. Use a unique key scoped to actor + operation + resource, persist request hash/result, reject reuse with a different payload, and define retention. For transitions also use optimistic concurrency/version preconditions. Razorpay webhook replay must be protected by unique provider event IDs. Do not add idempotency to read-only operations.

### GAP-19 — OpenAPI contract quality

The contract can be structurally valid and still be a poor implementation contract. In v1.1:
- use concise, human-authored operation summaries/descriptions;
- define request/response examples and validation constraints per operation;
- retain a common RFC 9457 problem schema, but list only status codes that can actually occur for that operation;
- define typed response envelopes and explicit pagination/filter semantics;
- validate YAML/JSON parity and operation inventory from a single source;
- run a standards linter and a contract-to-runtime conformance suite in CI;
- make schema reuse semantic, not merely convenient.

### GAP-20 — Toolchain and external-fact verification

The source report did not execute an OpenAPI linter, MongoDB, Docker or Git. Do not mark those as passed. Verify current dependency versions at Phase 1 freeze and commit lockfiles. Official current sources checked for this review show:
- React Native 0.88.x is Active; 0.89.x is still listed as Future despite its scheduled 7 December 2026 release date.
- Node.js production applications should use Active LTS or Maintenance LTS, not Alpha/Current/EOL.
- New Google Play apps and updates submitted from 31 August 2026 must target Android 16/API 36 or higher.
- Set up a JavaScript-only React Native / Next.js / Express toolchain deliberately; do not accept a TypeScript template or `.ts/.tsx` output.
MongoDB server/driver, Next.js, Express, Razorpay SDK, Android Gradle Plugin, Kotlin/Java, Xcode/iOS SDK and any native module versions still require official compatibility checks at the actual implementation freeze.

### GAP-21 — Minimum mobile OS floor

Keep the PRD's recommended Android 14+/iOS 17+ floor as the Release 1 planning baseline. Do not raise it without measured customer-device evidence and explicit approval. The Play Store target API requirement (API 36+) is distinct from the minimum Android OS version supported by the app; do not confuse the two. Before store submission, test the minimum declared OS, representative low-memory devices, current OS releases and supported iPhone/iOS combinations. Record the device survey/pilot results and any exclusions.

## 4. Remaining gates — do not hide these

| Gate | Owner/evidence required | Blocks |
|---|---|---|
| Formal PRD/architecture sign-off | Business Owner plus role owners in PRD Appendix D / Blueprint §13.3 | Production release; business-scope implementation beyond non-production foundation |
| Repository and implementation access | Git repository/branch, workspace and CI access; no repo was supplied with this review | Actual code modifications and CI validation |
| Invoice trigger/cancellation/tax treatment | Business accountant/tax adviser signed rule and sample invoice | Invoice numbering, cash-against-invoice production workflow |
| Cash-at-farm operating model | Business Owner confirms who is physically/operationally available to collect, customer confirmation process and hours | Enable cash at pickup; otherwise disable cash path when no Marketing collector is present |
| MFA recovery custodians | Named two-person custodians and approved out-of-band runbook | Production SA/GM account activation |
| Legal/privacy/consumer terms | Indian counsel-approved Privacy Notice, Terms, grievance and complaint procedure; confirm current legal applicability | Public launch |
| FSSAI permissions | Valid licence(s), applicable category/premise coverage and public disclosures confirmed by adviser | Product publication/food sales |
| CERT-In incident readiness | POC, coverage decision, NTP, India log retention, detection and six-hour response plan | Production security/compliance gate |
| Independent penetration test decision | Test report or signed Business Owner risk acceptance | Release security sign-off |
| Brand and theme | Approved logo, light/dark palette and Hindi copy review | Design sign-off/store assets |
| Device compatibility | Customer device survey/pilot and supported-device test evidence | Final OS support decision/store submission |

## 5. What this review actually changed

The companion remediation ZIP preserves the original gap report and Phase 0 evidence. It adds:
- this gap-resolution document;
- an OpenAPI v1.1 remediation specification;
- a vertical-slice implementation plan;
- a legal/operational launch gate checklist;
- official-source verification notes;
- an explicit 180-ID register that does not invent individual requirement text;
- updated decision, build-status, security-risk and test-governance files.

**It does not modify application source code, does not create a Git commit, does not change the 187-operation OpenAPI YAML/JSON v1.0.0, and does not run a linter or runtime tests.** Those are Phase 1 tasks and are marked accordingly.
