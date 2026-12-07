# KPF Release 1 — Baseline Gap Report (Phase 0)

- Date: 2026-12-06
- Scope: PRD v2.0 vs Technical Blueprint v1.0 vs OpenAPI 3.1.1 contract v1.0.0 vs design references vs build instructions
- Rule followed: no business rule was changed. Every item below is a finding for owner decision. Nothing here has been assumed or resolved by me.

## 1. What was checked, and the limits

**Read in full:** PRD v2.0 (1,229 lines), START_HERE, README, CLAUDE.md, MASTER_BUILD_PROMPT, SKILLS_GUIDE, project instructions, governance files, API Contract Review Guide.

**Read selectively:** Blueprint (sections 1.3, 2.3–2.6, 3.2–3.6, 4, 5.1–5.2, 11–14 and the heading outline). Sections 5.3.x field-level schemas, 6, 7 (wireframes), 8–10 were **not** read line by line.

**Machine-checked:** OpenAPI YAML/JSON/CSV parity, operationId uniqueness, `$ref` resolution, role lists, request schemas, status enums, idempotency parameters, package SHA-256 manifest. Results are in `TEST_MATRIX.csv`.

**Design:** I read the manifest, tokens and the text of only four SVGs (M20, M21, A17, A22). Findings about the other 46 screens are based on screen names only. Hindi copy quality was not reviewed.

**Not verified (cannot be, from here):**
- PRD/Blueprint statements about RN 0.88.x, Android 16/API 36, DPDP Rules dates and the "Consumer Protection (E-Commerce) Amendment Rules 2026". These are dated after my training knowledge. They must be confirmed from official sources at Phase 1 and by legal counsel.
- No OpenAPI linter, MongoDB, Docker or git repository exists in this environment. This is a document-only workspace, not a code repository.

## 2. Verified clean (no action)

- 187 operations, 158 paths, 241 schemas, 0 duplicate operationIds, 220 distinct `$ref` all resolve, no undeclared path parameters.
- YAML and JSON mirror are identical; CSV index matches YAML 187/187.
- 100/100 package files match `FILE_MANIFEST_SHA256.md`. No `.ts`/`.tsx` files. Root `CLAUDE.md` equals the `05_claude_instructions` copy.
- 25 mobile + 25 admin SVGs present and match `screen-manifest.csv`.
- No money-like field in the contract is typed as floating `number`.

## 3. Findings

Severity: **High** = blocks or endangers a slice if built as written. **Medium** = needs a decision before the slice. **Low** = clean-up.

| ID | Sev | Finding | Source |
|---|---|---|---|
| GAP-01 | High | "Approved" is asserted but not recorded | Master Prompt `<mission>`; PRD App. D; Blueprint §13.2–13.3 |
| GAP-02 | High | Contract role lists contradict PRD RBAC | OpenAPI `x-required-roles` vs PRD §6 |
| GAP-03 | High | Marketing-assisted onboarding hand-off cannot be built from the contract | PRD §7.3 vs OpenAPI |
| GAP-04 | High | PRD/screen features with no API operation | PRD vs OpenAPI vs M20/M21/A22 |
| GAP-05 | Medium | Contract schema defects | OpenAPI |
| GAP-06 | High | Contract values conflict with PRD | OpenAPI vs PRD |
| GAP-07 | High | Who records actual weight | PRD §10.4 vs §12.2 |
| GAP-08 | High | Marketing: mobile app or web? No screens exist | PRD §7.3, §13.3 vs design set |
| GAP-09 | High | Cash collection at pickup, and invoice timing | PRD §10.7, §12.2, §13.3 |
| GAP-10 | High | One Super Admin + mandatory MFA = no defined recovery | PRD §5.1, §7.2; Blueprint R-09 |
| GAP-11 | High | GM can edit permissions; self-escalation not blocked | PRD G-07; Blueprint R-15 |
| GAP-12 | Medium | Marketing scope: AND or OR? | PRD §6.5, §8.2, G-08 |
| GAP-13 | Medium | Smaller PRD ambiguities (list below) | PRD |
| GAP-14 | High (launch) | Legal items outside PRD | Blueprint §3.4, 3.5, 3.3, 4.8 |
| GAP-15 | Medium | Design set gaps | design_reference |
| GAP-16 | Medium | PRD §26 requirement IDs have no text | PRD §26 |
| GAP-17 | Medium | Master Prompt phase order conflicts with vertical slices | MASTER_BUILD_PROMPT |
| GAP-18 | Medium | Idempotency applied to 18 of 97 POST operations | OpenAPI vs Blueprint §4.5 |
| GAP-19 | Low | Contract boilerplate quality | OpenAPI |
| GAP-20 | Medium | External facts unverified; environment limits | PRD App. C |
| GAP-21 | Medium | Android 14+/iOS 17+ floor is a business risk | PRD §20.2, G-37 |

