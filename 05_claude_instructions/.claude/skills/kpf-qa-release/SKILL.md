---
name: kpf-qa-release
description: Use for test planning, Alpha/UAT, acceptance criteria, regression, performance, visual/accessibility testing, CI quality gates and deployment readiness.
---

# KPF QA and Release

- Maintain requirement traceability from PRD IDs/sections to implementation and test IDs.
- Test a feature in the same sprint it is implemented. Do not defer all integration or security tests.
- Minimum test layers: unit, repository/data, service, API contract, integration, E2E, regression, visual screenshot, accessibility, performance, security and recovery/restore as applicable.
- Use synthetic fixtures; never production customer data or live payment secrets.
- Critical scenarios: onboarding pending/approved/rejected; role boundaries; price/quantity slab/coupon; stale quote acceptance; payment/webhook idempotency; cash approval/no self-approval; stock concurrency; ledger reconciliation; geography deactivation guard; immutable audit; exports/formula injection; bilingual/dark mode; grievance workflow.
- Test 100 concurrent authenticated users and PRD p95/page-load targets. Include test hardware/network conditions and measured results; never claim untested performance.
- Use Android/iOS and Chrome/Edge/Safari matrix in PRD and re-check platform policies before release.
- Exit criteria: all required Alpha cases pass, business UAT approval, no unresolved Critical/High security finding, API schema lint passes, core payment/stock/ledger invariants pass, rollback and backup restore procedures tested, release notes and known limitations delivered.
- Record actual commands, environment, date, result, failures and evidence. Tests must not be removed or weakened merely to pass CI.
