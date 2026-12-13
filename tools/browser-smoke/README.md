# Portal browser smoke test (manual, not part of CI)

Drives the management portal in a real Chrome with Playwright, against a stand-in API with made-up data (no MongoDB, no real accounts).
It signs in (including the two-step code), opens the staff users list, switches language and theme, checks cookie flags, runs axe-core
(WCAG 2.0/2.1/2.2 A and AA rules) on each page, and saves screenshots to /tmp.

```
node tools/browser-smoke/stand-in-api.mjs &                       # API on 127.0.0.1:3999
(cd apps/web && KPF_API_ORIGIN=http://127.0.0.1:3999 npx next dev -p 3100) &
npm i --prefix /tmp/axe axe-core                                  # axe is not a project dependency
python3 tools/browser-smoke/portal_smoke.py                       # needs: pip install playwright, Google Chrome
```

An automated scan finds only part of the accessibility problems; it does not replace testing with a keyboard and a screen reader.
The stand-in API answers like the real one only for the few calls the portal makes. Stop the two background processes when done.

`portal_setup_smoke.py` is a shorter run (about a minute) of only the first-time Super Admin set-up pages (`/setup`), against the same stand-in API.
