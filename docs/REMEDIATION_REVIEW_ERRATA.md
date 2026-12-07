# Remediation Pack v1.1 — Independent Review and Errata

Reviewer: Claude (Phase 0, session 2026-12-07). Precedence applied: PRD v2.0 > Blueprint v1.0 > OpenAPI v1.0 > design SVGs > gap answers.
Status: **review findings only. Nothing here is owner-approved.** No OpenAPI v1.1 exists yet.

## 1. What I re-verified directly (from the files, this session)
| Claim | Result |
|---|---|
| OpenAPI v1.0 = 158 paths, 187 operations, 241 schemas, 220 distinct `$ref` targets | Confirmed by `npm run contract:check` (evidence/M1/contract-check.txt) |
| JSON mirror and CSV index are byte-reproducible from the YAML | Confirmed (same check) |
| v1.0 contains none of the proposed `x-*` extensions | Confirmed: 0/187 for all five |
| Spectral on unchanged v1.0 | 0 errors, 40 warnings (39 unused-component, 1 missing info.contact) |
| Marketing created-by field is `customerProfiles.createdByMarketingUserId` | Confirmed, Blueprint lines 670, 863, 1026 |
| PRD says "Up to 100 concurrent users" | Confirmed, PRD line 64 |
| PRD §7.3 says Marketing "opens the app" | Confirmed, PRD line 306 |

## 2. Defects in the pack
| ID | Sev | Finding | Required action |
|---|---|---|---|
| ER-01 | High | `GAP_RESOLUTION...md` lines 173/175 define the Marketing scope with `customer.onboardedByMarketingUserId` and `customer.currentServicePinCodeId`. Neither field exists in the Blueprint. The real fields are `customerProfiles.createdByMarketingUserId` and a PIN per `customerAddresses`. Blueprint line 1026 still says "and/or". | Rewrite predicate: created-by == actor AND the record's PIN is in the actor's active assignments, evaluated per record. Owner to confirm AND (D-0009). |
| ER-02 | Med | Slice order has dependency inversions: geography must precede registration; coupon engine must precede checkout; minimal email templates are needed in foundation (email verification). | Reorder slices before Phase 1 starts. |
| ER-03 | Low | Plan line 52 says "not more than 100 concurrent users". The PRD and Blueprint design point is 100; a test run below 100 would not validate it. | Test AT 100 concurrent authenticated users. |
| ER-04 | Med | Provenance: the pack states it reviewed a 6-file zip, not the full package. Its contract counts were therefore not independently derived. | I re-derived the contract counts (section 1). Other pack claims remain unverified unless listed there. |
| ER-05 | Low | The 48h/1-month grievance timelines predate the pack; the 2026 amendment adds complaint-copy and mandatory NCH registration duties. | Counsel to confirm exact obligations. I have not read the Gazette PDFs. |
| ER-06 | Med | D-0016 (one global active ad) and D-0019 (coupon capacity hold) are product decisions, not PRD-resolved. | Owner confirmation needed. |
| ER-07 | High | D-0004 moves Marketing onboarding to responsive web. PRD §7.3 says Marketing "opens the app" and needs camera/GPS-class device features. | Owner must accept the deviation; add a mobile-browser camera/GPS test row (proposed P1-008). |
| ER-08 | Med | The Master Build Prompt still contradicts the pack (roles, weight, export, Marketing channel). | Apply `docs/MASTER_PROMPT_ADDENDUM.md` once owner approves. |
| ER-09 | Low | `TRACEABILITY.csv` was not regenerated for v1.1 decisions. | Regenerate after owner decisions. |
| ER-10 | Med | D-0007 (invoice after price acceptance) creates void/credit-note work for orders abandoned after acceptance. | Put two options to the accountant; do not choose for them. |

## 3. Decisions still proposed, not owner-confirmed
D-0004, D-0007, D-0009, D-0016, D-0017, D-0018, D-0019, D-0020, D-0021. Formal sign-off tables (PRD Appendix D, Blueprint §13.3) are still all Pending (D-0003).

## 4. External blockers (nobody here can resolve these)
Owner sign-off tables; MFA custodians for Super Admin/GM; accountant (GST invoice timing); counsel (consumer-protection amendment, DPDP, grievance); FSSAI adviser (e-commerce licence); CERT-In applicability decision; pen-test decision or written risk acceptance; brand and Hindi copy review; target-device survey; a real Git repository and remote.

## 5. Not verified by me
46 of the SVG screens and all Hindi copy; Blueprint §5.3.5 onward and §§6-10 line by line; the Gazette PDFs; the FSSAI FAQ text; any application behaviour (none exists).

## 6. Dispositions (2026-12-07, owner-delegated; see DECISIONS.md D-0025 to D-0036)
| ID | Disposition |
|---|---|
| ER-01 | Fixed in `GAP_RESOLUTION_AND_IMPLEMENTATION_CLARIFICATIONS.md`. AND confirmed (D-0009). Blueprint line 1026 "and/or" is left unedited; D-0009 and the clarification override it. Order-address binding still to verify in OpenAPI v1.1. |
| ER-02 | Plan §6 added. |
| ER-03 | Plan wording changed to test AT 100 concurrent users. |
| ER-04, ER-05 | No action possible without counsel; noted in launch gates. |
| ER-06 | D-0016 and D-0019 accepted (default coupon hold 15 minutes). |
| ER-07 | D-0004 accepted with condition P1-008. |
| ER-08 | Addendum approved for use as the override preface. |
| ER-09 | TRACEABILITY still not regenerated; to do with OpenAPI v1.1. |
| ER-10 | D-0032. |
