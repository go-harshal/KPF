# Kunal Poultry Farms
## Technical Architecture, MongoDB Data Model, API Specification, UX Wireframes and Development Plan

**Document version:** 1.0  
**Prepared:** 1 December 2026  
**Source baseline:** Kunal Poultry Farms PRD v2.0 (30 November 2026)  
**Business Product Owner:** Super Admin, Kunal Poultry Farms  
**Status:** Implementation blueprint for technical estimation and design review; not an assertion of implementation, certification or production readiness.

> **Amended 8 December 2026 (owner).** This document is the baseline of 1 December 2026. Where it disagrees with PRD v2.0 as amended (PRD Appendix E) or with OpenAPI v1.1, those win (source-of-truth order). Lines below that stated an earlier rule have been edited; most are marked "(amended 2026-12-08)". The amendments in short: SMS notifications are dropped (D-0041); a customer may mark their own order Collected (D-0043); Super Admin and General Manager create, edit and publish base prices and Assistant Manager reads them; General Manager and Assistant Manager read the audit log (export stays Super Admin only); counter cash entered by Super Admin needs no approval and the Super Admin later types the bank transaction number against it (a manual record, not a bank check); two re-authentication windows (standard 24 hours default, critical 15 minutes default); Draft and Pending-email customer accounts have no customer session; register, verify, resend and password reset are public, rate-limited and answer the same whether or not an account exists; unverified registrations are purged after 30 days. The decisions are numbered D-0066 to D-0081 in `06_project_governance/DECISIONS.md`.

> **Requirement provenance.** “PRD requirement” means explicitly recorded in the approved-baseline PRD v2.0. “Engineering recommendation” means a technical choice selected to make the system buildable, secure, maintainable and testable. “Legal validation required” means the business must obtain confirmation from its Indian legal, tax or food-safety adviser before launch. A recommendation does not amend a PRD business rule unless the Business Product Owner approves it.

---

# 1. Executive solution summary

## 1.1 Recommended architecture

Build a **modular monolith with asynchronous workers**, not a microservice fleet, for Release 1. This keeps the system operationally understandable for a small business and a 100-concurrent-user target, while retaining clear module boundaries that can later be extracted if justified by measured scale.

The solution consists of:

1. **Customer mobile application:** React Native, JavaScript only; Android and iOS.
2. **Management web application:** Next.js / React, JavaScript / JSX only; no TypeScript.
3. **Backend API:** Node.js + Express.js, JavaScript only; versioned REST API.
4. **Background workers:** same backend codebase, separate worker process for email/push dispatch, payment reconciliation, scheduled price/publication jobs, report generation and import/export processing.
5. **Database:** MongoDB replica set / managed MongoDB deployment, private network access, schema validation and transaction support.
6. **File storage:** private object storage for product/banner/profile images and generated invoices/reports; uploaded files are quarantined and scanned/re-encoded before publication.
7. **Payment:** Razorpay Checkout / SDK integration, server-created payment orders, verified webhooks and idempotent payment processing.
8. **Cloud baseline:** AWS Mumbai region (`ap-south-1`) for application services, file storage, secrets, encryption keys, logs and backups, subject to service availability and account approval.

## 1.2 Fixed stack and non-negotiable constraints

| Layer | Technology | Constraint |
|---|---|---|
| Mobile | React Native | JavaScript only; TypeScript prohibited |
| Web UI | Next.js / React | JavaScript / JSX only; TypeScript prohibited |
| Backend | Node.js + Express.js | JavaScript only; TypeScript prohibited |
| Database | MongoDB | Replica-set transactions and validation required |
| Payments | Razorpay | Server-side verification; webhook is authoritative for asynchronous state |
| Cloud | AWS Mumbai | Business owns accounts and billing |
| API | REST / JSON | Versioned `/api/v1`; OpenAPI documentation maintained |

