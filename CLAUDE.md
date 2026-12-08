# Kunal Poultry Farms — Claude Code Project Instructions

## Mission
Build the Kunal Poultry Farms Release 1 platform from the approved requirements and architecture package. Work in small, tested vertical slices. Do not treat this instruction file as a substitute for reading the source documents.

## Source-of-truth order
1. `01_source_of_truth/Kunal_Poultry_Farms_PRD_v2.0_Final.md` — final business requirements.
2. `02_architecture_and_data/Kunal_Poultry_Farms_Technical_Architecture_and_Implementation_Blueprint_v1.0.md` — approved technical architecture, data model, screen descriptions and delivery plan.
3. `03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml` — endpoint contract; JSON file is a mirror.
4. `04_design_reference/` — 50 screen SVGs, design tokens, screen inventory and overview boards.
5. `07_source_history/Gap_Register_Answers_2026-11-30.txt` — historical answer provenance only. Do not let it override the final PRD.

If two sources conflict, follow the order above, record the conflict in `06_project_governance/DECISIONS.md`, and do not silently change a business rule. A legal/security requirement may block unsafe implementation; document the issue and propose a safe, reviewable path.

## Non-negotiable technology constraints
- React Native mobile app: JavaScript only. Do not introduce TypeScript, `.ts`, or `.tsx` files.
- Next.js / React management web app: JavaScript / JSX only. Do not introduce TypeScript, `.ts`, or `.tsx` files.
- Node.js / Express backend and workers: JavaScript only. No TypeScript.
- MongoDB database.
- Razorpay payment gateway.
- AWS Mumbai (`ap-south-1`) production data/service baseline, subject to final account/service approval.
- REST API under `/api/v1`; OpenAPI contract-first.
- Use JavaScript validation/schema tooling. Avoid dependencies that silently generate TypeScript code into the committed application.

## Key Release 1 business invariants
- Four fixed customer types: Trader, Restaurant, Shop Owner, Customer. An account may have several approved types; order stores the selected type.
- Customer pickup; one central stock location for initial release; Super Admin validates the physical farm/location master before opening stock migration.
- No delivery vehicle, route, GPS, delivery slot, or third-party delivery module in Release 1.
- Orders may be submitted 24/7. They are not auto-approved. Super Admin or General Manager reviews them. Payment is after order confirmation.
- No stock reservation. Deduct stock only once after verified online payment or authorised cash confirmation and approved order. Use a MongoDB transaction / atomic conditional update and idempotency.
- No customer returns or stock-return module in Release 1. Do not remove legally required grievance/remedy handling; escalate disputed goods/consumer remedies to approved manual process.
- GST-inclusive product prices; no delivery or packing charges; no credit terms/credit limits.
- Base price = product/variant + selected approved customer type + selected valid PIN + configured pricing class/quantity slab. Super Admin and General Manager create, edit and publish base prices (owner ruling 2026-12-08; PRD 6.3, 6.6, 10.1 and Appendix E); no other role does. Special customer benefit is through issued coupons, not individual base-price override.
- Customer sees only own applicable prices; enforce this server-side.
- Product variants are supported and configured by Super Admin.
- No batch/lot/packing/expiry tracking in Release 1.
- Do not assume values for price, tax codes, contact number, credentials, PIN serviceability, company legal details or payment secrets. Use controlled configuration and block publication/activation where required.

## Security baseline
Security is architecture, not a final hardening task. Enforce deny-by-default authorization in the API. UI hiding is not access control. Validate all inputs at trust boundaries, use least privilege, secure secrets, prevent object/field-level authorization bypass, protect web cookie writes with CSRF controls, use idempotency on financial/stock commands, verify Razorpay webhooks over the raw request body, and append immutable financial/stock/audit events. Never log passwords, tokens, full payment credentials, or sensitive customer data unnecessarily.

Never create hard-coded or reusable production passwords. Bootstrap the one Super Admin using a one-time, expiring activation claim and require management MFA before privileged use. No self-approval of cash or other approval-controlled actions, with one owner-ruled exception (2026-12-08): counter cash recorded by Super Admin needs no approval (PRD 13.3). No one, including Super Admin, may edit/delete immutable audit evidence.

Do not expose MongoDB, queues, workers, admin ports, secrets or private object storage publicly. Do not use real customer/payment data in development or test environments.

## Code quality and repository rules
- Inspect repository structure, Git state and existing code before edits. Preserve useful existing implementation.
- Do not delete, force-reset, force-push, bypass hooks, disable tests, or rewrite history without explicit approval.
- Prefer small modules and clear boundaries. The backend is a modular monolith plus worker process for Release 1; do not introduce microservices without a measured requirement and approval.
- No production secrets in Git. Keep `.env.example` names/placeholders only. Keep local `.env` ignored.
- Validate OpenAPI YAML/JSON parity and lint it in CI. The YAML is canonical; regenerate JSON from YAML via a deterministic script.
- Add migrations/seed scripts that are safe, repeatable and explicit. Seed only non-secret reference data. Super Admin activation must use the secure bootstrap flow.
- Add tests with features. Do not defer all testing to the end.
- Do not claim that tests, audits, builds or deployments passed unless the command actually ran and output was inspected.

## Design rules
- Treat `04_design_reference/` as the visual reference. SVGs are importable vector layouts, not proof of final Figma approval.
- Build a cohesive, distinctive poultry-commerce visual system. Avoid template-like “AI-generated” layouts, generic dashboard cards everywhere, unnecessary gradients, random iconography, and filler copy.
- Use Noto Sans and Noto Sans Devanagari from approved open-font licensing, per PRD. Preserve Hindi line breaks, correct glyph rendering and language fallback.
- Mobile and web must support English/Hindi and dark mode as specified. Management web targets WCAG 2.2 AA; apply accessible patterns on mobile too.
- Use semantic labels, keyboard focus, reduced motion, sufficient contrast, scalable type and touch-friendly controls. Do not communicate status by colour alone.
- Do not replace real product/business copy with lorem ipsum at sign-off; use clearly marked seed/demo data in non-production only.

## Working memory and token discipline
Maintain these files and update them at the end of every work session:
- `06_project_governance/BUILD_STATUS.md` — phase, completed tasks, next tasks, test results, blockers.
- `06_project_governance/DECISIONS.md` — confirmed decisions and any proposed technical decisions requiring approval.
- `06_project_governance/TRACEABILITY.csv` — PRD requirement -> implementation location -> test ID -> status.
- `06_project_governance/TEST_MATRIX.csv` — test ID, requirement, scenario, expected result, status/evidence.
- `06_project_governance/SECURITY_RISK_REGISTER.md` — security risks, controls, residual risks and owner.

Read only relevant source sections for the current task. Do not re-read or paste the entire PRD, architecture document or OpenAPI contract into every task. Use heading search, endpoint `operationId`, schema name, screen ID or collection name to retrieve a targeted part. Read a specific SVG only when implementing/reviewing that screen. Use the screen manifest and overview boards for indexing.

At the start of a fresh session: inspect `git status`, read this file, then read `BUILD_STATUS.md`, `DECISIONS.md`, and the current sprint task only. Open source references selectively. Save a concise checkpoint before context compaction/session end. Keep code output in files, not huge chat responses.

Use skills only when relevant. Skill descriptions load at discovery; their bodies should load on demand. Use subagents only for parallel independent work (e.g. API test review vs UI accessibility audit); avoid duplicating the same files or overwhelming context.
