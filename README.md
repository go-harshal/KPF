# Kunal Poultry Farms — Claude Build Package v1.0

This is the complete handoff package for using Claude Code to implement Kunal Poultry Farms Release 1.

Start with **`START_HERE.md`**. Then copy `05_claude_instructions/CLAUDE.md` and `.claude/skills/` into the root of the KPF source repository, open Claude Code at that repository root, and paste `05_claude_instructions/MASTER_BUILD_PROMPT.md`.

## Package contents
- `01_source_of_truth/`: final PRD v2.0.
- `02_architecture_and_data/`: approved architecture, MongoDB schema and implementation blueprint.
- `03_api_contract/`: complete OpenAPI 3.1.1 contract (YAML canonical + JSON mirror), endpoint CSV and review guide.
- `04_design_reference/`: all 50 individual SVG screens, design tokens, manifest and overview boards.
- `05_claude_instructions/`: root project instructions, master build prompt and project-scoped Claude skills.
- `06_project_governance/`: progress, decision, traceability, testing and security risk registers.
- `07_source_history/`: the user's gap-answer source file for traceability only; PRD v2.0 takes precedence.

## Not included
- Old discovery drafts and the superseded OpenAPI 3.1 core contract (excluded to avoid conflicting instructions).
- Production secrets, passwords, API keys, cloud credentials, payment merchant keys or real customer data.
- Native Figma `.fig` cloud project; SVGs are the editable design references.
- Existing application source repository (must be checked out separately if one exists).

## Security warning
Do not upload secrets, production database dumps, customer PII, live Razorpay keys, AWS keys, private signing keys or production access tokens to Claude Project Knowledge or prompts. Use managed secrets in your development environment and synthetic test fixtures.
