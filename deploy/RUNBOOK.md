# Deployment runbook (single server)

One Linux server runs the API, the background worker, the web app and an HTTPS proxy with Docker Compose. The database is a managed MongoDB
replica set outside the server. The Blueprint's target is AWS ECS; the same images can move there later (D-0235).

## What you need before the first start

| Item | Notes |
|---|---|
| Server | Ubuntu LTS in Mumbai (ap-south-1), 2 vCPU. 4 GB RAM without the file scanner, 8 GB with it. Disk 40 GB or more. |
| Domain | `kunalpoultryfarms.in`: an A record pointing to the server's public address. |
| Open ports | 80 and 443 only, plus SSH from your own address. |
| MongoDB | Managed replica set (for example MongoDB Atlas, Mumbai) with backups switched on. Allow only the server's address. |
| E-mail | An SMTP account and a sender address on your domain, with SPF and DKIM set up as the provider describes. |
| Software | Docker Engine with the Compose plugin, and git. |
| Outbound access | HTTPS to `api.pwnedpasswords.com` when `PASSWORD_BREACH_CHECK=hibp` (the breached-password check). If it cannot be reached, passwords are accepted on the other rules and the log says so. |

## First start

The application is on the branch `phase1/slice-a-registration`. The branch `main` is older and does **not** hold it, so name the
branch when you clone:

    git clone -b phase1/slice-a-registration https://github.com/go-harshal/KPF.git kpf && cd kpf/deploy
    ./setup.sh                                    # writes .env (the two secrets filled in) and backup.passphrase
    nano .env                                     # MONGODB_URI, EMAIL_FROM_ADDRESS, SMTP_HOST, SMTP_USER, SMTP_PASSWORD
    ./setup.sh --test-mail your-email-address     # builds, checks, starts
    ./first-admin.sh your-email-address "Your Name"

`setup.sh` starts nothing until the settings are complete, the database answers and the e-mail login is accepted. It names each
line that says `FAIL`, sends you one test message and prints no password. `first-admin.sh` loads the served place (PIN 455001)
and prints the one-time setup code, which expires in one hour: open `https://kunalpoultryfarms.in/setup`, enter it, set the
password and add the authenticator app. Then check `curl https://kunalpoultryfarms.in/api/v1/health`.

Keep a copy of `.env` in a password manager. If `MFA_SECRET_ENCRYPTION_KEY` is lost, every management account must set up its
authenticator again.

With the file scanner on (the default), check it once, about ten minutes after the first start (it downloads its virus
signatures first; uploads are refused with a "try again" answer until it is ready):

    docker compose exec api node apps/api/scripts/check-scanner.js

It must end with "The scanner works."

## Create the Super Admin (once)

`first-admin.sh` above does it. If the code expired before you used it, run the script again; it gives a new one.

## Limit what the application may change (recommended)

The application never changes or deletes audit, consent, ledger, stock-movement or price-history records. This makes the
database itself refuse it, so a fault or an attacker in the application cannot either.

1. Make the role `kpfApp`.
   - Atlas: `docker compose run --rm migrate node apps/api/scripts/database-role.js` prints one `atlas` command line; run it
     with the Atlas command line tool.
   - Your own server: put the administrator connection string in `.env` as `MONGODB_MIGRATE_URI`, then
     `docker compose run --rm migrate node apps/api/scripts/database-role.js --apply`
2. Make a database user with only that role, with a long random password.
3. In `.env`: `MONGODB_MIGRATE_URI` = the old, stronger connection string; `MONGODB_URI` = the new user's. Then
   `docker compose up -d` and sign in once to check.

**After an update that adds collections** the role must learn them, or the new feature answers with an error. On your own
server this happens by itself when the stack starts. On Atlas, run the printed command again with `update` instead of `create`.

## The served places

`first-admin.sh` loads the list shipped with the application, which holds the one place served today: PIN 455001 in Dewas.
Registration refuses every other address.

To serve more places later, add them on the web app's Geography screen, or prepare a CSV as `docs/GEOGRAPHY_IMPORT.md`
describes, copy it in (`docker compose cp served-places.csv api:/tmp/served-places.csv`) and import that file the same way.
If lines are refused, fetch the file that says why: `docker compose cp api:/app/data/geography/reports ./geo-reports`.

## Publish Terms, Privacy Notice and Contact

In the web app open Content, fill in the final text and publish. The app and `https://kunalpoultryfarms.in/legal/privacy` show the published
version. `https://kunalpoultryfarms.in/legal/account-deletion` explains account deletion (Google Play would ask for both addresses, if ever used).

In **Contact** put the legal name of the business, its addresses, the customer-care contact, and the grievance officer's name, e-mail,
telephone and mobile. A change to the e-commerce consumer rules takes effect on 1 January 2027 and asks for these to be shown
prominently. Have your adviser confirm this and the other points in `docs/LEGAL_AND_OPERATIONAL_LAUNCH_GATES.md` before launch.

