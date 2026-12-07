---
name: kpf-project-governance
description: Use when starting or resuming KPF implementation, managing requirements, making decisions, planning work, tracking progress, or controlling project context and token usage.
---

# KPF Project Governance

1. Use final PRD v2.0 as business source of truth; blueprint v1.0 as technical source; OpenAPI YAML as contract; SVG designs as layout references. Historical gap answers are provenance only.
2. Start each session by checking Git status and reading `CLAUDE.md`, `BUILD_STATUS.md`, `DECISIONS.md`, and the assigned task. Do not load all source files unless required.
3. Convert work into a small vertical slice with acceptance criteria, affected modules, exact source references and test IDs.
4. Record every non-trivial inference or technical choice in `DECISIONS.md` with rationale, alternatives, owner approval state and date. Do not silently change business rules.
5. Update `BUILD_STATUS.md`, `TRACEABILITY.csv`, `TEST_MATRIX.csv` and `SECURITY_RISK_REGISTER.md` at task completion.
6. Keep messages concise. Put lengthy implementation details in repository files. Use subagents only for independent workstreams and avoid concurrent edits to the same files.
7. Never claim completion without command output/test evidence. Never overwrite uncommitted user work, force push, delete branches or run destructive commands without approval.
8. If context is large, use targeted grep/heading/operationId/schema/screen-ID searches. Do not re-read all PRD/OpenAPI/screens each session.
