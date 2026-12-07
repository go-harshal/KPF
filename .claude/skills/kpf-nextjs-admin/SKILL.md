---
name: kpf-nextjs-admin
description: Use when implementing KPF management portal in Next.js/React JavaScript, management authentication, role-scoped pages, tables, forms, dashboard, responsive behavior or admin accessibility.
---

# KPF Next.js Admin

- Next.js / React with JavaScript and JSX only. Do not use TypeScript or rename files to `.tsx`.
- Use the blueprint's web architecture and choose the approved router/rendering pattern. Keep secrets and privileged data server-side; never expose server-only environment variables to browser bundles.
- Prefer secure server-managed sessions with `HttpOnly`, `Secure`, appropriate `SameSite` cookies; protect state-changing cookie-authenticated requests against CSRF. No tokens in localStorage.
- Hide unauthorized controls for usability, but treat API authorization as authoritative. Every route, server action, export and detail query must be protected on the server.
- Build role-aware navigation and screens for Super Admin, General Manager, Assistant Manager, Marketing Team. Marketing scope is limited to own onboarded customers/assigned PINs and allowed orders/ledger. Assistant Manager read scope follows PRD with optional masking controlled by Super Admin. GM cannot modify base prices.
- Apply strong re-authentication/MFA for management actions as defined in PRD. No self-approval.
- Use table patterns for users, orders, catalogue, stock, cash, ledgers and audits; support pagination, server-side filtering and safe export. Avoid loading entire collections in the browser.
- Use clear confirmations for deletes/deactivation, publish, approve/reject, cash, refund and stock adjustment. Log action results and actor attribution.
- Test keyboard-only usage, focus management, accessible table headers, contrast, responsive widths and Chrome/Edge/Safari compatibility.
