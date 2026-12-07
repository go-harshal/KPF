# KPF Release 1 — Legal, Food-Safety and Operational Launch Gate Checklist

**Review date:** 7 December 2026  
**Purpose:** Convert out-of-scope-looking compliance observations into explicit launch gates without pretending to provide legal advice.

## 1. Consumer e-commerce — January 2027 change

The Gazette notification for the Consumer Protection (E-Commerce) (Amendment) Rules, 2026 is dated 9 September 2026 and states an effective date of **1 January 2027**. The project must not rely only on the earlier PRD assumption if the public release occurs on/after that date.

Before public launch, counsel must determine the precise applicability to KPF's own-brand customer app and sign off:
- legal entity name and principal/branch addresses displayed prominently;
- customer-care contact and grievance officer email, telephone and mobile displayed accessibly;
- grievance acknowledgement within 48 hours, a recorded/copy of complaint to the complainant, and resolution within one month;
- participation in National Consumer Helpline convergence where applicable;
- clear labelling of sponsored product/listing placements;
- when advertising a price reduction, display the prior price based on the lowest price during the preceding 30 days as the amendment defines;
- seller/entity name prominence on invoices as prescribed;
- annual dark-pattern self-audit and prominent certificate;
- complaint evidence, timestamps, SLA monitoring and escalation audit.

PRD scope exclusion for a product-return workflow is not a waiver of statutory rights or grievance remedies. Build a distinct grievance path and let counsel approve what remedies/policy statements are appropriate.

## 2. FSSAI / food business licensing

The official FSSAI licensing FAQ states that an FBO selling its own products through its own e-commerce/online platform is required to obtain a licence under the e-commerce category as well. The FAQ also discusses premise-based licensing and turnover/capacity categories. It is not enough to assume that a farm's existing licence automatically covers the online platform.

Before product publication or food sale:
- obtain FSSAI/FoSCoS adviser confirmation of the relevant e-commerce, farm, production, slaughtering, storage, retail/wholesale and premise-level categories;
- confirm which licences/registrations belong to which legal entity and premises;
- capture valid licence number, validity dates, status and supporting evidence in a controlled regulatory profile;
- prevent listing/checkout when required permission is absent, expired, suspended or cancelled;
- show required licence/food-business disclosures in the appropriate customer-facing places and invoice/receipt;
- define who updates and verifies renewals.

The application must never seed a sample licence number or represent a pending application as a valid licence.

## 3. CERT-In operational readiness

For entities covered by the CERT-In Directions, verify and implement:
- accurate system time synchronised to prescribed NTP sources;
- incident triage/escalation with capability to report specified incidents within six hours;
- a designated Point of Contact registered/maintained with CERT-In;
- secure rolling 180-day retention of ICT system logs within Indian jurisdiction;
- exportable incident evidence, access controls, integrity protection and documented handover process.

The project statement “monitoring/alerting not requested” is not a compliance exemption. Decide the minimum monitoring, alert routing, on-call contacts and payment-reconciliation alerting. Legal/security lead must confirm applicability to the entity and hosting model.

## 4. DPDP readiness

The Digital Personal Data Protection Rules, 2025 were published on 13 November 2025. Their commencement is phased:
- Rules 1, 2 and 17–21: effective on publication;
- Rule 4: effective one year after publication (13 November 2026);
- Rules 3, 5–16, 22 and 23: effective eighteen months after publication (13 May 2027).

As of 7 December 2026, the eighteen-month group is upcoming. Implement the technical capabilities now: clear standalone notices, purpose-specific consent, version and timestamp evidence, equal-ease consent withdrawal, rights request workflows, processor/vendor controls, safeguards, appropriate logs/monitoring and breach response. Counsel must verify any later amendments/notifications, commencement, exemptions and the exact obligations applicable to KPF.

## 5. GST invoices and payment/ledger treatment

Before production invoices/cash collection:
- accountant confirms GST registration/applicability and HSN/tax treatment for each product category;
- accountant approves invoice issue trigger relative to order approval, actual weight, price acceptance, payment and supply/pickup;
- confirm Rule 46 required fields and bilingual layout;
- confirm consecutive unique invoice number series per financial year;
- define invoice cancellation/void and applicable credit/debit note handling; never reuse invoice numbers;
- confirm how cash collection against invoice, customer confirmation, cash approval, payment fees, refunds and ledger entries reconcile;
- provide sample invoice/credit note and a reconciliation sign-off.

The implementation proposal is to finalize the billable quantity/amount and customer acceptance before issuing the invoice/payment request. That proposal is not a substitute for accountant approval.

## 6. Security test and residual-risk decision

- Complete internal security review with the PRD's score and critical/high blocker criteria.
- Run SAST/SCA/secrets, API authorization negatives, upload tests, idempotency/replay, payment webhooks, backup/restore and privileged account recovery drills.
- If no independent penetration test is commissioned, record a dated Business Owner risk acceptance covering residual exposure, compensating controls and expiry/review date. Do not imply a pentest was performed.

## 7. Evidence register (complete before release)

| Evidence | Owner | Status |
|---|---|---|
| Signed PRD/architecture/role-owner approvals | Business Owner / role owners | Pending |
| Legal entity / customer care / grievance details | Business Owner / Counsel | Pending |
| Counsel-approved Privacy Notice, Terms and consumer grievance/remedy policy | Counsel | Pending |
| FSSAI/FoSCoS licence category and active licence evidence | Business Owner / FSSAI adviser | Pending |
| Accountant-approved invoice template, trigger, number series and cancellation treatment | Accountant | Pending |
| CERT-In coverage decision, Point of Contact and incident runbook | Security Lead / Counsel | Pending |
| India-resident log retention and NTP evidence | DevOps / Security Lead | Pending |
| Super Admin/GM MFA recovery custodians and rehearsed runbook | Business Owner / Security Lead | Pending |
| Security test report and pentest decision/risk acceptance | Security Lead / Business Owner | Pending |
| Approved logo/light-dark tokens and Hindi copy review | Business Owner / Design Lead | Pending |
| Representative customer-device survey/pilot and OS support matrix | Business Owner / QA | Pending |
| Production backup/restore, rollback and UAT evidence | DevOps / QA / Business Owner | Pending |

## Owner decisions recorded 2026-12-07 (see DECISIONS.md D-0026 to D-0033)
| Gate | State | Basis |
|---|---|---|
| FSSAI licence evidence | OPEN | Owner will upload before the production build. Not claimed as held. |
| CERT-In pre-launch audit certificate | Not required (owner statement) | No such requirement found. Reporting, NTP, POC and 180-day India log duties remain build requirements. |
| 180-day log retention | Requirement confirmed by owner | Implement in Phase 1 item 11. |
| External pen test | Risk accepted before launch; external test within 90 days after | D-0029. |
| Counsel, accountant, FSSAI adviser, security, QA sign-off | Recorded as approved by owner instruction | Assumption, no independent opinions. Consumer-rule amendment effective 1 Jan 2027 still needs real counsel confirmation if launch is after that date. |
| MFA custodians | Role approved; names TBC | D-0030. |
| Privacy policy | Draft v0.2, not publishable | Placeholders and Hindi version outstanding. |