### GAP-01 — "Approved architecture" is not recorded as approved
The Master Prompt says the Business Owner approved the architecture and database model, and your brief says the same. The package's own records say otherwise: PRD Appendix D shows every approval **Pending**; Blueprint §13.3 sign-off table is all **Pending/TBC**; §13.2 checklist is unticked; Blueprint status line says "ready for architecture and design review".
**Resolution:** confirm written approval exists (send it, or record the date/approver in `DECISIONS.md`). Until then I treat Phase 1 as non-production foundation work only, which the Blueprint itself allows.

### GAP-02 — The contract cannot be used as the authorisation source
`x-required-roles` is coarse. Of 82 mutating `/admin` operations, **51 list ASSISTANT_MANAGER and 44 list MARKETING; 44 list all four roles.** PRD §6 says Assistant Manager cannot edit anything (tickets excepted) and Marketing has a narrow scope. Examples built literally from the contract:
- AM and Marketing may publish products/CMS/ads, create coupons, patch settings, post ledger adjustments, reconcile payments, approve/reject/override-approve onboarding.
- GM may call `post_admin_users_id_delete` (PRD: GM cannot delete).
- `post_admin_cash_collections` lists SA/GM/AM/Marketing (PRD: only Marketing collects cash).
- `override-approve` lists all four roles (PRD: Super Admin only).
No machine-readable permission matrix exists anywhere (Blueprint §4.4 names actions like `orders:approve`, the contract does not carry them).
**Resolution:** Phase 1 builds the `rolePermissionPolicies` matrix from PRD §6.6 as the authority, treats `x-required-roles` as non-authoritative, and corrects the contract after you confirm the matrix.

### GAP-03 — Customer hand-off flow is not implementable as specified
PRD §7.3 requires the customer, on their own device, to open the hand-off link, review/correct data, verify email, set a password (Marketing must never know it), consent, and submit.
Contract: only `/admin/...` endpoints exist. `post_admin_onboarding_drafts_id_submit` has `security: []` (public) yet sits in the admin namespace with staff roles; `OnboardingSubmitRequest` has no password and no email-verification step; there is **no operation for the customer to redeem the hand-off token or load the draft**.
**Resolution:** add customer-side hand-off operations (redeem, review, set password, verify email, submit) in a contract revision. Needs your approval of the new endpoints.

### GAP-04 — Features in the PRD or screens with no API operation
- Favourites (PRD §4.1; M20 shows it). No operation.
- Customer offers/coupons list (PRD §15.1; M21). Only `cart/coupons/validate` exists.
- Push device-token registration (PRD §17.5). None.
- Notification templates and provider routing (A22; PRD §17.5, §25). Only generic `PATCH /admin/settings/{key}` with an untyped `value`.
- Consent withdrawal and data access/correction/erasure requests (PRD §19.3, DATA-*). None.
- Stock Exception/Hold queue list and resolve (PRD §11.3). Only `hold` and `partial-fulfilment`.
- Management cancel/edit of orders (PRD §12.4). Only customer-path cancel/edit are defined.
- Cash request Disputed/Reversed transitions and Super Admin correct/resubmit (PRD §13.3). Statuses exist, operations do not.
- Coupon revoke/unassign and assignment listing (PRD §15.2).
- Customer ticket detail (`GET /tickets/{id}`), ticket escalate.
- Customer "Collected" confirmation (PRD §12.3 says customer/staff; contract has admin only).
- Blueprint §5.2 has no collection for favourites, device tokens, stock exceptions/backorders or data-subject requests.

