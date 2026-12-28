# Security checklist and scorecard

A **self-assessment by the builder**, not an audit and not a certification (PRD 21.3). No independent penetration test has been
done; the owner accepted that risk before launch, with an external test within 90 days after (D-0029). Scores are judgement based on
the evidence named. The detailed risks are in `06_project_governance/SECURITY_RISK_REGISTER.md`.

Release needs at least 9.0 of 10 and no open Critical or High finding.

| Area | Weight | Score | In place (evidence) | Open |
|---|---|---|---|---|
| Sign-in, recovery, sessions | 1.5 | 1.4 | short access tokens, rotating refresh, lockout, rate limits, authenticator for Super Admin and General Manager, fresh code for sensitive actions, one-time setup claim, breached passwords refused (API tests) | breach check works only when `PASSWORD_BREACH_CHECK=hibp` and the service is reachable (SEC-045); recovery drill not rehearsed; e-mail recovery unproven without a mail provider |
| Permissions on actions, records, fields | 2.0 | 1.85 | deny by default, one policy for API and menu, record-scope and negative tests, every operation tried as a stranger, as customers and as each staff role and with another customer's record ids (D-0356), masking, staff restrictions (`docs/AUTHZ_POLICY_REVIEW.md`) | no review by a second person; Marketing scope not tried on real data |
| Data protection and privacy | 1.5 | 1.1 | hashed passwords and tokens, encrypted authenticator secrets, private files, consent records, request workflow, account deletion or closure | encryption of the database and disk depends on the hosting chosen; privacy policy not final; no automatic removal after retention periods (an account with records can be closed, D-0355) |
| Input and business-flow safety | 1.5 | 1.3 | contract validation, idempotency, transactions, webhook signature check, upload checks, content security policy, attack scan of the running stack in CI, as a stranger and as Super Admin, with malformed requests to every operation as Super Admin and as a customer (D-0357); no server error and no medium or high finding left unexplained (D-0331, D-0332) | the attack scan does not try the signed-in web pages or multi-step misuse; payment flows untested with a real provider; malware scan only when ClamAV is switched on (client checked against a real ClamAV in CI) |
| Mobile | 1.0 | 0.75 | tokens in Android Keystore, HTTPS only, release build signed with a throwaway key in CI (from 23 December; this line said so earlier, when CI built it unsigned) | opened on an emulator in CI, signed in to a running test system up to an approved order, never run on a physical phone; no screen-reader or rooted-device check; minimum Android is 7.0 |
| Secrets, configuration, dependencies | 1.0 | 0.9 | no secrets in the repository (scan in CI), dependency audit fails on high or critical, SBOM, start-up refuses missing settings | production configuration not yet reviewed (no server) |
| Audit and security events | 0.75 | 0.6 | append-only audit log, views of sensitive records logged, security log events, optional database role that refuses changes to evidence records (checked in CI) | 180-day retention and clock sync not proven on a host; no alerting (not requested); the database role is not on until it is set up |
| Backup, release, test evidence | 0.75 | 0.45 | restore tool tested on a test database, rollback steps, CI on every push | no restore on the production database; no load test on the production server |
| **Total** | **10.0** | **8.35** | | |

**Result: below the 9.0 gate today.** Most of the gap can only be closed on the real server and phone.

## Before launch

- [ ] Server: only 80, 443 and restricted SSH open; automatic security updates on.
- [ ] `.env` filled on the server, file permission 600, copy in a password manager.
- [ ] Database reachable only from the server; encryption at rest and backups on.
- [ ] Super Admin and General Manager have authenticators and stored recovery codes.
- [ ] `UPLOAD_SCANNER=clamd`, the scanner running and `check-scanner.js` passing.
- [ ] The application limited to its database role (runbook, "Limit what the application may change").
- [ ] `PASSWORD_BREACH_CHECK=hibp` and the server can reach api.pwnedpasswords.com (or `none`, decided on purpose).
- [ ] Log copy and clock synchronisation working (runbook), one sample kept as evidence.
- [ ] Backup taken and restored once; load test run.
- [ ] App tried on real phones, including TalkBack.
- [ ] Named person responsible for incidents and CERT-In reporting.
- [ ] External penetration test booked for within 90 days.

## Scans

The `security` job in CI runs the secrets scan, security lint, expression check and dependency audit on every push; its output is
kept with each run on GitHub. Run the same locally with `npm run security`.
