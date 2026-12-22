# End-to-end journey

Runs the real API, worker, management portal and customer-app screens together against a throwaway MongoDB database (`kpf_e2e`).
It is the check that the parts fit each other; the unit and integration tests check the rules.

What it does, in order: first Super Admin set-up with the authenticator app, places down to one PIN code, unit, category, product
(served PIN code and picture), publish, price rule, farm location, opening stock, placeholder Terms and Privacy Notice, customer
sign-up and email check, approval, order, order approval, order status, a visit to every page of the portal, a coupon and an
advertisement used in the app, a support ticket with a staff reply, a customer password reset from the e-mail link, and an assisted sign-up that the customer finishes from The last step changes a customer's allowed types and opens the staff signed-in devices page.
the one-time link and that the person who filled it in cannot approve (the General Manager approves it). Then, for a General
Manager, an Assistant Manager and a Marketing user: invitation, activation link, sign-in (two-step where required), every page in that
role's menu, and a forgotten-password reset.

Every portal page the journey checks, and the pages open without signing in, are also tested for accessibility with axe-core (WCAG 2.2
A and AA rules, in light and dark). A failing rule fails the run; `A11Y_SOFT=1` lists them all instead. Such tools find only part of the
problems: keyboard and screen-reader checks by a person are still needed.

The order stops at "payment pending": cash collection and invoices are not built yet.

## Run it

Needs: a MongoDB replica set, `npm ci` here and in `apps/mobile`, Python 3 with `playwright`, Google Chrome, and the line
`127.0.0.1 kpfapi` in `/etc/hosts`. `openssl`; ports 2525, 3000, 3001, 3443 and 8025 must be free.

To check other browsers too, install them (`playwright install --with-deps webkit firefox msedge`) and set
`E2E_ENGINES="webkit firefox msedge"`. CI does this: the pages that need no sign-in are opened in each, and a second sign-in
opens every portal menu page (through a test-only HTTPS front, which Safari's engine needs; D-0321). It is not the same as a test
on a real iPhone.

    MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true' tools/e2e/ci.sh

With a server that enforces access control, add `E2E_LEAST_PRIVILEGE=1` and give `MONGODB_URI` an administrator: the API and the
worker then run with only the application's database role (`apps/api/src/db/app-role.js`), as CI does.

It takes about nine minutes, much of it waiting for the price rule, coupon and advertisement to start (none can be published with a
start in the past).

| File | Use |
| --- | --- |
| `ci.sh` | starts everything, runs the steps in order, stops everything |
| `run.py` | the portal steps (`python3 tools/e2e/run.py <step>`), and `look <path> [button]` to list a page's form fields |
| `../../apps/mobile/e2e/journey.e2e.js` | the customer-app steps: `register`, `order`, `track`, `support`, `support-read`, `offer`, `forgot`, `signin-new` |
| `smtp-catcher.mjs` | a throwaway mail server; messages are readable at `http://127.0.0.1:8025` |
| `reset.mjs` | empties the database; refuses a name that does not end in `_e2e` |

All names, passwords and texts in these files are made up for the test. Do not point them at a real database.
