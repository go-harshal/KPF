# Handover documents

| PRD 24.3 item | Where |
|---|---|
| Android release | build with `apps/mobile/release.env.example` and `node scripts/build-release.js`; CI also builds a signed test package |
| iOS package | CI builds it for a simulator; a store or device release needs your Apple Developer account |
| Web and API source, build instructions | this repository, `README.md` |
| Data model, schema, indexes | `DATA_MODEL.md` |
| API documentation | `03_api_contract/` (version 1.1 draft) |
| Deployment scripts, settings, environment variables | `deploy/`, `.env.example` |
| Architecture | `ARCHITECTURE.md`, `02_architecture_and_data/` |
| Security checklist and scorecard | `SECURITY_CHECKLIST.md` |
| Test reports | `TEST_REPORT.md` |
| Import templates and field dictionary | `docs/IMPORT_TEMPLATES.md` |
| User manuals and training | `ADMIN_MANUAL.md`, `MARKETING_MANUAL.md`, `CUSTOMER_GUIDE.md`, `TRAINING_PLAN.md` (English only) |
| Acceptance testing | `UAT_CHECKLIST.md` |
| Hindi wording (screens: approved 29 December; invoice and dashboard lines: waiting) | `HINDI_REVIEW.md`, `HINDI_REVIEW_2.md` |
| Backup, restore, operations | `deploy/RUNBOOK.md` |
| Accounts and credential handover | `ACCOUNTS_HANDOVER.md` |

## Read this first

Two ways to take money are built. **Counter cash** (and cash collected by Marketing staff) is off until the Super Admin switches it
on. **Online payment** works once the Razorpay keys are in `deploy/.env`; it has been tested against a stand-in gateway only, so
make one small real payment and refund it before customers use it. The **GST invoice** and **credit note** are issued once the
company details are typed in Settings and invoices are switched on; have your accountant check the first of each.