## Set up the business data (once, in the web app)

Do these in order. Each step needs the one before it.

First, once: open **Notifications** and press the button that switches on the suggested in-app notices (English and Hindi). Until
then customers are told nothing inside the app when their order, ticket or complaint changes. Read or edit the wording there first if
you wish. `preflight.js` prints a note while nothing is switched on.

1. Settings: collection hours, WhatsApp number, low-stock threshold, and the company details for invoices (legal name, address,
   state, GSTIN, number prefix), exactly as registered; then switch invoices on. Have your accountant check the first one.
   Online payment also needs the three `RAZORPAY_` lines in `.env` and, in Razorpay, a webhook to
   `https://kunalpoultryfarms.in/api/v1/webhooks/razorpay` with the same secret, for the events `payment.captured`, `order.paid`,
   `payment.failed`, `refund.processed` and `refund.failed`.
2. Inventory > Opening: enter the farm's name and address and mark it validated. Customers see it only after this.
3. Units, categories, then products. Many products can be loaded from one file ("Products" on the Imports page; columns in
   `docs/IMPORT_TEMPLATES.md`); they arrive as drafts. A product needs its GST rate, its PIN codes and customer types, and must be
   published.
4. Prices: Imports and exports > Import from a file > "Prices" (download the template there), or one by one under Prices.
   Read the check result before posting: posted prices are published.
5. Stock on hand: the same page, "Opening stock". Products show "Unavailable" until this is done.
6. Users: invite the General Manager and other staff. A registration the Super Admin fills in for a customer needs a second
   person (the General Manager) to approve it.

## Before going live: load test

Once, before real customers use it, check the server with 100 users at the same time (`docs/PERFORMANCE_TEST.md`). On the server,
with Node.js 22, from the repository folder:

    npm ci
    MONGODB_URI='<the database address>' npm run loadtest -- --seconds 90

It fills a new database of its own with made-up data and drops it at the end, so the database user must be allowed to create and drop
databases. Do not run it while customers are using the system: it takes a large share of the server.

## Give customers the Android app

The app is not on Google Play (owner, 23 December 2026). Customers download it from your own site.

1. Build the signed app (`apps/mobile/README.md`, "Release build for Android" or "Signed build on GitHub") with
   `KPF_API_BASE_URL=https://kunalpoultryfarms.in/api/v1`.
2. Copy the `.apk` to the server as `deploy/download/kpf.apk`. No restart is needed.
3. Give customers the address `https://kunalpoultryfarms.in/download/kpf.apk`. Only give it out from your own messages and premises, so
   nobody is led to a copy from somewhere else.

For a new version, raise `KPF_VERSION_CODE`, build with the **same key** and replace the file. Phones do not update by themselves:
tell customers to download it again. A build signed with a different key will not install over the old one.

Google has announced that certified Android phones will ask for apps installed outside Play to come from a developer it has
verified, country by country. Check <https://developer.android.com/developer-verification> for the date that applies in India and
register before it.

## Push messages

Optional. Customers' phones show a message when an order, ticket or complaint changes.

1. Create a project in the Firebase console and add an Android app with the package name `com.kunalpoultryfarms.customer`.
2. Download that app's `google-services.json` and put it in `apps/mobile/android/app/` before building the app (GitHub build: save
   it as the secret `KPF_GOOGLE_SERVICES_JSON_BASE64`). An app built without it receives no push messages.
3. In Project settings, "Service accounts", generate a private key. Copy the file to the server as `deploy/secrets/fcm.json`,
   then `sudo chown 1000 deploy/secrets/fcm.json && sudo chmod 400 deploy/secrets/fcm.json`. Treat it like a password.
4. In `deploy/.env` set `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_FILE=/run/kpf-secrets/fcm.json`, then `docker compose up -d`.
5. In the web app, Notifications: publish the push text for each event, tick push for it, and switch the push provider on.
6. On a real phone: install the new build, sign in as an approved customer, allow notifications, then change one of that
   customer's orders and check that the message arrives and that tapping it opens the order.

A phone is registered only after its customer is approved, signs in and allows notifications. Message text passes through
Google's service. The Privacy Notice must say so.

## When someone asks to delete their account

The request appears in the web app under Privacy requests. Check who is asking, then:

- **Never ordered, and no ticket, complaint or payment:** open the customer, deactivate, then "Delete account". This cannot be undone.
- **Has records:** the screen says so and offers "Close account and keep the records". First finish what is open (orders, tickets,
  complaints, refunds, cash entries, the statement balance); it refuses until then and names what is left. Closing erases the sign-in,
  e-mail, mobile numbers, devices and preferences. Orders, invoices, payments, statements, tickets and complaints stay, with the name
  and billing address they were made under, and so does whatever people wrote or attached inside them. This cannot be undone.
