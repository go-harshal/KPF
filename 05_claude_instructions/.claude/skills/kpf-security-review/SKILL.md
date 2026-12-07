---
name: kpf-security-review
description: Use for threat modelling, code review, security acceptance, abuse testing, privacy/logging controls, mobile/web/API authorization and release gates.
---

# KPF Security Review

Use OWASP ASVS 5 Level 2 for web/API verification, OWASP MASVS/MASTG for mobile and OWASP API Security Top 10 for API threat coverage, as specified in the blueprint. These are verification baselines, not certification claims.

Review at minimum:
- Authentication, account enumeration, password reset, MFA, session rotation/revocation, device/app token storage and rate limiting.
- Broken object/function/property-level authorization, mass assignment, self-approval, Marketing scope leakage, privilege escalation and field masking.
- CSRF/CORS/CSP/XSS/injection/NoSQL injection/SSRF/file upload/deep-link abuse and sensitive data exposure.
- Secrets, dependency/supply-chain, build signing, cloud IAM/network exposure, MongoDB access and backup controls.
- Razorpay raw-body webhook verification, replay/deduplication, idempotency, amount tampering, refund authorization and cash workflow abuse.
- Append-only audit, privacy notice/consent evidence, data minimization, retention and export controls.

Fail closed. Do not weaken tests or disable controls to get a green build. A production release must have zero unresolved Critical/High security findings, all required security tests passing, accepted medium/low risks documented with an owner, and Business Owner UAT approval. Do not guarantee an absolute security score or claim legal certification.
