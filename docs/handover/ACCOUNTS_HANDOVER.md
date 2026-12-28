# Third-party accounts and keys

Every account should be in the farm's own name, with the farm's e-mail address as owner and two-step sign-in switched on. Write the
owner and where the password is kept (a password manager). Never write passwords or keys in this file.

| Account | Needed for | Needed by | Owner | Kept in |
|---|---|---|---|---|
| Domain name registrar | the web address | first deployment | | |
| Server or cloud (AWS Mumbai or similar) | running the application | first deployment | | |
| MongoDB managed service | database and its backups | first deployment | | |
| E-mail sending (SMTP) | confirmation, activation and password links | first deployment | | |
| Google developer verification | installing the app outside Google Play (see `deploy/RUNBOOK.md`) | before Google's date for India | | |
| Android signing key and its passwords | every app update; if lost, updates may be impossible | first release build | | |
| Source code (GitHub) | code and automated checks | now | | |
| Razorpay | online payment (built; needs the keys and the webhook secret) | before launch | | |
| Firebase | push messages (built; off until set up) | optional | | |
| SMS provider and DLT registration | SMS (not built) | later | | |
| Apple Developer Programme | releasing the iPhone app | later | | |

Where each value goes: `deploy/env.production.example` (server) and `apps/mobile/release.env.example` (app release).

## Handover steps

1. Make each account owner the farm; remove the builder's access or reduce it.
2. Generate new server secrets on the live server.
3. Change any password that was shared during the build.
4. Store a copy of `.env` and the signing key in two safe places.
5. Record the date and who received what.
