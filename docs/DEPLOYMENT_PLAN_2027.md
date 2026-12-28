# Deployment plan to 5 January 2027

Written 22 December 2026, updated 28 December. Server steps are in `deploy/RUNBOOK.md`; this page says what is ready, what is not, what only the owner can
supply, and by when.

## 1. What works today

Run end to end on a full local stack (API, worker, web app, database, browser and the app's own code) with test data. CI also builds
the server images and starts them.

- Super Admin set-up with two-step sign-in; staff invitation for the other three roles; password reset.
- Places, units, categories, products with pictures and served PIN codes, prices, opening stock; file imports for products, prices,
  opening stock and customer opening balances.
- Customer sign-up (in the app, or started by staff and finished by the customer from a one-time link), email check, approval.
- Order, review and approval, coupons and offers, advertisements, support tickets, grievances, published legal texts.
- **Cash** at the counter and by Marketing staff (off until switched on), and **online payment** with refunds (tested against a
  stand-in for Razorpay only).
- **GST invoices** and **credit notes**, once the company details are typed in Settings.
- Customer and business statements, dashboard, sales reports, exports, audit log.
- In-app notices, switched on in one step under **Notifications**; push messages once a Firebase project exists.
- The WhatsApp button.

Not yet run anywhere: a real hosting server, a real email provider, a real Razorpay account, a real Android phone, the file scanner.

## 2. What is not built

| Gap | Effect at launch |
|---|---|
| SMS notifications (dropped by the owner, D-0041) | Customers see updates in the app, by e-mail and, if set up, by push. |
| iPhone release | Android only. |
| WhatsApp logo | The button shows the word "WhatsApp". |
| More than one stock location | One central store, as Release 1 is specified. |

## 3. What only the owner can supply

In order of urgency. Every date assumes the ones before it were met.

| # | Needed | By | Why |
|---|---|---|---|
| 1 | Server, DNS record for kunalpoultryfarms.in, managed MongoDB, e-mail account: typed into `deploy/.env` on the server | **29 Dec** | Nothing can be tested for real before this. Runbook, "First start". |
| 2 | Razorpay test keys and webhook secret, in the same file | 30 Dec | To try a real payment and refund. |
| 3 | Invoice details, typed into Settings; your accountant checks a sample invoice and credit note | 30 Dec | Invoices are not issued without them. |
| 4 | Android upload key, in `apps/mobile/release.env` or as GitHub secrets (`apps/mobile/README.md`) | 30 Dec | Needed to build the release app. |
| 5 | Logo for the app icon (the current one is temporary) | 30 Dec | Goes into the release build. |
| 6 | Terms, Privacy Notice (its `[Insert …]` blanks), Contact and complaints text | 30 Dec | Sign-up cannot go on without Terms and Privacy Notice. |
| 7 | A General Manager account for a second person | 30 Dec | Whoever fills in a sign-up cannot approve it, not even the Super Admin. |
| 8 | Products, pictures, prices, opening stock, WhatsApp number | 31 Dec | Entered in the portal. |
| 9 | Hindi review of screens added after 23 December | 31 Dec | Parts are not reviewed (`06_project_governance/DECISIONS.md`). |

No Google Play: customers download the app from your own site (`deploy/RUNBOOK.md`, "Give customers the Android app"). Check
Google's developer-verification date for India.

## 4. Legal points to settle with your adviser before going live

The full list is in `docs/LEGAL_AND_OPERATIONAL_LAUNCH_GATES.md`. The ones with a date or that block sales:

- The Consumer Protection (E-Commerce) (Amendment) Rules, 2026 apply from **1 January 2027**, before the planned launch. They concern
  what must be shown (business identity, complaint officer), complaint handling times, price-reduction display and more. The app now has
  a place for the contact text; **what it must say is your adviser's call.**
- FSSAI licence covering online sale; GST registration and tax codes; invoice wording.
- CERT-In incident reporting and log keeping.

## 5. Values you fill in

Never send these by chat or email, and never commit them.

| File | What is in it |
|---|---|
| `deploy/.env` (copy `deploy/env.production.example`) | Domain, database address, two secrets you generate, email account, file scanner choice, public contact email, the leaked-password check, Razorpay keys, complaint and privacy periods |
| `apps/mobile/release.env` (copy `release.env.example`) | Server address, app version, upload key and its passwords |

Entered in the web portal after the first start, not in a file: places, Terms, Privacy Notice, Contact text, WhatsApp number,
low-stock number, the counter cash switch, the notice wording, units, categories, products, prices, stock, coupons, advertisements, staff.

## 6. Dates

| Date | Owner | Development |
|---|---|---|
| 28–29 Dec | Server, database, e-mail; first start | Remaining items that need nothing from you; fix what the first start shows |
| 30 Dec | Keys, legal texts, company details, upload key, logo, second manager | Release APK; e-mail delivery, payment and refund with test keys |
| 31 Dec | Products, prices, stock; Hindi review | Test on real Android phones; backup and restore test |
| 1–2 Jan | Trial orders with a few staff and customers | Fix faults |
| 3–4 Jan | Go / no-go | Freeze; final backup |
| 5 Jan | Open to customers | Watch logs and e-mail delivery |

These dates depend on the accounts and details above arriving on time.

## 7. Go / no-go check

1. `https://kunalpoultryfarms.in/api/v1/health` answers, and both containers are "healthy".
2. A sign-up email, an activation email and a password reset arrive in a real inbox (not spam).
3. One customer registers on a real phone, is approved, orders, pays and collects; the invoice is correct in your accountant's eyes.
4. A database backup has been restored once into a spare database.
5. Terms, Privacy Notice and Contact pages show the final text.
6. The Super Admin's and General Manager's recovery codes are stored safely.