### GAP-05 — Schema defects in the contract
- `post_admin_inventory_stock_counts_id_submit` uses `OnboardingSubmitRequest` (requires `handoffToken`, `customerConfirmed`, `consent`). Unimplementable.
- `OrderActionRequest` is reused for 19 operations including users, catalogue, ads, CMS and inventory approvals.
- `post_admin_catalogue_products` (create) carries list-filter query parameters (`status`, `categoryId`, `visibility`).
- `CustomerRegistrationRequest.required` omits `businessName` (PRD §7.1: mandatory).
- `CashDecisionRequest.reason` is optional in schema; PRD requires it on rejection (needs conditional schema).
- `CashCollectionRequest` has no `note` field (PRD §13.3 lists one).
- `PATCH /admin/settings/{key}` `value` is `{}` (untyped) for tax, invoice legal text, SLA, cut-offs, WhatsApp number.

### GAP-06 — Contract values that conflict with the PRD
- `PlaceOrderRequest.customerNote` exists. PRD G-23: no customer order notes.
- `ExportRequest` allows `format: CSV` and `exportType: LEDGER`, callable by all four roles. PRD §14.3/§16.4: financial exports are **Excel only and Super Admin only**. MASTER_BUILD_PROMPT Phase 4K also says "CSV/XLSX". The Review Guide says "XLSX export".
- `OrderStatus` has no On Hold / Stock Exception (PRD §12.3) but adds `PARTIALLY_FULFILLED` (not in the PRD list).
- `AccountStatus` lacks Draft, Submitted, **Suspended** (PRD §7.4); adds `DELETED`. No suspend operation exists.
- `TicketResource.status` is a fixed enum that lacks New, Waiting Internal, Escalated. PRD §18.3: states are configurable, "no hard-coded" rules.
- `PriceRuleRequest.pricingClassId` is required. Blueprint §1.3 calls pricing class optional.
- `taxInclusive` and `gstRateBps` appear on both product and price rule, and `taxInclusive` is a boolean. PRD G-15: all prices GST-inclusive. Two sources of truth; a `false` value is not a legal state.
- `measurementSource: WEIGHING_SCALE` although PRD §10.4 excludes scale integration.
- Mobile numbers are regex-locked to `+91` and 10 digits; PRD does not state India-only.

### GAP-07 — Who records actual weight
PRD §10.4 and G-13: **Super Admin** records actual weight. PRD §12.2 has Super Admin **or** GM processing orders, and weight must be entered before payment. Contract `set-actual-quantity` allows SA and GM. With one Super Admin account, every weighed order depends on one person.
**Resolution needed:** SA only (as written), or SA and GM. This changes the role matrix.

### GAP-08 — Marketing channel and missing screens
PRD §7.3 says Marketing "opens the app" to create drafts and generate a QR/link; §13.3 captures photo and GPS. The contract puts Marketing in the **admin** namespace (cookie session, CSRF), i.e. web. M01–M25 are customer-only. A01–A25 have an onboarding **approval** queue and a cash **approval** screen, but by name no Marketing draft-creation, QR hand-off or cash-capture screen.
**Resolution needed:** do Marketing users use (a) a role-gated mode of the React Native app, or (b) the responsive web portal on a phone? This decides Phase 5/6 scope and the auth model.