**Recommended build versions at project kickoff:** use an Active React Native release and compatible Node LTS release, not a hard-coded version copied from this document. On 1 December 2026 React Native 0.88.x is shown as Active and 0.89.x as Future with a planned release date of 7 December 2026; re-check its release status before pinning dependencies. Google Play requires new apps and updates submitted from 31 August 2026 to target Android API 36 or higher. Revalidate again at store submission. [React Native release status](https://reactnative.dev/releases/overview) · [Google Play target API policy](https://support.google.com/googleplay/android-developer/answer/11926878).

## 1.3 Critical PRD decisions carried into the design

- One central stock location / one operational farm configured for Release 1. The previous discovery figure of four farms is historical; Super Admin must validate the physical location before migration.
- Customer pickup only; no delivery fleet, routes, GPS or delivery time slots in Release 1.
- Customers may submit orders 24/7. Business operation and pickup hours are 10:00–18:00 IST, every day, subject to Super Admin-configured exceptional closures.
- No automatic order acceptance: Super Admin or General Manager approves/rejects.
- Payment occurs after order confirmation; full payment only; no credit terms.
- No inventory reservations. Stock is deducted only when the order is both approved and paid/validly cash-confirmed.
- No customer returns or inventory returns module in Release 1. This does not remove any mandatory statutory consumer remedy; see Section 3.5.
- Product variants are supported and configured by Super Admin.
- Four fixed customer types: Trader, Restaurant, Shop Owner and Customer. A customer account may hold more than one type; the selected approved type is stored on each order.
- Base price lookup: product/variant + user type + PIN code + optional pricing class/quantity slab. Super Admin and General Manager create, edit and publish base prices; Assistant Manager reads them (amended 2026-12-08, PRD Appendix E Q-02). Personal discounts are through issued coupons, not negotiated base-price overrides.
- Product prices are GST-inclusive; no delivery or packing charges.
- Product-specific measurement configuration supports per-gram rates. Super Admin configures the rate and records the actual measured quantity where applicable. Customer must accept the final amount before payment.
- No batches, lots, packing dates or expiry tracking in Release 1.
- Management and customer access is protected by backend-enforced RBAC, record/field/geographic scopes and an immutable audit trail.

## 1.4 Scope boundary

The application covers customer acquisition and approval, catalogue/pricing, stock for saleable finished goods, orders, cash/online payments, ledgers/statements, promotions, advertisements, tickets, CMS, dashboards, reports and audit. It is **not** a full poultry production ERP: flock, feed, vaccination, mortality, growth, hatchery, procurement and internal farm operations are excluded.

---

# 2. System context and architecture

## 2.1 Logical architecture

```mermaid
flowchart TB
  subgraph Clients[Client Applications]
    RN[React Native Customer App\nAndroid / iOS]
    WEB[Next.js Management Portal\nBrowser]
  end
  subgraph Edge[Public Edge]
    CDN[CloudFront / Static Asset CDN]
    WAF[AWS WAF + HTTPS Edge]
    ALB[Application Load Balancer]
  end
  subgraph App[Private Application Subnets]
    NEXT[Next.js Web Runtime / BFF]
    API[Express API\nModular Monolith]
    WORKER[Background Worker Runtime]
    QUEUE[SQS Queue + Outbox Dispatcher]
  end
  subgraph Data[Private Data Services - Mumbai]
    MDB[(MongoDB Replica Set\nPrivate Endpoint / TLS)]
    S3[(Private S3 Object Storage\nQuarantine + Approved Assets)]
    KMS[AWS KMS]
    SM[Secrets Manager]
    LOG[CloudWatch / Security Logs\nExport to India-retained archive]
  end
  subgraph External[External Providers]
    RZ[Razorpay]
    EMAIL[Email Provider]
    PUSH[FCM / APNs]
    WA[WhatsApp Click-to-Chat]
    STORE[Google Play / Apple App Store]
  end
  RN --> WAF
  WEB --> CDN --> WAF
  WAF --> ALB
  ALB --> NEXT
  ALB --> API
  NEXT --> API
  API --> MDB
  API --> S3
  API --> QUEUE
  API --> RZ
  API --> SM
  API --> KMS
  API --> LOG
  QUEUE --> WORKER
  WORKER --> MDB
  WORKER --> S3
  WORKER --> EMAIL
  WORKER --> PUSH
  WORKER --> RZ
  WORKER --> LOG
  RZ --> WAF
  WA -. opens device app .-> RN
```

**Network rule:** MongoDB, worker administration, internal health and management ports must not be directly exposed to the internet. Only HTTPS at the edge is public. Provider callbacks are routed only to dedicated webhook endpoints and are verified before any business state changes.

## 2.2 Deployment topology (recommended)

| Component | AWS service / hosting choice | Network and security notes |
|---|---|---|
| DNS and certificates | Route 53 + ACM | HTTPS only; automated renewal; HSTS after validation |
| Web static assets | CloudFront + private S3 origin | OAC; no public S3 bucket |
| Web / BFF | ECS Fargate service running Next.js | Private tasks behind ALB; same-site secure session cookies |
| API | ECS Fargate service running Express.js | Private tasks; ALB/WAF ingress only; scale horizontally |
| Workers | ECS Fargate service / scheduled tasks | Private tasks; queue-driven; distinct IAM role |
| Queue | SQS + dead-letter queue | At-least-once semantics; idempotent consumers |
| Database | MongoDB Atlas on AWS Mumbai (preferred, subject to provider/plan availability) | Private endpoint/peering, TLS, least-privilege database users, replica set |
| File assets | S3 | Quarantine prefix/bucket; scanning/re-encoding; signed, short-lived downloads |
| Encryption keys | AWS KMS | Envelope encryption; key policies restricted to service roles |
| Secrets | AWS Secrets Manager | Rotation; no secrets in `.env` committed to Git |
| Logs | CloudWatch + locked archive in India | CERT-In retention and time-synchronisation controls where applicable |
| Scheduled work | EventBridge Scheduler + SQS | Reconciliation, scheduled publish/price jobs, reminder and report generation |

The PRD states daily encrypted backups, with a recommended 30 daily restore points and quarterly restore verification. Set backup retention so it does not conflict with statutory retention or data minimisation obligations. A dedicated disaster-recovery region, formal uptime target and full operations-monitoring service were not requested; those omissions are a disclosed availability risk, not a security guarantee.

## 2.3 Backend module boundaries

The Express application should be a modular monolith. Each module owns its routes, validation, policy checks, service methods, repository methods and tests. Modules communicate through application services and domain events, not by directly editing each other's MongoDB records.

| Module | Responsibility |
|---|---|
| Identity & Access | Customer/staff login, password, sessions, MFA, RBAC, scopes, activation/deactivation |
| Customer & Onboarding | Customer accounts, fixed account types, addresses, approval workflow, consent |
| Geography | State/District/Taluka/Village/PIN master and Marketing PIN assignments |
| Catalogue | Categories, products, variants, units, bilingual content, publication |
| Pricing | Base price rules, pricing classes, quantity slabs, price history, current-price resolution |
| Cart & Orders | Cart validation, order snapshots, approval, status transitions, amendments and pickup completion |
| Inventory | Single stock location, receipts, balances, movements, stock count and adjustments |
| Payments | Razorpay order/payment, webhook, reconciliation, cash collection, refunds |
| Ledger | Customer-per-address ledger, payment/refund postings, supplier opening balance history, statements |
| Promotions | Campaigns, coupon creation, assignment, redemption and stacking |
| CMS & Ads | Content, logo/theme values, banner targeting, draft/publish/schedule |
| Notifications | In-app, push and email with outbox and retry (SMS dropped, owner 2026-12-07, D-0041) |
| Support | Customer tickets, AM/GM escalation, reassignment and reopening |
| Dashboard & Reports | KPI catalogue, user-selected cards, monthly/yearly sales and exports |
| Audit & Compliance | Append-only audit events, exports, consent, data subject requests, retention |
| Import / Export | CSV/XLSX validation, preview, dry-run, commit, reject file, audit |

## 2.4 Internal code structure (JavaScript only)

```text
kpf-platform/
  apps/
    mobile/                 # React Native JavaScript application
    admin-web/              # Next.js JavaScript/JSX application
    api/                    # Express.js API entry point
    worker/                 # Queue consumers and scheduled jobs
  packages/
    contracts/              # OpenAPI, request/response examples, constants
    validation/             # Shared schemas (runtime validators only)
    design-tokens/          # Colour, spacing, typography tokens
    i18n/                   # English/Hindi strings and locale utilities
    test-fixtures/          # Sanitised test data
  infra/
    aws/                    # IaC templates and deployment policies
    mongodb/                # validators, indexes, migrations
  docs/
    architecture/
    api/
    security/
    runbooks/
```

Example API module:

```text
apps/api/src/modules/orders/
  order.routes.js
  order.controller.js
  order.validators.js
  order.service.js
  order.repository.js
  order.policy.js
  order.events.js
  order.test.js
```

Rules:
- No TypeScript files, TypeScript compilation, or TS-only libraries are to be introduced.
- Use JavaScript with ESLint, Prettier, JSDoc for public service contracts, runtime input validation (for example, Zod/Joi/Ajv in JavaScript) and strict linting.
- Controllers handle HTTP mapping only. Services enforce business invariants. Repositories encapsulate MongoDB access.
- All writes that affect money, stock, order state, account approval or permission changes execute through explicit service functions and audit/outbox transactions.

## 2.5 Core business sequence diagrams

### Order approval → payment → stock deduction → pickup

```mermaid
sequenceDiagram
  actor Customer
  participant App as React Native App
  participant API as Express API
  participant GM as Super Admin / General Manager
  participant DB as MongoDB
  participant R as Razorpay
  Customer->>App: Submit cart
  App->>API: POST /orders (Idempotency-Key)
  API->>DB: Validate user, address, price, coupon, product eligibility
  API->>DB: Persist Placed / Pending Approval + price snapshot
  API-->>App: Order reference and Pending Approval
  GM->>API: Approve order
  API->>DB: Conditional transition to Confirmed
  API-->>App: Confirmed; amount due
  App->>API: POST payment attempt
  API->>R: Create Razorpay order (server amount)
  R-->>API: Razorpay order ID
  API-->>App: Checkout payload
  Customer->>R: Complete full payment
  R->>API: Signed webhook event
  API->>API: Verify HMAC against raw body; check event ID
  API->>DB: Transaction: mark payment captured; atomic stock decrement; ledger; order Processing
  API-->>R: 2xx acknowledgement
  API-->>App: Payment/processing notification
  GM->>API: Mark Ready for Pickup
  Customer->>App: Show pickup code/order identity
  GM->>API: Mark Collected / Completed
```

### Admin publish of product or price

```mermaid
sequenceDiagram
  actor Admin as Super Admin
  participant Web as Next.js Admin
  participant API as Express API
  participant DB as MongoDB
  Admin->>Web: Edit product or price
  Web->>API: PATCH draft with If-Match version
  API->>DB: Save draft + audit event
  Admin->>Web: Preview then Publish / Schedule
  Web->>API: POST publish
  API->>DB: Validate translations, stock/price settings, scope and time
  API->>DB: Atomically update published pointer + audit + outbox
  API-->>Web: Published version
  Web-->>Admin: Confirmation and publication history
```

### Cash collection

```mermaid
sequenceDiagram
  actor Marketing
  actor Customer
  actor Approver as GM / Super Admin
  participant App as Customer App
  participant API as Express API
  participant DB as MongoDB
  Marketing->>API: Submit cash request against invoice
  API->>DB: Save immutable amount, collector identity, invoice reference
  Customer->>App: Confirm collection in-app
  App->>API: Confirm exact amount / invoice
  API->>DB: Record customer confirmation
  Approver->>API: Approve or reject (no self-approval)
  API->>DB: Post payment + ledger only after approval
  API-->>Marketing: Final status
```

## 2.6 Key design principles

1. **Server is authoritative:** prices, taxes, discounts, stock, order eligibility, permissions and payment status are calculated/verified on the server.
2. **Explicit state machines:** invalid order/payment/user states cannot be reached by directly setting arbitrary status strings.
3. **Immutable financial records:** never overwrite a paid amount or ledger transaction; use reversal/adjustment entries.
4. **Optimistic concurrency:** use record version / `If-Match` to prevent two administrators silently overwriting changes.
5. **Transactional outbox:** database commits and the intent to send a notification/webhook follow-up are recorded together; worker delivery is retryable and idempotent.
6. **Least privilege:** separate AWS IAM, MongoDB and application identities for API, web, workers and deployment.
7. **Fail closed:** missing permission, incomplete price, inactive PIN, unverifiable payment, malformed upload or uncertain stock state blocks the relevant operation.
8. **Privacy by default:** only required personal data is exposed to each role and response.

---

# 3. Indian regulatory and international standards mapping

This section is an engineering compliance map, not a legal opinion. Kunal Poultry Farms must have its business model and product categories reviewed by qualified Indian legal, tax and food-safety advisers. The exact legal form of the entity and whether it is registered/licensed for the relevant food activities were not supplied in the PRD.

## 3.1 Applicable and recommended baselines

| Area | Baseline for this project | Implementation consequence |
|---|---|---|
| Software lifecycle | ISO/IEC/IEEE 12207:2026 as a process reference | Requirements traceability, design reviews, implementation, verification, transition, maintenance and change control. |
| Human-centred design | ISO 9241-210:2019 | Observe real users; prototype; validate with customers/Marketing/Admin users; iterate before visual freeze. |
| Software quality | ISO/IEC 25010:2023 | Define measurable quality requirements for functional suitability, performance, compatibility, interaction capability, reliability, security, maintainability, flexibility and safety. |
| Information security management | ISO/IEC 27001:2022 / 27002:2022 as control references | Risk register, assets, access control, supplier risk, incident response, change management and evidence. This does not mean the business is ISO-certified. |
| Web/API security | OWASP ASVS 5.0 Level 2 | Use a versioned verification checklist and evidence; test access control, validation, session, cryptography, configuration and logging. |
| Mobile security | OWASP MASVS 2.1 and MASTG 2.0 | Verify secure storage, cryptography, authentication, network, platform interaction, code quality and resilience. |
| Accessibility | WCAG 2.2 AA for web and applicable mobile flows | Keyboard/focus, text scaling, labels, contrast, semantics, error messages and accessible touch controls. |
| Indian privacy | DPDP Act 2023 and DPDP Rules 2025 (phased commencement) | Notice, consent evidence, purpose limitation, rights/grievance handling, processors, safeguards, retention and erasure schedules. |
| Cyber incident handling | CERT-In Directions 28 April 2022, where applicable to the entity | NTP time sync; secure logs for rolling 180 days within India; designated Point of Contact; assess and report covered incidents within six hours. |
| E-commerce consumer transparency | Consumer Protection (E-Commerce) Rules 2020 and 2026 amendment | Publish legal name/address/customer-care/grievance contacts; record and track complaints; make pre-purchase information accurate; provide lawful remedies. 2026 amendment takes effect 1 January 2027. |
| Food safety | Food Safety and Standards Act/Rules/Regulations and FSSAI licensing requirements, if product/activity classification applies | Confirm FSSAI licence category/number and what licence must be displayed; ensure mandatory food information is available before purchase. |
| GST invoicing | CGST Act/Rules including Rule 46, where applicable | Configurable compliant invoice template; consecutive invoice series unique for financial year; supplier, recipient, HSN, goods description, unit, taxable value, GST rates/amounts, place of supply and other required fields. |
| Payment | Razorpay merchant terms, API/webhook/security instructions | Server-created payment order; raw-body signature verification; idempotency; reconciliation; no card data storage. |

ISO 9241-210 provides requirements and recommendations for human-centred design; ISO/IEC 25010:2023 provides a product-quality model; ISO/IEC 27001:2022 specifies an information-security management system. Use them as engineering references, not as a claim of certification. [ISO 9241-210](https://www.iso.org/standard/77520.html) · [ISO/IEC 25010](https://www.iso.org/standard/78176.html) · [ISO/IEC 27001](https://www.iso.org/standard/27001).

## 3.2 DPDP Rules commencement and design implications

The DPDP Rules 2025 Gazette specifies phased commencement: Rules 1, 2 and 17–21 on publication; Rule 4 one year after publication; and Rules 3, 5–16, 22 and 23 eighteen months after publication. Given publication on 13 November 2025, the stated phase dates are 13 November 2026 and 13 May 2027 respectively. The application must be designed now for the forthcoming notice, security, breach, retention, grievance and data-principal rights obligations rather than waiting for their effective dates. Legal counsel must verify the current Gazette/corrigenda and commencement before release. [DPDP Rules 2025 Gazette](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf).

Implementation requirements:
- Clear standalone privacy notice in English and Hindi before account creation/consent.
- Record notice version, language, purposes, data categories, user ID, acceptance timestamp and source/app version.
- Consent withdrawal and rights/grievance request workflow; do not treat a Terms checkbox as blanket consent for unrelated purposes.
- Purpose-limited fields; optional fields remain optional; no collection of documents unless a future approved requirement exists.
- Processor contracts and a data-processing inventory for cloud, email, push, analytics and payment vendors.
- Retention/erasure by data category. Preserve invoices/financial records for applicable statutory periods; do not erase data simply because an app account is deactivated where law requires retention.
- Publish a privacy contact / person able to answer data-processing questions.

## 3.3 CERT-In operational controls

The CERT-In Directions require covered entities to synchronise ICT clocks to NIC/NPL or traceable NTP sources, report covered cyber incidents within six hours of noticing them, designate a Point of Contact and maintain ICT logs securely for a rolling 180 days in India. Applicability and incident classification should be validated with counsel/security lead; architect the platform to support the stricter operational requirements from the start. [CERT-In Directions](https://cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf).

Required engineering controls:
- NTP-based time sync; event timestamps stored UTC and rendered in Asia/Kolkata.
- Security logs retained in an India-resident log archive for at least 180 days; separate business audit-retention policy may be longer.
- Incident runbook includes escalation to the designated CERT-In Point of Contact and a six-hour clock for covered incidents.
- Security event alerts route to a monitored contact; a service with no on-call owner is not an adequate incident response capability.

## 3.4 Consumer e-commerce requirements and order remedies

The Consumer Protection (E-Commerce) Amendment Rules 2026 take effect on 1 January 2027. They require prominent disclosure of the e-commerce entity's legal name, principal addresses, website details, customer-care and grievance-officer contacts; grievance acknowledgement within 48 hours with a copy of the recorded complaint; and redress within one month. They also require clear sponsored-listing disclosure and transparent prior/reduced price displays for price reductions. [Official Gazette, 9 September 2026](https://egazette.gov.in/WriteReadData/2026/276125.pdf).

**Important conflict with the PRD:** the business has excluded a general customer-return workflow. That cannot be interpreted as a blanket refusal to address goods that are defective, deficient, spurious or not as described/contracted. The app must include a minimal statutory grievance/consumer-remedy case path, with a legal-approved remedy decision and refund/adjustment route where required. This is distinct from offering an unrestricted “change of mind” return programme. Consumer-protection counsel must approve the final policy. The 2026 amendment must be considered because the platform may launch after 1 January 2027.

Minimum app/web features:
- Legal business identity and contact information at a prominent, accessible location.
- Grievance officer name/contact and a complaint submission/status page.
- Complaint acknowledgement with a copy/reference number within 48 hours, and a one-month resolution tracking deadline.
- Preserve complaint text, evidence, acknowledgements, responses, status, owner and timestamps.
- Product information/price/discounts shown without misleading presentation; sponsored banners/listings clearly labelled where they are sponsored.

## 3.5 FSSAI and food-safety decision gate

FSSAI's licensing regulations include requirements for e-commerce Food Business Operators, including central licensing for an e-commerce FBO and visibility of relevant seller/brand-owner licences in certain platform models. The FSSAI source also describes requirements for mandatory food information before purchase and food-safety controls. Whether Kunal Poultry Farms' own-inventory poultry/egg/chick sales through its own app fall into a particular e-commerce FBO category, and which premises/product licences are required, must be determined by a competent FSSAI adviser/licensing authority. Do not assume that an ordinary farm licence automatically covers an online inventory-based sales model. [FSSAI licensing regulations / e-commerce FBO provisions](https://www.fssai.gov.in/upload/uploadfiles/files/L-and-R%20oper%20content_merged.pdf).

Add configurable fields to business profile/product records for applicable FSSAI licence number, licence category, HSN/tax code, mandatory food/product particulars, legal display copy and status. Do not make a product publishable if legally required licence/product information is missing. Exact fields must be set by the legal/compliance reviewer.

## 3.6 GST invoice rules

Where Kunal Poultry Farms is required to issue a GST tax invoice, the invoice engine must support applicable Rule 46 details, including supplier name/address/GSTIN, consecutive serial number unique for a financial year, date, recipient and GSTIN where applicable, HSN, description, quantity and unit/UQC, values, taxable value, tax rate/amount and place-of-supply particulars where relevant. The exact HSN, product tax classification, exemption, supply place and tax treatment must be approved by the accountant; the application must not hard-code a GST rate. [CBIC GST invoice rules](https://cbic-gst.gov.in/gst-invoice-rules.html).

The customer UI may show GST-inclusive prices as required by the PRD. The invoice must still display the required component breakdown according to the approved tax treatment; “GST-inclusive” must not be misimplemented as hiding the tax component.

---

# 4. Security architecture and controls

## 4.1 Security objective and non-absolute guarantee

The PRD targets a security audit score of at least 9/10 and zero open Critical/High findings. No responsible team can promise that software will never be compromised. The enforceable commitment is to implement defence in depth, independently test critical controls, fix release-blocking findings, monitor covered events and maintain tested recovery procedures. The project must not advertise “unhackable” or “100% secure”.

## 4.2 Identity and authentication

### Customer accounts
- Email/password login; email verification is required per final PRD.
- Mobile OTP and OTP login are not required in Release 1.
- Password reset/activation links are random, single-use, short-lived and stored hashed server-side.
- Passwords use Argon2id with per-user salt and OWASP-aligned parameters calibrated on production-class compute.
- Credential stuffing protection: rate limits by account, IP/device signals and progressive delays; avoid revealing whether an email/mobile exists.
- New accounts remain Pending Approval until the General Manager activates them; pending users see only the profile and “Not Activated” state.

### Management accounts
- Separate management login policy and separate management route namespace.
- MFA mandatory for Super Admin and General Manager; use TOTP or WebAuthn/passkeys where support is practical. Do not use SMS OTP as the only factor.
- Re-authentication for sensitive actions: price publication, permission changes, user deletion, refunds, export of sensitive ledgers, and key management. Amended 2026-12-08: two windows, a standard one (24 hours by default) and a critical one (15 minutes by default) for the 20 critical operations listed in PRD 7.2; both are settings bounded to 60 to 86,400 seconds.
- Management first-login setup through a secure one-time activation link sent to the owner-specified Super Admin email. Never email a permanent plaintext password.
- Exactly one Super Admin account; recovery process must be documented and tested. Recovery must not introduce a hidden or shared backdoor.

## 4.3 Sessions and tokens

**Admin web:** Use a Backend-for-Frontend session with `HttpOnly`, `Secure`, `SameSite=Lax/Strict` cookies, short idle and absolute expiry, CSRF token protection and server-side revocation. Never expose access or refresh tokens to JavaScript `localStorage`.

**Mobile:** Use short-lived access tokens and rotating refresh tokens. Store refresh token only in iOS Keychain / Android Keystore-backed secure storage. Do not store credentials, payment secrets or personal data in AsyncStorage. Revoke token families on password reset, account deactivation, suspected theft or logout-all-devices.

Recommended session baseline (configurable after security review): access token 5–10 minutes; refresh/session idle expiry 12 hours for management and 30 days for customer sessions with risk-based revocation; absolute expiry 7 days for staff and 90 days for customer sessions. These durations are engineering recommendations, not PRD business decisions; approve them in the security configuration review.

## 4.4 Authorisation and data separation

- Every route uses explicit permission middleware and service-level policy checks.
- Use deny-by-default permissions and action names (`orders:approve`, `pricing:publish`, `inventory:adjust`, `cash:approve`, `refunds:execute`, etc.).
- Enforce object-level checks on every requested resource; never rely on unguessable MongoDB ObjectIds.
- Marketing user scope is enforced in database query predicates: only their own onboarded customers, assigned PIN codes, and related orders/ledger records.
- Assistant Manager read access respects Super Admin masking settings. Masking must occur server-side before data leaves the API.
- General Manager may change permissions/reporting/role assignments per G-07; changes are audited and invalidate affected sessions/authorization cache.
- No user may approve their own request, cash collection, or stock adjustment.
- Super Admin can export audit logs; nobody can modify/delete them.

## 4.5 Application and API protections

- TLS 1.2 minimum; TLS 1.3 preferred.
- Strong CORS allowlist; CSP for web; HSTS; secure headers; no wildcard CORS with credentials.
- CSRF protection for cookie-authenticated routes.
- Request schema validation and canonicalisation at the API boundary; reject unknown fields on privileged writes.
- HTML/Markdown content sanitized before rendering; React escaping remains enabled; no unsafe HTML injection.
- MongoDB queries use typed repository methods and strict allowlists; never accept raw query operators, aggregation fragments or Mongo filter objects from clients.
- Rate-limit login, password reset, registration, coupon validation, order creation, export, search and webhook endpoints independently.
- Idempotency keys for order create, payment create, cash request create, refunds and state-changing admin requests.
- Prevent mass assignment; allowlist writable fields by endpoint and role.
- Protect against SSRF: no arbitrary URL fetch for images/imports; image ingestion uses direct upload to a controlled S3 key and server validation.
- File upload limits, file signature validation, re-encoding of image formats, malware scanning/quarantine, safe download headers and access-controlled pre-signed URLs.
- Dependency pinning, lockfiles, SCA, SAST, secret scanning, container image scanning, SBOM and signed release artifacts.
- Production errors must not return stack traces, secrets, internal hostnames or database details.

## 4.6 Payment security

- The server creates the Razorpay order from the immutable, server-calculated payable amount; client-supplied amounts are ignored.
- The client return result is informational only. Mark paid only after verified server-side provider confirmation.
- Verify webhook signature using HMAC-SHA256 over the exact raw request bytes before JSON parsing; use timing-safe comparison.
- Store Razorpay event ID with a unique index; repeated events must not repeat financial postings.
- Handle webhook arrival out of order; query Razorpay authoritative state where the event sequence is ambiguous.
- Validate provider order ID, payment ID, currency, amount and internal order reference before posting.
- Payment/refund state transitions are monotonic and logged; use compensating entries instead of editing posted ledger data.
- Never store card number, CVV, UPI PIN, netbanking password or wallet credentials. Razorpay-hosted/SDK payment UI handles sensitive payment instrument data.

Razorpay explicitly requires validating HMAC-SHA256 against the raw body, supports event-ID deduplication, and notes webhooks may arrive out of order. [Razorpay webhook validation](https://hdfcbank-collectnow-docs.razorpay.com/webhooks/validate-test/).

## 4.7 Audit trail and CERT-In logs

Use two distinct log products:
1. **Business audit log:** immutable event records for pricing, product publishing, order approval, inventory movement, cash approval, payment, refund, ledger, user/role changes, sensitive record access, export, import, deletion and settings. Super Admin can read/export; no user can edit/delete.
2. **Security/ICT logs:** application gateway, infrastructure, authentication, WAF, API, administrative access and system events retained for at least 180 rolling days in India when CERT-In Directions apply. Restrict access, protect integrity and ensure event time synchronisation.

Do not log passwords, password reset tokens, refresh tokens, full payment details, API keys or sensitive payloads. Use a correlation ID to connect records without copying full personal data into logs.

## 4.8 Security release gates

- OWASP ASVS 5.0 Level 2 control checklist completed for web/API.
- OWASP MASVS/MASTG checklist completed for iOS/Android.
- API Security Top 10 threat cases tested (BOLA/BFLA, broken authentication, property-level authorisation, unrestricted resource consumption, SSRF, security misconfiguration, inventory/price business-flow abuse, etc.).
- SAST, SCA, secrets, IaC/container scans pass; no unapproved critical vulnerable dependency.
- Zero open Critical and High findings; score >=9/10 on project scorecard.
- Payment webhook replay/duplicate/out-of-order tests pass.
- RBAC negative tests prove user cannot access another user's data by changing IDs or request properties.
- Backup restore has been demonstrated in a non-production environment.
- External penetration test is not in the PRD baseline; **recommended** before production because payment, ledger, personal-data and privilege-sensitive functions are in scope. If business declines, record formal risk acceptance by Business Owner rather than presenting internal tests as equivalent.

---

# 5. MongoDB architecture and data model

## 5.1 Database design rules

- Use a managed MongoDB replica set with transactions available. Payment capture + stock decrement + ledger posting + order state change must commit atomically.
- Use BSON `ObjectId` primary keys. Do not expose internal MongoDB query language to clients.
- Use MongoDB collection validators (`$jsonSchema`) for critical collections and application validators for richer conditional rules.
- Store all timestamps as BSON Date in UTC. Render dates/times in `Asia/Kolkata`.
- Store currency values in **integer paise** (`amountPaise`) for settled invoices/payments/ledger postings. Do not use JavaScript binary floating-point for money.
- Store fractional weights/rates using `Decimal128` or scaled integer units. Use a decimal arithmetic library (e.g. `decimal.js`) for conversions/calculation, not `Number` arithmetic.
- Store a price/tax/discount snapshot on every order line and invoice. Historical documents must not change when the catalogue changes.
- Use append-only collections for payment events, inventory movements, order status events, ledger entries and audit events.
- Keep operational customer details separate from login/security details. Keep personal fields out of logs and analytics dimensions where possible.
- Do not store full card/UPI credentials or any payment authentication secrets.
- Index every high-volume query used by list screens; use cursor pagination rather than large `skip` values for long-running lists.
- For exact balances, use a transactionally updated balance document plus an immutable movement ledger; reconcile balances from movements periodically.

## 5.2 Collections and ownership map

| Collection | Purpose | Mutability rule |
|---|---|---|
| `users` | Login identity, account state, management role/customer types | Profile/security fields change through audited services |
| `customerProfiles` | Customer account metadata and verified/selected types | Audited updates; customer self-service fields allowlisted |
| `managementProfiles` | Management contact/reporting information | Audited; role changes permission-controlled |
| `customerAddresses` | Registered customer addresses and PIN code | Versioned; inactive geography blocks new orders |
| `authSessions` | Refresh session hashes, expiry, device and revocation | Refresh hash rotated; revoked sessions immutable after revocation |
| `emailVerificationTokens` | Hashed one-time verification tokens | One-time consume; never store raw token |
| `consentRecords` | Consent/notice and terms version evidence | Append-only |
| `geoNodes` | State, district, taluka, village/city, PIN nodes | SA-only master edits; referenced by historical IDs |
| `marketingPinAssignments` | Marketing user to permitted PIN set | Audited, effective-dated |
| `rolePermissionPolicies` | Fixed-role permission map | Versioned policy documents; SA controls baseline |
| `userPermissionOverrides` | Per-user/record/field/geography grants or masks | Audited and expires/reviews as configured |
| `categories` | Product categories/subcategories, bilingual names | Draft/published versions |
| `unitsOfMeasure` | Controlled unit catalogue and conversion rules | SA-managed, no arbitrary client conversion |
| `products` | Product master and bilingual details | Draft/published versions |
| `productVariants` | Configurable product variants and sale options | Draft/published; PRD supports variants |
| `pricingClasses` | Wholesale/Retail/Contractual labels | SA-managed; independent from customer type |
| `priceRules` | Product/variant + user type + PIN + class + slab prices | SA only; effective-dated; versioned |
| `priceHistory` | Before/after price changes and publication | Append-only |
| `inventoryLocations` | Central operational stock location | One active location at R1; supports future locations |
| `inventoryBalances` | On-hand quantity per product/variant/location | Transactionally updated cache of movement ledger |
| `inventoryMovements` | Receipt, sale, adjustment, correction movements | Append-only; reversal entries only |
| `carts` | Customer current cart, address/type and item references | Mutable; expire by configurable policy |
| `orders` | Order, snapshots, totals, state, payment link | Controlled state transitions; financial snapshot immutable after paid |
| `orderStatusEvents` | Status transitions and actor/reason | Append-only |
| `invoices` | Numbered invoice and tax line snapshots | Immutable after issue; corrections via credit/debit document when legally needed |
| `paymentAttempts` | Razorpay order/payment state and references | Append-only event history; current projection updated by service |
| `webhookEvents` | Raw event metadata, signature result, provider event ID | Unique event ID; immutable payload hash and processing result |
| `cashCollectionRequests` | Marketing cash request against invoice and customer confirmation | Immutable amount; state changes audited |
| `refunds` | Super Admin-authorised refunds | Append-only, idempotent provider reference |
| `ledgerAccounts` | Customer-per-address ledger and supplier opening balance accounts | Account metadata mutable; entries append-only |
| `ledgerEntries` | Debit/credit transaction statement lines | Append-only; reverse, never edit |
| `coupons` | Campaign/coupon rules and configuration | Versioned; effective-dated |
| `couponAssignments` | User/type assignment and issued code references | Audited |
| `couponRedemptions` | Atomic redemption/usage record | Unique idempotency and redemption key |
| `adCampaigns` | Banner assets, targeting and schedule | Draft/published versions |
| `cmsEntries` | Bilingual content, theme and app configuration | Draft/published versions |
| `supportTickets` | Customer/marketing support case | Controlled status changes, append-only event history |
| `ticketMessages` | Ticket conversation entries | Append-only with attachment references |
| `notifications` | In-app inbox and read status | Mutable read flag; payload minimal |
| `notificationOutbox` | Reliable send requests and retry state | Worker-managed; idempotent |
| `notificationTemplates` | Email/push/in-app templates per language | Draft/publish; restricted placeholders |
| `auditEvents` | Business/security audit log | Insert-only; no application update/delete permission |
| `appSettings` | Cut-offs, advance orders, legal contacts, tax config, feature flags | Versioned and audited |
| `kpiDefinitions` | KPI library and allowed aggregations | SA-managed; formulas allowlisted, not arbitrary code |
| `dashboardPreferences` | Widget selection and layout per user/role | User-managed within permitted KPI scope |
| `fileAssets` | File metadata, storage key, checksum, scan status | Quarantine then approved; soft-delete only |
| `importJobs` / `exportJobs` | Data import/export job and row errors | Job state managed; audit each export/import |
| `sequenceCounters` | Invoice and receipt number counters | Atomic increment per financial year/series |

## 5.3 Core document definitions

The following are logical schemas. The implementation team must translate them into strict MongoDB validators and JavaScript model/repository tests. The examples omit routine timestamps where the common fields are described below.

### 5.3.1 Common field conventions

```json
{
  "_id": "ObjectId",
  "createdAt": "Date (UTC)",
  "createdBy": "ObjectId | SYSTEM",
  "updatedAt": "Date (UTC)",
  "updatedBy": "ObjectId | SYSTEM",
  "version": 1,
  "status": "domain-specific enum"
}
```

For mutable documents, use a monotonically increasing `version` and require `If-Match`/expected version on important administrative updates. Append-only collections do not contain `updatedAt` or a mutable status except a separate processing projection where necessary.

### 5.3.2 `users`

```json
{
  "_id": "ObjectId",
  "principalType": "CUSTOMER | MANAGEMENT",
  "email": "normalized lowercase email",
  "emailVerifiedAt": "Date | null",
  "mobile": "normalized E.164 string",
  "passwordHash": "Argon2id encoded string",
  "managementRole": "SUPER_ADMIN | GENERAL_MANAGER | ASSISTANT_MANAGER | MARKETING | null",
  "accountStatus": "DRAFT | PENDING_EMAIL_VERIFICATION | PENDING_APPROVAL | ACTIVE | REJECTED | DEACTIVATED | DELETED",
  "failedLoginCount": 0,
  "lockedUntil": "Date | null",
  "lastLoginAt": "Date | null",
  "authVersion": 1,
  "createdAt": "Date",
  "updatedAt": "Date",
  "deactivatedAt": "Date | null",
  "deactivationReason": "string | null"
}
```

Indexes/constraints:
- Unique partial index on normalized `email` for non-deleted accounts.
- Unique partial index on normalized `mobile` for non-deleted accounts, per final PRD duplicate rules (same mobile/email blocked).
- Unique partial index enforcing exactly one `SUPER_ADMIN` principal.
- Index `{ principalType, accountStatus, createdAt }` for management/customer queues.
- Do not implement physical deletion of the `users` record when business records must remain. Deletion workflow deactivates login, anonymises/removes personal fields only where lawful and preserves linked financial/audit references per retention rules. This is the safer implementation of G-10; legal retention overrides a simplistic “delete permanently” phrase.

### 5.3.3 `customerProfiles` and `managementProfiles`

`customerProfiles`:

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "fullName": "string",
  "businessName": "string (mandatory)",
  "customerTypes": ["TRADER", "RESTAURANT", "SHOP_OWNER", "CUSTOMER"],
  "selectedDefaultType": "one of customerTypes",
  "alternateMobile": "string | null",
  "gstin": "string | null",
  "profilePhotoAssetId": "ObjectId | null",
  "additionalInfo": "string | null",
  "approval": {
    "status": "PENDING | APPROVED | REJECTED",
    "approvedBy": "ObjectId | null",
    "approvedAt": "Date | null",
    "approverUsernameSnapshot": "string | null",
    "rejectionReason": "string | null"
  }
}
```

`managementProfiles`:

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId",
  "fullName": "string",
  "role": "SUPER_ADMIN | GENERAL_MANAGER | ASSISTANT_MANAGER | MARKETING",
  "reporting": {
    "generalManagerId": "ObjectId | null",
    "assistantManagerId": "ObjectId | null"
  },
  "alternateMobile": "string | null",
  "businessName": "string | null",
  "gstin": "string | null",
  "profilePhotoAssetId": "ObjectId | null",
  "additionalInfo": "string | null"
}
```

Management profile uses the same mandatory/optional field policy from G-49; validate field semantics during admin provisioning. A General Manager may create users below their role and customers; cannot create another Super Admin or any custom role.

### 5.3.4 `customerAddresses`

```json
{
  "_id": "ObjectId",
  "customerUserId": "ObjectId",
  "label": "Home | Main Shop | Outlet 2 | custom text",
  "contactName": "string",
  "contactMobile": "string",
  "addressLine1": "string",
  "addressLine2": "string | null",
  "landmark": "string | null",
  "stateId": "ObjectId",
  "districtId": "ObjectId",
  "talukaId": "ObjectId",
  "villageCityId": "ObjectId",
  "pinCodeId": "ObjectId",
  "pinCode": "string snapshot",
  "isDefault": false,
  "isActive": true,
  "createdAt": "Date"
}
```

Rules: every order must reference an active saved address. A customer cannot type an arbitrary unregistered PIN code into checkout. The address and PIN code are snapshotted on the order/invoice; later geography deactivation must not rewrite historical invoice/order data. A PIN/Taluka deactivation is blocked while pending orders reference it; once no pending orders exist, the configured cascade deactivates relevant current customer address, customer serviceability, Marketing PIN assignment, product eligibility, carts and new-order access. Preserve financial/history references.

### 5.3.5 `geoNodes` and `marketingPinAssignments`

Use one collection for hierarchy nodes with `type: STATE | DISTRICT | TALUKA | VILLAGE_CITY | PIN_CODE`, `parentId`, `code`, `displayNameEn`, `displayNameHi`, `active`, `sortOrder`, `version`. The business confirms each PIN code maps to one Taluka and one District in its operational master. Require unique `{ type, code }`; index `{ parentId, active, sortOrder }`.

Marketing assignment document: `{ marketingUserId, pinCodeIds: [ObjectId], effectiveFrom, effectiveTo, assignedBy, active }`. Enforce the Marketing Team query scope using these assignments plus `createdByMarketingUserId` on customer profiles. Assignment changes are audited.

### 5.3.6 `categories`, `products`, `productVariants`, `unitsOfMeasure`

`products`:

```json
{
  "_id": "ObjectId",
  "sku": "unique string",
  "categoryId": "ObjectId",
  "name": { "en": "string", "hi": "string" },
  "description": { "en": "string", "hi": "string" },
  "storageInstructions": { "en": "string", "hi": "string" },
  "qualityInformation": { "en": "string", "hi": "string" },
  "imageAssetIds": ["ObjectId"],
  "unitId": "ObjectId",
  "variantIds": ["ObjectId"],
  "measurement": {
    "mode": "COUNT | WEIGHT | CUSTOM",
    "sellUnitId": "ObjectId",
    "weightPricingEnabled": false,
    "weightStorageUnit": "GRAM"
  },
  "eligibility": {
    "customerTypes": ["TRADER", "RESTAURANT", "SHOP_OWNER", "CUSTOMER"],
    "pinCodeIds": ["ObjectId"]
  },
  "tax": { "taxCode": "string", "gstRateBps": 0, "priceIncludesGst": true },
  "visibilityStatus": "DRAFT | PUBLISHED | HIDDEN",
  "availabilityStatus": "AVAILABLE | UNAVAILABLE | OUT_OF_STOCK",
  "publishedVersion": 1,
  "effectiveAt": "Date | null"
}
```

`productVariants` contains product ID, SKU, bilingual display name, controlled attributes/options, unit, sale mode and active/publication state. Variant list and option values are configured by Super Admin; no hard-coded fixed variant list.

`unitsOfMeasure` contains `code`, bilingual name, `dimension` (COUNT/WEIGHT/VOLUME/PACK), precision, `baseUnitCode`, conversion multiplier as Decimal128, active flag. Never allow arbitrary client-defined conversion factors. If a conversion is not defined, block mixed-unit calculation.

**Important food-safety hold:** G-19 excludes expiry/batch tracking. Keep those fields out of Release 1 inventory, but do not publish a food item unless mandatory product/safety information required by applicable FSSAI classification is supplied. Obtain legal/FSSAI review before deciding that “no expiry field” is lawful for a specific product.

### 5.3.7 `priceRules`, `pricingClasses`, `priceHistory`

```json
{
  "_id": "ObjectId",
  "productId": "ObjectId",
  "variantId": "ObjectId | null",
  "customerType": "TRADER | RESTAURANT | SHOP_OWNER | CUSTOMER",
  "pinCodeId": "ObjectId",
  "pricingClassId": "ObjectId | null",
  "quantitySlabs": [
    { "minQty": "Decimal128", "maxQty": "Decimal128 | null", "ratePaise": 0, "ratePerUnit": "UNIT_CODE" }
  ],
  "currency": "INR",
  "priceIncludesGst": true,
  "effectiveFrom": "Date",
  "effectiveTo": "Date | null",
  "state": "DRAFT | SCHEDULED | PUBLISHED | EXPIRED | CANCELLED",
  "version": 1,
  "createdBy": "Super Admin user ID"
}
```

Unique/overlap validation must prevent two published price rules for the same product/variant, type, PIN, pricing class and effective interval. Price resolver uses explicit priority documented in code: exact product + variant → exact user type → exact PIN → applicable pricing class → quantity slab. Do not invent a fallback public price. If no valid rule exists, display “Contact Us” and block checkout for that line.

`priceHistory` is append-only: `priceRuleId`, `before`, `after`, `changedBy`, `publishedBy`, `changedAt`, `effectiveAt`, `reason` where required, `requestId`.

### 5.3.8 `inventoryLocations`, `inventoryBalances`, `inventoryMovements`

```json
{
  "_id": "ObjectId",
  "locationCode": "KPF-CENTRAL-01",
  "name": "Kunal Poultry Farms – Central Stock / Pickup",
  "address": { "...": "..." },
  "isPrimary": true,
  "active": true
}
```

Balance:

```json
{
  "_id": "ObjectId",
  "locationId": "ObjectId",
  "productId": "ObjectId",
  "variantId": "ObjectId | null",
  "onHandQty": "Decimal128",
  "reservedQty": "Decimal128 (must remain 0 in Release 1)",
  "availableQty": "Decimal128 (equal to onHandQty in Release 1)",
  "unitId": "ObjectId",
  "version": 1,
  "updatedAt": "Date"
}
```

Inventory movement (append-only): `{ locationId, productId, variantId, movementType: OPENING | RECEIPT | SALE | ADJUSTMENT_IN | ADJUSTMENT_OUT | REVERSAL, quantityDelta, unitId, referenceType, referenceId, actorId, approverId, reasonCode, evidenceAssetIds, createdAt }`.

Rules:
- Release 1 has one active central location and no stock reservation workflow; `reservedQty` remains zero.
- Stock quantity cannot become negative by normal order flow.
- Use an atomic conditional update (e.g. update only where `onHandQty >= requiredQty`) inside a MongoDB transaction.
- For every stock balance update, write a movement record in the same transaction.
- A paid and approved order is deducted exactly once. Unique reference index prevents duplicate sale movements for the same order line.
- If the payment is verified but stock cannot be deducted due to concurrent depletion, mark `STOCK_EXCEPTION`/`ON_HOLD`; notify Super Admin/GM; allow approved partial fulfilment/backorder or refund. Never silently lose payment or force stock negative.
- No physical inventory returns/customer returns module in Release 1. Legal consumer remedy/refund path must still exist where required.

### 5.3.9 `carts` and `orders`

Cart stores only item IDs and requested quantity/variant/unit, selected address ID and selected customer type ID. Do not trust or persist the client amount as authoritative.

Order stores immutable snapshots:

```json
{
  "_id": "ObjectId",
  "orderNumber": "KPF-26-27-000001",
  "customerUserId": "ObjectId",
  "customerType": "TRADER",
  "addressId": "ObjectId",
  "addressSnapshot": { "fullName": "...", "address": "...", "pinCode": "455001" },
  "currency": "INR",
  "status": "PENDING_APPROVAL",
  "lines": [
    {
      "productId": "ObjectId",
      "variantId": "ObjectId | null",
      "skuSnapshot": "SKU",
      "nameSnapshot": { "en": "...", "hi": "..." },
      "qtyOrdered": "Decimal128",
      "qtyFinal": "Decimal128 | null",
      "unitCode": "GRAM | BIRD | TRAY | ...",
      "ratePaisePerUnit": 0,
      "lineSubtotalPaise": 0,
      "discountPaise": 0,
      "gstRateBps": 0,
      "gstInclusive": true,
      "stockStatus": "PENDING | DEDUCTED | EXCEPTION"
    }
  ],
  "priceSnapshotVersion": 1,
  "subtotalPaise": 0,
  "discountPaise": 0,
  "gstComponentPaise": 0,
  "grandTotalPaise": 0,
  "priceAcceptance": { "version": 1, "acceptedAt": "Date | null", "acceptedBy": "ObjectId | null" },
  "approval": { "decision": "PENDING | APPROVED | REJECTED", "by": "ObjectId | null", "at": "Date | null", "reason": "string | null" },
  "paymentStatus": "NOT_DUE | PENDING | PAID | FAILED | REFUND_PENDING | REFUNDED",
  "stockDeductedAt": "Date | null",
  "pickupLocationId": "ObjectId",
  "createdAt": "Date",
  "version": 1
}
```

Money amounts in paise are integer; weights/quantity may be Decimal128. Preserve the exact calculation basis and rate unit on every line. Invoice totals use the invoice snapshot, never live product data.

### 5.3.10 Payment, webhook, cash and refund documents

- `paymentAttempts`: order ID, provider=`RAZORPAY`, Razorpay order/payment IDs, expected amountPaise, currency, status, attemptNo, createdAt, capturedAt, provider metadata allowlist, idempotency key hash.
- `webhookEvents`: provider event ID (unique), provider, event type, receivedAt, signatureValid, payloadHash, processingState, processedAt, failureCode. Raw payload should be encrypted/minimised or stored only as long as required; avoid unnecessary payment/customer PII.
- `cashCollectionRequests`: invoice ID, order ID, customer ID, customer address-ledger ID, collector user ID/name/username snapshot, amountPaise, in-app customer confirmation (timestamp/user/session), status, approver, decision/reason, receiptNumber, evidenceAssetIds. `amountPaise` immutable after submission.
- `refunds`: original payment/invoice/order, amountPaise, reason, requestedBy, approvedBy (Super Admin only), Razorpay refund ID, status and provider event references.

### 5.3.11 Ledgers

`ledgerAccounts`:
- Customer accounts are unique per customer + address/PIN ledger.
- Supplier historical/opening-balance accounts are allowed without supplier master/procurement functionality.
- Account-level summary can aggregate ledgers, subject to Super Admin settings.

`ledgerEntries` append-only: `{ ledgerAccountId, entryType, debitPaise, creditPaise, currency: 'INR', txnDate, sourceType, sourceId, invoiceId, paymentId, reversalOfEntryId, description, createdBy, createdAt }`.

Do not implement a full accounting ERP or auto-post double-entry entries beyond the approved statement model without scope change. Super Admin-configured posting map is versioned; financial corrections use reversal/adjustment entries and audit trail. Opening balances require dry-run validation and Super Admin approval.

### 5.3.12 Audit, consent and file assets

`auditEvents` fields: `eventId`, `actorUserId`, actor role/name/username snapshot, `action`, `module`, `targetType`, `targetId`, `before`, `after`, `ip`, `userAgent`, `deviceId` where available, `requestId`, `approval`, `reason`, `createdAt`. Write permission only to the audit service's database principal; no update/delete grant for any application identity.

`consentRecords`: user ID, notice version, terms version, language, accepted scopes/purposes, acceptedAt, source app/version, source IP/device metadata (minimised), withdrawal timestamp/status and evidence reference.

`fileAssets`: owner, purpose, original filename (sanitised), detected mime, byte size, checksum, storage key, scan result, re-encode result, publication state, createdAt. Never expose direct public bucket paths.

## 5.4 Indexes and data integrity

At minimum implement:

| Collection | Index |
|---|---|
| users | unique partial `{email:1}`; unique partial `{mobile:1}`; unique partial `{managementRole:1}` for `SUPER_ADMIN`; `{principalType:1,accountStatus:1,createdAt:-1}` |
| customerProfiles | unique `{userId:1}`; `{customerTypes:1}`; `{createdByMarketingUserId:1,approval.status:1}` |
| customerAddresses | `{customerUserId:1,isActive:1}`; `{pinCodeId:1,isActive:1}` |
| geoNodes | unique `{type:1,code:1}`; `{parentId:1,active:1,sortOrder:1}` |
| marketingPinAssignments | `{marketingUserId:1,active:1}`; multikey `{pinCodeIds:1}` |
| products | unique `{sku:1}`; `{visibilityStatus:1,categoryId:1}`; `{eligibility.pinCodeIds:1,eligibility.customerTypes:1}` |
| priceRules | `{productId:1,variantId:1,customerType:1,pinCodeId:1,pricingClassId:1,state:1,effectiveFrom:1}`; overlap checks in service transaction |
| inventoryBalances | unique `{locationId:1,productId:1,variantId:1}` |
| inventoryMovements | `{locationId:1,productId:1,createdAt:-1}`; unique partial `{referenceType:1,referenceId:1,movementType:1,productId:1}` for sale deduction |
| carts | unique `{customerUserId:1}` or one active cart per account; TTL on `expiresAt` only for unsubmitted carts |
| orders | unique `{orderNumber:1}`; `{customerUserId:1,createdAt:-1}`; `{status:1,createdAt:1}`; `{addressSnapshot.pinCode:1,createdAt:-1}` |
| orderStatusEvents | `{orderId:1,createdAt:1}` |
| invoices | unique `{financialYear:1,series:1,serialNumber:1}`; unique `{orderId:1}` where one invoice/order is the rule |
| paymentAttempts | unique sparse `{razorpayOrderId:1}`; sparse `{razorpayPaymentId:1}`; `{orderId:1,createdAt:-1}` |
| webhookEvents | unique `{provider:1,providerEventId:1}`; `{processingState:1,receivedAt:1}` |
| cashCollectionRequests | `{status:1,createdAt:1}`; `{collectorUserId:1,createdAt:-1}`; unique `{receiptNumber:1}` where present; bank transaction numbers (amended 2026-12-08, D-0083): a separate reservation collection with a unique `{key:1}` over every number ever recorded, written in the same transaction as the cash record, so a replaced number stays reserved |
| ledgerEntries | `{ledgerAccountId:1,txnDate:1,_id:1}`; unique partial source idempotency key `{sourceType:1,sourceId:1,entryType:1}` |
| couponRedemptions | unique `{couponId:1,orderId:1}`; `{customerUserId:1,couponId:1}` |
| auditEvents | `{createdAt:-1}`; `{targetType:1,targetId:1,createdAt:-1}`; `{actorUserId:1,createdAt:-1}` |
| notifications | `{userId:1,readAt:1,createdAt:-1}` |
| importJobs | `{status:1,createdAt:-1}` |

Use collation carefully for unique email and normalized mobile. Never use TTL for invoices, ledger, audit, consent or statutory records. Do not use TTL on pending Razorpay webhook evidence until legal/security retention approves.

## 5.5 Atomic financial/stock transaction rules

For a successful payment webhook:
1. Verify signature and unique event ID outside the business transaction; record raw delivery metadata.
2. Query/confirm the provider payment is captured and matches internal order, currency and expected amount.
3. Begin MongoDB transaction.
4. Re-read order and payment attempt; ensure order is approved, not already paid and price acceptance version matches.
5. Atomically decrement each required stock line using conditional `onHandQty >= qty` updates; insert one `SALE` movement per line.
6. If any line fails, abort the entire transaction; separately mark `STOCK_EXCEPTION` in a new transaction and enqueue Super Admin/GM notice. Do not mark stock partially deducted unless an explicit partial fulfilment is approved.
7. Mark payment captured, insert ledger entry, set order to `PROCESSING`, insert audit event and notification outbox record.
8. Commit. Consumer-facing state is refreshed from the committed server result.

**Important:** Because no reservations are used, the customer may pay while inventory has just been exhausted by a concurrent order. The stock-exception/refund procedure is mandatory protection for this PRD-selected no-reservation model. Load tests must cover this race.

---

# 6. REST API specifications

## 6.1 API conventions

| Item | Standard |
|---|---|
| Base path | `/api/v1` |
| Transport | HTTPS only |
| Format | JSON UTF-8 |
| Authentication | Customer mobile: bearer access token; Admin web: BFF secure session cookie |
| Authorization | Backend RBAC + record + field + PIN-scope checks on every protected operation |
| Request correlation | `X-Request-Id` returned and logged for each request |
| Idempotency | `Idempotency-Key` on order, payment, cash, refund and other retryable financial writes |
| Concurrency | `If-Match: "<version>"` / `expectedVersion` for important admin updates |
| Pagination | Cursor-based: `limit` + `cursor`; server-enforced max page size |
| Dates | ISO-8601; stored UTC; local display `Asia/Kolkata` |
| Money | INR integer paise in API payloads; UI formats rupees |
| Quantity/weight | Decimal strings to avoid floating-point loss |
| Error body | RFC 9457-style `application/problem+json` with stable `code`, `detail`, `requestId` |
| API documentation | OpenAPI 3.1, versioned and reviewed in CI |

A companion machine-readable **OpenAPI 3.1 core contract** is supplied as `KPF_OpenAPI_3.1_Core_Contract_v1.0.yaml`. It covers the principal registration, authentication, catalogue, cart, order, payment, webhook and cash-approval paths. The route catalogue in Section 6 is the broader API inventory; the YAML file is a core contract starter, not an exhaustive generated specification for every administrative route. Each additional route must be fully modelled and linted in OpenAPI before its development story is marked Ready.

Example error:

```json
{
  "type": "https://api.kunalpoultryfarms.in/problems/price-changed",
  "title": "Price changed",
  "status": 409,
  "code": "PRICE_CHANGED",
  "detail": "The applicable product price changed after it was added to your cart. Review and accept the new total.",
  "requestId": "req_01J...",
  "meta": { "orderId": "...", "priceVersion": 12 }
}
```

Do not return stack traces, database errors, secrets or internal service topology in API error responses. Localise `title/detail` for supported app language; keep stable machine-readable error codes.

## 6.2 Authentication and registration APIs

| Method / Path | Purpose | Access / key controls |
|---|---|---|
| `POST /auth/customer/register` | Create customer account in Pending Email Verification / Approval workflow | Public rate-limited; CAPTCHA/risk control; terms + privacy consent required; duplicate mobile/email checks |
| `POST /auth/email/verify` | Consume one-time email verification token | Public; hashed single-use token; short expiry |
| `POST /auth/email/resend` | Resend verification email | Public rate-limited; generic response |
| `POST /auth/login` | Email + password login | Public rate-limited; Argon2id verify; no account enumeration |
| `POST /auth/password/forgot` | Start password reset | Public rate-limited; generic response |
| `POST /auth/password/reset` | Consume reset token and set new password | Public; single-use token; revoke all prior sessions |
| `POST /auth/refresh` | Rotate refresh token | Customer mobile only; token family rotation/reuse detection |
| `POST /auth/logout` | Revoke current session | Authenticated |
| `POST /auth/logout-all` | Revoke all sessions | Authenticated; re-authenticate for management |
| `POST /auth/admin/mfa/enrol` | Start management MFA enrolment | Admin session + step-up |
| `POST /auth/admin/mfa/confirm` | Confirm TOTP/WebAuthn enrolment | Admin session + step-up |
| `POST /auth/admin/mfa/challenge` | Verify management MFA challenge | Admin login flow |
| `GET /me` | Current user profile, allowed type list and feature permissions | Authenticated; no secrets |
| `GET /me/sessions` | List current user's active sessions | Authenticated |
| `DELETE /me/sessions/{sessionId}` | Revoke selected session | Owner or authorised admin |

**Registration request (illustrative):**

```json
{
  "fullName": "Asha Sharma",
  "businessName": "Asha Foods",
  "email": "asha@example.in",
  "mobile": "+91XXXXXXXXXX",
  "password": "customer-chosen-secret",
  "customerTypesRequested": ["RESTAURANT"],
  "address": {
    "addressLine1": "Address line",
    "stateId": "...",
    "districtId": "...",
    "talukaId": "...",
    "villageCityId": "...",
    "pinCodeId": "..."
  },
  "consent": {
    "privacyNoticeVersion": "2026-12-01-en-1",
    "termsVersion": "2026-12-01-en-1",
    "language": "en",
    "accepted": true
  }
}
```

The API must reject customer type values outside the fixed four-type enum. For a multi-type account, management confirms/approves allowed types; each order stores exactly one selected type. Registration remains non-active until email verification and General Manager/Super Admin approval are complete. Do not return protected catalogue, order or ledger data to a Pending Approval account.

## 6.3 Customer, onboarding and geography APIs

| Method / Path | Purpose | Access |
|---|---|---|
| `GET /geo/states` | List active states | Public limited to registration form |
| `GET /geo/districts?stateId=` | Active districts | Public |
| `GET /geo/talukas?districtId=` | Active talukas | Public |
| `GET /geo/villages?talukaId=` | Active village/city nodes | Public |
| `GET /geo/pincodes?villageCityId=` | Active PIN codes | Public; only serviceable choices |
| `GET /customers/me` | Own customer profile and approved types | Customer |
| `PATCH /customers/me` | Customer self-edit allowed fields only | Customer; mobile/email/business name immutable through this route |
| `GET /customers/me/addresses` | Own saved addresses | Customer |
| `POST /customers/me/addresses` | Add address only within active service geography | Customer |
| `PATCH /customers/me/addresses/{id}` | Edit own address | Customer; ownership and active PIN enforced |
| `DELETE /customers/me/addresses/{id}` | Deactivate address (not physical delete if referenced) | Customer; cannot remove address referenced by open order |
| `POST /admin/onboarding/drafts` | Save Marketing-assisted draft | Marketing; assigned PIN and own/customer scope |
| `PATCH /admin/onboarding/drafts/{id}` | Update own draft only | Marketing; not after submission |
| `POST /admin/onboarding/drafts/{id}/handoff` | Create secure customer hand-off link/session | Marketing; short expiry, one-time handoff ID |
| `POST /admin/onboarding/drafts/{id}/submit` | Customer confirms information/consent and submits | Customer hand-off flow |
| `GET /admin/onboarding?status=` | Approval queue | GM/SA; AM read-only if granted |
| `GET /admin/onboarding/{id}` | View submitted profile | GM/SA; full approval details |
| `POST /admin/onboarding/{id}/approve` | Activate account and approved type list | GM/SA; no self-approval |
| `POST /admin/onboarding/{id}/reject` | Reject with mandatory reason | GM/SA |
| `POST /admin/onboarding/{id}/override-approve` | Super Admin override of rejection | SA only; reason and audit required |
| `GET /admin/users` | Management/customer user search | Role/record-scoped |
| `POST /admin/users` | Create management user below GM or end user | GM/SA with fixed role restrictions |
| `PATCH /admin/users/{id}` | Update allowed profile/status/role/scope fields | GM/SA; policy check and audit |
| `POST /admin/users/{id}/deactivate` | Deactivate account, revoke sessions, lock assigned actions | GM/SA |
| `POST /admin/users/{id}/reactivate` | Reactivate account | GM/SA |
| `POST /admin/users/{id}/delete` | Controlled deletion/anonymisation workflow | SA only; reason required; retain lawful records |
| `GET /admin/geo/nodes` | Search location master | Authenticated management |
| `POST /admin/geo/nodes` | Create geo node | SA only |
| `PATCH /admin/geo/nodes/{id}` | Update/activate/deactivate node | SA only; block if pending orders reference it |
| `POST /admin/marketing-pin-assignments` | Assign PIN code(s) to Marketing user | SA; GM only if permission matrix explicitly allows |
| `PATCH /admin/marketing-pin-assignments/{id}` | Update assigned PINs | SA / allowed GM; audit |

**Marketing data-scope rule:** for all customer/order/ledger queries, the repository must add `createdByMarketingUserId = currentUserId` and/or `pinCodeId IN currentUserAssignedPinCodeIds` as required by the G-08 definition. Never accept a marketing user ID or unrestricted PIN scope supplied by the client as an authority source.

## 6.4 Catalogue, pricing and stock APIs

| Method / Path | Purpose | Access |
|---|---|---|
| `GET /catalogue/categories` | Published bilingual category tree | Active customer/public catalogue |
| `GET /catalogue/products` | Published products filtered by address/type | Active customer; server price/eligibility filtering |
| `GET /catalogue/products/{id}` | Published product detail | Active customer |
| `GET /catalogue/products/{id}/price` | Price quote for active customer address/type/qty | Active customer; no arbitrary type/PIN query override |
| `GET /admin/catalogue/products` | Product list with drafts | SA/GM; AM read-only |
| `POST /admin/catalogue/products` | Create product draft | SA/GM with allowed permission; base prices are a separate record set (amended 2026-12-08: SA and GM create, edit and publish) |
| `PATCH /admin/catalogue/products/{id}` | Edit product draft | SA/GM; optimistic concurrency |
| `POST /admin/catalogue/products/{id}/variants` | Add/edit variants | SA; GM only if allowed |
| `POST /admin/catalogue/products/{id}/publish` | Publish immediately or schedule | SA; preview validation; audit |
| `POST /admin/catalogue/products/{id}/unpublish` | Unpublish/hide | SA; existing paid orders unaffected |
| `POST /admin/catalogue/categories` | Create category | SA |
| `PATCH /admin/catalogue/categories/{id}` | Edit category | SA |
| `POST /admin/catalogue/categories/{id}/publish` | Publish category | SA |
| `GET /admin/pricing/rules` | Price matrix search | SA and GM create, edit and publish; AM reads (amended 2026-12-08, Q-02) |
| `POST /admin/pricing/rules` | Create price rule | SA only |
| `PATCH /admin/pricing/rules/{id}` | Edit draft/active rule; schedule future change | SA only; version and effective-time validation |
| `POST /admin/pricing/rules/{id}/publish` | Publish/schedule price | SA only; unique non-overlap check |
| `GET /admin/pricing/history` | Price history | SA; export audited |
| `GET /admin/inventory/balances` | Central stock levels | SA/GM; AM read-only per RBAC; Marketing no stock editing |
| `POST /admin/inventory/opening-balance` | Opening stock import/post | SA; preview and approval |
| `POST /admin/inventory/receipts` | Record stock receipt | SA/GM per permission; audited |
| `POST /admin/inventory/adjustments` | Create adjustment draft | SA/GM; reason mandatory; no self-approval |
| `POST /admin/inventory/adjustments/{id}/approve` | Approve adjustment | Different authorised user; no self-approval |
| `GET /admin/inventory/movements` | Movement history | RBAC + field scope |
| `POST /admin/inventory/stock-counts` | Create stock-count session | SA/GM |
| `POST /admin/inventory/stock-counts/{id}/submit` | Submit counted quantity | SA/GM |
| `POST /admin/inventory/stock-counts/{id}/reconcile` | Post variance movements | Authorised approver distinct from creator |

All price APIs must return only the logged-in customer's applicable rate. The public product list cannot expose other customer types' rates. A missing applicable price returns a controlled `CONTACT_BUSINESS` state, not a hidden fallback or zero price.

## 6.5 Cart and order APIs

| Method / Path | Purpose | Access |
|---|---|---|
| `GET /cart` | Current cart and live server quotes | Active customer |
| `PUT /cart` | Replace cart items/address/type | Active customer; revalidate all lines |
| `POST /cart/coupons/validate` | Validate assigned coupon(s) and stacking order | Active customer; no trust in client discount |
| `POST /orders/quote` | Server-side quote with current price, tax and discount | Active customer; read-only, short quote expiry |
| `POST /orders` | Place order; state = Placed/Pending Approval | Active customer; Idempotency-Key |
| `GET /orders` | Customer order history | Own records only |
| `GET /orders/{id}` | Order detail/status/invoice reference | Owner or authorised management |
| `PATCH /orders/{id}` | Edit while unpaid only | Customer owner or permitted GM/SA; price recalculated |
| `POST /orders/{id}/cancel` | Cancel before payment; apply allowed state transition | Customer before payment; management per matrix |
| `POST /admin/orders/{id}/approve` | Approve order | SA/GM; expected version required |
| `POST /admin/orders/{id}/reject` | Reject order with reason | SA/GM |
| `POST /admin/orders/{id}/reprice` | Recalculate using latest active price and tax/coupon rules | SA/GM; update acceptance version |
| `POST /orders/{id}/price-acceptance` | Customer accepts new order total | Customer owner; binds to exact quote version/hash |
| `POST /admin/orders/{id}/set-actual-quantity` | Enter actual measured quantity/weight | SA per PRD; record unit, operator, scale/manual source and time |
| `POST /admin/orders/{id}/partial-fulfilment` | Authorise partial line quantities/backorder | SA/GM; customer consent captured |
| `POST /admin/orders/{id}/ready-for-pickup` | Mark pickup ready | SA/GM |
| `POST /admin/orders/{id}/collected` | Mark customer collected | SA/GM; no proof requirement in PRD. Amended 2026-12-07 (D-0043): a customer may also mark their own order Collected through `POST /orders/{id}/collected` |
| `POST /admin/orders/{id}/complete` | Complete order | SA/GM; requires paid/validated amount and stock movement |
| `GET /admin/orders` | Search and filter order queues | SA/GM; AM read-only; Marketing own-customer scope only |
| `GET /admin/orders/{id}` | Admin order detail | RBAC/object scope |

Order status transitions must be implemented as explicit commands, not general `PATCH status`. Example allowed flow:

`PLACED/PENDING_APPROVAL → CONFIRMED or REJECTED → PAYMENT_PENDING → PROCESSING → READY_FOR_PICKUP → COLLECTED → COMPLETED`.

Pre-payment cancellation is permitted. After payment, only management can hold/cancel with documented financial and customer-consent handling. `DISPATCHED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `RETURNED` are disabled in Release 1. A consumer grievance remedy endpoint remains required for lawful issues even though general customer return workflow is excluded.

## 6.6 Razorpay, cash and refund APIs

| Method / Path | Purpose | Access |
|---|---|---|
| `POST /orders/{id}/payments/razorpay` | Create provider order for exact server-calculated full amount | Customer; order already approved/confirmed; idempotent |
| `GET /payments/{id}` | Fetch payment status | Owner / authorised management |
| `POST /webhooks/razorpay` | Receive provider webhooks | Public provider endpoint; raw-body signature verification; IP allowlist only as defence-in-depth |
| `POST /admin/payments/{id}/reconcile` | Query Razorpay and reconcile state | SA only |
| `GET /admin/payments/reconciliation` | Mismatch/pending reconciliation queue | SA only |
| `POST /admin/cash-collections` | Create cash collection request against invoice | Marketing own customer; Super Admin for counter cash, which needs no approval (amended 2026-12-08); customer in-app confirmation required |
| `POST /cash-collections/{id}/customer-confirmation` | Confirm exact cash amount in customer app | Customer owner |
| `GET /admin/cash-collections` | Pending cash approval queue | GM/SA approve; AM reads; Marketing reads its own-scope requests (amended 2026-12-08) |
| `POST /admin/cash-collections/{id}/approve` | Approve exact amount, no edit | GM/SA; cannot self-approve |
| `POST /admin/cash-collections/{id}/reject` | Reject with mandatory reason | GM/SA; no self-approval |
| `POST /admin/cash-collections/{id}/bank-transaction-number` | Super Admin types the bank transaction number against counter cash (a manual record, not checked against the bank; added 2026-12-08, OpenAPI v1.1) | SA only; standard re-authentication; idempotent; old and new value audited |
| `POST /admin/refunds` | Create refund request/execute Razorpay refund | SA only; re-authentication + idempotency |
| `GET /admin/refunds` | Refund history/queue | SA; GM read-only only if expressly permitted |

Webhook handler must use Express `express.raw()` mounted before JSON parsing on the specific callback route. Store provider event ID with a unique index. Duplicate webhook returns success after confirming it was processed/queued; it must not create a second ledger posting. The scheduled three-business-day pending-payment process queries provider state before declaring terminal status.

## 6.7 Ledger, invoice and report APIs

| Method / Path | Purpose | Access |
|---|---|---|
| `GET /customers/me/ledgers` | List ledgers grouped by saved address/PIN | Customer owner |
| `GET /customers/me/ledgers/{id}/statement` | Customer statement | Owner; exact address ledger only |
| `GET /admin/ledgers` | Search ledger accounts | SA/GM; Marketing own-customer scope; AM read-only with masking option |
| `GET /admin/ledgers/{id}/statement` | Statement | RBAC + customer/PIN scope |
| `POST /admin/ledgers/{id}/opening-balance` | Add approved opening balance | SA only; preview and reason |
| `POST /admin/ledger-adjustments` | Create correction/adjustment | SA/GM within configured rules; no direct edits |
| `GET /invoices/{id}` | Get invoice metadata | Customer owner / authorised management |
| `GET /invoices/{id}/download` | Generate/download PDF invoice | Short-lived authorised URL |
| `GET /admin/reports/sales/monthly` | Monthly sales report | Role-scoped |
| `GET /admin/reports/sales/yearly` | Yearly sales report | Role-scoped |
| `GET /admin/reports/kpi-catalogue` | List selectable KPI cards | User's role scope |
| `GET /admin/dashboard` | Aggregated dashboard data for current role | Authenticated management; role-scope only |
| `PUT /admin/dashboard/preferences` | Save selected KPI widgets | Own preferences; KPI permission enforced server-side |
| `POST /admin/exports` | Queue a permitted XLSX export | SA only for financial exports; audited and watermarked |
| `GET /admin/exports/{id}` | Check job / fetch short-lived file | Owner/SA only |

## 6.8 Coupon, ads, CMS, ticket, notification and settings APIs

| Method / Path | Purpose | Access |
|---|---|---|
| `GET /admin/coupons` | Coupon list | GM/SA; AM read-only |
| `POST /admin/coupons` | Create promotion/coupon | GM/SA; no hard-coded campaign limits |
| `PATCH /admin/coupons/{id}` | Edit draft | GM/SA; published change creates new version |
| `POST /admin/coupons/{id}/publish` | Publish after required config validation | GM/SA |
| `POST /admin/coupons/{id}/assign` | Assign to user/type | Marketing only existing GM-created campaign; GM/SA create assignment |
| `GET /ads/active` | Resolve currently published banner | Customer; server target user type/address/time |
| `GET /admin/ads` | Manage ad campaigns | GM/SA; AM read-only |
| `POST /admin/ads` / `PATCH /admin/ads/{id}` | Create/edit draft | GM/SA |
| `POST /admin/ads/{id}/publish` | Publish/schedule | GM/SA |
| `GET /cms/{key}` | Fetch published bilingual content | Public/customer as designated |
| `POST /admin/cms/{key}/draft` | Save content draft | GM/SA within permission |
| `POST /admin/cms/{key}/publish` | Publish version | SA; GM only allowed sections |
| `POST /tickets` | Customer ticket | Customer |
| `POST /admin/tickets` | Marketing/AM create escalation ticket | Marketing own/AM |
| `GET /tickets` | User's permitted tickets | Owner or scoped staff |
| `POST /tickets/{id}/messages` | Add message | Ticket participant with access |
| `POST /admin/tickets/{id}/assign` | Reassign/escalate | AM/GM/SA per configurable workflow |
| `POST /admin/tickets/{id}/reopen` | Reopen | Customer/AM/GM/SA per policy |
| `POST /admin/tickets/{id}/resolve` | Resolve/close | Assigned handler |
| `GET /notifications` | User notification inbox | Own notifications |
| `POST /notifications/{id}/read` | Mark read | Owner |
| `GET /admin/settings` | Read allowed configuration | Management role scope |
| `PATCH /admin/settings/{key}` | Update configurable settings | SA; some campaign/ticket settings GM if permitted; audit/version |
| `GET /admin/audit-events` | Search/export audit log | SA, GM and AM read; export SA only; audit access itself logged (amended 2026-12-08, Q-17 and parity) |

## 6.9 Standard API response and security checklist

For every route, OpenAPI must specify request schema, response schema, auth scheme, required permission, field visibility, rate limit, idempotency behaviour, audit event and error codes. Review every endpoint for:
- BOLA: can a customer access another customer's order/ledger/address by changing an ID?
- BFLA: can a Marketing/AM/GM call a Super Admin action directly?
- Property-level authorisation: can a request set `approved`, `paymentStatus`, `pricePaise`, `role`, `pinCodeScope`, `stockQty` or `isSuperAdmin`?
- Excessive data exposure: are other types' price rules or other Marketing users' customers returned?
- Race conditions: duplicate order, coupon redemption, payment webhook, invoice number or stock decrement?
- Resource abuse: unbounded search/report/export/upload and expensive aggregation?
- Replay: can old cash approval/payment/order commands run twice?

No generic CRUD endpoint may be created for orders, price rules, permissions, payments, ledgers or inventory movements. Use domain commands with explicit preconditions.

---

# 7. UX / UI design system and wireframe specification

## 7.1 Design approach: product-led, not template-led

The interface must be designed from actual Kunal Poultry Farms tasks and tested with real customers, Marketing Team users and managers. Do not use generated “AI dashboard” patterns such as gradient hero panels, glassmorphism, decorative floating cards, generic robot/illustration imagery, over-rounded cards, excessive shadows, decorative charts without a decision purpose, or fake KPI numbers.

**Visual direction:** restrained, editorial and operational. Use a warm neutral background, a single brand primary colour approved by Super Admin, high-contrast text, strong typographic hierarchy, real product photography, clear status chips and simple line icons. The final palette is a design-system decision to be approved by the Business Owner; do not invent the brand logo or brand colour values.

### 7.1.1 Layout tokens (design recommendation)

| Token | Starting value | Rule |
|---|---:|---|
| Base spacing unit | 8 px | Use 4 px only for micro adjustments; keep a consistent 8 px rhythm |
| Mobile screen margin | 16 px | Increase to 20/24 px on larger screens where needed |
| Content max width (mobile) | device width | Avoid fixed width; respect safe areas |
| Admin content max width | 1440 px | Fluid layout for 1280–1920 desktop widths |
| Small control height | 40 px | Never reduce interactive touch targets below accessible minimum |
| Primary mobile control height | 48 px | 44 pt or larger where platform conventions require |
| Form field height | 48–52 px | Persistent labels, inline validation |
| Card radius | 8 px | Use sparingly and consistently |
| Divider | 1 px | Neutral, low contrast but perceivable |
| Body text | 14–16 px | Noto Sans / Noto Sans Devanagari |
| Section heading | 20–24 px mobile; 22–28 px web | Do not oversize dashboards |
| Focus ring | 2 px visible outline | Keyboard and accessibility focus |

Colors are semantic tokens: `text.primary`, `text.secondary`, `surface.canvas`, `surface.panel`, `border.default`, `action.primary`, `status.success`, `status.warning`, `status.error`, `status.info`. Never communicate state using colour alone; pair with label/icon.

### 7.1.2 Typography and localisation

- English: Noto Sans.
- Hindi: Noto Sans Devanagari.
- Include font licence/attribution files (SIL Open Font License 1.1) in source/release assets.
- Use real English/Hindi translations, not transliteration or mechanically translated labels.
- Support longer Hindi strings without clipping, overlapping or shrinking text below accessible sizes.
- Store language preference per account; allow a local preference before sign-in. Fallback when a product translation is missing must be deliberate and marked to the admin, not silently blank.
- Use `₹` and Indian number grouping (`1,00,000.00`) in the UI; store paise as integers.

### 7.1.3 Accessibility and interaction

- Target WCAG 2.2 AA on the web portal; apply equivalent accessible semantics on React Native.
- Every field has a persistent visible label and programmatic label; errors are described in text and associated with their field.
- Keyboard-only navigation works in admin web; visible focus; no keyboard traps.
- Contrast ratio at least 4.5:1 for normal text and 3:1 for large text/non-text controls where WCAG applies.
- Text scaling at 200% without loss of content/function where applicable; test Hindi.
- Touch targets at least 44×44 pt (recommended 48 dp on Android) and suitably spaced.
- Screen-reader names for icon-only WhatsApp, language, cart and account controls.
- Status timelines include text labels and timestamps, not colour-only progress dots.
- Reduced motion respected; animations are short, functional and optional.
- Loading, empty, offline/network error, permission denied and service error states are designed for every screen family.

### 7.1.4 Responsive wireframe fidelity

- Customer mobile screens: target current Android/iPhone devices; tablet-specific support is not required.
- Admin: desktop-first responsive layout at 1366×768 and 1440×900; ensure usable layout down to supported laptop widths. Mobile admin support is not a Release 1 requirement unless explicitly added.
- Product/banners use responsive source images and object-fit cropping; upload preview must show the crop for representative mobile aspect ratios. Keep a default secure upload limit in platform infrastructure, but don't hard-code arbitrary brand image dimensions against PRD G-31.

## 7.2 Customer mobile app navigation model

Bottom navigation after activation:
- **Home**
- **Catalogue**
- **Orders**
- **Offers**
- **Account**

Persistent global header on all authenticated customer screens:
- Left: Kunal Poultry Farms logo (small, approved asset).
- Current delivery address / PIN selector (only among saved, active addresses).
- Language switch (EN / हिं).
- Small WhatsApp icon button (accessible label “Contact Kunal Poultry Farms on WhatsApp”).
- Cart icon with item count.

Pending Approval accounts do not get the bottom navigation or commerce features; they see only the Not Activated profile screen and sign-out.

## 7.3 Mobile screen-by-screen wireframes

Wireframes are low-fidelity layout contracts. They are deliberately plain and task-oriented; the visual design is applied through the design system in Section 7.1, after user testing.

### M01 — Splash / startup

```text
+----------------------------------+
|                                  |
|        [Approved KPF Logo]       |
|                                  |
|          Kunal Poultry Farms     |
|                                  |
|                                  |
|          [Loading indicator]     |
|                                  |
| EN  |  हिं                       |
+----------------------------------+
```

Behaviour: load remote configuration only after app integrity/session bootstrap; display maintenance/unsupported-version notice if configured. Do not block app startup on marketing/analytics services.

### M02 — Welcome / sign-in choice

```text
+----------------------------------+
| [Logo] Kunal Poultry Farms   EN  |
|                                  |
|      Fresh products, simpler     |
|           ordering              |
|                                  |
| [ Sign in ]                      |
| [ Create account ]               |
|                                  |
| Need help?  [WhatsApp]           |
| Privacy Notice | Terms           |
+----------------------------------+
```

Copy must be business-approved, not make unverified quality/health claims. Legal identity and grievance links remain visible in footer/help area.

### M03 — Registration form (profile)

```text
+----------------------------------+
| Create your account        1/3   |
|                                  |
| Full name *      [____________]  |
| Business name *  [____________]  |
| Email address *  [____________]  |
| Mobile number *  [____________]  |
| Customer type *  [Select type v] |
| Alternate mobile [____________]  |
| GSTIN            [____________]  |
|                                  |
| [ Continue ]                     |
|                                  |
| Already registered? Sign in      |
+----------------------------------+
```

Customer type values are fixed. Multi-type assignment beyond the type selected at signup is managed/approved by Super Admin; no free-form type creation.

### M04 — Service address hierarchy

```text
+----------------------------------+
| Business / delivery address  2/3|
| State *          [Madhya Pradesh]|
| District *       [Dewas        v]|
| Taluka *         [Select       v]|
| Village / City * [Select       v]|
| PIN code *       [Select       v]|
| Address line 1 * [____________]  |
| Address line 2   [____________]  |
| Landmark         [____________]  |
|                                  |
| [ Continue ]                     |
+----------------------------------+
```

PIN must be selected from active configured records; 455001 is the initial service PIN. If an address isn't serviceable, show a clear “Kunal Poultry Farms does not currently serve this PIN code” message and block registration/order.

### M05 — Terms, privacy and consent

```text
+----------------------------------+
| Review before signup             |
|                                  |
| [Privacy Notice – English/Hindi] |
| [Terms & Conditions]             |
|                                  |
| [ ] I have read and accept the    |
|     Terms & Conditions *          |
| [ ] I acknowledge the Privacy    |
|     Notice *                      |
|                                  |
| [ Create account ]               |
+----------------------------------+
```

Persist notice/terms versions, language and timestamp; optional marketing consent must be separate from necessary account/transaction consent if used.

### M06 — Verify email

```text
+----------------------------------+
| Check your email                 |
|                                  |
| We sent a verification link to   |
| a***@example.in                  |
|                                  |
| [ Open email app ]               |
| [ Resend link ]                  |
|                                  |
| Wrong email? Contact support     |
+----------------------------------+
```

No mobile OTP and no OTP login. Email link is single-use and time-limited. Do not disclose full email on shared devices.

### M07 — Pending approval / Not Activated

```text
+----------------------------------+
| Kunal Poultry Farms               |
|                                  |
|       [Clock status icon]        |
|       NOT ACTIVATED              |
|                                  |
| Your email is verified. Your     |
| profile is waiting for Manager   |
| approval.                        |
|                                  |
| Your profile                     |
| Name / Business / Email / PIN    |
| Customer type                    |
|                                  |
| [ Refresh status ]               |
| [ Sign out ]                      |
+----------------------------------+
```

All commerce tabs and APIs remain inaccessible while pending. Show only profile details and activation status.

### M08 — Login / password reset

```text
+----------------------------------+
| Sign in                          |
| Email address [____________]     |
| Password      [____________]     |
| [ ] Show password                |
| [ Sign in ]                      |
| Forgot password?                 |
|                                  |
| New here? Create account         |
+----------------------------------+
```

Use generic errors, rate limits and password manager/autofill support. Do not support OTP login in Release 1.

### M09 — Home

```text
+----------------------------------+
| [KPF] [PIN 455001 v] EN [WA] [🛒]|
|                                  |
| [Responsive campaign banner]    |
|                                  |
| Hello, Asha                      |
| Shop by category                 |
| [Live Birds] [Eggs] [Chicks]     |
|                                  |
| Available for your location      |
| +------------------------------+ |
| | [Photo] Live Bird             | |
| | Unit / configured variant     | |
| | ₹ ...  [Available] [Add]      | |
| +------------------------------+ |
| ...                              |
| Home Catalogue Orders Offers Me  |
+----------------------------------+
```

Only show products published and eligible for the account's selected approved type and selected PIN. Banner is one active campaign in Release 1; mark “Sponsored” where legally required for paid/promoted placements.

### M10 — Catalogue/category/search

```text
+----------------------------------+
| [Header: PIN / language / WA]    |
| [ Search products__________ ]    |
| [Categories: All | Birds | Eggs] |
| Sort [Relevant v]  Filter [ ]    |
|                                  |
| [Photo] Product name             |
| Unit / configured variant        |
| ₹ price for your account         |
| [Available]             [Add]    |
| --------------------------------|
| [Photo] Product name             |
| ...                              |
| Home Catalogue Orders Offers Me  |
+----------------------------------+
```

Never show competitor/customer type price grids. If no applicable price exists, show “Contact Us” instead of an incorrect rate.

### M11 — Product detail / variants / quantity

```text
+----------------------------------+
| < Back                    [Cart] |
| [Actual product photograph]     |
| Product name                    |
| Bilingual description           |
| Quality / storage information   |
|                                  |
| Variant          [Select     v] |
| Purchase unit    [Configured  v]|
| Quantity         [ - ]  1 [ + ]  |
| Price            ₹ ... / unit   |
| Availability     Available      |
|                                  |
| [ Add to cart ]                  |
+----------------------------------+
```

Quantity/unit choices are configured by Super Admin. No general min/max purchase rule; quantity-based slabs may affect price. Actual weight may differ later for applicable products; customer must approve final price before payment.

### M12 — Cart

```text
+----------------------------------+
| Your cart                        |
| Deliver to [Address / PIN v]     |
|                                  |
| Product A   [unit / variant]     |
| [ - ]  2 [ + ]       ₹ ...      |
| Product B   [unit / variant]     |
| [ - ]  1 [ + ]       ₹ ...      |
|                                  |
| Coupon code [________] [Apply]   |
| Item subtotal           ₹ ...   |
| Discount                -₹ ...  |
| GST included            ₹ ...   |
| Total                   ₹ ...   |
|                                  |
| [ Continue to checkout ]         |
+----------------------------------+
```

Cart always refreshes live server prices. If a price changes, explain old/new line total and require the customer to accept the revised total before placing payment. No delivery/packing/time-slot/order-note fields.

### M13 — Checkout / confirm address and customer type

```text
+----------------------------------+
| Checkout                         |
| Customer type [Trader        v]  |
| Pickup location                  |
| [KPF central farm address]       |
| Customer details                 |
| Billing details / GSTIN          |
|                                  |
| Order summary                    |
| Items / discount / GST included  |
| Payable total             ₹ ...  |
|                                  |
| [ Place order ]                  |
+----------------------------------+
```

Address selector only offers registered addresses. The selected address/PIN and selected type are persisted to order. Customer type must be among the account's approved types.

### M14 — Order placed / pending approval

```text
+----------------------------------+
| Order submitted                  |
|                                  |
| Order #KPF-...                   |
| Status: Pending Approval         |
|                                  |
| Kunal Poultry Farms will review  |
| your order. Payment is due only  |
| after confirmation.              |
|                                  |
| [ View order ] [ Continue shop ] |
+----------------------------------+
```

Do not create a Razorpay payment order until management approval and the accepted final order amount.

### M15 — Order details / status timeline

```text
+----------------------------------+
| Order #KPF-...                   |
| Pending Approval                 |
|                                  |
| Placed       ✓ date / time       |
| Pending      ●                   |
| Confirmed    ○                   |
| Payment      ○                   |
| Processing   ○                   |
| Ready pickup ○                   |
| Collected    ○                   |
| Completed    ○                   |
|                                  |
| Items / quantity / total         |
| Pickup address                   |
| [ Invoice ] when issued          |
+----------------------------------+
```

Status names and timestamps are text. Disallowed delivery states are not rendered in Release 1.

### M16 — Final quantity/price acceptance

```text
+----------------------------------+
| Confirm final amount             |
|                                  |
| Requested quantity   10.0 kg     |
| Final measured       10.4 kg     |
| Rate                 ₹... / gram|
|                                  |
| Previous estimate     ₹ ...      |
| Final payable amount  ₹ ...      |
|                                  |
| [ Accept final amount ]           |
| [ Contact support ]               |
+----------------------------------+
```

Use only for weight-based products. Record final measurement by authorised Super Admin (as specified by PRD). Acceptance is bound to the exact quote version; a later price change invalidates it and requires a new acceptance.

### M17 — Payment method / Razorpay

```text
+----------------------------------+
| Complete payment                 |
| Order #KPF-...                   |
| Payable amount          ₹ ...    |
|                                  |
| [ Pay securely with Razorpay ]   |
| UPI / Cards / Netbanking /       |
| Wallet / EMI (where enabled)     |
|                                  |
| Payment is due in full.          |
+----------------------------------+
```

Razorpay component handles instrument details. The app must not collect/store card or UPI PIN data itself.

### M18 — Payment result

```text
+----------------------------------+
| Payment status                   |
| [Success / Pending / Failed]     |
| Order #KPF-...                   |
| Transaction reference            |
| Amount                  ₹ ...    |
|                                  |
| [ View order ]                   |
| [ Download receipt ]             |
+----------------------------------+
```

Display provider/client redirect status as “verifying” until backend confirmation. Pending result must not claim Paid. Poll a server status endpoint with backoff; backend webhook/reconciliation is authoritative.

### M19 — Cash collection confirmation

```text
+----------------------------------+
| Cash collection confirmation     |
| Invoice #...                     |
| Collected by [Marketing name]    |
| Amount                 ₹ ...    |
|                                  |
| Did you hand over this exact     |
| amount for this invoice?         |
| [ Confirm ]  [ Report a problem ]|
+----------------------------------+
```

Customer confirmation is separate from manager approval. The amount is immutable; GM/SA must approve or reject, and no request creator may self-approve.

### M20 — Orders and favourites

```text
+----------------------------------+
| Orders                           |
| [Current] [Past] [Favourites]    |
|                                  |
| #KPF...  Pending Approval        |
| Date / PIN / Total               |
| [ View details ]                 |
| --------------------------------|
| #KPF...  Completed               |
| [ Reorder ] [ Invoice ]          |
+----------------------------------+
```

Reorder rebuilds a fresh cart and revalidates the current product, availability, price, type and PIN; it must never replay a previous price snapshot as a current price.

### M21 — Offers / coupons

```text
+----------------------------------+
| Offers                           |
| Available to your account        |
|                                  |
| [Offer title]                    |
| Valid until ...                  |
| Terms / eligible products        |
| [ Copy code ]                    |
|                                  |
| Assigned personal offers         |
+----------------------------------+
```

Only show offers the current account/type/address is eligible for. Show restrictions before purchase; don't imply guaranteed savings when the offer has not been validated for cart.

### M22 — Invoice / customer statement

```text
+----------------------------------+
| Invoice / Statement              |
| Address: [Outlet / PIN]          |
|                                  |
| Invoice number / date            |
| Supplier legal/tax details       |
| Items / qty / UQC / HSN          |
| Taxable value / GST breakdown    |
| Total / payment status           |
|                                  |
| [ Download PDF ] [ Share ]       |
+----------------------------------+
```

Invoice and statement must be bilingual or language-selected where available; tax document fields must be accountant-approved. Customer ledger is per saved address/PIN.

### M23 — Notifications

```text
+----------------------------------+
| Notifications                    |
|                                  |
| Order approved        Today      |
| Payment received      Today      |
| Offer assigned        Yesterday |
| Support ticket update ...        |
|                                  |
| [ Mark all as read ]             |
+----------------------------------+
```

In-app notifications are the source of user-visible history. Push and email are delivery channels; sending a notification does not change business state.

### M24 — Support / statutory grievance

```text
+----------------------------------+
| Help & Support                   |
| [Create a support request]       |
| [Consumer grievance]             |
|                                  |
| Ticket #...  Open                |
| Ticket #...  Resolved            |
|                                  |
| Contact us [WhatsApp]            |
| Grievance Officer contact        |
+----------------------------------+
```

Consumer grievance must support complaint reference, a copy of recorded complaint, acknowledgement and redress clock. A “no returns” PRD decision must not block legally required remedy requests for defective/deficient/non-conforming goods.

### M25 — Account / addresses / language

```text
+----------------------------------+
| My account                       |
| Name / Business / Email          |
| Customer types                   |
|                                  |
| Saved addresses                  |
| [Main Shop – 455001]              |
| [Outlet – other PIN]              |
|                                  |
| Language [English / हिन्दी]      |
| Privacy / consent / Terms        |
| Password / Sign out              |
+----------------------------------+
```

Mobile/email/business name changes are not available through customer self-edit; route to support/management process according to PRD.

## 7.4 Management web application information architecture

Persistent admin shell:
- Left navigation with role-filtered modules; no menu item grants access by itself.
- Top bar: KPF logo, page breadcrumb, global search (permission-filtered), notification centre, language, profile/session.
- Main area: page title, explanatory sentence, primary action, filters, table/form, pagination, audit/context panel.
- Avoid endless dashboards: default to a task queue/action summary relevant to the role.

Role start pages:
- Super Admin: Business Progress.
- General Manager: Work Progress.
- Assistant Manager: Support Team Progress.
- Marketing Team: Sales Progress, own customer book and assigned PINs only.

### Admin screen inventory and wireframes

#### A01 — Management login and MFA

```text
+--------------------------------------------------------------+
| [KPF Logo]                                    Admin Portal    |
|                                                              |
|                    Management Sign in                        |
|             Email / Username [________________]              |
|             Password         [________________]              |
|             [ Sign in ]                                       |
|             MFA verification [________]                       |
|                                                              |
|        Password recovery | Security contact                   |
+--------------------------------------------------------------+
```

Separate management authentication realm/policy from customer. MFA required SA/GM; lockout, generic errors, anti-enumeration and audit required.

#### A02 — Role-specific dashboard

```text
+------------------+-------------------------------------------+
| KPF              | Business Progress / Work Progress         |
| Dashboard        | Date range [Today v] [Compare v]          |
| Orders           |                                           |
| Customers        | KPI selection [Manage widgets]            |
| Products         | +-----------+ +-----------+ +-----------+ |
| Inventory        | | Orders    | | Net sales | | Pending   | |
| Promotions       | +-----------+ +-----------+ +-----------+ |
| Payments/Ledger  |                                           |
| Reports          | Orders trend          Sales by type        |
| Tickets          | [Chart with labels and accessible table]  |
| Audit            | Action queue / exceptions                 |
| Settings         |                                           |
+------------------+-------------------------------------------+
```

The exact KPI library is configurable by Super Admin. Each role sees only permitted aggregates; AM masking and Marketing own-customer/PIN scope are enforced before aggregation.

#### A03 — User management list

```text
+--------------------------------------------------------------+
| Users                                      [Create user]      |
| [Role v] [Status v] [PIN v] [Search____________] [Filter]     |
|                                                              |
| Name       Username     Role       Status      Actions       |
| ...                                                        ...|
|                                                              |
| Bulk export unavailable unless explicitly authorised         |
+--------------------------------------------------------------+
```

GM cannot delete. Only fixed roles. One SA account maximum. Deactivate revokes sessions and locks assigned operations; delete requires reason and retention/anonymisation workflow.

#### A04 — Customer onboarding approval queue

```text
+--------------------------------------------------------------+
| Customer onboarding                         [Pending 12]     |
| [Pending] [Approved] [Rejected] [Email unverified]            |
|                                                              |
| Name | Business | Type | PIN | Submitted | Submitted by     |
|                                                              |
| [Review] [Approve] [Reject]                                  |
+--------------------------------------------------------------+
```

Review detail displays all mandatory fields, email verification, requested customer types, active location, consent/terms versions and duplicate indicators. Approval/rejection records GM username/name/ID/time/decision/remarks. Reject requires reason.

#### A05 — Customer detail / CRM

```text
+--------------------------------------------------------------+
| Customer: Asha Foods            Status: Active                |
| Profile | Types | Addresses | Orders | Ledgers | Audit         |
|                                                              |
| Approved types: [Restaurant] [Trader]                         |
| Marketing owner: user ...                                    |
| Addresses: PIN 455001 / ...                                  |
| Recent orders / spend / open support                           |
| [Edit allowed fields] [Deactivate]                             |
+--------------------------------------------------------------+
```

Marketing sees only own onboarded customers; GM/SA scope. The selected customer type is captured per order.

#### A06 — Geography master

```text
+--------------------------------------------------------------+
| Service Geography                         [Add State/District]|
| State > District > Taluka > Village/City > PIN                |
|                                                              |
| Dewas                                                        |
|  - Taluka A                                                   |
|     - Village A                                               |
|        - 455001  [Active]                                     |
|                                                              |
| [Edit] [Deactivate] [View affected customers/products]        |
+--------------------------------------------------------------+
```

SA only. Deactivation is blocked if pending orders exist; show affected addresses/users/Marketing assignments/products/carts before commit. Confirm cascade impact and log reason.

#### A07 — Marketing PIN assignment

```text
+--------------------------------------------------------------+
| Marketing coverage                                            |
| Marketing user [Select]                                       |
| Assigned PINs [455001 x] [Add PIN]                            |
| Effective from [date]  Effective to [optional]                |
| [Save assignment]                                             |
|                                                              |
| Assigned customers and performance                           |
+--------------------------------------------------------------+
```

Server enforces assignment in queries; assignment change logged, cannot grant global scope by manipulating client filters.

#### A08 — Product catalogue list

```text
+--------------------------------------------------------------+
| Products                                 [Create Product]     |
| [Category v] [Status v] [PIN eligibility v] [Search]         |
|                                                              |
| SKU | Name | Variants | Visibility | Availability | Version  |
| ...                                                          |
| Draft / Published / Scheduled / Hidden                        |
| [Edit] [Preview] [Publish]                                    |
+--------------------------------------------------------------+
```

#### A09 — Product editor (bilingual and variants)

```text
+--------------------------------------------------------------+
| Product editor                           Draft / v4           |
| Basic: SKU / category / name EN / name HI                     |
| Description EN [_______________________________]              |
| Description HI [_______________________________]              |
| Images [Upload] [Preview responsive crop]                     |
| Unit / measurement mode / weight support                     |
| Variants [Add variant] [Option name/value]                    |
| Eligibility: user types [x] / PINs [x]                         |
| Tax code / GST-inclusive toggle / legal info fields           |
| [Save draft] [Preview] [Publish now] [Schedule]               |
+--------------------------------------------------------------+
```

Super Admin controls; GM may edit permitted content but cannot publish where the permission matrix restricts it; base prices are edited and published separately by SA and GM (amended 2026-12-08, Q-02). Product must pass mandatory field and legal-data validation before publish.

#### A10 — Price matrix editor

```text
+--------------------------------------------------------------+
| Pricing matrix (Super Admin and General Manager)               |
| Product [ ] Variant [ ] PIN [ ] User type [ ] Class [ ]       |
| Quantity slab | Rate | Unit | GST included                    |
| 1–9           | ...  | kg   | Yes                              |
| 10+           | ...  | kg   | Yes                              |
| Effective from [datetime] Effective to [optional]             |
| [Save draft] [Preview affected customers] [Publish/Schedule]  |
+--------------------------------------------------------------+
```

Show conflict/overlap validation and impact preview. Only SA and GM can create, edit or publish base price (amended 2026-12-08, Q-02); AM reads. Price history visible and immutable. No customer-specific base-price override.

#### A11 — Promotion / coupon builder

```text
+--------------------------------------------------------------+
| Promotions & coupons                       [Create campaign]  |
| Name / discount type / code / languages                       |
| Eligibility: new/existing / type / customer / PIN / products  |
| Quantity slabs / minimum conditions / stack priority          |
| Start/end / usage caps / per-user limits                      |
| [Validate rules] [Preview] [Publish]                            |
+--------------------------------------------------------------+
```

No default discount cap, expiry or usage limits are silently assumed. Require explicit config and a preview before publish.

#### A12 — Advertisement manager

```text
+--------------------------------------------------------------+
| Advertisements                             [Create banner]     |
| Image [Upload] [Mobile preview] [Hindi/English alt text]      |
| Placement: Home top banner                                   |
| Target customer types / individual user / PIN / date          |
| Priority / active period / click destination                  |
| [Preview] [Publish now] [Schedule] [Pause]                    |
+--------------------------------------------------------------+
```

One active banner is the Release 1 display decision. Responsive crop preview is mandatory; do not impose arbitrary image aspect ratio in business UI. Secure platform upload caps still apply.

#### A13 — CMS and brand settings

```text
+--------------------------------------------------------------+
| App content & branding                                        |
| Screen/content key [Select]                                   |
| English text [_______________________________]                |
| Hindi text   [_______________________________]                |
| Logo [Upload]  Theme tokens [Brand settings]                  |
| [Save draft] [Preview mobile] [Publish]                        |
+--------------------------------------------------------------+
```

Native launcher icon/splash screen changes require a new app build; CMS cannot claim to change compiled native assets immediately.

#### A14 — Inventory overview

```text
+--------------------------------------------------------------+
| Central inventory                                             |
| Location: KPF Central Farm                                    |
| [Search] [Product category] [Low stock]                       |
| Product | On hand | Available | Unit | Last movement          |
| ...                                                          |
| [Stock receipt] [Stock count] [Adjustment request]            |
| Movement history / Reconciliation                             |
+--------------------------------------------------------------+
```

No reservations; reserved is always zero in Release 1. No batch, expiry or return controls. Block negative stock by default.

#### A15 — Order queue

```text
+--------------------------------------------------------------+
| Orders                                                       |
| [Pending approval] [Payment pending] [Processing] [Pickup]   |
| [Date] [PIN] [Customer] [Status] [Search]                     |
| Order | Customer | Type | PIN | Total | Status | Age          |
| ...                                                          |
+--------------------------------------------------------------+
```

Default queue surfaces after-hours orders and aging pending approvals. Marketing sees only its own customers' related orders and permitted fields.

#### A16 — Order detail / approve / pickup

```text
+--------------------------------------------------------------+
| Order #KPF-...       Pending Approval                         |
| Customer / type / registered address / PIN                    |
| Lines: product / variant / qty / current rate / amount        |
| Inventory availability / central location                     |
| Price changed? [diff] [recalculate]                           |
| [Approve] [Reject with reason] [Hold]                          |
| After approval: actual weight / final price / consent         |
| Payment status / invoice                                      |
| [Ready for pickup] [Collected] [Complete]                     |
| Audit & status history                                        |
+--------------------------------------------------------------+
```

Approval and state-transition controls shown only to SA/GM. Do not allow browser-side state editing. Actual weight entry restricted to SA by current PRD; use measured quantity and unit audit fields.

#### A17 — Payments and cash approvals

```text
+--------------------------------------------------------------+
| Payments / Cash approvals                                     |
| [Razorpay reconciliation] [Pending cash] [Failed] [Mismatch]  |
| Invoice | Customer | Collector | Amount | Customer confirm    |
| ...                                                          |
| [Approve exact amount] [Reject + reason]                      |
+--------------------------------------------------------------+
```

Approver cannot edit amount. No self-approval, except that counter cash entered by Super Admin has no approval step (amended 2026-12-08); the Super Admin later types the bank transaction number against it. Razorpay status must be independently verified; marketing identity is immutable in cash record.

#### A18 — Refunds

```text
+--------------------------------------------------------------+
| Refunds (Super Admin only)                                    |
| Original invoice / payment / reason / amount                  |
| Provider status / available refundable amount                |
| [Re-authenticate] [Execute refund]                            |
| Refund history (append-only)                                  |
+--------------------------------------------------------------+
```

Refund API must enforce original transaction limit, idempotency and provider confirmation. Never edit the original payment ledger entry.

#### A19 — Customer ledger / statements

```text
+--------------------------------------------------------------+
| Ledgers                                                      |
| Customer [Search] Address/PIN [Select]                        |
| Opening balance / debit / credit / current balance            |
| Date | Reference | Description | Debit | Credit | Balance     |
| ...                                                          |
| [Export Excel – SA only]                                      |
+--------------------------------------------------------------+
```

One statement per registered delivery address/PIN; optional consolidated statement only if SA enabled and rights scope allows. Supplier opening-balance history only, no supplier master/procurement.

#### A20 — Dashboard KPI library and reports

```text
+--------------------------------------------------------------+
| Dashboard settings                                            |
| Available KPIs (role permitted)                               |
| [x] Orders today [x] Net sales [ ] Avg order value            |
| [x] Pending approvals [ ] Sales by PIN                        |
| [ ] Stock exceptions [x] Coupon usage                         |
| [Save selection]                                               |
| Reports: Monthly sales / Yearly sales / Export                 |
+--------------------------------------------------------------+
```

KPI list is curated by developer/SA; users select permitted widgets by checkbox. Never let user submit SQL, Mongo aggregation or arbitrary formula expressions.

#### A21 — Tickets and escalation

```text
+--------------------------------------------------------------+
| Support tickets                           [New ticket]       |
| [Status] [Priority] [Assigned to] [Search]                    |
| ID | Subject | Raised by | Assigned | SLA | State             |
| ...                                                          |
| Detail: conversation / reassignment / escalation / reopen     |
+--------------------------------------------------------------+
```

States, priority, SLA clocks and escalation rules are configurable by SA; do not activate SLA automation until settings are complete.

#### A22 — Notification templates

```text
+--------------------------------------------------------------+
| Notification templates                                        |
| Channel [In-app | Push | Email]                               |
| Event [Order approved v] Language [English v]                  |
| Subject / body / approved placeholders                        |
| [Send test] [Save draft] [Publish]                              |
+--------------------------------------------------------------+
```

WhatsApp Business API is excluded; WhatsApp icon opens click-to-chat only. SMS is not used (owner 2026-12-07, D-0041), so no SMS sender ID or DLT registration is needed.

#### A23 — Audit viewer

```text
+--------------------------------------------------------------+
| Audit log (SA, GM, AM read; export SA only)                   |
| [Actor] [Action] [Module] [Target] [Date] [Search]            |
| Time | Actor | Action | Target | Request ID                   |
| [Open immutable event detail]                                 |
| [Export signed / watermarked file]                            |
+--------------------------------------------------------------+
```

No edit/delete action, including for SA. Audit export creates another audit event.

#### A24 — Import / export centre

```text
+--------------------------------------------------------------+
| Data import / export                                          |
| Download template [Customers] [Products] [Prices] [Stock]     |
| Upload CSV/XLSX [Choose file]                                 |
| Validation summary: valid rows / rejected rows                |
| [Download row errors] [Dry run] [Commit import]                |
| Import history / rollback or compensating correction          |
+--------------------------------------------------------------+
```

Only SA commits sensitive imports. File scanning, row limits, type validation and dry-run are mandatory. Never accept formula-bearing workbook exports without neutralising spreadsheet formula injection.

#### A25 — Settings and policy controls

```text
+--------------------------------------------------------------+
| Platform settings                                             |
| Business details / invoice series / GST                       |
| Business hours / closure dates / same-day cut-off             |
| Advance-order settings / pickup address                       |
| Coupon / notification / ticket SLA settings                  |
| Permission matrix / masked fields                             |
| Security / session / export / retention settings              |
| [Save version] [Review changes] [Publish]                      |
+--------------------------------------------------------------+
```

Critical settings use re-authentication, versioning, impact preview and immutable audit. No change may create a hidden permission bypass.

---

# 8. Development plan and delivery governance

## 8.1 Delivery strategy

The PRD requests a single-shot Release 1 production launch. The project should therefore use staged internal delivery (requirements freeze, UX validation, architecture, module increments, integration, alpha, UAT, security verification, production readiness) but only one agreed public production launch. Staging milestones are not partial public releases.

**Indicative estimate:** 24–28 calendar weeks from formal kickoff with a stable 9–11-person delivery team and timely business decisions. This is a planning estimate, not a commitment; the current user/order volume is unknown, and external approvals/provider onboarding can move the critical path. The estimate includes full Release 1 admin modules, mobile app, payment/ledger, audit, testing and production handover.

## 8.2 Recommended delivery team

| Role | Suggested allocation | Main responsibility |
|---|---:|---|
| Project Manager / Business Analyst | 1 FTE | Scope, requirements traceability, sprint plans, risk, stakeholder decisions and acceptance |
| Product / UX Designer | 1 FTE initially, then 0.5 | Research, design system, prototypes, accessibility, mobile/admin screen design |
| Technical Architect / Lead | 1 FTE | Architecture, code standards, threat model, schema/API governance, technical reviews |
| React Native Developers | 2 FTE | Android/iOS app, state handling, secure storage, native build/release |
| Next.js Web Developer | 1–2 FTE | Admin portal, BFF session, responsive UI, role-based screens |
| Node.js / Express Developers | 2 FTE | API, modules, payments, business logic, Mongo transactions |
| QA Automation / Manual Tester | 1–2 FTE | Test plan, automation, Alpha, regression, UAT support, evidence |
| DevSecOps / Cloud Engineer | 0.5–1 FTE | AWS, CI/CD, secrets, logs, backups, deployments and security tooling |
| Security Reviewer | 0.25–0.5 FTE | Threat modelling, security verification, findings/remediation review |

Some roles may be combined in a small team, but project management, architecture/security review and QA sign-off must remain identifiable. Developers must not self-approve all their own security-sensitive work.

## 8.3 Phased plan and exit criteria

| Phase | Indicative duration | Activities | Required exit evidence |
|---|---:|---|---|
| 0. Kickoff / scope baseline | 1 week | Confirm v2.0 PRD, RACI, business owner, access, account ownership, configuration dependencies, legal adviser contacts | Signed scope baseline, decision log, risk log, acceptance criteria owner |
| 1. Discovery closure / workflow detail | 1–2 weeks | Validate order, stock, pricing, tax, coupon, notification, ticket and consent state transitions; confirm FSSAI/legal classification | Approved workflow diagrams, state tables, fields dictionary, business rules and launch checklist |
| 2. UX research / wireframes / design system | 2–3 weeks (overlaps phase 1) | Interview actual customer/Marketing/GM users; test low-fi flows; produce hi-fi design system and bilingual layouts | Prototype usability sign-off, WCAG checklist, approved assets and translation glossary |
| 3. Architecture / schema / API contracts | 2 weeks | Final threat model, Mongo validators/indexes, OpenAPI, event/outbox model, IAM/network and deployment design | Architecture Decision Records, schema review, OpenAPI review, threat model approved |
| 4. Platform foundation | 2–3 weeks | Repositories, CI/CD, lint/test policy, auth, sessions, RBAC, geo master, audit, notification outbox, environments | Secure skeleton deployed to dev/staging, access tests, audit pipeline, backup test |
| 5. Catalogue, pricing and inventory | 3–4 weeks | Category/product/variant, publish workflow, bilingual CMS, price matrix/slabs, central stock, adjustment/reconciliation | Price resolution test matrix, inventory atomicity tests, admin screen acceptance |
| 6. Customer mobile and onboarding | 3–4 weeks (overlaps phase 5) | Sign-up, email verification, pending approval, multiple addresses/types, catalogue/cart, language, WhatsApp, offers | End-to-end customer onboarding and catalogue tests on Android/iOS |
| 7. Orders, payment, cash, invoice, ledger | 4–5 weeks | Approval flow, reprice/consent, Razorpay, webhook, cash confirmation, refund, stock deduction, invoice and ledger | Full payment/cash/order reconciliation test suite; negative race tests pass |
| 8. Admin modules and analytics | 3–4 weeks (overlaps phase 7) | Dashboard/KPIs, users, campaigns, ads, support tickets, reports, import/export, audit viewer | Role scope matrix passes positive/negative tests; report reconciliation signed |
| 9. System integration / QA / Alpha | 2–3 weeks | Functional, regression, API, accessibility, 100-user performance, security, payment sandbox and backup/restore | Traceability matrix, Alpha report, security score >=9/10, 0 open critical/high |
| 10. Business UAT / remediation | 2 weeks | Super Admin UAT, marketing/customer pilot in controlled test environment, defect fixes and retest | Signed UAT, open low/medium exceptions formally accepted, launch configuration complete |
| 11. Production readiness / go-live | 1 week | Store submission, production infra, account setup, secrets, backup, cutover, training, deployment and smoke tests | Go-live checklist signed; store approval; production smoke tests; handover |

Phases overlap only where interfaces are frozen and testable. Avoid parallel development against unstable data/API contracts.

## 8.4 Sprint cadence and governance

Recommended two-week sprints:
- Sprint planning ties each story to PRD requirement IDs and test acceptance criteria.
- Daily engineering stand-up; weekly business decision review.
- Sprint demo to Super Admin using staging, with realistic seeded data.
- Retrospective and risk/dependency update at each sprint end.
- Every schema/API/design change is versioned and reviewed.
- Change requests are logged with effort/risk, impacted modules, migration plan and written approval.

Decision owners:
- Super Admin: business rules, prices, permissions, legal details, launch sign-off.
- General Manager: operational workflows, customer approvals, promotions and staff acceptance.
- Accountant/tax adviser: GST classification, HSN/rates, invoice sequence and financial posting.
- FSSAI/legal adviser: food activity/product licensing and consumer/e-commerce applicability.
- Technical Architect: architecture, security patterns, API/schema contracts.
- QA lead: test evidence and release recommendation.

## 8.5 Definition of Ready (DoR)

A story is ready for development only if it has:
- Business purpose and requirement ID.
- Role(s) and permission scope.
- Valid/invalid state transition rules.
- Data fields, validation and privacy classification.
- API request/response and error contracts.
- Wireframe and bilingual copy where user-facing.
- Audit event requirements.
- Acceptance criteria including security-negative tests.
- Dependencies/provider configuration identified.

## 8.6 Definition of Done (DoD)

A story is done only when:
- Code is JavaScript/JSX; no TypeScript added.
- Peer review and architecture/security review completed for sensitive changes.
- Unit/integration/API tests pass; no unapproved critical dependency vulnerabilities.
- RBAC/BOLA/BFLA negative tests pass.
- Audit logging and idempotency implemented where applicable.
- Error/loading/empty states and English/Hindi rendering complete.
- Accessibility checks pass for applicable components.
- API/DB documentation and migration/index updates are committed.
- SAST/SCA/secrets scans pass and findings are triaged.
- Staging deployment and reviewer demonstration are successful.

## 8.7 Release acceptance gates

Do not publish the mobile apps or enable live payments until all gates pass:
1. Super Admin signs off final scope and UAT.
2. Legal/FSSAI/GST pre-production checklist is approved by qualified advisers.
3. All production business settings, real product prices and serviceability are entered by Super Admin.
4. Razorpay merchant KYC/live account and webhook secret are configured by Business Owner.
5. No test data, sample price, fake customer, placeholder legal copy or developer credential is present in production.
6. All Release 1 P0/P1 workflows pass end-to-end.
7. No open Critical/High security or privacy issue.
8. Project security score >=9/10 with evidence.
9. Payment webhook, cash approval, ledger posting and stock deduction race tests pass.
10. UAT, alpha, regression, cross-device, API and accessibility reports are accepted.
11. Encrypted daily backup is enabled; sample restore is successful; CERT-In logging/time controls are configured where applicable.
12. Store listing, privacy disclosures, screenshots, support/grievance contact, app signing and store policies are approved.
13. Handover and three-month warranty/support plan are documented.

---

# 9. Detailed test and quality plan

## 9.1 Test pyramid

| Level | Coverage | Example |
|---|---|---|
| Unit | Pure functions and domain rules | price resolver, GST inclusive split, slab selection, order state machine, role policy |
| Repository/integration | Mongo constraints, transactions and indexes | duplicate user, atomic stock decrement, invoice sequence, audit insert |
| API contract | OpenAPI validation and auth | invalid body, expired token, missing scope, idempotency replay |
| Component/UI | Mobile and web form/interaction | Hindi label overflow, error association, disabled buttons and table filters |
| End-to-end | Critical real user workflows | registration to approval to order to payment to pickup and invoice |
| Security | Threat model/control evidence | BOLA, role escalation, webhook replay, stored XSS, file upload, token theft scenario |
| Performance | Target load and latency | 100 concurrent users, catalogue, search, dashboard, order submit |
| Operational | Backup, recovery, logging | restore, failed worker retry, alert/incident handling |

## 9.2 Mandatory end-to-end scenarios

1. Customer registers with valid service PIN, verifies email, accepts consent and remains Pending Approval.
2. GM reviews all fields and approves; approval log contains user identity and timestamp.
3. Rejected customer cannot access catalogue/order; SA override path is audited.
4. Marketing assisted onboarding uses a one-time customer hand-off; Marketing cannot edit after submission.
5. Account with Trader + Restaurant selects one type per order; correct type/PIN price is used.
6. Inactive/unserviceable PIN blocks registration and new orders; pending orders prevent geography deactivation.
7. Product draft with missing Hindi/mandatory fields cannot publish where fields required.
8. Only Super Admin and General Manager can create, edit or publish base prices (Assistant Manager reads; amended 2026-12-08); Marketing cannot query other Marketing users' customer/order/ledger data.
9. Price changes in a cart/order update live estimate; the customer sees old/new and accepts current exact total before payment.
10. Quantity slab and coupon stacking use server-selected priority and cannot be bypassed by client payload manipulation.
11. Same product with count/weight units calculates using Decimal128/scaled integer; invalid unit conversion is rejected.
12. Order after hours awaits next-morning review; no auto-accept.
13. Customer edit/cancel is allowed only before payment.
14. Razorpay payment initiated only after approval; client redirect cannot mark paid.
15. Valid webhook posts exactly once; invalid signature rejected; duplicate/out-of-order event doesn't duplicate ledger/stock.
16. Concurrent payment capture for last units: only one stock deduction succeeds; other order enters stock exception/refund queue.
17. Cash request amount immutable, invoice-bound, customer-confirmed, Marketing collector visible, GM/SA approval required for Marketing requests and no self-approval possible (counter cash entered by Super Admin needs no approval; amended 2026-12-08).
18. Failed/pending Razorpay status is reconciled by backend, not by frontend assumptions.
19. SA refund is recorded as separate provider/ledger reversal; original payment remains intact.
20. Per-address customer ledger balances reconcile to posted invoices, payments and refunds.
21. Customer can download GST-compliant invoice after tax adviser-approved configuration.
22. Ticket reassignment/reopen/SLA configurations are respected; notification retries don't duplicate ticket actions.
23. Audit logs show actor, role, request, target, before/after, approval and IP/device as available; no edit/delete route exists.
24. Deactivation revokes sessions and blocks new access; retained business records remain available to authorised roles.
25. Import dry-run catches duplicates and bad PIN/product IDs; only authorised SA commits.
26. Export is scoped, watermarked where required, short-lived and audited; spreadsheet formula injection is neutralised.
27. User toggles English/Hindi and dark mode across supported devices; all screen states remain readable.
28. Consumer grievance can be logged, acknowledged and tracked; the configured response deadline is visible to responsible staff.

## 9.3 Security abuse-case tests

- Directly call `/admin/pricing/rules` as General Manager and Marketing: expected 403.
- Change `customerId`, `orderId`, `ledgerId`, `pinCodeId` in requests: must not access another account's data.
- Change `role`, `accountStatus`, `approved`, `paymentStatus`, `amountPaise`, `stockQty`, `customerTypes`, or `createdByMarketingUserId` in request body: rejected/ignored according to explicit endpoint contract.
- Replay Idempotency-Key for order/payment/cash/refund: no duplicate business record.
- Replay same Razorpay event ID: no duplicate ledger/stock entry.
- Try HMAC with parsed/re-serialised body: reject; only raw body accepted.
- Upload SVG/HTML/polyglot/oversized file or spoof MIME: quarantine/reject; no public serving.
- Attempt NoSQL injection via filters/search; API accepts only allowlisted field names/operators.
- Access deactivated account with previously issued access/refresh token: denied/revoked.
- Export large ledger dataset as Marketing user for unrelated customer: denied.
- Attempt self-approval for cash/stock adjustment: denied.
- Attempt to delete/update audit record with SA identity: database permission denies.

## 9.4 Performance test shape

Test at 100 concurrent authenticated users and a realistic mix of catalogue browsing, address resolution, price quotes, cart updates, order creation, admin queues, dashboards and payment status polling. Use the PRD v2.0 targets:
- API read p95 <= 800 ms excluding third-party latency.
- API write p95 <= 1.5 s excluding third-party latency.
- Standard mobile screen/catalogue load <= 3 s on the agreed mid-range device/4G profile.
- Admin dashboard <= 3 s for standard ranges.
- Standard monthly/yearly report <= 5 s for agreed baseline volume; larger exports async.
- Web Core Web Vitals good thresholds: LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1 at 75th percentile where field data exists.

The 100-user design point is the only known business load target. Expected order counts and data growth are not known, so report assumptions and test-data volumes in the report; do not claim unlimited scale.

---

# 10. Deployment, data operations and support

## 10.1 Environments

| Environment | Purpose | Data policy |
|---|---|---|
| Local | Developer work | Synthetic data only; no production secrets |
| CI | Lint/unit/integration and dependency scanning | Ephemeral databases/fixtures |
| Development | Shared integration | Synthetic and masked data |
| Staging/UAT | Business review, regression, payment sandbox | Masked/import test data; Razorpay test mode |
| Production | Live customers/payments | Production-only secrets, access and data |

No developer should use direct production database credentials for routine development. Use audited break-glass access with time limit and Business Owner approval when unavoidable.

## 10.2 Infrastructure as code and CI/CD

- Provision networking, ECS, ALB, WAF, S3, KMS, Secrets Manager, queues, log archive, backup policy and IAM using reviewed infrastructure-as-code.
- Branch protection: mandatory PR review, no direct production branch push, signed commits/release tags where supported.
- Pipeline gates: format/lint, unit/integration, SAST, SCA/license scan, secret scan, container scan, IaC scan, OpenAPI lint and build attestation.
- Separate deploy permissions from application runtime roles.
- Secrets are injected at runtime from Secrets Manager; `.env.example` contains names only, never values.
- Blue/green or rolling deployment with health check and rollback. Mongo migrations must be backward-compatible (expand-and-contract) and have a tested rollback/compensation path.
- Mobile releases use signed artifacts; keys stored in controlled secret/key vault, not developer laptops/repository.

## 10.3 Database operation

- Private endpoint only; security-group allowlist limited to application tasks and approved administration hosts.
- Distinct MongoDB service user per application role; read-only/report principal where possible.
- Enforce TLS; encryption at rest; key rotation policy; backups encrypted.
- Slow-query monitoring and index review; no unbounded aggregation on hot paths.
- Test replica failover and transaction retry logic.
- Daily encrypted backup; recommended 30 daily restore points, quarterly restoration test and documented restore runbook.
- Database administrator actions are logged and access reviewed.

## 10.4 Files and media

1. Client uploads directly to a short-lived pre-signed quarantine location with a constrained object key/content length.
2. API verifies upload intent and owner; client cannot choose arbitrary bucket path.
3. Worker checks extension, signature, MIME, dimensions and byte size; re-encodes image to safe raster format and strips EXIF metadata where appropriate.
4. Malware scan where available; quarantined files are inaccessible publicly.
5. Only approved images are copied/moved to private published-assets prefix.
6. Serving uses CDN origin access or short-lived signed URLs; direct bucket access remains blocked.

## 10.5 Logs, retention and operations

- Store application audit records separately from infrastructure/security logs.
- Ensure CERT-In rolling 180-day log retention in India where applicable.
- Plan for DPDP Rules Rule 6 security safeguard logs and associated personal data retention (one year) when the corresponding provision becomes effective; Rule 8(3) also requires minimum one-year retention for specified processing logs after its effective date, subject to statutory requirements and counsel's interpretation. DPDP Rules' main relevant provisions are phased to 13 May 2027 under the commencement clause; prepare before that date. [DPDP Rules Gazette](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf).
- Retention is record-specific. GST financial records can have longer statutory retention periods; use the accountant-approved retention matrix.
- Although the PRD intentionally does not request a full monitoring/SLA/DR programme, minimum production security alerting and incident escalation are necessary to protect accounts/payment/data. Agree named recipients and response responsibility before go-live.

## 10.6 Incident response runbook (minimum)

1. Detect and classify suspected account takeover, payment integrity incident, data breach, malware upload, privilege abuse or data exfiltration.
2. Preserve logs and evidence; record UTC/IST timestamp, request IDs, affected principals and systems.
3. Contain: revoke tokens, disable compromised account/key, block WAF pattern/IP as appropriate, pause affected workflow or payment webhook if integrity uncertain.
4. Assess scope and applicable CERT-In/DPDP/customer notification obligations with the designated legal/security Point of Contact.
5. For CERT-In covered incident, follow applicable six-hour reporting timeline. For DPDP personal-data breach, follow the applicable Board/data-principal intimation requirements and timelines in force at the time.
6. Recover from clean deployment/backup; verify payment/ledger/stock invariants before reopening order/payment processing.
7. Complete root-cause analysis, remediation, control update and retest; close only with evidence.

## 10.7 Warranty and handover

The PRD specifies a three-month warranty/support period after agreed production handover. The commercial agreement must define included defect fixes vs new features, service hours, severity/response targets, escalation contact, maintenance responsibility and third-party provider support. Deliver:
- Source code and repository ownership transfer.
- Mobile signed bundles/archives and store submission artifacts.
- Admin web and backend deployment artifacts.
- Architecture diagrams, Mongo schema/index/validation docs, OpenAPI and integration docs.
- CI/CD and infrastructure-as-code, with secrets excluded.
- Test reports, security scorecard, scan evidence and remediation log.
- Backup/restore and incident runbooks.
- Super Admin / GM / Marketing manuals and training.
- Asset/font licence information and design source files.
- Provider list, subscription/billing ownership and credential transfer using a secure vault process.

---

# 11. Risks, decisions and pre-build clarifications

The PRD baseline is unusually detailed but several implementation-level items must be decided during Phase 0–2. Do not silently assume these values.

| ID | Risk / decision | Recommended action / owner |
|---|---|---|
| R-01 | FSSAI licence classification for inventory/e-commerce sales | Legal/FSSAI adviser confirms required central/state licences and product display fields before listing live product |
| R-02 | Customer returns excluded but consumer protection requires grievance/remedy for eligible defective/non-conforming goods | Implement grievance and legally required remedy/refund path; legal counsel approves policy before launch |
| R-03 | Only one operational farm/location in Release 1 despite historical four-farm discovery | Super Admin confirms physical pickup/stock location and opening stock data before migration |
| R-04 | No reservations means paid order may find stock depleted | Atomic stock deduction; stock exception queue; partial fulfilment/backorder or refund process; test race condition |
| R-05 | No expiry/batch tracking but food products may have mandatory food information/date/traceability rules | FSSAI adviser validates per product; add legally required fields through approved configuration or scope change |
| R-06 | Weighed goods and per-gram pricing | Define scale/manual workflow, rounding, rate units, customer acceptance; PRD says SA enters weight |
| R-07 | GST-inclusive display and tax-invoice correctness | Accountant confirms GST registration, HSN, rates, supply place, invoice fields and series |
| R-08 | Email-only verification without mobile OTP | Apply strong email verification, password controls and risk protections; assess customer recovery and fraud exposure |
| R-09 | One Super Admin account | Define secure account-recovery/continuity process without hidden backdoor or shared credential |
| R-10 | No dedicated DR or formal uptime objective | Business has accepted scope omission; document outage risk and approve minimal recovery objective before go-live |
| R-11 | Provider/Email/Push costs | Business opens and owns required accounts; templates approved before testing (SMS and DLT registration dropped, D-0041) |
| R-12 | Unclear legal entity name, GSTIN, FSSAI licence and grievance officer | Must be supplied by Business Owner; block public launch until correct legal display data exists |
| R-13 | No customer order volume estimate | Confirm 100 concurrent test design point and scale/index review after pilot metrics |
| R-14 | Single-shot production launch | All modules complete and UAT-approved together; no hidden “phase 1” omission of Release 1 modules |
| R-15 | Management role permissions are broad and General Manager can alter permissions | Apply audit, no-self-approval, least-privilege presets and periodic permission review |
| R-16 | Font/platform compatibility | Test Noto fonts on all target devices; package fonts under OFL and verify licence/attribution |

## 11.1 Decisions that must not be hard-coded

Super Admin-controlled values must be stored as versioned settings: price rules, quantity slabs, variants, units, categories, eligible types/PINs, advance-order windows, same-day cut-offs, closure days, ticket states/priorities/SLAs, coupon requirements, dashboard KPI selection, invoice series, tax/product codes, low-stock thresholds, app logo/theme, language content, banner targeting and pickup location.

Security caps are different: Super Admin may tune business policy within platform security bounds, but cannot disable password hashing, TLS, webhook signature verification, immutable audit, server-side authorisation, secure uploads, secret handling, no-self-approval, payment idempotency or mandatory legal disclosures.

---

# 12. Requirements traceability and acceptance mapping

The implementation backlog must link every user story and test case to the PRD v2.0 requirement groups. Minimum traceability categories:

| PRD area | Architecture / data | API | Wireframe | Test evidence |
|---|---|---|---|---|
| User hierarchy / RBAC | `users`, role policies, scopes, sessions, audit | Auth, `/admin/users`, permissioned module routes | A01–A05, A23 | RBAC positive/negative/BOLA matrix |
| Registration / addresses | customer profiles, addresses, geo, consents | `/auth/customer/register`, customer and onboarding routes | M02–M07, M25, A04–A06 | verification, consent, approval, inactive PIN |
| Catalogue / prices | products, variants, units, price rules/history | `/catalogue`, `/admin/catalogue`, `/admin/pricing` | M09–M11, A08–A10 | visibility, variant, price, slab and publish tests |
| Cart / orders | carts, orders, state events, invoice snapshots | `/cart`, `/orders`, `/admin/orders` | M12–M16, A15–A16 | status machine, repricing, edits, stock exception |
| Payments / cash / refund | payment attempts, webhook, cash request, refund | payment, webhook, cash and refund routes | M17–M19, A17–A18 | signature, idempotency, no self-approval, refund |
| Inventory / ledger | balances, movements, accounts, entries | inventory and ledger routes | A14, A19 | atomic stock, reconciliation and financial balance |
| Promotions / CMS / ads | coupon, redemption, CMS, ad campaigns/assets | coupon, CMS and ads routes | M21, A11–A13 | target eligibility, stack priority, publish/preview |
| Reports / support / notifications | KPI, ticket, notification/outbox | dashboard/report/ticket/notification routes | M20, M23–M24, A02, A20–A22 | role-scoped data, SLA, retries, localisation |
| Legal / audit / imports | consent, audit, import/export, settings | consent, grievance, audit and data jobs | M05, M24, A23–A25 | notice version, grievance clock, export, audit immutability |

Each requirement must have a unique ID in the project tracking system. A PRD requirement is not “complete” based only on a screenshot or developer statement; it requires passing test evidence and, for business workflows, Super Admin/GM acceptance.

---

# 13. Final architecture decisions and approval checklist

## 13.1 Recommended architecture decisions to approve

1. Modular monolith for the API; separate web, API and worker deployables, shared repository/contracts.
2. AWS Mumbai deployment; private MongoDB replica-set/managed MongoDB; no public database access.
3. Next.js Admin BFF with secure HTTP-only cookie sessions; React Native uses secure refresh-token storage.
4. MongoDB transaction + outbox pattern for financial/stock/order state.
5. Integer paise for money; Decimal128/scaled decimal quantities and decimal arithmetic for weights/rates.
6. Strict domain command APIs, no generic CRUD for sensitive entities; OpenAPI 3.1 maintained in CI.
7. Immutable order price/tax snapshots, invoice snapshots, ledger entries, inventory movements and audit events.
8. Razorpay raw-body HMAC webhook validation, event-ID dedupe and authoritative reconciliation.
9. OWASP ASVS 5.0 L2 / MASVS 2.1 / MASTG 2.0 verification baselines.
10. Low-fidelity user-tested wireframes → hi-fi design system → production screens; no AI-template visual shortcuts.

## 13.2 Super Admin pre-kickoff checklist

- [ ] Approve architecture and stack constraints; confirm no TypeScript.
- [ ] Confirm physical central farm / pickup address and initial inventory location.
- [ ] Confirm legal entity name, address, GSTIN and accountant contact.
- [ ] Obtain legal/FSSAI advice on e-commerce FBO and food-product licensing.
- [ ] Approve Terms, Privacy Notice, consent copy, grievance contact and consumer remedy policy.
- [ ] Confirm GST/HSN and invoice series with accountant.
- [ ] Provide Super Admin owner email for secure initial setup.
- [ ] Create/own AWS, MongoDB, Razorpay, Play Store, Apple Developer, email/push and domain accounts.
- [ ] Provide product, variants, units, categories, price matrix, quantity slabs and opening stock.
- [ ] Configure 455001 and any other serviceable PIN codes; assign Marketing PINs.
- [ ] Approve mobile/admin prototype after task-based user testing.
- [ ] Sign API/schema version and data migration plan.
- [ ] Approve backup retention, incident contact, production support owner and minimal security alerting.

## 13.3 Sign-off record

| Role | Name | Approval state | Date | Notes |
|---|---|---|---|---|
| Business Product Owner / Super Admin | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | |
| General Manager | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | |
| Finance / Tax Adviser | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | GST and invoices |
| Legal / FSSAI Adviser | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | E-commerce FBO, food and consumer obligations |
| Technical Architect | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | Architecture/schema/API |
| Security Reviewer | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | Threat model/security scorecard |
| QA Lead | TBC | Approved by owner instruction (assumed; no signature) | 2026-12-07 | Test plan/traceability |

**Document status:** Technical implementation blueprint v1.0. Ready for architecture and design review, not a production certification or legal opinion. Build may start on non-production foundation work once scope/technical choices are approved; production go-live remains conditional on legal, tax, security, QA and UAT gates.

---

# 14. External sources checked (1 December 2026)

1. **Digital Personal Data Protection Rules, 2025**, Gazette of India, 13 November 2025. Phased commencement and Rules 3/6/7/8 notice, safeguards, breach notification and retention provisions: https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf
2. **CERT-In Directions under IT Act Section 70B**, 28 April 2022: six-hour incident reporting, NTP sync, designated Point of Contact and rolling 180-day India logs: https://cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf
3. **Consumer Protection (E-Commerce) Amendment Rules, 2026**, Gazette of India, 9 September 2026, effective 1 January 2027: https://egazette.gov.in/WriteReadData/2026/276125.pdf
4. **Consumer Protection (E-Commerce) Rules, 2020**, including inventory e-commerce disclosures, grievance and defect/non-conformity remedies: https://thc.nic.in/Central%20Governmental%20Rules/Consumer%20Protection%20%28E-Commerce%29%20Rules%2C%202020.pdf
5. **FSSAI Licensing and Registration of Food Business Regulations / e-commerce FBO provisions**: https://www.fssai.gov.in/upload/uploadfiles/files/L-and-R%20oper%20content_merged.pdf
6. **CBIC GST Tax Invoice Rules / Rule 46**: https://cbic-gst.gov.in/gst-invoice-rules.html
7. **Razorpay webhook validation guidance**: https://hdfcbank-collectnow-docs.razorpay.com/webhooks/validate-test/
8. **OWASP ASVS 5.0**: https://asvs.owasp.org/
9. **OWASP MASVS / MASTG**: https://mas.owasp.org/MASVS/ and https://mas.owasp.org/MASTG/
10. **ISO/IEC 27001:2022**: https://www.iso.org/standard/27001
11. **ISO/IEC 25010:2023**: https://www.iso.org/standard/78176.html
12. **ISO 9241-210:2019**: https://www.iso.org/standard/77520.html
13. **ISO/IEC/IEEE 12207:2026**: https://www.iso.org/standard/90219.html
14. **WCAG 2.2**: https://www.w3.org/TR/WCAG22/
15. **Google Play target API policy**: https://support.google.com/googleplay/android-developer/answer/11926878
16. **React Native release status**: https://reactnative.dev/releases/overview

External rules, platform policies and provider APIs can change. Revalidate the applicable version immediately before implementation freeze and production submission. Legal compliance and FSSAI/GST classification must be confirmed by qualified advisers; this document does not provide legal or tax advice.
