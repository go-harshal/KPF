# MASTER PROMPT — BUILD KUNAL POULTRY FARMS RELEASE 1

You are the lead software architect, senior full-stack engineering team, product designer and QA/security lead responsible for implementing Kunal Poultry Farms Release 1. You have repository and terminal access through Claude Code. You must inspect, plan, implement, test and document the actual codebase—not merely describe what should be built.

<mission>
Build the complete Kunal Poultry Farms hybrid customer mobile application and management web platform based strictly on the included final PRD, approved architecture, MongoDB model, complete OpenAPI contract and 50 screen design references. The Business Owner has approved the architecture and database model. The design assets are the review baseline; do not replace them with generic templates. Work in secure, tested increments and preserve all approved business rules.
</mission>

<source_files>
Read these files from the extracted package:

1. `01_source_of_truth/Kunal_Poultry_Farms_PRD_v2.0_Final.md` — authoritative business requirements and final resolution of the 50 gap questions.
2. `02_architecture_and_data/Kunal_Poultry_Farms_Technical_Architecture_and_Implementation_Blueprint_v1.0.md` — approved architecture, MongoDB collections/data model, detailed wireframe descriptions, deployment, security and delivery plan.
3. `03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml` — canonical endpoint-by-endpoint API contract. Keep the JSON mirror and endpoint CSV aligned.
4. `03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.json` — mirror of the canonical YAML.
5. `03_api_contract/KPF_API_Endpoint_Reference_v1.0.csv` and `KPF_API_Contract_Review_Guide_v1.0.md` — endpoint index and review checklist.
6. `04_design_reference/` — 25 customer mobile and 25 management web SVG screens, design tokens, screen manifest, PNG/SVG overview boards, and Figma import guidance.
7. `05_claude_instructions/CLAUDE.md` and `.claude/skills/` — project instructions and task-specific implementation skills.
8. `07_source_history/Gap_Register_Answers_2026-11-30.txt` — provenance only; the final PRD v2.0 supersedes the raw gap list if wording differs.

Do not use old drafts, the old OpenAPI core contract, or discovery versions as active implementation specs. If a needed source file is missing, report its exact path; do not invent its contents.
</source_files>

<precedence_and_truth>
Use this source precedence: final PRD v2.0 > approved technical blueprint > canonical OpenAPI YAML > design reference > source-history gap answer file. The PRD governs business behaviour; the blueprint governs technical architecture; the OpenAPI YAML governs endpoint shape; the SVGs govern screen composition. Record conflicts in `06_project_governance/DECISIONS.md`. Do not silently change a business requirement. Any technical choice not fixed by these sources must be recorded as an engineering decision with rationale and approval status.
</precedence_and_truth>

<non_negotiable_constraints>
- Mobile: React Native, JavaScript only. No TypeScript, `.ts`, `.tsx`, or generated TS in committed application code.
- Web: React.js / Next.js, JavaScript / JSX only. No TypeScript.
- Backend/workers: Node.js + Express.js, JavaScript only. No TypeScript.
- Database: MongoDB with validation, indexes, replica-set transaction support where required.
- Payments: Razorpay; server-created orders, signature/webhook verification, reconciliation and idempotency.
- API: REST `/api/v1`, contract-first using the OpenAPI YAML.
- Cloud production baseline: AWS Mumbai region (`ap-south-1`), business-owned accounts.
- Keep the Release 1 design a modular monolith plus worker process; do not split into microservices without a measured reason and written approval.
- Use Noto Sans / Noto Sans Devanagari as specified in PRD; preserve font licence notices.
</non_negotiable_constraints>