### GAP-09 — Cash at pickup, and invoice timing
- Only Marketing may collect cash, and only against an issued invoice (PRD §13.3). Fulfilment is customer pickup at the farm. Who collects cash when a customer pays cash at pickup? Is a Marketing user at the farm?
- PRD §10.7 invoices every confirmed order "that proceeds to billing"; invoice numbers must be consecutive per financial year (Rule 46). If an invoice is issued at Confirmed and the order is later cancelled or never paid, the series has gaps or needs credit notes.
**Resolution needed:** invoice issue trigger (Confirmed, price accepted, or paid) and cash-at-pickup operating model. Accountant must confirm.

### GAP-10 — Single Super Admin, mandatory MFA, no recovery
One Super Admin only (PRD §5.1); MFA mandatory (§7.2). Lost authenticator = no one can set prices, refund, export audit logs or change RBAC. Blueprint R-09 says to define recovery "without a backdoor" but does not. **Resolution needed** before Phase 4A. I will not invent a recovery mechanism.

### GAP-11 — GM can change permissions
G-07 lets GM edit roles, regions and permission assignments with no Super Admin approval. `UserPatchRequest` exposes `permissions` and `fieldMaskingPolicy`. PRD forbids self-approval but does not say a GM cannot edit their own permissions, grant beyond GM scope, or alter the Super Admin or other GMs. Blueprint R-15 flags the risk.
**Resolution needed:** guard rails (no self-edit, ceiling at GM scope, Super Admin untouchable, re-auth for the change).

### GAP-12 — Marketing data scope: AND or OR
PRD §6.5: "customers onboarded by that Marketing user, **the PIN codes assigned**, and related orders/ledger". §8.2: "assigned PIN codes **and** their own onboarded customers". Multiple Marketing users may share a PIN, yet access to other Marketing users' customers is denied. Union (own OR in-PIN) would expose others' customers. Intersection (own AND in-PIN) hides own customers whose PIN was later unassigned.
**Resolution needed:** state the exact predicate.

### GAP-13 — Smaller PRD ambiguities
1. Ads: "one active ad at a time" vs targeting by type/customer/PIN. One per audience, or one globally?
2. §8.3 guard checks "pending orders". Which statuses count? Paid orders in Processing/Ready for Pickup?
3. §8.3 cascade deactivates customers and carts; §7.6 says no destructive cascade. Confirm all of it is reversible soft state.
4. Rejected customers: §7.3 says Super Admin corrects before resubmission; §7.4 says a re-submission route is available. Who resubmits?
5. Coupons: when is redemption counted (checkout, approval, payment)? Orders reprice after approval. Free-item and bundle offers have no stock, invoice or GST rule.
6. Customer statement/invoice PDFs (M22) vs "financial exports Super Admin only". Presumed different; confirm.
7. Excel "watermark" is undefined. What does it contain and where?
8. §6.2 refers to "Section 18" for Super Admin credentials; Section 18 is tickets. Probable cross-reference error (§7.2/G-39 intended).
9. Blueprint §2.5 diagram omits weigh/reprice/price-acceptance (PRD §12.2 step 4) and adds a "pickup code" PRD does not mention (PRD: no proof of pickup).
10. MFA method is not in the PRD. Blueprint §4.2 proposes TOTP/WebAuthn, no SMS-only. Engineering proposal, not approved.

### GAP-14 — Legal items raised outside the PRD
- **Returns vs statutory remedy** (Blueprint §3.4, R-02): PRD excludes returns; Blueprint says a grievance/remedy path is still needed. Contract implements grievances with the generic `TicketCreateRequest`, with no 48-hour acknowledgement or one-month resolution fields. Counsel must approve the policy.
- **FSSAI** (Blueprint §3.5, R-01, R-05): no FSSAI/product-information fields exist in the PRD or `ProductMutationRequest`. Blueprint says block publication when required licence data is missing.
- **CERT-In** (Blueprint §3.3): 180-day India log retention, 6-hour incident reporting, monitored contact. PRD G-42 says no monitoring/alerting requested. These conflict. The payment reconciliation worker also has no stated monitoring.
- **Penetration test:** PRD says not required; Blueprint §4.8 recommends it, and requires formal Business Owner risk acceptance if declined.

