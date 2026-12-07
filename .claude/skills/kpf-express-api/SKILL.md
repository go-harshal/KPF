---
name: kpf-express-api
description: Use for Node.js/Express backend modules, REST endpoints, authentication, authorization, validation, error handling, background jobs and API integration.
---

# KPF Express API

- Node.js + Express; JavaScript only. Modular monolith with separated worker process, not microservices.
- Every endpoint must map to an OpenAPI `operationId`, request schema, response DTO, auth/security definition and contract test.
- Middleware order: request ID/log context, safe headers, body size limits, CORS allowlist, authentication, rate limiting, route validation, authorization policy, handler, central error mapper. Configure raw-body webhook route carefully before JSON parsing.
- Validate all request params/query/body using runtime schemas. Allowlist filter/sort fields; reject NoSQL operators and unsafe object spreads/mass assignment.
- Enforce action/object/field/geography permissions on every read/write. Never rely on frontend route guards.
- Use consistent RFC 9457-style problem responses or the exact OpenAPI error envelope. Do not return internal stack traces or sensitive details.
- Use idempotency keys for order/payment/cash/refund/ledger/stock commands. Persist idempotency result and business mutation atomically where feasible.
- Use optimistic concurrency/ETag where specified. Protect state transitions with explicit domain service methods, never generic arbitrary status patching.
- Background jobs must be idempotent, retry-safe, observable and use dead-letter handling. Payment reconciliation must not double post.
- Add unit/integration/contract tests including unauthorized and object-scope negative tests for each module.
