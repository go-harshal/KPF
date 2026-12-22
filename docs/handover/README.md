# Handover documents

| PRD 24.3 item | Where |
|---|---|
| Android release | build with `apps/mobile/release.env.example` and `node scripts/build-release.js`; CI also builds a signed test package |
| iOS package | **not built** |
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
| Backup, restore, operations | `deploy/RUNBOOK.md` |
| Accounts and credential handover | `ACCOUNTS_HANDOVER.md` |

## Read this first

The application cannot yet complete an order: online payment is not connected, the app has no payment screen and cash recording is not
built. See `ARCHITECTURE.md`, "An order".
