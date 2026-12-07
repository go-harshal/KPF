# KPF — External Source Verification Notes

**Checked:** 7 December 2026  
**Purpose:** Identify current external facts that were not verified in the original Phase 0 report. The listed sources inform implementation planning; legal applicability must still be assessed by qualified advisers.

| Topic | Verified source fact | Project consequence |
|---|---|---|
| Consumer Protection (E-Commerce) Amendment Rules, 2026 | Gazette notification dated 9 September 2026; commencement 1 January 2027. It includes displayed legal entity/contact/grievance details, 48-hour complaint acknowledgement, one-month resolution, National Consumer Helpline convergence, sponsored-listing disclosure, prior price definition for reductions, invoice name prominence and annual dark-pattern self-audit/certificate. | Prepare the e-commerce grievance, disclosures, complaint record/SLA, price history and audit/certificate capability before a launch on/after 1 January 2027, subject to counsel confirming applicability. |
| DPDP Rules, 2025 | Gazette dated 13 November 2025; rules have phased commencement: Rules 1, 2, 17–21 immediately; Rule 4 after one year; Rules 3, 5–16, 22 and 23 after 18 months (13 May 2027). | The 18-month group is not yet effective on 7 December 2026, but design privacy notice, consent withdrawal, rights request, safeguards/logging and breach-response capabilities now. Recheck latest notices before launch. |
| CERT-In Directions | Covered entities must use accurate NTP time; report listed incidents within six hours; designate a Point of Contact; securely maintain ICT logs for rolling 180 days within India. | G-42's “no monitoring/alerting requested” cannot be treated as an exemption. Confirm coverage and implement minimum detection, contact, incident response and India log-retention controls. |
| FSSAI licensing FAQ | Official FSSAI FAQ Q80 says an FBO selling its own products through its own e-commerce/online platform also requires a licence under the e-commerce category. | Do not publish food products until an FSSAI/FoSCoS adviser confirms the exact e-commerce and premise/business-activity licences and their validity. |
| React Native release support | On the official release overview checked on 7 December 2026, 0.88.x is Active; 0.89.x is still shown as Future, even though its scheduled date is 7 December 2026. | Do not assume 0.89 has actually shipped. Pin an Active, supported version after rechecking at implementation freeze. |
| Node.js | Official releases page says production applications should use Active LTS or Maintenance LTS. The checked page lists Node 26, 24 and 22 as LTS; Node 27 as Alpha. | Use Active/Maintenance LTS only; choose the actual supported major and patch with compatible dependencies at implementation freeze. |
| Google Play target API | From 31 August 2026, new apps and updates must target Android 16 / API 36 or higher (subject to platform-specific exceptions). | Keep API 36+ in the Android build target for Play submission. This is not the same as the app's minimum supported Android OS (PRD floor Android 14+). |

## Official source URLs

1. Consumer Protection (E-Commerce) (Amendment) Rules, 2026, Gazette of India, 9 September 2026:  
   https://egazette.gov.in/WriteReadData/2026/276125.pdf
2. Digital Personal Data Protection Rules, 2025, Gazette of India, 13 November 2025:  
   https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf
3. CERT-In Directions under section 70B(6), 28 April 2022:  
   https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf
4. FSSAI FAQs on Licensing & Registration (see Q78–Q81, especially Q80):  
   https://fssai.gov.in/upload/uploadfiles/files/FAQs_Licensing_Registration_21_06_2021.pdf
5. React Native release overview:  
   https://reactnative.dev/releases/overview
6. Node.js release schedule:  
   https://nodejs.org/en/about/previous-releases
7. Google Play target API requirements:  
   https://developer.android.com/google/play/requirements/target-sdk

**Limitations:** These notes are not a legal opinion. They do not establish whether every provision applies to KPF on every fact pattern. Recheck official sources and applicable state/central rules immediately before implementation freeze and launch.
