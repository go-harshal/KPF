# KPF Claude Build Package — Start Here

## Recommended working mode

Use **Claude Code** (terminal, IDE, desktop app, or Claude Code in claude.ai/code) with the KPF source repository checked out locally. Claude Code can inspect the filesystem, run tests/build tools, use Git and execute commands. A regular Claude.ai Project can hold the documents as shared project knowledge and help with planning/reviews, but a normal chat without code execution/repository access cannot independently build, run or validate this full application.

## Start in 5 steps

1. Extract this ZIP. It creates a folder named `KPF_Claude_Build_Package_v1.0`.
2. **For a new codebase:** use the extracted package folder as the initial workspace. The package root already contains `CLAUDE.md` and `.claude/skills/`, so Claude Code can discover the project instructions and skills when started there. Claude can create the application source folders alongside the supplied docs.
3. **For an existing code repository:** copy the package's top-level source/design/governance folders (`01_source_of_truth/` through `07_source_history/`) into the repository root, preserving these folder names. Copy `05_claude_instructions/CLAUDE.md` to the repository root as `CLAUDE.md`, and copy `05_claude_instructions/.claude/skills/` to the repository root `.claude/skills/`. Resolve existing-file conflicts manually; do not overwrite existing project instructions or assets without review. Keep these relative paths intact, or update the paths inside `CLAUDE.md` and `MASTER_BUILD_PROMPT.md`.
4. Open Claude Code at the workspace/repository root and paste the full contents of `05_claude_instructions/MASTER_BUILD_PROMPT.md`. The prompt deliberately asks Claude to complete Phase 0 only first.
5. Review Phase 0's repository audit, proposed structure and baseline gap report. Approve the proposed implementation sequence before Claude proceeds with feature coding.

## Canonical files and why Claude needs them

| File | Purpose | Use |
|---|---|---|
| `01_source_of_truth/Kunal_Poultry_Farms_PRD_v2.0_Final.md` | Final business rules and release scope | Always authoritative for business behaviour |
| `02_architecture_and_data/Kunal_Poultry_Farms_Technical_Architecture_and_Implementation_Blueprint_v1.0.md` | Approved architecture, MongoDB collections, API patterns, screen details, testing and deployment design | Primary technical build reference |
| `03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml` | Canonical machine-readable REST contract | Contract-first API implementation and tests |
| `.json` mirror | Tooling compatibility | Must remain generated from YAML |
| `KPF_API_Endpoint_Reference_v1.0.csv` | Searchable endpoint index | Find endpoint/operation IDs quickly |
| `KPF_API_Contract_Review_Guide_v1.0.md` | Contract coverage and caveats | API quality review |
| `04_design_reference/mobile_screens/*.svg` | 25 mobile screen layouts | Use screen ID when implementing each screen |
| `04_design_reference/admin_web_screens/*.svg` | 25 admin web screen layouts | Use screen ID when implementing each screen |
| `design-tokens.json` and `screen-manifest.csv` | Design tokens and screen inventory | First stop for UI context, lower token use |
| `overview/*.png` | Contact sheets of screens | Visual index; don't load every SVG at once |
| `05_claude_instructions/CLAUDE.md` | Persistent rules and constraints | Copy to repo root |
| `05_claude_instructions/.claude/skills/` | KPF specialist skills | Copy into repo root `.claude/skills/` |
| `MASTER_BUILD_PROMPT.md` | Step-by-step implementation procedure | Paste once at start; then use phase-sized tasks |

## Important file-use rule

Do not load the older v0.1–v1.0 discovery drafts or the superseded OpenAPI 3.1 core contract into the active build context. The gap-answer text is included only for provenance; final PRD v2.0 is the active source of truth. Do not use it to overrule v2.0.

## Figma assets

The 50 individual screens are SVG vector files and can be imported into Figma as editable vector layers. They are not native `.fig` project files and no cloud Figma file is included in this package. The PNG overview boards are for rapid review. Use the design assets directly as references during frontend implementation.

## Claude.ai Projects vs Claude Code

- For planning, requirement Q&A and document review, create a Claude Project and add the PRD, architecture blueprint, OpenAPI contract, design overview boards and project instructions as Project Knowledge.
- For actual implementation, use Claude Code with a local/repository workspace, terminal, build tools and Git. Claude Code can be used through supported terminal/IDE/Desktop/claude.ai Code interfaces; confirm the exact access in the interface you choose. A standard Claude.ai chat with file uploads is not equivalent to a working terminal attached to your source repository.
- Project skills under `.claude/skills/` are filesystem-based Claude Code skills. Claude.ai also supports account/project skill workflows on eligible plans and enabled features; do not assume project-folder skills automatically load into every standard chat.
- Keep API secrets, AWS keys, Razorpay keys, production database credentials, signing keys and customer data out of Project Knowledge and prompts.
