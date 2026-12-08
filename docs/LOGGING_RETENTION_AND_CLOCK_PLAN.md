# Logging, 180-day retention and clock synchronisation plan

Status: draft, 2026-12-08. The application side is built and tested (D-0101). The host side cannot be built or proven until the owner names the server (OPEN-19); this document says what the host must do so that nobody mistakes "the app writes JSON lines" for "the retention rule is met". It is not legal advice.

## What the rule is

- The owner confirmed 180-day log retention (D-0028). The CERT-In Directions of 28 April 2022 ask body corporates to enable logs of all their ICT systems and keep them securely for a rolling 180 days within Indian jurisdiction, and to hand them over with an incident report or when directed. One law-firm summary of the CERT-In FAQs says a copy may be stored outside India if it can be produced to CERT-In within a reasonable time; I have not read the FAQ itself, so I do not rely on it.
- The same Directions ask for ICT system clocks to be synchronised with the NTP servers of the National Informatics Centre (NIC) or the National Physical Laboratory (NPL), or servers traceable to them. Where infrastructure spans several countries, another accurate time source is allowed if it does not deviate from NIC and NPL.
- The owner said CERT-In has no pre-launch certificate requirement for this project (D-0028). That is about a certificate; it does not remove the Directions' duties above, which I recorded in D-0028 as applying to body corporates. Whether they apply to Kunal Poultry Farms is a legal question for the owner's adviser.
- PRD 19.2 and CLAUDE.md: passwords, OTPs, access tokens, API keys, secrets and full payment-card credentials are never written to logs; sensitive personal information is masked.

## What the application writes (built)

- API and worker write one JSON object per line to standard error. Fields added by the logger and not overridable by the caller: `time` (ISO 8601 UTC), `level`, `service` (`kpf-api`, `kpf-worker`, `kpf-ops` for the operator script).
- **Access line** for every request, written when the response finishes: `requestId`, `method`, `operationId` (the contract operation, or `unmatched`), `status`, `durationMs`, `ip`, `actorKind`, `actorId`, `actorRole`. Never a URL, query string, header, cookie or body.
- **Security events**, tagged `category: "security"` with an `event` name: `access.refused` (401, 403, 423 and 429 answers), `auth.account_locked`, `mfa.reset`. The business audit log in the database is separate and stays the record of who did what to business data; the log lines are for the CERT-In-style trail and for troubleshooting.
- **Failures**: a 500 is logged as `request.failed` with the error name, code and the first five stack frames. The message of a database error is never logged, because a duplicate-key message quotes the stored value (an email address, a mobile number).
- **Masking** (`apps/api/src/logging/redact.js`): fields whose names look like secrets (the same rule the audit writer uses) have their value replaced; inside any text, email addresses and mobile numbers are masked, and long token-shaped strings and `Bearer ...` headers are replaced. Pattern matching is not proof: it cannot catch a secret under an innocent name that does not look like a token, so callers log identifiers, not data.
- The client address (`ip`) is logged on purpose; it is personal data, needed for the trail, and is covered by the same retention.
- Tested: unit tests for masking, the line format and the access log; and a check in the database-backed suite that no password, unmasked email address or unmasked mobile number appears in any line written during that suite.

## What the application does NOT do

- **No alerting.** The PRD says infrastructure monitoring, alerting and centralised operations monitoring were explicitly not requested and are outside the initial scope, with the limitation to be disclosed in the handover (PRD 20.5). The Phase 1 plan item said "alerting hooks"; the PRD ranks above the plan, so the only hook is the `category: "security"` tag that a person or a log shipper can filter on. If the owner wants alerts, that is a new decision with a cost.
- No log shipping, rotation or storage. No audit of who reads the logs. PRD 19.2 says access to the audit log is itself logged; the audit-log read operations do not exist yet.
- Nothing that proves the clock is right.

## What the host must do (not built, not proven)

1. **Collect** the standard-error output of the API and worker processes, and the logs of every other system in the path: the web server or load balancer in front of the API, the Next.js web server, MongoDB, and the operating system's authentication and system logs. The Directions say all ICT systems, not only this application.
2. **Keep** them for a rolling 180 days, in India, readable only by named people, and protected against editing and early deletion (write-once or restricted storage, with access to the storage itself logged). Deleting day 181 onward is the owner's choice; keeping longer is not forbidden, but personal data in logs should not be kept without a purpose.
3. **Synchronise** every machine's clock with NIC or NPL time, or a source traceable to them, and keep evidence that it is working. NPL publishes `time.nplindia.org` on its own website. NIC servers named `samay1.nic.in` and `samay2.nic.in` are reported by a community forum post; confirm the names with the host or NIC before relying on them. Public pool servers are not NIC or NPL; if a cloud provider's own time service is used, the Directions' multi-geography allowance and the "no deviation" condition are what to check with the owner's adviser.
4. **Prove it** before production: a sample day of logs from each system retrieved from storage, the retention setting screenshot or export, and a clock-offset reading from each machine. TEST_MATRIX row P1-010 stays NOT RUN until that evidence exists.
5. **Decide the host first.** OPEN-19: the owner said the server is not necessarily AWS; the PRD says AWS Mumbai. Where the logs can legally and practically live depends on that answer.

## Open points for the owner

- Which host, and must data and logs stay in India whatever the host (OPEN-19).
- Who is the designated point of contact for CERT-In and who watches for incidents, given that no monitoring was requested. The Directions' 6-hour reporting duty needs a person who would notice. I have not made that decision for you.
- Whether to ask for alerting after all.
