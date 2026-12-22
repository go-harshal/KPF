# Architecture as built

This describes what is in the repository today. The approved design is the Technical Architecture Blueprint in
`02_architecture_and_data/`; where the two differ, the reason is in `06_project_governance/DECISIONS.md`.

## Parts

```mermaid
flowchart LR
  subgraph Customer
    APP[Android app<br/>React Native]
  end
  subgraph Staff
    BROWSER[Web browser]
  end
  subgraph Server[One Linux server, Docker Compose]
    PROXY[Caddy<br/>HTTPS]
    WEB[Web app<br/>Next.js]
    API[API<br/>Express, /api/v1]
    WORKER[Background worker]
    FILES[(Uploaded files<br/>Docker volume)]
    SCAN[ClamAV<br/>optional]
  end
  DB[(MongoDB replica set<br/>managed service)]
  MAIL[SMTP provider]
  PAY[Razorpay<br/>not connected]

  APP -->|HTTPS, bearer token| PROXY
  BROWSER -->|HTTPS, session cookie| PROXY
  PROXY --> WEB
  PROXY -->|/api/v1| API
  WEB -->|server to server| API
  API --> DB
  WORKER --> DB
  API --> FILES
  WORKER --> FILES
  WORKER --> SCAN
  WORKER --> MAIL
  PAY -.->|webhook| API
```

| Part | Folder | Job |
|---|---|---|
| Customer app | `apps/mobile` | Registration, catalogue, cart, orders, offers, support, account. No price, discount, tax, approval or stock rule is decided on the phone. |
| Web app | `apps/web` | Staff portal and the public pages (setup, activation, password links, legal texts). The browser talks only to the web app, which calls the API from the server. |
| API | `apps/api/src` | All business rules and every permission check. |
| Worker | `apps/api/src/worker` | E-mail outbox, file checks, exports, imports, timed publishing, low-stock notices, ticket escalation, clean-up. |
| Shared rules | `packages/shared` | Permission policy, validation, prices, coupons, order states and time calculations used by more than one part. |
| Contract | `03_api_contract` | OpenAPI 3.1.1 description of every operation (version 1.1 draft). Request bodies are checked against it while running. |

The API is one program with separate modules, plus one worker. There are no microservices.

## One request

```mermaid
sequenceDiagram
  participant C as App or web app
  participant A as API
  participant D as MongoDB
  C->>A: request with session
  A->>A: request id, safety headers, size limit, rate limit
  A->>D: find session and user
  A->>A: permission policy (deny unless granted), record scope
  A->>A: check the body against the contract
  A->>D: change in one transaction, with its audit entry
  A-->>C: answer, or an error with a code and request id
```

## An order

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: customer places the order
  PENDING_APPROVAL --> REJECTED: staff reject
  PENDING_APPROVAL --> PAYMENT_PENDING: staff approve, prices unchanged
  PENDING_APPROVAL --> CONFIRMED: staff approve, prices changed
  CONFIRMED --> PAYMENT_PENDING: customer accepts the new price
  PAYMENT_PENDING --> PROCESSING: payment captured, stock deducted once
  PROCESSING --> READY_FOR_PICKUP
  READY_FOR_PICKUP --> COLLECTED
  COLLECTED --> COMPLETED
  PROCESSING --> ON_HOLD
  ON_HOLD --> PROCESSING
```

**From "Payment pending" to "Processing"** there are two ways. Razorpay reporting a captured payment (not connected, and the app has
no payment screen), or counter cash: the Super Admin records it, the customer confirms it in the app (off until switched on in
Settings). Both use the same step (`apps/api/src/services/paid-order.js`), so coupons and stock are handled once.
Cancel and hold have more paths than are drawn; the rules are in `packages/shared/src/orders/order-rules.js`.

## Where data and protection sit

- Database: see `DATA_MODEL.md`. Only the server's address may reach it. Money is stored in paise.
- Passwords are hashed; session and link tokens are stored only as hashes; authenticator secrets are encrypted with a key that is in
  the server's `.env`, not in the database.
- Uploaded files are private. They are given out only through the API after a permission check.
- Stock movements, price history and the audit log are only ever added to.
- Time is stored in UTC and shown in Indian time.