### GAP-15 — Design set
- No dark-mode tokens or screens, although dark mode is required (PRD §20.4). I will not invent a palette.
- Tokens are marked provisional; logo and brand colour need owner approval.
- Screens carry "DESIGN PREVIEW · SAMPLE DATA ONLY" and demo coupon codes (WELCOME, VOLUME). PRD forbids default coupons; do not implement them.
- By name, no screens for: Marketing flows (GAP-08), stock exception queue, user create/edit form, customer hand-off review, consent withdrawal/data request.

### GAP-16 — PRD requirement IDs are ranges only
PRD §26 lists 17 groups (AUTH-01..10 through DATA-01..08, about 180 IDs) with no text per ID, yet §23.2 says every test maps to a PRD requirement ID. `TRACEABILITY.csv` currently holds 113 PRD headings and 187 operations, not 180 requirement statements.
**Resolution:** I derive a draft ID-to-statement register in Phase 1 for QA and you approve it. It must be labelled derived.

### GAP-17 — Master Prompt phase order
Phase 3 implements all 187 operations; Phase 4 builds vertical slices; Phases 5 and 6 build all mobile and all web screens. These conflict with each other and with your instruction to finish each feature end to end. Also, slice A (email verification) needs the notification outbox and file-upload modules that sit in slices C and J.
**Proposed (needs approval):** treat Phase 3 as framework only (validators, repository base, RBAC engine, error model, outbox, audit, upload); implement operations inside slices; treat Phases 5–6 as per-slice UI plus hardening.

### GAP-18 — Idempotency coverage
Blueprint §4.5 requires idempotency keys for order, payment, cash request, refund "and state-changing admin requests". Only **18 of 97** POST operations declare `Idempotency-Key`. Missing include `post_admin_orders_id_approve`, `post_cash_collections_id_customer_confirmation`, `post_orders_id_price_acceptance`, coupon assignment and the cash approve/reject operations.

### GAP-19 — Contract quality
All operations share an identical error-response block (including 410, 423, 502, 503 on simple reads). 41 summaries are auto-generated (e.g. "Get  admin customers"). The contract states its own maturity limit: runtime validation, DTOs and examples must still be defined per resource.

### GAP-20 — Unverified external facts
Appendix C and Blueprint §14 cite sources "checked" on 30 Nov/1 Dec 2026. I could not confirm them. The Master Prompt requires version verification from official sources before pinning (Phase 1). A further technical risk to check then: default React Native and some library templates are TypeScript; a JavaScript-only start must be set up deliberately.

### GAP-21 — OS floor
Android 14+/iOS 17+ is labelled "recommended". The PRD gives no device data for the customer base (traders, restaurants, shops in Dewas). I have no data either. A too-high floor excludes users; owner should decide with real device information.

## 4. Decisions needed from you (in order of what blocks first)

1. **GAP-01** Written approval of PRD v2.0 and the architecture (or confirm verbal approval and who/when).
2. **GAP-08** Marketing users: React Native app or web? (blocks Phase 5/6 scope)
3. **GAP-10** Super Admin recovery process.
4. **GAP-07** Actual weight: Super Admin only, or also GM.
5. **GAP-09** Invoice issue trigger and who takes cash at pickup.
6. **GAP-11** Guard rails on GM permission edits.
7. **GAP-12** Marketing scope predicate.
8. **GAP-02/03/04/05/06** Approve a contract revision (v1.1) correcting roles, adding the missing operations and fixing the defects. I will not edit the contract silently.
9. **GAP-14** Whether legal/FSSAI/CERT-In/pen-test items are in the launch gate, and who owns them.
10. **GAP-17** Approve the revised phase order.
11. **GAP-15/21** Dark-mode palette and OS floor (decision with data).

## 5. Files I need from you

- Written approval evidence for GAP-01 (any form).
- Repository: a git repository location, or confirmation the build starts from the package folder. The package says to use Claude Code for Phases 1+.
- Owner-supplied launch data in PRD Appendix B (not needed for Phase 1, needed before the affected slice).