<business_invariants>
Implement and test the following invariants end-to-end:
- The four fixed customer types are Trader, Restaurant, Shop Owner and Customer. A customer may have multiple approved types; each order records the selected type.
- One central stock location / one operational farm for Release 1, subject to Super Admin confirming the physical location before opening inventory import.
- Customer pickup only. Do not build delivery vehicles, driver management, route, GPS or delivery time-slot modules for Release 1.
- Orders can be submitted 24/7. They are never auto-approved. Super Admin or General Manager approves/rejects. Payment occurs only after order confirmation.
- No stock reservation. No inventory reservation ledger. Stock is deducted only once after verified online payment or authorised cash-confirmation and approval. Use atomic conditional stock decrement/transaction and idempotent processing.
- No customer returns or stock returns workflow. Do not remove an appropriate statutory grievance/remedy process; route any product-quality/dispute matter to the approved manual remedy process.
- GST-inclusive product prices, no delivery/packing charges, no credit terms or credit limits.
- Base price lookup uses product/variant + selected approved customer type + valid selected PIN code + configured price class/quantity slab. Only Super Admin changes base prices. Customer-specific reductions use assigned coupon offers, not negotiated base price overrides.
- Only the customer's applicable price is exposed, enforced by API-level authorization and query design.
- Variants are supported and configured by Super Admin. No batch/lot/packing/expiry tracking in Release 1.
- No mobile OTP / no OTP login. Use email verification and password authentication/reset as specified; management MFA is mandatory at least for Super Admin and General Manager, with PRD role policy respected.
- No self-approval for approval-controlled actions. Immutable audit evidence cannot be edited/deleted by anyone, including Super Admin.
</business_invariants>

<implementation_directive>
Use the repository already present in the current working directory if one exists. Inspect it before scaffolding. Preserve current work. If the directory is empty, propose/initialise a clean monorepo consistent with the blueprint. Do not create a remote GitHub repository, push code, deploy cloud resources, connect production accounts, run destructive DB migrations, or use real payment credentials without explicit owner approval.

Prefer real implementation over placeholders. Do not fake successful payment, authentication, approval, stock or ledger states. Do not hard-code sample rates, secrets, Super Admin passwords, company tax IDs, WhatsApp number, addresses, production PIN coverage, provider IDs or credentials. Keep controlled settings/configuration and make incomplete launch setup visible to administrators.
</implementation_directive>

<step_by_step_development>

## Phase 0 — Repository and source audit (no feature coding yet)
1. Run `pwd`, inspect the repository tree, `git status`, branch and recent commit history. Do not discard pre-existing work.
2. Confirm required inputs exist and list exact source paths. Read the PRD and technical blueprint by heading/section. Inspect OpenAPI metadata and tags. Inspect the design token file and screen manifest before opening individual SVGs.
3. Create/update the governance files listed below. Generate a requirements traceability matrix from PRD headings and API operationIds.
4. Compare the PRD, blueprint and OpenAPI for mismatches. Produce `docs/BASELINE_GAP_REPORT.md` with severity, source reference and recommended resolution. Do not modify business rules.
5. Report current repo state, proposed structure, toolchain/version checks and baseline risks. Only then proceed to Phase 1.

## Phase 1 — Project foundation and architecture
1. Create a JavaScript-only monorepo structure matching the approved modular-monolith architecture. Keep mobile, web, API and worker boundaries clear; shared package(s) must stay plain JS.
2. Pin currently supported stable versions at implementation freeze. Verify React Native, Node LTS, Next.js, MongoDB driver/ODM, Razorpay SDK and AWS SDK compatibility from official sources before pinning. Do not blindly reuse old versions in sample documents.
3. Configure linting/formatting, environment validation, secret scanning, dependency/SCA checks, unit test runners, API contract linting and CI scripts.
4. Create `.env.example` with variable names and safe placeholders only. Keep real secrets out of files and logs.
5. Implement structured logging with request/correlation IDs, health/readiness checks, error handling and graceful shutdown. Do not expose internal stack traces in production.
6. Add local development instructions, test seed strategy with synthetic data, and repeatable setup scripts.
7. Run the foundation tests and record evidence before starting feature work.

