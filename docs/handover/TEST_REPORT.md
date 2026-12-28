# Test report

From GitHub Actions run 52252099699 on 28 December 2026 (commit 9615711). CI repeats the automated checks on every push; its results
are on GitHub under Actions. This is not a test of the live server, which does not exist yet.

| Kind | What ran | Result |
|---|---|---|
| Lint, format, contract, unit tests, web build | `verify` job (`npm run ci`) | 906 tests passed, 0 failed (tests that need a database are not counted here) |
| API with a real MongoDB replica set | `api-db` job | 865 passed, 0 failed, 0 skipped |
| Customer app | `mobile` job | 288 passed, 0 failed |
| Every operation as a stranger, customers and each staff role | `apps/api/test/access-sweep.integration.test.js`, part of the API tests | passed |
| End to end: browser and app screens against a running API | `e2e` job | passed; also with the application limited to its database role |
| Signed Android app on an emulator, signed in to a running system | `android` job | sign-in, price, cart, order, staff approval seen on the phone: passed |
| Public pages in Safari's and Firefox's engines | CI `e2e` job | passed |
| Malware scanner against a real ClamAV | CI `scanner` job | passed |
| Security | `security` job (secrets, lint rules, expressions, dependency audit) | passed |
| Attack scan of the running stack | `deploy` job: a stranger, a Super Admin, and malformed requests as a customer | no server error; no unexplained medium or high finding |
| Load | `docs/PERFORMANCE_TEST.md` | development machine only; repeat on the server |

## Not tested

- On a physical Android phone, with a screen reader, or on a slow mobile network.
- With a real e-mail or payment provider, or the malware scanner on the live server.
- On a production server: deployment, certificate, restore, load.
- User acceptance: `UAT_CHECKLIST.md` is not yet filled in.
- iPhone: there is no iOS build.

Requirement-by-requirement evidence is in `06_project_governance/TEST_MATRIX.csv` and `TRACEABILITY.csv`.
