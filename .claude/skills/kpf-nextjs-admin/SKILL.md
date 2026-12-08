---
name: kpf-nextjs-admin
description: Use when implementing KPF management portal in Next.js/React JavaScript, management authentication, role-scoped pages, tables, forms, dashboard, responsive behavior or admin accessibility.
---

# KPF Next.js Admin

- Next.js / React with JavaScript and JSX only. Do not use TypeScript or rename files to `.tsx`.
- Use the blueprint's web architecture and choose the approved router/rendering pattern. Keep secrets and privileged data server-side; never expose server-only environment variables to browser bundles.
- Prefer secure server-managed sessions with `HttpOnly`, `Secure`, appropriate `SameSite` cookies; protect state-changing cookie-authenticated requests against CSRF. No tokens in localStorage.
- Hide unauthorized controls for usability, but treat API authorization as authoritative. Every route, server action, export and detail query must be protected on the server.
- Build role-aware navigation and screens for Super Admin, General Manager, Assistant Manager, Marketing Team. Marketing scope is limited to own onboarded customers/assigned PINs and allowed orders/ledger. General Manager and Assistant Manager read equal data (audit log view without export, area/PIN, base prices); Assistant Manager cannot create, edit, approve or delete; optional masking is controlled by Super Admin. Super Admin and General Manager create, edit and publish base prices; Assistant Manager reads them; Marketing has no base-price access (owner ruling 2026-12-08; PRD 6.3, 6.6, 10.1, Appendix E).
- Apply strong re-authentication/MFA for management actions as defined in PRD (7.2): a standard window and a shorter critical window for money, access and audit-evidence actions; show the step-up prompt when the API answers STEP_UP_REQUIRED. No self-approval, except counter cash recorded by Super Admin, which needs no approval (owner ruling 2026-12-08, PRD 13.3).
- Use table patterns for users, orders, catalogue, stock, cash, ledgers and audits; support pagination, server-side filtering and safe export. Avoid loading entire collections in the browser.
- Use clear confirmations for deletes/deactivation, publish, approve/reject, cash, refund and stock adjustment. Log action results and actor attribution.
- Test keyboard-only usage, focus management, accessible table headers, contrast, responsive widths and Chrome/Edge/Safari compatibility.
