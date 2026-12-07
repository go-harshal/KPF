# Proposed Master Build Prompt Addendum (DRAFT — takes effect only after owner approval)
1. Approval status: remediation decisions in DECISIONS.md D-0004..D-0024 apply only once the owner confirms them.
2. Slice order follows REVISED_VERTICAL_SLICE_IMPLEMENTATION_PLAN.md with ER-02 corrections.
3. Use the v1.1 contract only after it is authored and `npm run verify` plus Spectral pass; until then v1.0 is unedited.
4. OpenAPI `x-required-roles` is non-authoritative; `rolePermissionPolicies` derived from PRD §6.6 is.
5. Financial export is XLSX, Super Admin only. Actual weight entry is Super Admin only.
6. Marketing onboarding runs on the responsive web app (D-0004, pending ER-07), scoped per record (ER-01).
7. Performance design point: test at 100 concurrent authenticated users.
8. Evidence rule: a test is PASS only with a file under `evidence/` produced by an actual run.