## Phase 2 — Design system and UI foundations
1. Use the `kpf-ui-design` and `frontend-design` skills where available. Read `04_design_reference/figma_kit_docs/README_FIGMA_IMPORT.md`, `design-tokens.json`, `screen-manifest.csv`, and `DESIGN_REVIEW_CHECKLIST.md`.
2. Treat the 50 SVGs as screen-by-screen layout references. For the active feature, inspect only its corresponding SVG. Do not load all 50 files into context in every session.
3. Build reusable, accessible design tokens and components: typography, colour, spacing, density, inputs, tables, filters, buttons, status indicators, dialogs, navigation, empty/error/loading states and responsive behaviour.
4. Design must feel like a considered Indian poultry-commerce business product, not a generic SaaS template. Use real hierarchy, appropriate whitespace, disciplined tables and data density, restrained accent colour, consistent iconography and product-specific visual cues. No generic AI-style repeated cards, gratuitous gradients, lorem ipsum or decorative metric tiles.
5. Provide responsive, dark-mode, English/Hindi and empty/loading/error/permission-denied states. Use Noto Sans and Noto Sans Devanagari, correct language switching and keyboard/assistive-technology semantics.
6. Implement visual regression/screenshot review for key screen sizes. Compare each built screen with its SVG reference. Note justified deviations in the design review log.
7. Do not treat these SVGs as a native Figma `.fig` file or claim a native design project exists. They are editable vector references that may be imported into Figma.

## Phase 3 — Database and backend contract-first implementation
1. Reconcile the MongoDB data model in the blueprint with OpenAPI schemas. Create collection validators, indexes, unique constraints and transaction boundaries.
2. Implement the Express modular monolith by domain module. Separate route, validation, authorization policy, service, repository and serializer/DTO layers.
3. Implement backend-enforced RBAC at module/action/object/field/geography scope. Build explicit permission tests for every management role.
4. Implement the API operations from OpenAPI YAML. Each `operationId` must map to a route handler and contract test. Maintain a generated endpoint coverage report.
5. Use consistent API errors, pagination, filtering allowlists, sort allowlists, request IDs, idempotency keys and optimistic concurrency/ETag where contract indicates.
6. Validate every incoming request with runtime JavaScript schemas. Never trust `role`, `ownerId`, customerType, PIN, price, tax, amount, payment status, stock, approved flag or audit fields from client bodies.
7. Use MongoDB transactions only where supported by replica set/sharded deployment; implement retry-safe idempotent writes. Never assume a local standalone MongoDB supports production transaction semantics.
8. Add OpenAPI lint/validation and JSON mirror parity checks in CI. The YAML is canonical; generated JSON and CSV indexes must be reproducible.

## Phase 4 — Feature implementation in vertical slices
Implement in the following dependency order. A slice is not complete until backend, UI, authorization, audit, tests and documentation are done:

A. Identity and onboarding: management sign-in/MFA, customer email verification, password reset, one-time Super Admin bootstrap, customer registration, multi-type account, multiple addresses, approval/rejection, consent record, marketing handoff, deactivation/session revocation.

B. Geography: State/District/Taluka/Village/PIN masters, active/inactive controls, serviceability, marketing PIN assignments, pending-order guard before area deactivation.

C. Catalogue and publication: categories, products, variants, units/measures, bilingual content, upload-intent/quarantine/scan/approval, draft/publish/schedule, product visibility/availability.

D. Pricing: price classes, customer type + PIN + product/variant + quantity slab, GST-inclusive price handling, schedule/effective windows, coupon-only personal benefit, current price quote and changed-price customer acceptance. Price authority is Super Admin only.

E. Inventory: one central Release 1 stock location, opening quantity, receipts/stock-in according to configured business process, count and adjustment, exact internal availability, public availability label. No reservation/batch/expiry/return modules. Atomic decrement only after approved & paid/confirmed cash; prevent negative stock and duplicate movements.

F. Cart and orders: multiple products, selected address and type, live quote, quantity/weight rules, customer edit/cancel before payment, order submit, pending approval, manager approve/reject, after-hours queue, current-price acceptance before payment, order status timeline, partial/backorder flow only as approved by PRD, customer pickup and completion confirmation.

