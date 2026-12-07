---
name: kpf-openapi-contract
description: Use when implementing, modifying, validating or reviewing KPF REST API endpoints, schemas, examples, security schemes, endpoint CSVs or generated clients.
---

# KPF OpenAPI Contract First

1. `03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml` is canonical. JSON is a generated mirror. Endpoint CSV is an index, not a second source of truth.
2. Before implementing an endpoint, locate its exact `operationId`, path, request/response schema, response status, auth scheme, role hints and error responses. Do not invent route names.
3. Each operationId must have exactly one handler, runtime validation, response DTO, authorization policy, contract test and traceability entry.
4. If business behavior is missing, report it and add a documented decision proposal. Do not silently change business policy to fit a convenient schema.
5. When API changes are approved, edit YAML first, validate OpenAPI 3.1.1, regenerate JSON and CSV deterministically, and run structural consistency checks.
6. Keep server URLs environment-specific; never ship reserved `.invalid` or example hostnames in production. No credentials in the spec.
7. Add success/error examples for important operations. Verify path params, operation IDs, local `$ref`s, security requirements and content types.
8. CI fails on invalid OpenAPI, duplicate operationId, unresolved `$ref`, undeclared path parameter, or response shape drift.
