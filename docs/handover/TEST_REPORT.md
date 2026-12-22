# Test report

Run on 23 December 2026 on the development machine, on the code of that day. CI repeats the automated checks on every push; its
results are on GitHub under Actions. This is not a test of the live server, which does not exist yet.

| Kind | What ran | Result |
|---|---|---|
| Lint, format, contract, unit tests, web build | `npm run ci` | passed; 861 tests, 0 failed (tests that need a database are skipped here) |
| API with a real MongoDB replica set | `node --test` in `apps/api` with `KPF_REQUIRE_DB=1` | 807 passed, 0 failed, 0 skipped |
| Customer app | `npm run mobile:ci` | 265 passed, 0 failed |
| Web portal | `node --test` in `apps/web` | 279 passed |
| Shared rules | `node --test` in `packages/shared` | 200 passed |
| End to end: browser and app against a running API | `tools/e2e/ci.sh` | passed; in CI also with the application limited to its database role |
| Public pages in Safari's and Firefox's engines | CI `e2e` job | passed |
| Malware scanner against a real ClamAV | CI `scanner` job | passed |
| Security | `npm run security` (secrets, lint rules, expressions, dependency audit) | passed; 0 known vulnerabilities |
| Load | `docs/PERFORMANCE_TEST.md` | development machine only; repeat on the server |

## Not tested

- On a physical Android phone, with a screen reader, or on a slow mobile network.
- With a real e-mail or payment provider, or the malware scanner on the live server.
- On a production server: deployment, certificate, restore, load.
- User acceptance: `UAT_CHECKLIST.md` is not yet filled in.
- iPhone: there is no iOS build.

Requirement-by-requirement evidence is in `06_project_governance/TEST_MATRIX.csv` and `TRACEABILITY.csv`.