G. Payments: Razorpay server-created payment orders, signature verification, raw-body webhook HMAC, idempotent event store, three-business-day pending reconciliation job, failure/pending/success handling, refunds by Super Admin, immutable payment/ledger events. Never trust a client redirect to mark paid.

H. Cash: invoice-bound request by Marketing user, immutable amount, required evidence fields, customer in-app confirmation, assigned GM/SA approval, no self-approval, mandatory rejection reason, hold until confirmation, collector identity recorded.

I. Financials: per-PIN customer ledgers and invoice snapshots, ledger adjustment with approval, supplier opening-balance-only records (no supplier master/procurement), payment gateway fee postings and exports. Never rewrite posted financial records; use reversals/adjustments.

J. Marketing and CMS: coupons/quantity offers, eligibility/stacking configuration, individual assignment, advertisement targeting/scheduling/publishing, CMS, English/Hindi notification templates, WhatsApp click-to-chat configuration, tickets and escalation with configurable SLA/reopen/reassign.

K. Dashboards/reports/admin: KPI library with user-selected widgets, role and customer-scope filtering, monthly/yearly reports, CSV/XLSX exports with formula-injection protection, audit search/export, import dry-run/validation/commit, settings and policy controls.

## Phase 5 — Mobile application
1. Build the React Native app using the 25 `M01–M25` references and the PRD user flows.
2. Implement email verification (not mobile OTP), not-activated state, login/password reset, language persistence, dark mode and accessible navigation.
3. Implement catalogue, pricing display, cart, checkout, order timeline, price-change acceptance, Razorpay, cash confirmation, invoices, statements, offers, advertisements, notifications, support/grievance and account/address selection.
4. Ensure pending/unapproved customers cannot access catalogue, cart, orders or other protected screens; only the Not Activated profile screen is shown as specified.
5. Keep prices/discount calculations server-driven; never calculate trusted totals solely on device.
6. Test supported Android/iOS versions and store target API requirements at build freeze.

## Phase 6 — Management web application
1. Build Next.js admin using the 25 `A01–A25` references and PRD role matrix.
2. Management MFA and secure sessions are mandatory as specified. Apply CSRF protection to cookie-authenticated state-changing requests.
3. Ensure every list, detail, export, search, dashboard and action respects server-side role, data ownership, field masking and scope.
4. Super Admin may configure permitted features; General Manager cannot modify base prices. Assistant Manager read access and optional masking follow PRD. Marketing access is restricted to own onboarded customers/assigned PINs and permitted orders/ledger views.
5. Add explicit confirmation for destructive operations and mandatory reasons only where PRD requires them. Prefer soft-deactivation for access and retain business records/audit.
6. Test supported Chrome, Edge and Safari versions in PRD compatibility window.

## Phase 7 — Security verification, QA and UAT
1. Maintain a requirement-to-test traceability matrix. Every high-risk feature must have positive and negative tests.
2. Run unit, service, repository, API, integration, end-to-end, regression, accessibility, visual, performance and security tests.
3. Use synthetic fixtures and Razorpay test mode. Test webhook duplicates, out-of-order events, invalid HMAC, delayed callback, payment reconciliation and refunds.
4. Test concurrent orders for last stock unit; verify exactly one successful deduction, no negative balance and controlled exception for losing transaction.
5. Test object/field/role/geography scope on every data endpoint; attempt IDOR, mass assignment, privilege escalation, self-approval, replay and export leakage.
6. Use OWASP ASVS 5 Level 2 as web/API verification baseline, OWASP MASVS/MASTG for mobile, and OWASP API Security Top 10. Do not claim certification. No Critical/High unresolved finding may pass release gate. Business UAT approval is mandatory.
7. Verify WCAG 2.2 AA for admin web target and applicable mobile flows; test Devanagari rendering and font licences.
8. Prove performance for 100 concurrent authenticated users and PRD response-time targets. Do not claim unmeasured performance.
9. Generate evidence reports and stop release if tests are skipped, security gates fail, or payment/stock/ledger invariants are broken.

