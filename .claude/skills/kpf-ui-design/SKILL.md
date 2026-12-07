---
name: kpf-ui-design
description: Use when designing or implementing customer mobile screens or management web screens, setting design tokens, reviewing visual fidelity, accessibility, responsive layouts, bilingual UI, or preventing generic AI-looking design.
---

# KPF UI Design

## Source references
Use `04_design_reference/figma_kit_docs/design-tokens.json`, `screen-manifest.csv`, `DESIGN_REVIEW_CHECKLIST.md`, and the active screen SVG. Use the overview PNG as an index. Do not load all 50 SVGs at once.

## Design method
1. Identify role, screen ID, primary task, information hierarchy, primary action and all states (loading, empty, error, disabled, access denied, success).
2. Follow the source SVG's composition unless a documented usability/accessibility problem warrants a deviation.
3. Apply a coherent KPF component and token system. Use Noto Sans / Noto Sans Devanagari per PRD and preserve required open-font licence/attribution.
4. Design mobile for practical one-handed usage, legible product/price/unit information and clear cart/checkout progression. Design management tables for data density, filter clarity, safe bulk actions and role-appropriate navigation.
5. Provide English/Hindi language states, dark mode, keyboard focus, reduced-motion support, accessible names, semantic form labels and adequate contrast. Apply WCAG 2.2 AA for admin web and applicable mobile patterns.
6. Use real domain language: product, quantity, PIN code, customer type, stock, pending approval, pickup, invoice. Avoid invented metrics or fake operations data outside clearly labelled demo fixtures.

## Anti-generic design rules
- Do not use repeated rounded cards for every section, stock dashboard templates, arbitrary gradient backgrounds, purple gradients, random decorative chips, overuse of shadows, or generic Inter/Arial typography.
- Establish visual hierarchy with layout, typography, whitespace and restrained accent colour. Make dense data tables readable; avoid turning every row into a card.
- Avoid excess animation; motion must clarify state change and respect reduced motion.
- Icons must be consistent and meaningful; do not use emoji as production icons.
- Keep forms clear with precise validation and actionable error copy.

## Review
Capture screenshots at agreed mobile and browser sizes where tools are available. Compare against SVG and checklist. Log deviations and reason. Check Hindi glyphs, clipping, overflow, focus order, contrast, touch targets, responsive breakpoints, and dark mode before marking a screen complete.
