# Claude Skills Required for Kunal Poultry Farms

This package includes ten project-scoped skills under `05_claude_instructions/.claude/skills/`. Copy the entire `.claude/skills/` directory into the root of the code repository. Claude Code discovers project skills in `.claude/skills/<skill-name>/SKILL.md`; skill descriptions are discoverable at session start and full instructions load only when relevant.

| Skill | When Claude should invoke it |
|---|---|
| `kpf-project-governance` | Starting a phase/session, tracing PRD decisions, deciding source precedence, saving progress |
| `kpf-ui-design` | Building/reviewing mobile or admin UI, importing screen references, typography, accessibility and anti-template design review |
| `kpf-react-native` | React Native mobile implementation, navigation, secure storage, forms, iOS/Android compatibility |
| `kpf-nextjs-admin` | Next.js admin portal, secure sessions, protected layouts, responsive tables/forms and client/server boundaries |
| `kpf-express-api` | Express REST modules, auth, validation, middleware, errors and RBAC |
| `kpf-mongodb-data` | MongoDB schema design, validators, indexes, transactions, atomic stock and financial invariants |
| `kpf-payment-ledger` | Razorpay, webhooks, cash collection, refunds, invoice snapshots, ledgers and idempotency |
| `kpf-security-review` | Threat modelling, ASVS/MASVS/API checklist, abuse tests, secrets and release gates |
| `kpf-openapi-contract` | Implementing routes from OpenAPI, validating schemas and keeping YAML/JSON/CSV aligned |
| `kpf-qa-release` | Test plans, Alpha/UAT, performance, accessibility, CI and production readiness |

## Additional upstream design skill (recommended)

Install Anthropic's official `frontend-design` skill in Claude Code as an additional design specialist:

Repository: https://github.com/anthropics/skills/tree/main/skills/frontend-design

The official skill guides deliberate visual direction, typography, non-generic layouts, restraint, critique and accessibility. Install by following the official repository instructions and review its licence before use. It is additive; `kpf-ui-design` remains the KPF-specific source for requirements and screen references.

Do not use `web-artifacts-builder` as the production app scaffold: its supplied starter stack includes TypeScript. That conflicts with KPF's strict JavaScript-only requirement. It can be used only for throwaway visual exploration if the result is reimplemented in plain JavaScript/JSX and no TypeScript is committed.

## Other skills / tools

- Use official API / OpenAPI / MongoDB / React Native documentation as targeted references rather than installing many overlapping generic skills.
- Use a Figma integration/MCP only if the user's Figma account is connected and actions are confirmed. The SVG files in this package remain usable without it.
- Use subagents only for independent audits that do not change the same files. A practical split is mobile accessibility, API security, and data integrity review.

## Token efficiency

Do not activate all skills for every request. Invoke the one relevant skill for the current slice. Keep `CLAUDE.md` short and persistent; store longer repeatable procedures in skills. Read only the relevant source headings or API operations. Keep project state in the governance files, not in a giant chat transcript.
