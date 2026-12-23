# Deployment plan to 5 January 2027

Written 22 December 2026, updated the same day. Server steps are in `deploy/RUNBOOK.md`; this page says what is ready, what is not, what only the owner can
supply, and by when.

## 1. What works today

Run end to end on a full local stack (API, worker, web app, database, browser and the app's own code) with test data. CI also builds
the server images and starts them.

- Super Admin set-up with two-step sign-in; staff invitation for the other three roles; password reset.
- Places, units, categories, products with pictures and served PIN codes, prices, opening stock; file imports for products, prices,
  opening stock and customer opening balances.
- Customer sign-up (in the app, or started by staff and finished by the customer from a one-time link), email check, approval.
- Order, review and approval, coupons and offers, advertisements, support tickets, grievances, published legal texts.
- **Cash at the counter** (off until the Super Admin switches it on): record, confirm, stock goes down, ready, collected.
- Customer and business statements, dashboard, sales reports, exports, audit log.
- In-app notices, switched on in one step under **Notifications**.
- The WhatsApp button.

Not yet run anywhere: a real hosting server, a real email provider, a real Android phone, the file scanner.

## 2. What is not built

| Gap | Effect at launch |
|---|---|
| Invoices | A counter-cash sale completes without a tax invoice from the system. **Ask your GST adviser how you will invoice until then.** |
| Online payment (the server side of Razorpay exists; the app has no checkout step) and refunds | Cash at the counter only. |
| Cash collected by Marketing staff | Only the Super Admin records counter cash. |
| Push notifications, and email or SMS copies of order notices | Customers see order updates in the app. Sign-up, activation and password emails are built. |
| iOS release | Android only. |
| WhatsApp logo | The button shows the word "WhatsApp". |

## 3. What only the owner can supply

In order of urgency. "By" is the last safe day, leaving time to test before 5 January.

| # | Needed | By | Why |
|---|---|---|---|
| 1 | Invoice details: legal name, GSTIN, address, FSSAI number, invoice numbering, and payment gateway keys | when ready | Invoices and online payment start once you supply these. |
| 2 | **Decision: how the Android app reaches customers.** A *new personal* Google Play account must first run a 14-day closed test with 12 testers, then apply. Starting 23 December that ends on 6 January at the earliest, so it cannot meet 5 January. Use an organisation account (business verification takes time, start now), an existing account that is exempt, or give the APK file to customers directly for the first weeks. | 23 Dec | Fixed waiting times that nobody can shorten. |
| 3 | Email account: SMTP host, user, password, sender address on your domain, with SPF and DKIM | 26 Dec | The server refuses to start without it. Sign-up, activation and password reset all need it. |
| 4 | Server, domain name, managed MongoDB (see the runbook) | 26 Dec | Nothing can be tested for real before this. |
| 5 | Android upload key, in `apps/mobile/release.env` or as GitHub secrets (`apps/mobile/README.md`, "Signed build on GitHub") | 27 Dec | Needed to build the release app. |
| 6 | **The list of places and PIN codes you serve** | 28 Dec | The list is empty on purpose. **Until it is loaded nobody can register.** |
| 7 | Terms, Privacy Notice (its `[Insert …]` blanks), Contact and complaints text | 29 Dec | Sign-up cannot go on without Terms and Privacy Notice. Published in the portal. |
| 8 | A General Manager account for a second person | 29 Dec | Whoever fills in a sign-up cannot approve it, not even the Super Admin. |
| 9 | Products, pictures, prices, opening stock, WhatsApp number | 31 Dec | Entered in the portal. |
| 10 | Logo for the app icon (the current icon is temporary) | 27 Dec | Goes into the release build. |
| 11 | Hindi review of the newer screens | 31 Dec | Parts are not yet reviewed (see `06_project_governance/DECISIONS.md`). |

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
| `deploy/.env` (copy `deploy/env.production.example`) | Domain, database address, two secrets you generate, email account, file scanner choice, public contact email, the leaked-password check, Razorpay keys (leave empty for now), complaint and privacy periods |
| `apps/mobile/release.env` (copy `release.env.example`) | Server address, app version, upload key and its passwords |

Entered in the web portal after the first start, not in a file: places, Terms, Privacy Notice, Contact text, WhatsApp number,
low-stock number, the counter cash switch, the notice wording, units, categories, products, prices, stock, coupons, advertisements, staff.

## 6. Dates

| Date | Owner | Development |
|---|---|---|
| 22–23 Dec | Decision 2; order server, domain, email, database | Remaining items that need nothing from you |
| 24–27 Dec | Email, server, upload key, logo | Fix what CI and the journey show |
| 28–29 Dec | PIN list, legal texts, second manager | First start on the real server; fix what it shows; test email delivery |
| 30–31 Dec | Products, prices, stock; Hindi review | Release APK; test on real Android phones; backup and restore test |
| 1–2 Jan | Trial orders with a few staff and customers | Fix faults |
| 3–4 Jan | Go / no-go | Freeze; final backup |
| 5 Jan | Open to customers | Watch logs and email delivery |

These dates depend on the accounts and details above arriving on time.

## 7. Go / no-go check

1. `https://<domain>/api/v1/health` answers, and both containers are "healthy".
2. A sign-up email, an activation email and a password reset arrive in a real inbox (not spam).
3. One customer registers on a real phone, is approved, orders, pays at the counter and collects; you have issued the invoice the way
   your adviser told you to.
4. A database backup has been restored once into a spare database.
5. Terms, Privacy Notice and Contact pages show the final text.
6. The Super Admin's and General Manager's recovery codes are stored safely.
