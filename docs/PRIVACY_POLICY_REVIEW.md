# Privacy Policy Review (owner upload, 2026-12-07)

Reviewed against PRD v2.0 only. This is a consistency review, **not legal advice**; counsel has not reviewed it. Corrected text is in `docs/legal/PRIVACY_POLICY_DRAFT_v0.4.md`.

## Contradictions with the PRD (fixed in draft v0.2)
| # | Policy said | PRD says | Fix |
|---|---|---|---|
| 1 | "Android Application" | Android and iOS apps (PRD §7.1 flow; Blueprint checklist lists Play and Apple accounts) | Title and §1 changed |
| 2 | Customer types: individual, retailer, restaurant, business, or another | Four fixed types: Trader, Restaurant, Shop Owner, Customer | §3.1 |
| 3 | Business/restaurant/shop name is optional | Mandatory (G-04) | Moved to mandatory |
| 4 | Only PIN and address | Mandatory State, District, Taluka, Village/City and PIN | §3.1 |
| 5 | Email verification "where implemented" | Mandatory single-use email link | §3.1, §4 |
| 6 | Delivery and delivery coordination | Customer pickup only; delivery statuses disabled | §3.3, §4, §6.1 |
| 7 | General Manager "or another authorised administrator" approves accounts | Super Admin or General Manager | §5 |
| 8 | No mention of Marketing-assisted onboarding or cash collection | Marketing drafts, hand-off link, cash against invoice with proof and GPS where captured | New §5A |
| 9 | Silent on language, push token, consent records | Consent records with notice version, timestamp, user and language; push notifications; language preference | §3.5 |
| 10 | Logs "as required by law" | Owner confirmed 180-day rolling retention in India | §7 |

## Facts I filled from the package (marked "confirm")
Razorpay as payment provider and AWS Mumbai hosting come from the fixed stack in the package, not from a signed contract. Confirm both before publication.

## Still open (I will not invent these)
Legal entity name, registered address, privacy and grievance email, grievance contact, database/email/SMS/push providers, storage and backup locations, category-wise retention schedule, in-app paths for rights and deletion, Hindi version, SDK and permission review against the built app.

## Items for counsel
- Section 2 says the service area is "Dewas district". The PRD says only configured serviceable PINs such as 455001. Confirm or remove.
- DPDP timing: the 18-month provisions take effect 13 May 2027 per the package's sources; the policy already says "to the extent in force". Counsel should confirm the wording.
- Grievance timelines (48 hours acknowledgement, one month resolution) belong in the grievance process, not promised in the policy text, until counsel confirms.
- Push services may process data outside India (§14 placeholder).

## v0.3 changes (2026-12-07, evening)
Aligned the policy with decisions and the OpenAPI v1.1 draft: no OTP (D-0027; email link verification, password login), SMS only for transactional messages if enabled, staff MFA, favourites and assigned offers listed, device tokens removed on logout, in-App privacy requests with status (v1.1 customer privacy-request operations), separate consumer grievance path with acknowledgement and complaint copy, timelines left for counsel.
Still not publishable: see "Still open" above.

## v0.4 changes (2026-12-07, night)
SMS removed entirely (owner decision D-0041): notifications are in-app, push and email. The policy now says we do not send SMS. The SMS/DLT checklist item is gone.