- Nothing removes the kept records automatically when their legal period ends. How long to keep them is for your accountant and
  lawyer; removing them then is work for a person until a tool exists.

Record the outcome on the privacy request. Staff accounts: deactivate, then "Delete account" under Users.

## Update to a newer version

    cd kpf && git pull && cd deploy
    docker compose up -d --build
    docker compose ps

## Roll back

    cd kpf && git checkout <the previous commit> && cd deploy && docker compose up -d --build

A newer version may have added fields or indexes to the database; older code ignores extra fields. Take a database snapshot, or run `./backup.sh`, before every update.

## Backups

Two things hold the business: the database and the uploaded files (product pictures, attachments, exports). Back up both.

1. **Database service.** Switch on the managed service's backups. They are the main protection.
2. **A copy you hold yourself.** `backup.sh` puts the database and the uploaded files into one encrypted file. Set it up once, in the
   `kpf/deploy` folder:

       openssl rand -base64 32 > backup.passphrase && chmod 600 backup.passphrase
       cat backup.passphrase          # copy this into your password manager now
       ./backup.sh                    # must end with "backup written: ..."

   Without the passphrase a backup cannot be opened, and a passphrase kept only on the server is lost with the server.

3. **Every night.** Add to `crontab -e` (one line):

       30 1 * * * /home/YOU/kpf/deploy/backup.sh >> /home/YOU/kpf-backup.log 2>&1

   Files go to `deploy/backups` and are removed after 30 days (`KPF_BACKUP_DIR` and `KPF_BACKUP_KEEP_DAYS` change that).
4. **Move the files off the server**, to storage you control. A backup that stays on the server is lost with it. The script does not
   do this, because it depends on the storage you choose.

The backup holds customers' personal data and password hashes: limit who can read it. Keep `.env` in your password manager too:
without `MFA_SECRET_ENCRYPTION_KEY` the restored staff accounts must set up their authenticators again.

## Restore

Test this once before launch, into a new database name. From `kpf/deploy`, with `backup.passphrase` in place:

1. In `.env` set `MONGODB_DB` to a new, empty database (for example `kpf_restored`). The tool refuses one that holds data.
2. Open the backup:

       mkdir restore && gpg --batch --pinentry-mode loopback --passphrase-file backup.passphrase --decrypt backups/kpf-DATE.tar.gz.gpg | tar xzf - -C restore

3. Check the database copy, then restore it:

       docker compose run --rm --no-deps --user "$(id -u):$(id -g)" -v "$PWD/restore:/restore:ro" migrate node apps/api/scripts/restore-database.js --from /restore/database
       docker compose run --rm --no-deps --user "$(id -u):$(id -g)" -v "$PWD/restore:/restore:ro" migrate node apps/api/scripts/restore-database.js --from /restore/database --yes

4. Uploaded files, into the new server's empty file store:

       docker compose run --rm --no-deps -T --entrypoint tar migrate xzf - -C /data/assets < restore/assets.tar.gz

5. `docker compose up -d`, sign in, and check that recent orders and product pictures are there.
6. `rm -rf restore`: it holds the data unencrypted.

## Keep logs for 180 days, and keep the clock right

CERT-In's Directions ask for 180 days of logs kept in India and for clocks synchronised to Indian time servers. Confirm with your
adviser that this applies to you. Docker keeps only a limited amount, so copy the logs out every day. From `kpf/deploy`, add to
`crontab -e` (one line; `%` must be written `\%` there):

    55 23 * * * cd /home/YOU/kpf/deploy && mkdir -p logs && docker compose logs --no-color --timestamps --since 24h | gzip > logs/$(date +\%F).log.gz && find logs -name '*.log.gz' -mtime +180 -delete

Copy the `logs` folder to storage in India that only named people can read. This covers the application containers. The server's own
sign-in and system logs, and the database service's logs, need the same treatment.

For the clock, set `NTP=time.nplindia.org` in `/etc/systemd/timesyncd.conf` (confirm the current server names with NPL or NIC), run
`sudo systemctl restart systemd-timesyncd` and check with `timedatectl timesync-status`.

## When something is wrong

- `docker compose ps` shows what is down. `docker compose logs --tail 100 api` (or `web`, `worker`, `proxy`) shows why.
- "Invalid environment" lists the settings to fix in `.env`; then `docker compose up -d`.
- To test the settings, database and e-mail login again: `docker compose run --rm --no-deps api node apps/api/scripts/preflight.js`.
- No e-mail arrives: check `docker compose logs worker` for "smtp server check failed", then the provider's own log.
- No certificate: the domain must point to this server and ports 80 and 443 must be open. See `docker compose logs proxy`.
- A lost authenticator: `docs/MFA_RECOVERY_RUNBOOK.md`.