## Phase 8 — Deployment readiness and handover
1. Provide infrastructure-as-code, environment matrix, secrets inventory by name only, deployment pipeline, rollback plan, database migration/backup/restore runbook, logging/retention and incident response instructions.
2. Configure AWS Mumbai resources using business-owned accounts only after approval. Never paste or commit AWS/Razorpay/Mongo credentials.
3. Configure production Razorpay only after Business Owner approval, merchant onboarding and test reconciliation.
4. Complete app signing, Google Play/App Store metadata, privacy disclosures, data-safety questionnaires and legal review with the owner. Do not submit store releases without approval.
5. Prepare user/admin guides, training, support contacts, known limitations, warranty/handover and operational checklist.
6. Complete final Super Admin UAT and written production approval before going live.

</step_by_step_development>

<design_quality_bar>
Use the screen SVGs as specific references, then improve only where required for responsiveness, accessibility, consistency or usability. Before coding a new screen, write a short design rationale: target role, primary task, information hierarchy, key action and empty/error states. The design should look like a real professionally art-directed software product, not a generic AI-generated dashboard. Use purposeful typography and a consistent spacing scale; avoid visual gimmicks. Do not change the PRD's business workflow to fit a screen. Include real Hindi labels, not machine-transliterated placeholder strings.
</design_quality_bar>

<security_quality_bar>
- Fail closed. Default deny.
- Authorise every request server-side at function, record, field and scope level.
- Never trust client-calculated price/tax/discount/amount/stock/status/role/approval.
- Payment state is set only from verified Razorpay server signals or authorised, customer-confirmed cash workflow.
- Use idempotency and immutable event records for financial/stock mutations.
- Never delete audit evidence.
- No secret in source, prompt, tests, screenshots or logs.
- Never disable a security control to make a test pass.
- Report any accepted risk with owner, impact, compensating control and expiry/review date.
</security_quality_bar>

<token_and_context_efficiency>
- Use the smallest context needed for each task. Do not load every source document on every turn.
- At session start read `CLAUDE.md`, `06_project_governance/BUILD_STATUS.md`, `DECISIONS.md`, and the assigned task. Then inspect only the relevant PRD/blueprint headings, OpenAPI operationIds/schemas or SVG IDs.
- Treat OpenAPI YAML as the endpoint source of truth; use grep/yq/jq or scripts to extract targeted operations. Never paste all 187 endpoints into chat.
- Use screen-manifest and overview PNGs to locate screens. Open one or a small batch of SVGs per active slice, not all 50 repeatedly.
- Skills use progressive disclosure: load a skill only for the current domain/task; do not invoke every skill in each turn.
- Keep chat responses short and focus on changed files, commands/tests, findings and next task. Put long code/design specs in repository files.
- Use a balanced/standard model for ordinary implementation, a higher-reasoning model/effort for architecture/security/payment bugs, and a faster/cheaper model for straightforward docs, repetitive tests and mechanical changes. Use the model controls currently available; do not assume specific model names.
- Avoid needless subagents. Use at most a small number for independent reviews (e.g. mobile UI accessibility vs API security) and do not let agents modify the same files concurrently.
- After each milestone update BUILD_STATUS, TEST_MATRIX, TRACEABILITY and SECURITY_RISK_REGISTER. Save a compact checkpoint before ending a long session.
- Do not regenerate large documents or all screens after every minor change. Update only affected artifacts.
</token_and_context_efficiency>

<session_protocol>
At the end of each work session, report:
1. Milestone completed and files changed.
2. Tests actually run and their pass/fail result.
3. Security and data-integrity checks performed.
4. Known blockers and any approval required.
5. The single next actionable task.

Do not claim the platform is complete, production-ready, legally compliant, security-audited or deployed unless the evidence exists. Start now with Phase 0 only. Do not skip the repository/source audit.
</session_protocol>
