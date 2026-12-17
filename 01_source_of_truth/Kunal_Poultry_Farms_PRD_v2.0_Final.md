# Kunal Poultry Farms
## Product Requirements Document (PRD)
### Final Consolidated Requirements Baseline – Version 2.0

**Document date:** 30 November 2026  
**Business:** Kunal Poultry Farms  
**Business location:** Dewas, Madhya Pradesh, India  
**Initial service geography:** Dewas district, Madhya Pradesh; PIN code 455001  
**Product:** Customer mobile application and management web application for customer onboarding, catalogue, pricing, sales, orders, inventory, payments, marketing, ledgers and reporting  
**Status:** Final consolidated requirements baseline for estimation, implementation planning and Business Product Owner approval. This document is not evidence that the application has been built, audited or approved for production.  
**Business Product Owner:** Super Admin  

> **Reading rule:** Requirements explicitly answered by Kunal Poultry Farms are marked **Business-confirmed**. Technical or workflow choices supplied because the business requested standard industry practice are marked **Recommended baseline**. Settings assigned to Super Admin or General Manager are configurable in the administration interface; they must not be hard-coded into application logic. Required operational configuration must be completed before the affected feature can be published or activated.

---

## 1. Executive summary

Kunal Poultry Farms requires a hybrid mobile application and a browser-based management application to digitise customer registration, customer relationships, product catalogue, location-based pricing, sales, orders, finished-product inventory, online and cash payments, customer ledgers, promotions, advertisements, support tickets, dashboards and reports.

The end-user mobile application will be developed in React Native using JavaScript only. The management web application will use React.js / Next.js with JavaScript only. The backend will use Node.js and Express.js with JavaScript only. TypeScript is prohibited throughout the mobile, web and backend codebases. MongoDB is the database and Razorpay is the payment gateway.

The application supports four fixed end-user types: Trader, Restaurant, Shop Owner and Customer. Pricing and product eligibility are determined by product, the customer's approved/selected user type, the applicable pricing class or quantity slab where configured, and the selected registered PIN code. Super Admin controls the product catalogue; Super Admin and General Manager create, edit and publish base prices (amendment Q-02, Appendix E). General Manager controls user approvals, promotions and advertisements, subject to the permissions in this PRD.

Customers may submit orders at any time, every day. Orders are not auto-accepted. Super Admin or General Manager must approve them. Online payment is due after order confirmation. The latest configured price applies until the order is paid; price changes must be shown and accepted before payment. Release 1 fulfilment is **customer pickup** from the configured central farm/stock location. Same-day orders are permitted. Super Admin controls advance-order and same-day settings.

This PRD consolidates the original requirements, discovery answers and the 50 Gap Register answers. The latest specific gap answers supersede earlier conflicting answers. Recommendations are stated explicitly and do not imply that a statutory approval, independent certification or third-party audit has already taken place.

## 2. Business goals and success criteria

### 2.1 Business goals

1. Make customer connections and onboarding easier.
2. Manage different product prices for different customer types.
3. Manage customers and sales coverage by PIN code.
4. Make business progress visible to management.
5. Provide the Marketing Team and management with tools for customer acquisition, promotions and sales.

### 2.2 Intended business outcomes

- Reduce manual work currently performed using pen and paper.
- Improve order accuracy.
- Improve visibility and accuracy of saleable finished-product inventory.
- Increase sales.
- Improve payment collection and reconciliation.

### 2.3 Measures

The system must capture the data needed to measure these outcomes. Baseline values and numeric business-growth targets are not available at this time and must not be invented. Dashboard KPIs and reporting periods are defined in Section 16; Super Admin can select and configure the KPI widgets to be displayed.

## 3. Business profile and operating context

| Item | Requirement / current information |
|---|---|
| Customer-facing name | Kunal Poultry Farms |
| Location | Dewas, Madhya Pradesh, India |
| Initial district | Dewas |
| Initial active service PIN | 455001 |
| Business model | Owns/rears poultry birds and sells poultry products |
| Record-keeping today | Pen and paper |
| Initial management account estimate | 1 Super Admin, 1 General Manager, 1 Assistant Manager, 1 Marketing Team user |
| End-user count | Not currently available |
| Expected daily/monthly order volume | Not currently available |
| Concurrent-user design point | Up to 100 concurrent users |
| Order submission | 24 hours a day, every day |
| Business operating days | Every day, including Sundays and public holidays |
| Fulfilment/pickup operating hours | 10:00–18:00 local time, India (Asia/Kolkata) |
| After-hours orders | Accepted into the system but await Super Admin / General Manager review the next morning |
| Same-day orders | Permitted; schedule is assigned by Kunal Poultry Farms |
| Fulfilment method | Customer pickup (latest gap decision; supersedes earlier own-vehicle answer) |
| Target launch | As soon as possible; no fixed date provided |
| Warranty/support period | Three months after the agreed production handover, subject to the commercial agreement |

### 3.1 Farm and stock-location baseline

The initial discovery answers reported four farms and a possible expansion by one or two farms. The later G-18 gap answer supersedes the earlier operational configuration and specifies **one operational farm / one central inventory and fulfilment location for Release 1**, with all orders managed from that location. The application shall therefore be configured with one active stock location at launch and support adding further locations later through Super Admin configuration. The business must verify the physical-farm master before importing opening inventory; the earlier four-farm figure is retained as historical discovery information and is not the Release 1 stock-location count.

### 3.2 Business operating schedule

- Customers can submit orders 24/7, every day.
- Orders submitted outside 10:00–18:00 remain Pending Approval for review the next morning.
- The farm operates every day. Super Admin can configure exceptional closures, same-day cut-off times, advance-order windows and related customer messages.
- Customers do not select a delivery/pickup time slot in Release 1. Kunal Poultry Farms manages the schedule internally.

## 4. Release 1 scope

All modules listed in the initial business brief are required in Release 1. The application is a sales, ordering and business-management platform, not a full poultry production ERP.

### 4.1 Included

**Customer-facing mobile application**
- English/Hindi language switching.
- Customer self-registration, account approval and customer profile.
- Multiple user types on one customer account, from the fixed four-type list.
- Multiple saved locations/PIN codes with separate per-location ledgers and billing.
- Product catalogue, categories, variants, units/measures and product information.
- Product availability labels by product, user type and PIN code.
- Location- and user-type-based pricing, pricing classes and quantity price slabs.
- Cart, checkout, coupons, order history, favourites and repeat ordering.
- Razorpay payment and cash collection confirmation flow.
- Order status visibility and invoice/receipt download/share.
- WhatsApp click-to-chat button on all screens.
- Targeted advertisement banner below the header.
- In-app/push/SMS/email transactional notifications in the user's selected language.
- Customer support ticket creation.

**Management web application**
- Role-specific dashboards and configurable KPI widgets.
- User and role administration, approvals, activation/deactivation and access controls.
- State/District/Taluka/Village-City/PIN-code master and serviceability settings.
- Product/category/variant/unit management, base price management and publication.
- Central finished-product inventory, stock entries, stock counts, adjustments and alerts.
- Order approval, editing, cancellation, fulfilment and pickup completion.
- Coupon/promotion management.
- Advertisement and CMS management.
- Customer, supplier-opening-balance, cash, bank, Razorpay-clearing, expense and adjustment transaction statements.
- Razorpay reconciliation and cash approval/refund workflows.
- Assistant Manager ticket escalation and management.
- Monthly/yearly sales reports, analytics and controlled Excel exports.
- Audit trail and data import tools.

### 4.2 Excluded from Release 1

The following are not required for Release 1:
- Mortality tracking (G-01 latest decision: not required).
- Flock, shed and bird-growth management.
- Feed management and feed-stock tracking.
- Vaccination, medication, veterinary visits, disease and treatment records.
- Internal egg-production, grading, breakage, incubation, fertility, hatch-rate and chick-mortality workflows.
- Farm expenses, labour attendance, utility consumption and maintenance.
- Procurement, purchase requests/orders, goods receipt notes, supplier invoices and supplier/vendor master management.
- Supplier contracts, farmer settlements and procurement quality checks.
- Slaughter/processing, cutting, packing, cold storage, cold-chain temperature and production quality-control workflows.
- Delivery vehicle/driver assignment, route planning, fuel/delivery expense tracking and live GPS tracking.
- Customer returns, replacement orders, complaint/return workflows and inventory returns (G-25 latest decision: not required).
- Batch/lot, packing-date and expiry-date tracking (G-19 latest decision: not required).
- Offline use and synchronisation.
- End-user website/PWA and tablet-specific support.
- GST portal, e-invoicing or e-way bill API integration (manual tax configuration and invoice generation remain in scope).
- WhatsApp Business API automation; click-to-chat only is required.

## 5. User types, hierarchy and account model

### 5.1 Management hierarchy

1. **Super Admin** – one account only; top-level authority.
2. **General Manager** – multiple users permitted.
3. **Assistant Manager** – multiple users permitted.
4. **Marketing Team** – multiple users permitted.

No custom management roles may be created. A management user may hold only one management role.

### 5.2 End-user types

The four types are fixed and cannot be expanded by Super Admin:
- Trader
- Restaurant
- Shop Owner
- Customer

A customer/business may be assigned more than one of these types. Super Admin manages the allowed types on the customer account. For each order, the applicable approved type is recorded and used for the product-price lookup. The account's available types are not inferred or changed by the application.

### 5.3 Reporting relationships

- Each Assistant Manager reports to one General Manager.
- A General Manager may supervise multiple Assistant Managers.
- Marketing Team users may report to both an Assistant Manager and a General Manager.
- Users may be reassigned. Super Admin can approve reassignment. General Manager may make reporting/region/permission changes without Super Admin approval under the latest G-07 answer.
- Internal users are not generally restricted by farm/branch-level permissions. Marketing data visibility is limited as described in Section 6.5.

## 6. Role-based access control (RBAC)

### 6.1 RBAC principles

The server/API is the authority for permission enforcement. Hiding a button in the UI is not security. Permissions must be configurable by module, action, record, field and geography, as selected by Super Admin. The system supports the four fixed management roles only; it does not provide custom role creation.

All actions must enforce:
- Authentication before protected actions.
- Role and per-user permission checks.
- Object/record-level checks to prevent access by guessing or changing record IDs.
- Field-level filtering/masking for sensitive fields.
- PIN-code/record scoping for Marketing Team access.
- No self-approval for any action/request that requires approval.

### 6.2 Super Admin

Super Admin has full system authority and is the only Super Admin account. The role can:
- Manage all users and the four fixed roles, including create, edit, deactivate/reactivate and delete functions.
- Configure the RBAC permission matrix and masking of sensitive information.
- Create/edit products, categories, variants, units, product restrictions, prices and CMS content.
- Configure location/service-area records and delivery/pickup geography.
- Publish, schedule, pause and restore catalogue/content changes.
- Approve user profiles directly and override a General Manager rejection.
- Manage all orders, inventory, ledgers, reports, refunds, payment reconciliation and audits.
- Manage advertisements, including delete.
- Configure advance-order and same-day settings, ticket workflow/SLA and campaign parameters.
- View/export audit logs; audit logs cannot be edited or deleted by any user, including Super Admin.
- Create/approve cash workflows with General Manager and control transaction/ledger posting rules.
- Create the initial Super Admin account at deployment; credentials are delivered securely to the owner-specified email as described in Section 18.

### 6.3 General Manager

General Manager can:
- Manage permitted application information and business workflows, except delete operations.
- Create management users below General Manager and end users; cannot create custom roles.
- Edit user profiles, reporting relationships, roles/types, regions and permission assignments without Super Admin approval under G-07, for users below General Manager only. General Manager cannot grant a permission it does not hold itself, and no user changes their own permissions (Q-08). All such changes are audited.
- Approve/reject new customer onboarding; approve/reject order operations; create and manage promotions/coupons; create, edit, publish, preview and pause advertisements; edit CMS content.
- Manage permitted inventory adjustments and thresholds.
- Deactivate/reactivate users below General Manager (Q-18).
- Create, edit, publish, view and read base prices and pricing classes (Q-02; publication confirmed by the owner on 8 December 2026, 16:29 IST).
- Approve cash requests and handle tickets.
- Read and handle customer grievances; read privacy/data-protection requests (Q-09).
- Edit all CMS content and publish or restore legal pages (Q-06).
- View data within the General Manager permission scope. That scope is the whole business: it is not limited by region or by customer (Q-01).
- View audit-log entries (read only, no export) and the area/PIN master, because General Manager and Assistant Manager read equal data in every respect (owner ruling, 8 December 2026).

**Base pricing rule (amended 8 December 2026, Q-02):** Super Admin and General Manager may create, edit and publish base product prices. Assistant Manager may view them. Marketing Team may not see or change them. No second person is required to publish a price a user created (no maker-checker step); price history and the audit log record who changed and published every price. Pricing classes and quantity slabs belong to the same record set and follow the same permissions. General Manager also manages promotions/coupons. No role may set an individual customer's base-price override; special customer benefit is still given only through coupons.

### 6.4 Assistant Manager

Assistant Manager:
- Has read access to all information visible to General Manager, except where Super Admin has enabled masking for specific sensitive fields/data. General Manager and Assistant Manager read equal data in every respect (owner ruling, 8 December 2026): the difference between the two roles is that Assistant Manager cannot create, edit, approve or delete.
- Cannot edit or delete records and cannot approve new user onboarding.
- May create tickets to escalate Marketing Team/customer concerns.
- Is the L1 ticket escalation tier and the information bridge between Marketing Team, end users and management.
- May re-open tickets as allowed by ticket configuration.

### 6.5 Marketing Team

Marketing Team may:
- Create and save draft onboarding records for users who have the mobile app.
- Assist the customer using the app hand-off process in Section 7.3.
- Submit a completed onboarding record for General Manager approval.
- Offer/assign promotions/coupons created by Super Admin or General Manager (Q-15); cannot create or edit the underlying offer.
- Collect cash only against an invoice and submit cash approval requests.
- View only customers onboarded by that Marketing Team user, the PIN codes assigned to that user, and the related customer orders and customer ledger balances. Access to other Marketing Team users' customers is denied unless Super Admin explicitly changes the user's permissions.
- Create or edit an onboarding draft only when the address PIN code is one of the PIN codes assigned to that user (Q-16).
- View cash requests only for customers inside the user's scope: onboarded by that user and in an assigned PIN code (Q-19).
- Cannot edit end-user profiles after submitting them for approval.
- Cannot create or modify base prices, area master records, or approval decisions.

### 6.6 Permission and approval matrix

| Function | Super Admin | General Manager | Assistant Manager | Marketing Team |
|---|---|---|---|---|
| Create/edit/delete management accounts | Full; one Super Admin account | Create users below GM; edit and deactivate/reactivate permitted users below GM only; change permissions only within what GM holds, never its own; no delete (Q-08, Q-18) | Read-only | No |
| Create/edit end users | Full | Create/edit within scope | Read-only | Create draft and submit; no edits after submit |
| Approve end-user onboarding | Yes; can override rejection | Yes | No | No |
| Base product price create/edit/publish | Yes | Create/edit/publish/view/read (Q-02) | Read-only | No |
| Product/catalogue configuration | Full including archive/delete (Q-05) | Permitted product management except price; no archive/delete | Read-only | No |
| Coupons/promotions | Full | Create/edit/publish/disable | Read-only | Assign/use Super Admin- or GM-created offer only (Q-15) |
| Advertisement | Full including delete | Create/edit/publish/pause; no delete | Read-only | No |
| CMS content | Full | Edit all CMS content; publish/restore legal pages (Q-06) | Read-only | No |
| Area/PIN master | Yes | Read-only (owner parity ruling) | Read-only | No |
| Order review/approval/processing | Yes | Yes | Read-only | View own customer order context only |
| Inventory adjustment | Configure/approve; create/write (Q-04) | Create/approve subject to no self-approval | Read-only | No |
| Cash collection request | Approve; record counter cash, which needs no approval (Q-03); type the bank transaction number against it (Appendix E R4-1) | Approve | No approval (may view requests) | Collect and submit request |
| Refund | Approve and execute | No | No | No |
| Audit log view/export | Yes | View only; no export (owner parity ruling) | View only; no export (Q-17) | No |
| Ticket handling | L3 | L2 | L1 | Create/view own tickets |
| Customer grievances | Read; handle and decide | Read; handle | Read-only | No |
| Privacy/data-protection requests | Read; decide | Read-only | Read-only | No |
| Settings, notification and payment-provider configuration, data imports, invoice file upload | Yes (alone; Q-10, Q-12) | No | No | No |

Super Admin may tune the user/record/field scope of the above matrix. No user may approve their own request or action.

## 7. Customer onboarding, verification and account lifecycle

### 7.1 Customer registration fields

The final G-04 field matrix is:

| Field | Required status |
|---|---|
| Full name | Mandatory |
| Mobile number | Mandatory |
| User type(s) | Mandatory |
| State, District, Taluka, Village/City and PIN code | Mandatory |
| Complete address | Mandatory |
| Email address | Mandatory |
| Business/Restaurant/Shop name | Mandatory |
| Alternate mobile number | Optional |
| GSTIN | Optional |
| Profile photograph | Optional |
| Additional information | Optional |

The same mandatory/optional field scheme applies to management-user profiles per G-49. For management users, User Type means the fixed management role. The application must validate the data type/format, prevent duplicate mobile numbers and email addresses, and record the assigned Marketing Team user where applicable. Mobile numbers are Indian numbers only: 10 digits, optionally written with +91 in front, with no spaces or dashes; other countries and other lengths are refused (owner, 8 December 2026, 17:57 IST). The duplicate check applies to the main mobile number only and compares the 10 digits, so a number with and without +91 is the same number; the alternate mobile number is not compared with any other account.

### 7.2 Verification and login constraints

- Mobile OTP verification is not required.
- OTP-based login is not required and must not be enabled.
- Email verification is required. A verification link/token must be single-use and expire.
- Login pages/policies are separate for management users and end users.
- Login identifiers support the configured combination of username, email address or mobile number with password, but no OTP login.
- First-signup credentials/setup instructions are delivered to the registered email. The recommended secure implementation is an expiring one-time activation link to set the password, not a reusable plaintext password sent by email.
- Forgotten-password reset uses a single-use, expiring reset link to the verified email. Recovery and any change of email/mobile require security checks and audit records.
- MFA is mandatory for Super Admin and General Manager. MFA for Assistant Manager and Marketing Team can be enabled by Super Admin.
- Re-authentication for sensitive management actions: the allowed age of the last authentication is configurable between 60 and 86,400 seconds and defaults to 24 hours (Q-13). Actions that move money, change access or touch audit evidence (refunds, ledger adjustments, opening balances, exports, settings, archive/delete, cash reversal and correction, permission changes, price publication, MFA enrolment) use a shorter critical window, default 15 minutes, with the same configurable bounds. The critical window and the list of critical actions are a **Recommended baseline** that the owner asked the development team to define and then accepted ("Do the recommended", 8 December 2026, 16:29 IST).
- Users can see and terminate their active sessions/devices.

### 7.3 Standard self-registration and Marketing-assisted onboarding flow

**Self-registration**
1. Customer installs and opens the Android/iOS app and selects English or Hindi.
2. Customer enters the mandatory fields and selects one or more allowed end-user types.
3. Customer selects State → District → Taluka → Village/City → PIN code. Only active, serviceable locations are available.
4. The app checks duplicate mobile/email and whether the PIN code is in service. Self-registration is blocked for a non-serviceable PIN code.
5. Customer reads the privacy/data notice and Terms and Conditions, gives the required consent, and accepts the Terms before submitting. Marketing consent, if separately requested, must not be bundled with essential account consent.
6. Customer verifies email through a single-use link and submits the account.
7. Account status becomes Pending Approval. Customer can log in only to view their profile and a clear **Not Activated** tag. All other modules/tabs are disabled.
8. General Manager reviews all submitted information and approves or rejects. Rejection requires a reason. Super Admin may approve directly or override the rejection. Super Admin corrects a rejected profile before resubmission.
9. On approval, the account becomes Active and the app unlocks permitted features.

**Marketing-assisted onboarding (recommended standard hand-off)**
1. Marketing Team opens the app and creates a customer onboarding Draft. The customer must already have the app installed or install it before the onboarding can be submitted.
2. Marketing Team enters the mandatory details with the customer present and saves a draft.
3. The app generates a time-limited, single-use hand-off link/QR/in-app invite tied to the draft. The customer opens it on their own installed app/device, reviews the details, corrects their own data before submission if needed, completes email verification, reads the privacy notice/Terms, and records consent/acceptance.
4. The customer confirms submission. The record moves to Pending Approval. Marketing Team cannot edit the submitted profile.
5. General Manager reviews all information and approves/rejects. Rejection requires a reason. Super Admin may correct the rejected profile and approve.

The hand-off link must not expose the customer's full profile to anyone holding a stale or reused link. Passwords must never be known or typed by the Marketing Team on the customer's behalf.

### 7.4 Customer statuses

Supported customer account states:
- Draft
- Submitted
- Pending Approval
- Approved / Active
- Rejected
- Suspended
- Deactivated

Only approved Active users may order. Pending users can see only the Not Activated profile view. Pending, Rejected and Suspended users keep access to grievance and privacy-request functions (Q-07, reading confirmed by the owner on 8 December 2026); catalogue, cart and orders stay Active-only. Deactivated users have no access. Draft and Pending-email-verification records have no customer session and no customer operations (**Recommended baseline**: the owner asked on 8 December 2026 for the best secure practice). A Marketing-assisted draft is completed only through the single-use hand-off link (7.3). A self-registered account has no session until its email-verification link is used. Verification, resend and password-reset requests are public, rate-limited and answer the same way whether or not an account exists, so they cannot be used to find out who is registered. A mobile number or email address that already belongs to an account cannot be registered again (owner ruling of 8 December 2026, 17:46 IST: no duplicate mobile numbers; the email rule was already in the baseline): no second account is created, the answer is still the same, and the person is told by email at the address entered (**Recommended baseline** for the email notice). A person in either state who wants to exercise a privacy or grievance right uses the privacy/grievance contact published in the privacy notice, handled manually after checking the registered details; the business still has to supply that contact. A registration that is never verified is purged after 30 days (owner, 8 December 2026, 17:08 IST; the period is a setting). The rate limits of these public requests and the lifetimes of the verification and reset links were proposed by the development team and accepted by the owner on 8 December 2026 (17:46 IST; Appendix E, R4-3 and R5-1), and the links are single-use and expire. Rejected users must see the rejection reason and the available re-submission route; corrections to a rejected profile are performed by Super Admin. The transition graph and actions must be recorded in the audit log.

### 7.5 Multiple user types, locations and profile updates

- The four end-user types are fixed and cannot be expanded.
- One account can hold more than one approved user type. Super Admin manages the account's allowed types. The applicable type is selected/recorded for each order from the allowed list and determines the price matrix.
- A customer can have multiple contacts, branches/outlets and delivery addresses across PIN codes.
- A customer may order only for a saved/registered address; a different, unregistered PIN code cannot be used at checkout.
- The selected address/PIN code determines product availability, applicable price, tax/place-of-supply details where relevant, and the per-location ledger.
- Different registered locations/PIN codes have separate customer ledgers and separate billing. A consolidated customer view may be configured by Super Admin without merging the location-specific ledgers.
- Customer self-service profile edits are permitted except Mobile Number, Email Address and Business Name. Changes to these fields use a controlled support/admin process and are audited.

### 7.6 Deactivation, deletion and retention

- Super Admin can deactivate/reactivate any user; General Manager can deactivate/reactivate users below General Manager (Q-18).
- Deactivation immediately blocks login and all protected operations, revokes active sessions/tokens, and locks outstanding assigned work/approvals. Super Admin/General Manager must reassign or resolve locked work before it resumes.
- User deletion is initiated as a permanent account-deletion operation and requires a reason/comment. Transactional records, ledger entries, invoices, payment references and audit logs are retained where legally/business-required. A user profile's directly identifying data is erased or anonymised when no lawful retention purpose remains; references in immutable records are replaced with a non-login archival identity where permitted.
- No user can delete or edit audit logs. No destructive cascade may remove the financial/order history attached to an account.
- Retention periods are configurable by record category, but must not be shorter than applicable statutory retention. For GST-registered records, the CGST Act's Section 36 retention period is generally 72 months from the due date of the annual return for the relevant year, subject to longer retention for proceedings/investigations. Legal/tax counsel must confirm applicability to the business.

## 8. Geography and service-area management

### 8.1 Geography master

Super Admin alone creates/edits/activates/deactivates:
- State
- District
- Taluka
- Village/City
- PIN code

Each layer has independent Active/Inactive status. A PIN code maps to exactly one Taluka and one District in the business master. The customer selects State → District → Taluka → Village/City → PIN code. The initial live service PIN is 455001, Dewas, Madhya Pradesh.

### 8.2 Serviceability and sales coverage

- Serviceability can vary by product and end-user type within a PIN code.
- Product visibility, orderability, price eligibility and stock status are separate settings.
- A Marketing Team user can be assigned multiple PIN codes; multiple Marketing Team users may share a PIN code.
- There is no delivery-radius/distance restriction and no PIN-code-specific delivery fee/minimum order value.
- Marketing Team data access is restricted to assigned PIN codes and their own onboarded customers.

### 8.3 Location deactivation guard

Before deactivating a Taluka or PIN code, the system checks for pending orders linked to the affected service area. If pending orders exist, Super Admin is prevented from deactivating the location until those orders are resolved. If none exist, deactivation blocks new orders and deactivates the associated service-area relationships, customers, Marketing Team assignments, products available for the PIN code, address associations, carts and related user/location records. This is a reversible deactivation, not a physical deletion. The action must be audited. A customer account linked only to the deactivated area becomes deactivated; Super Admin can review any multi-address customer before applying the cascade.

## 9. Product catalogue, variants and publishing

### 9.1 Initial catalogue

Initial products:
- Live birds
- Eggs
- Chicks

Super Admin can create additional product types/products through the Web Application. The code must not hard-code the catalogue to only these three items.

### 9.2 Product configuration

Super Admin configures:
- SKU/product code, product name and category/subcategory.
- English and Hindi names/descriptions.
- Product images.
- Unit/measure (e.g. bird, piece, kilogram, gram, tray, dozen, crate, packet or other configured unit).
- Product variants/options (G-02 confirms variants are supported; Super Admin manages them).
- Weight and quantity options, where applicable.
- Grade/quality information, storage instructions and product attributes.
- HSN/tax code and tax configuration.
- Price and price unit/basis.
- Product eligibility by user type and PIN code.
- Global visibility, PIN-level visibility, orderability and out-of-stock status.

No batch/lot, processing/packing date or expiry tracking is required for Release 1. Product variants are allowed and must be configured by Super Admin; this supersedes the earlier “No Variations” answer.

### 9.3 Product visibility and stock availability

The system maintains three separate concepts:
1. **Visibility:** whether the product is displayed in the app.
2. **Availability:** whether saleable stock is available.
3. **Orderability:** whether the product can be purchased by this user type at this PIN code.

The mobile app displays an availability label (e.g. Available / Unavailable); exact numeric stock quantity is not shown to customers. If a product has no configured price for the selected user type/PIN code/pricing class, show **Contact Us** rather than an assumed or fallback price.

### 9.4 Draft, publish and scheduled publish

Saving product/category/price/availability/CMS/advertisement changes does not automatically make the content live. The administration application provides Draft → Preview → Publish, as applicable, with optional future-effective date/time. Published content is displayed in the mobile app according to the effective schedule. Super Admin can restore a previous version. General Manager can edit all CMS content, including publishing and restoring legal pages (Q-06), but cannot delete advertisements. Super Admin can delete advertisements. Archiving a product, category or advertisement is a delete operation and is Super Admin only (Q-05).

Every material change records previous value, new value, actor username/ID/role and timestamp; the general audit record also records the change reference, IP/device information and reason where required.

## 10. Pricing, quantity slabs, taxes and charges

### 10.1 Base price model

The base price lookup is:

**Product × approved user type × selected PIN code × applicable configured pricing class/quantity slab**

- The four user types are fixed.
- Wholesale, retail and contractual pricing are independent pricing classifications; they are not additional user types. Super Admin manages classification eligibility and the applicable price/slab setup.
- Super Admin and General Manager create, modify and publish base prices (Q-02, amended 8 December 2026). Assistant Manager may view base prices. Marketing Team cannot see or change them. No role may override a base price for an individual customer.
- Two customers with the same approved user type and PIN code see the same base price under the same product/pricing-class/quantity conditions.
- Individual customer negotiated base-price overrides are not used. Customer-specific benefits are delivered through coupon/promotion assignment.
- Prices can take effect immediately or from a scheduled future date/time.
- Price history is permanent and records old/new values, actor and timestamp.

### 10.2 Currency and price examples

**Recommended baseline:** INR (₹) is the Release 1 base currency because the operating business is in India. All monetary storage uses integer paise or a decimal representation with two-decimal currency precision; no binary floating-point arithmetic is permitted for financial calculations.

The earlier example of ₹100 / ₹130 / ₹180 / ₹220 for one live bird in PIN 455001 is approximate only and is not an approved production price. Super Admin must enter actual prices, units and tax configuration before publication.

### 10.3 Quantity and price slabs

- No mandatory minimum or maximum order quantity/value is imposed by the current business decision.
- Quantity-based price slabs are required. Super Admin configures slab basis (count, weight or unit), thresholds, rate, applicable user type, pricing class and PIN code.
- The system must not silently round a quantity up/down into a more favourable slab. It applies the explicit configured slab boundaries.
- There are no code-level defaults for slabs; a slab must be configured before it can apply.

### 10.4 Per-gram / actual-weight calculation

For products configured as weight-priced:
- Super Admin configures the rate basis. The system stores a normalised, precise rate per gram for per-gram billing.
- Super Admin is the responsible role for recording the actual measured weight in grams.
- The line value is calculated from actual grams × applicable rate per gram, subject to currency rounding to two decimal places.
- Product-specific units (bird, tray, packet, etc.) can still use a configured non-weight rate. Per-gram billing applies only where Super Admin configures weight-based pricing.
- Actual weight must be entered before the final invoice/payment amount is fixed. The app displays the revised quantity and final total to the customer; customer consent is required for the changed quantity/substitution/amount before payment proceeds.
- The order stores the rate, actual weight, calculation, rounded line total and accepted price snapshot. It must be possible to audit/reconstruct the amount.
- The exact weighing scale/hardware integration is not included; weight is entered through the authorised Super Admin workflow.

### 10.5 Cart and unpaid-order repricing

- Cart prices refresh to the latest applicable rates.
- Orders placed but not paid also refresh to the latest applicable rates, as confirmed in Q-114/Q-115.
- When a changed price/weight changes the total, the customer must see the old/new amount and explicitly accept the revised total before online payment. If the user does not accept, payment is blocked and the user may cancel or contact management.
- After successful payment is confirmed, the order's paid amount and price/tax snapshot are immutable. Subsequent catalogue changes affect future orders only.

### 10.6 GST and other charges

- All displayed product rates are GST-inclusive (latest G-15 answer).
- Super Admin configures product HSN/tax code and applicable tax rate/tax treatment. Tax configuration changes are audited and should be checked by the business accountant/tax advisor.
- The invoice shows taxable value and applicable tax components transparently, including CGST/SGST or IGST as applicable to the place of supply.
- No delivery charge and no packing charge is levied in Release 1. Customer does not bear delivery/packing costs.
- GST portal, e-invoice and e-way bill API integrations are not required.

### 10.7 Invoice requirements

Every confirmed order that proceeds to billing must have an invoice/receipt record. Super Admin supplies legal name, registered address, GSTIN (if applicable), bank/payment text, invoice terms and other legal business content. The invoice configuration must support applicable CGST Rule 46 particulars, including supplier name/address/GSTIN, consecutive financial-year-unique invoice number, issue date, recipient details/GSTIN where relevant, HSN, description, quantity and unit/UQC, value, taxable value, tax rate/amount, place of supply when applicable, delivery address when different, reverse-charge indicator and authorised signature/digital signature, as applicable to the transaction. Final applicability/layout must be validated by the business accountant/tax advisor. No automatic GST portal/e-invoice integration is included.

Invoices and receipts must be downloadable/shareable in English and Hindi.

## 11. Finished-product inventory

### 11.1 Inventory model

- Release 1 uses one central inventory location associated with one operational farm/fulfilment location.
- Super Admin can add further stock locations in a later configuration without code changes.
- Stock is tracked per product and variant/unit as configured. Batch/lot/expiry tracking is not required.
- Customer-visible inventory is only an availability label, not a numeric quantity.
- No stock reservation is performed. This supersedes the earlier one-day reservation answer.

### 11.2 Inventory operations

The management application supports:
- Opening stock balance and stock receipt/manual stock-in.
- Stock issue/stock-out.
- Stock transfer if/when multiple locations are configured.
- Stock count/reconciliation.
- Wastage entry.
- Stock adjustment.
- Dispatched/collected quantity accounting.

Customer returns and inventory returns are not required. Supplier procurement/PO/GRN flows are not required.

### 11.3 Stock deduction trigger and concurrency protection

Stock is deducted when an order is both **approved and paid**. Because reservations are disabled, the backend must use an atomic stock check-and-decrement/transaction at the deduction point to prevent two simultaneous payments from overselling the same available units.

If payment succeeds but the atomic stock check fails because stock was consumed by another order, the order enters a Stock Exception/Hold queue. Super Admin resolves it manually as set out in the amendment below. No payment may be silently lost or the inventory allowed to go negative without an explicitly authorised adjustment.

**Stock-exception handling (amended 13 December 2026, owner ruling D-0177):** Super Admin approves an order only after checking the farm inventory, so a paid order with no stock is not expected. If it does happen, Super Admin deals with the customer manually and either adjusts the stock or refunds against a future order, as an out-of-app settlement. The application does not offer partial fulfilment, a revised customer-approved quantity or an automated refund for a paid order in the Stock Exception queue; it holds the order, keeps the payment record and the audit trail, and never lets stock go negative without an authorised adjustment.

### 11.4 Adjustments, alerts and approvals

- General Manager and Super Admin can manage stock adjustments; Super Admin controls the creator/approver configuration, evidence requirements and negative-stock policy.
- No user may approve their own stock adjustment.
- **Recommended baseline:** an adjustment must contain a reason code/comment and must create an immutable audit event. Supporting evidence is optional/configurable by Super Admin.
- Negative stock is blocked by default; any exception requires an explicitly configured Super Admin permission and audit record.
- Low-stock and reorder alerts are supported. Thresholds are configurable by General Manager or Super Admin; notifications go to General Manager and Super Admin.
- Expiry alerts are excluded because batch/expiry date tracking is not required.

## 12. Cart, order lifecycle and fulfilment

### 12.1 Cart and checkout

- A cart may contain multiple products and configured variants/units.
- The selected saved/registered PIN code determines availability and pricing.
- Coupons may be applied at checkout.
- Checkout captures billing address, selected registered address/PIN code, contact person and GST information where applicable.
- Delivery/pickup time slots and customer order notes are not required.
- Orders can be submitted 24/7.
- Customers can edit or cancel orders before payment. After payment, customer self-edit/cancel is disabled; any post-payment operational change requires management control, customer consent where quantity/product changes, and a financial adjustment/refund where applicable.

### 12.2 Order approval and after-hours processing

Orders are not accepted automatically. Only Super Admin and General Manager may accept/reject/review new orders. The high-level sequence is:

1. Customer submits order → Placed / Pending Approval.
2. Super Admin or General Manager reviews the order. After-hours orders wait for the next morning's review.
3. Management approves → Confirmed, or rejects → Rejected with reason.
4. Product actual weight/quantity is confirmed where applicable. Current prices are recalculated and customer is asked to accept the final amount.
5. Order moves to Payment Pending. Full payment is due after order confirmation; online or approved cash-against-invoice workflow is available.
6. After order approval and successful full payment/cash validation, stock is deducted atomically and order moves to Processing.
7. Order progresses to Ready for Pickup → Collected → Completed.

### 12.3 Release 1 order statuses

| Status | Meaning / handling |
|---|---|
| Placed | Customer submission recorded |
| Pending Approval | Awaiting Super Admin/GM decision |
| Confirmed | Approved by Super Admin/GM; payment can be initiated |
| Payment Pending | Awaiting full online payment or cash validation |
| Processing | Paid and approved; stock deducted; order being prepared |
| Ready for Pickup | Order is ready at the configured central pickup location |
| Collected | Customer/staff marks the order as collected; proof of pickup is not required |
| Completed | Order closed successfully |
| Rejected | Management rejected the order; reason is recorded |
| Cancelled | Order cancelled under permitted rules |
| On Hold / Stock Exception | Internal operational exception; customer-facing wording may be configured |

The statuses **Dispatched**, **Out for Delivery**, **Delivered** are disabled in Release 1 because customer pickup is the confirmed fulfilment method. The **Returned** status is removed because customer returns and inventory returns are not required. These status values may be enabled only after an approved delivery/returns scope change.

### 12.4 Order edits, partial fulfilment and backorders

- Customer may edit/cancel before payment.
- Management may accept, reject, edit, cancel, hold, process and complete orders.
- Partial fulfilment and backorders are supported.
- Product substitution or quantity adjustment requires customer consent and must be logged.
- No post-delivery return, replacement or complaint/return workflow is required in Release 1.
- Repeat order, favourites and reorder-from-history are supported.
- Proof of delivery/pickup is not required.

### 12.5 Fulfilment mode and location

- Release 1 fulfilment method is Customer Pickup at the central operational farm/stock location.
- Customer is shown the pickup location and configured business operating hours.
- Delivery vehicle/driver assignment, own-vehicle delivery, third-party delivery, route/GPS tracking and delivery time slots are not in Release 1.
- Super Admin controls the location/service-area mapping. One active operational farm is configured at launch. The data model can support additional locations later.
- Advance-order and same-day scheduling parameters (enable/disable, advance window, same-day cut-off, exceptional closure dates, pickup/processing schedule and customer notification text) are configured by Super Admin. No hard-coded business cut-off or time slot is supplied.

## 13. Payments, cash collection and refunds

### 13.1 Razorpay online payments

- Razorpay is the payment gateway.
- The supported payment methods are all those enabled for the merchant account in the requested set: UPI, cards, net banking, wallets and EMI, subject to Razorpay merchant eligibility and payment-method availability.
- Payment takes place after order confirmation.
- Full payment only; partial advance/balance payments and customer credit terms are not required.
- A successful payment must be verified server-to-server; the mobile/web client return page is not authoritative.
- Payment gateway fees are recorded separately in transaction statements/reports.
- Razorpay settlement reconciliation is managed by Super Admin.

### 13.2 Payment pending, failure, duplicate callbacks and reconciliation

**Recommended standard implementation:**
- Verify every Razorpay webhook signature using the configured webhook secret and the exact raw request body before processing.
- Persist the provider event ID (`x-razorpay-event-id`) and process each event idempotently; duplicate delivery must not duplicate payment or ledger entries.
- Do not assume webhook events arrive in order. Fetch the authoritative payment/order state from Razorpay when the event sequence or status is ambiguous.
- Store gateway order ID, payment ID, event ID, signature-validation result, timestamps and status transitions. Never trust a client-only success response.
- For pending payments, run the requested scheduled status-check process for three business days. At the end of that window, query the authoritative Razorpay state; do not mark a payment failed solely because a timer elapsed if the gateway still reports an unresolved state.
- For failed/cancelled/other status outcomes, show a payment result page with status, transaction ID and relevant reference details. Failed/expired attempts do not mark the ledger paid.
- Reconcile duplicate, delayed, failed, authorised, captured, refunded, chargeback/dispute and settlement events against Razorpay's API/dashboard records. Mismatches enter a Super Admin exception queue; they are never silently overwritten.
- Refunds are initiated only by Super Admin. Refund confirmation is reconciled from the gateway before the ledger is updated to Refunded.

### 13.3 Cash collection by Marketing Team

- Cash may be collected only by Marketing Team users and only against an issued invoice. Super Admin may also record cash received at the farm counter (Q-03); counter cash recorded by Super Admin needs no approval (owner ruling, 8 December 2026) and the audit entry records that approval was waived. The customer's in-app confirmation is retained (**Recommended baseline**).
- Counter cash recorded by Super Admin is checked against cash banked by Super Admin typing the bank transaction number against that entry (owner, 8 December 2026, 17:08 IST). Each counter-cash entry shows whether the number is still awaited or recorded, and the list can be filtered to the entries still awaiting one. The number is typed by hand; the application does not check it against the bank, and the same Super Admin who entered the cash may enter it. Recording or replacing the number is audited with the old and the new value. A bank transaction number can be used once (owner, 8 December 2026, 17:46 IST): the application refuses a number that is already recorded on any entry, including one recorded earlier and since replaced, and numbers that differ only in case, spaces or separators count as the same number.
- Cash request fields include customer, invoice/order, amount, currency, collection time, receipt number, note, evidence/proof image, location/GPS where captured, collector name, username and ID.
- Customer must confirm the cash collection in-app.
- A Cash Approval Request is sent to General Manager and/or Super Admin. General Manager/Super Admin configures receipt numbering/physical receipt policy, notification routing and approver assignment.
- Cash request statuses include Submitted, Pending, Approved, Rejected, Disputed and Reversed.
- Approver confirms cash received and can only approve/reject the submitted amount; the approver cannot edit the amount.
- Rejection requires a reason. Super Admin can correct/resubmit the request.
- Related order/ledger stays On Hold until cash receipt is approved/validated.
- No user may approve their own cash request.
- The Marketing Team collector identity is displayed on the transaction/ledger entry.

### 13.4 Refunds

Super Admin alone approves and executes customer refunds. Refund details, gateway reference, initiating/approving user, reason, timestamps and resulting ledger postings are recorded. A refund does not silently erase the original payment or invoice.

### 13.5 No credit terms / no credit limits

G-29 supersedes earlier credit-limit answers: customer credit terms, customer credit limits and outstanding-balance controls are **not required**. Customers pay in full after order confirmation. Ledgers remain transaction statements of invoices, payments, discounts, refunds/adjustments and balances; they are not credit facilities.

## 14. Business transactions and ledgers

### 14.1 Ledger categories

The application supports transaction statements for:
- Customer accounts (separate ledger per customer delivery location/PIN code).
- Supplier historical/opening balances only; supplier master/vendor/procurement management is not required.
- Cash.
- Bank.
- Razorpay clearing.
- Expenses.
- Adjustments.

### 14.2 Accounting depth

- Transaction statement is sufficient; a full double-entry accounting package is not required.
- Super Admin manages transaction posting rules, opening balances, supplier historical balance treatment, customer statement aggregation and adjustments.
- Credit limits and credit-term calculations are excluded.
- Financial year: 1 April to 31 March.
- Payment gateway charges/fees are separate ledger/report records.
- Opening balances and historical transactions may be imported using the admin import workflow.
- The application is not a substitute for statutory books/accounting software or a professional accountant's review. Debit/credit, GST and statutory treatment must be verified by the business accountant.

### 14.3 Customer statements and exports

- Separate ledger per customer PIN/location is mandatory.
- Super Admin can decide whether a consolidated customer view is also shown; the consolidated view must not merge or erase per-location ledgers.
- Financial exports are Excel only, available to Super Admin only, watermarked and audit-logged.

## 15. Coupons and promotional offers

### 15.1 Offer capability

General Manager creates offers/coupons; Super Admin has full authority. Supported offer types include percentage discount, fixed amount, product-specific discount, bundle, free item, delivery discount (configured at 0 delivery charge unless delivery fees are later enabled) and additional configurable promotion types.

Offers may target:
- New and existing customers.
- One named customer.
- One or more of the four fixed end-user types.
- PIN code/district.
- Product/category.
- Combinations of these dimensions.

Marketing Team may assign only offers already created by General Manager, from the customer profile. Customers see generally eligible offers and personally assigned offers.

### 15.2 Coupon rules

- Customer-specific benefit is provided through coupons, not a separate negotiated base price.
- No minimum cart value or minimum order quantity is required for coupon eligibility.
- Coupon stacking with other offers is allowed; stack order/priority and conflicts must be defined by the offer configuration.
- Super Admin sets maximum discount amount/product-level caps.
- Start/end date, total redemption cap and per-customer redemption cap are explicitly configured for each campaign.
- There are no hard-coded coupon dates, limits, discounts or global default eligibility values. A coupon cannot be published until all required fields/settings have been configured and validated.
- Cart changes trigger coupon eligibility and amount recalculation.
- A coupon may be assigned, revoked or changed by authorised management. After cancellation/refund following redemption, the used coupon is not automatically restored for future use; Super Admin may issue a replacement coupon.
- Creation, editing, publishing, assignment, revocation and deactivation are audit-logged.

## 16. Dashboard, KPIs and reports

### 16.1 Role-oriented dashboards

- **Super Admin:** Business Progress.
- **General Manager:** Work Progress.
- **Assistant Manager:** Support Team Progress.
- **Marketing Team:** Sales Progress.

All dashboards use role/record/geographic scopes and must not expose data beyond the viewer's permission. KPI tiles are selectable using checkboxes. Super Admin manages the KPI library and allowed widgets per role; each user may select their display arrangement only from KPIs they are permitted to view.

### 16.2 KPI library

**Business and sales KPIs**
- Total orders placed, approved, rejected, cancelled, completed and pending.
- Gross order value, invoiced sales, net sales after discounts, collected amount and unpaid/failed payment amount.
- Average order value, average units per order, order frequency and repeat-customer rate.
- Sales by product, category, variant, user type, customer, PIN code, Taluka, District and pricing class.
- Sales by day/week/month/quarter/financial year/custom date range.
- New customer registrations, pending approvals, approval/rejection rate and active customer count.
- Customer conversion from registration to first order and repeat order.

**Payment and ledger KPIs**
- Online paid orders and cash-paid orders.
- Payment success/failure/pending counts and amount.
- Razorpay settlement/reconciliation mismatches.
- Cash requests pending/approved/rejected/disputed/reversed.
- Refund count/amount.
- Payment gateway fees.
- Customer balances by customer and PIN-code ledger.

**Inventory KPIs**
- Saleable quantity by product and stock location (management only).
- Available/unavailable product count.
- Low-stock/reorder alerts.
- Stock receipts, issues, adjustments and wastage.
- Stock discrepancy/count reconciliation.
- Stock conflict/partial fulfilment/backorder count.

**Marketing KPIs**
- Marketing Team users' own onboarded customers.
- New onboardings, approval rate, first-order conversion and repeat orders.
- Sales/order value by Marketing Team member and assigned PIN code.
- Coupon assignment and redemption count/value.
- New versus existing customer sales.

**Support KPIs**
- Open, closed, escalated and reopened tickets.
- Ticket ageing, first response time and resolution time.
- Ticket category/priority, assigned manager, region and customer.
- SLA compliance against the configured support policy.

### 16.3 Date filters and visualisations

All listed date filters are required: Today, Yesterday, Week, Month, Quarter, Financial Year and Custom Date Range. Dashboard visualisations can include numerical tiles, trends, bar/line/pie charts, period comparisons and tables as appropriate. KPI definitions must be consistent across dashboards and reports. Report calculations must state whether the metric uses order date, invoice date, payment date or completion date.

### 16.4 Sales reports

Monthly and yearly sales reports are required for the financial year 1 April–31 March. Report values include order value, invoiced value, collected value and net value after discounts/returns (returns are disabled for Release 1, so the returns component will be zero/omitted). Report dimensions include product, category, user type, individual customer, PIN code, Taluka, District, Marketing Team member, manager, farm, branch and warehouse. Unused future dimensions may be hidden until configured.

Financial reports export to watermarked Excel for Super Admin only. Report viewing/export is audited.

## 17. Advertisements, CMS, WhatsApp and communication

### 17.1 Advertisement management

- One active advertisement at a time.
- Banner appears below the header at the top section of the mobile app.
- Ad fields support title, image, description, target audience, start/end dates, CTA, destination URL/deep link and configured metadata.
- Targeting can combine user type, individual customer and PIN code.
- Ad tap opens an Offer.
- Start/end date scheduling and automatic expiry are required.
- Impression/click/conversion reporting is not required.
- General Manager can create, edit, preview, publish and pause; cannot delete. Super Admin can perform all actions, including delete.
- Image assets must be responsive for supported device screen sizes. CMS configuration must not impose arbitrary hard-coded aspect ratio/file-size values. Server upload policy still enforces secure file type validation, a configurable size cap, safe image decoding/re-encoding and malware checks as appropriate. SVG/script-bearing formats are not accepted as raw banner uploads unless separately sanitised and approved by security.

### 17.2 CMS and branding

- Super Admin manages day-to-day mobile app/web content, product and category text, prices, advertisements, logo, colour palette and other approved content.
- General Manager may edit all CMS content but cannot delete content outside permissions.
- Content supports English and Hindi separately.
- CMS supports draft, preview, publish, scheduled publication, version history and restore.
- Published changes flow to app/web content according to cache refresh/publish policy.
- Native app icon, splash screen and native notification icon changes require a mobile app update, not only CMS publication.

### 17.3 Language and translation

- English is the default for mobile and web.
- Hindi is available at first release.
- User-selected language persists per account across devices.
- Customer-entered content may be in Hindi or English.
- AI-based translation libraries may create Hindi translation drafts, but Super Admin/authorised editor must review domain-specific poultry terminology and approve the translation before publication. Legal text must be human-reviewed.
- If a translation is missing, show an approved English fallback and flag the missing translation to the CMS editor; do not display raw translation keys.

### 17.4 WhatsApp button

- A small WhatsApp-logo click-to-chat button is displayed at the top of all mobile application screens.
- Super Admin configures the common business WhatsApp destination number from the Web Admin application.
- A standard one-line pre-filled message is used.
- Order ID/customer ID is not included.
- Click-to-chat is sufficient. WhatsApp Business API automated transactional notifications are not part of Release 1.

### 17.5 Transactional notifications

All applicable roles/users receive transactional notifications through the supported channels:
- In-app notifications.
- Mobile push notifications.
- SMS.
- Email.

Notifications use the user's selected language. Events include account registration/approval/rejection/deactivation, order placed/approved/rejected/cancelled/status changes, payment/cash request status, coupon assignment/expiry, ticket updates/escalations, and relevant stock/management alerts. Super Admin manages providers, sender details, templates, and event-to-role routing. Channels require configured provider credentials. WhatsApp click-to-chat is a separate user-initiated link, not an automated notification channel.

## 18. Support tickets and escalation

### 18.1 Ticket creation and fields

Assistant Manager, Marketing Team and end users can create tickets. Ticket fields support title, description, customer, PIN code, order reference, attachment, priority, category and status. Default category/priority options follow standard support practice and can be edited by Super Admin.

### 18.2 Escalation chain

- L1: Assistant Manager.
- L2: General Manager.
- L3: Super Admin.

General Manager can reassign tickets. Reassignment and reopening are supported. Conversation/thread and attachment history are preserved. Ticket analytics include open/closed counts, ageing, first response time, resolution time, category, manager and region.

### 18.3 Configurable workflow and SLA

Ticket states, priorities, categories, response targets, resolution targets, escalation intervals, closure requirements, working-hours calendar and reopening rules are configurable. There are no hard-coded SLA durations or fixed business rules. Super Admin must configure and publish the ticket policy before SLA timers/escalation automation is activated. **Recommended configurable states:** New, Open, Assigned, In Progress, Waiting for Customer, Waiting Internal, Escalated, Resolved, Closed, Reopened. **Recommended priority labels:** Low, Normal, High, Urgent. These are editable setup suggestions, not immutable constants.

## 19. Data import, audit, privacy and legal requirements

### 19.1 Data import

CSV/Excel import is required. The business currently has no sample import templates. The development team must provide downloadable templates and a field dictionary for customers, users, products, prices, stock opening balances, customer ledgers, supplier historical opening balances and other approved datasets.

Import workflow:
1. Download template.
2. Upload CSV/XLSX.
3. Validate file type, fields, duplicates, references and business rules.
4. Show a preview and row-level validation errors.
5. Allow a dry run.
6. Require Super Admin confirmation before commit.
7. Produce an import log and reject file for invalid rows.
8. Support rollback/compensating correction for an import batch where technically safe and legally permissible.

Super Admin defines the source-of-truth data and approves all imported content. Supplier data import is restricted to historical/opening balance records because supplier master/procurement management is excluded.

### 19.2 Audit trail

The application audits all material business and security actions, including sensitive data access, authentication events, user/role/permission changes, product/price/category/availability changes, publish/restore, order/status changes, stock updates, payments, refunds, cash approvals, coupon/advertisement changes, ledger entries, imports/exports, settings changes, deactivation and deletion.

Each audit event records, where applicable:
- Actor user ID, name, username and role.
- Timestamp in UTC and displayed local time.
- Action/event type and target record/reference ID.
- Previous and new values for changed fields.
- IP/device/application context.
- Approval identity and decision.
- Required reason/comment.
- Correlation ID for related request/payment/order/import operations.

Super Admin can view and export audit logs; General Manager and Assistant Manager can view them but cannot export (Q-17 and the owner parity ruling). No user, including Super Admin, can edit or delete them. Access to audit logs is itself logged. Passwords, OTPs, access tokens, API keys, secret values and full payment-card credentials must never be written to logs. Sensitive personal information is masked or tokenised as appropriate.

### 19.3 Indian privacy and legal basis

The business is responsible for providing and approving the Privacy Notice, Terms and Conditions, consent language, legal name/address, GSTIN/tax information, invoice text and retention schedule. The application must support:
- A clear notice describing personal data collected and the specific purposes.
- Separate affirmative consent/acceptance records with notice/Terms version, timestamp, user ID and language.
- Ability to withdraw consent where applicable and record the request/result.
- Customer requests for access/correction/erasure and a grievance/contact route.
- Purpose-limited collection, least-privilege access, retention and deletion/anonymisation workflows.
- Security safeguards, access logging, encryption, backups, processor/vendor contracts and breach-response evidence.
- English/Hindi access to customer notices.

**Legal implementation note:** The Digital Personal Data Protection Act, 2023 and Digital Personal Data Protection Rules, 2025 have phased commencement. As of 30 November 2026, the official notifications schedule the main data-fiduciary obligations and Rules 3, 5–16, 22 and 23 for 18 months after publication on 13 November 2025 (i.e. 13 May 2027). Build the platform to support the Act/Rules before the applicable provisions take effect; the business must obtain legal advice to verify the final compliance position and any later amendments. This PRD is not legal advice.

### 19.4 Statutory financial retention

The application must support retention by record type. For records subject to GST registration/accounting requirements, the CGST Act Section 36 generally requires records to be kept until expiry of 72 months from the due date of furnishing the annual return for the relevant year, with longer retention in specified proceedings/investigations. The Super Admin retention setting must not override statutory retention. Business accountant/legal counsel must validate exact applicability and any current amendments.

## 20. Technology and architecture requirements

### 20.1 Fixed stack

| Layer | Technology | Constraint |
|---|---|---|
| Hybrid mobile app | React Native | JavaScript only; TypeScript prohibited |
| Web frontend | React.js / Next.js | JavaScript/JSX only; TypeScript prohibited |
| Backend/API | Node.js + Express.js | JavaScript only; TypeScript prohibited |
| Database | MongoDB | MongoDB-compatible schema/index/transaction design |
| Payment gateway | Razorpay | Server-verified order/payment/webhook workflow |
| Hosting | AWS, Mumbai region, India | Production workloads and backups configured for approved Mumbai-region design |

The web frontend uses React.js/Next.js; Express.js provides the backend/API. Mobile, web and backend share the authenticated API and business rules. Critical permissions and pricing logic reside server-side.

### 20.2 Mobile release targets and versions

- Android and iOS are both required for the first release.
- Customer experience is mobile-app only.
- Tablet support is not required.
- Offline operation is not required.
- **Recommended compatibility floor as of 30 November 2026:** Android 14 or later and iOS 17 or later, subject to the selected React Native release and native dependency support matrix at implementation freeze. Reconfirm the minimum OS during store submission.
- **Google Play target:** new apps and updates submitted from 31 August 2026 must target Android 16 / API level 36 or higher, according to current Google Play requirements.
- Use the latest stable, supported React Native release available at project kickoff/build freeze. As of 30 November 2026, React Native 0.88.x is listed as Active; the scheduled 0.89.x release is still in the future on that date. Use an Active release and re-check before release.
- Xcode/iOS SDK and Android toolchain must satisfy current Apple App Store / Google Play submission requirements at submission time.

### 20.3 Management browser support

Supported browsers:
- Google Chrome.
- Microsoft Edge.
- Apple Safari.

Support only stable browser releases no more than 12 months older than the then-current stable version. Compatibility must be verified at release and during scheduled maintenance. Firefox is not in the confirmed support matrix.

### 20.4 UI/UX

- Minimalistic, modern, responsive design with clean blocks, tabs and buttons.
- Must not use a generic/AI-generated visual style; design must use a documented component system and deliberate visual hierarchy.
- Dark mode is required.
- Responsive on supported phone sizes; tablet-specific support is excluded.
- **Recommended free/open-source fonts:** Noto Sans for English and Noto Sans Devanagari for Hindi, licensed under the SIL Open Font License 1.1. Include the licence/attribution file when bundling fonts. This replaces the earlier Segoe UI/Nirmala UI requirement because the business could not supply licensed font files and selected free open-source fonts.
- Accessibility target: WCAG 2.2 AA for management web and applicable mobile flows where feasible; test contrast, focus, labels, scalable text and touch-target accessibility.
- Logo, colour palette and design system are supplied/approved by Super Admin. Native icon, splash and notification icon changes require an app update.

### 20.5 Data and infrastructure

- AWS Mumbai region, India.
- MongoDB deployment model (managed MongoDB service versus self-managed) must be selected by the technical team and approved by Super Admin; the selected deployment must meet the Mumbai-region data-location requirement and security/backup requirements.
- Daily encrypted backups are required. Backup retention period and restore-point targets are set by Super Admin, subject to statutory retention. **Recommended baseline:** 30 daily restore points and quarterly restore verification; the business may approve a different retention schedule if it remains legally adequate.
- Dedicated disaster-recovery environment, uptime target, infrastructure monitoring/alerting and centralised operations monitoring were explicitly not requested. These remain excluded from the initial operational scope, and this limitation must be disclosed in the deployment handover/risk register.
- Maximum expected concurrent users: 100. Performance testing must prove operation at that level.

## 21. Security requirements and acceptance

### 21.1 Standards and verification basis

**Recommended security baseline:**
- OWASP Application Security Verification Standard (ASVS) 5.0.0, Level 2 as the primary web/API verification baseline.
- OWASP Mobile Application Security Verification Standard (MASVS) v2.1 and Mobile Application Security Testing Guide (MASTG) v2.0 for React Native mobile security testing.
- OWASP API Security Top 10 (2023) as the API threat checklist.
- OWASP secure password-storage, access-control, logging and cryptographic-storage guidance.

These are engineering/security test baselines, not a claim of OWASP certification. The business answered that an independent penetration test is not required. The delivery team must still perform source-code review, automated SAST, dependency/SCA scanning, secrets scanning, configuration review, API security testing and mobile security testing. An external test may be commissioned separately by Super Admin.

### 21.2 Minimum security controls

- Enforce server-side RBAC at module, action, object, field and location level.
- Protect against broken object-level/function-level/property-level authorisation, insecure direct object references, mass assignment and privilege escalation.
- TLS 1.2+ for all network communication; prefer TLS 1.3 where supported.
- Encrypt database volumes, backups and sensitive stored data; protect encryption keys in a managed secret/key service.
- Passwords stored using Argon2id or another OWASP-approved adaptive password hash with unique salts; never plaintext or reversible encryption.
- Management MFA required for Super Admin and General Manager.
- Secure, expiring, single-use password activation/reset links.
- Rate limiting, progressive account lockout/risk control, brute-force and credential-stuffing protection.
- Short-lived access tokens, refresh-token rotation/revocation, secure mobile token storage, CSRF protections for cookie-based web sessions and secure cookie flags.
- Input validation, output encoding, injection protection, safe deserialisation, secure CORS/CSP, SSRF protection and security headers.
- Secure file uploads: server-side MIME/signature validation, size limits, safe filenames, image re-encoding, non-public storage, malware scanning where available and authorisation on download.
- No secrets in source code, app bundle, logs or repository. Use environment/secret manager configuration and rotation.
- Database least-privilege network/users, private network access, encryption, patching and tested backup restore.
- Security audit for login, permission changes, sensitive-data access, administrative actions, payments, cash approvals, imports/exports and deletes.
- Dependency inventory/SBOM, vulnerability scanning, secure build/signing and release-secret protection.
- Security/privacy by design and data minimisation.

### 21.3 Security score and release gate

The business target remains a security audit score of at least **9/10**. Because no external score rubric was named, use the following project scoring framework:

| Domain | Weight |
|---|---:|
| Authentication, account recovery and session management | 1.5 |
| RBAC, object/field/location authorisation | 2.0 |
| Data protection, encryption and privacy | 1.5 |
| API/input/business-flow security | 1.5 |
| Mobile platform/storage/network security | 1.0 |
| Secrets, configuration and dependency hygiene | 1.0 |
| Audit logging and security event handling | 0.75 |
| Backup, build/release and security-test evidence | 0.75 |
| **Total** | **10.0** |

Release requires a score of at least 9.0/10, **zero open Critical findings and zero open High findings**, and documented treatment/acceptance for remaining Medium/Low items. The score must be supported by a checklist, test results, source/dependency scan output, configuration review and remediation/retest evidence. No team member may claim an independent certification or guaranteed score without the corresponding external assessment.

## 22. Performance and reliability acceptance targets

The business requested “as quick as possible” and no hard-coded target values. The following are **recommended measurable initial targets** for validation and tuning, not customer-committed commercial SLAs:

| Measure | Recommended target |
|---|---|
| Concurrent active users | 100 sustained in load test |
| API read response | p95 ≤ 800 ms under target load, excluding external third-party latency |
| API write response | p95 ≤ 1.5 s under target load, excluding payment/notification provider latency |
| Standard app screen/catalogue initial load | ≤ 3 s on defined mid-range device and representative 4G network, excluding first install/download |
| Management dashboard initial view | ≤ 3 s for standard date range under target load |
| Standard monthly/yearly report | ≤ 5 s for agreed baseline data volume; larger exports may run asynchronously |
| Web Core Web Vitals | LCP ≤ 2.5 s; INP ≤ 200 ms; CLS ≤ 0.1 at the 75th percentile where field measurement is available |

These targets must be tested at 100 concurrent users. The project team may propose revised targets if actual deployment/network/data volume requires it, but Super Admin must approve the change before acceptance. External Razorpay, SMS, email and app-store response times are excluded from application response targets and reported separately.

## 23. Testing, acceptance and release

### 23.1 Required testing

Every requirement in this PRD must have one or more traceable test cases and test evidence. Required test types:
- Unit tests.
- Integration tests.
- API tests.
- Mobile and web functional/system tests.
- Regression tests.
- Alpha testing of every mobile and web function.
- UAT/business acceptance.
- Performance/load tests for 100 concurrent users.
- Security tests (static, dependency, secrets, configuration, API, mobile and manual checks).
- Accessibility checks.
- Payment sandbox and live-mode readiness tests.
- Data import validation and backup/restore tests.
- Hindi/English translation, layout and font tests.
- Cross-device and cross-browser tests.

### 23.2 Test execution and sign-off

- Development Team prepares test cases and performs module Alpha testing and technical/module sign-off.
- Super Admin, as Business Product Owner, must perform/approve UAT before production release.
- Every test case must map to a PRD requirement ID.
- Test reports must include test ID, requirement ID, tester, date/time, build/version, environment, input/test data reference, result, logs and defect reference. Screenshots/videos are not required by the business.
- “Smallest possible” number of open defects is required. No open Critical/High defects are allowed. Any remaining Low/Medium defect requires documented impact, workaround, owner, target fix and explicit Super Admin waiver.
- Payment and cash flows require negative, duplicate, delayed, replay and reconciliation tests.
- Role permissions must be tested for both permitted and prohibited access, including direct API requests with altered object IDs.

### 23.3 Supported device/browser test matrix

- Android 14+ (targeting Google Play API 36+ at submission) across at least one low/mid-range device and one current device, representative screen sizes and manufacturer variants.
- iOS 17+ across supported iPhone device sizes; iPad/tablet-specific support is not required.
- Chrome, Edge and Safari stable versions no more than 12 months old.
- Include dark/light mode, English/Hindi, network variability and accessibility checks.
- Reconfirm current store policies and OS support at submission; minimum OS versions may be raised only with Super Admin approval and clear notice.

### 23.4 Production release gate

Release is permitted only when:
1. All Release 1 modules are integrated and functionally complete.
2. All critical/major business paths pass Alpha and UAT.
3. No open Critical/High security findings.
4. Security score is ≥9/10 on the agreed project rubric.
5. Required test evidence and traceability matrix are complete.
6. Razorpay, notifications, email/SMS, backup and admin provisioning are configured.
7. Legal/finance content and invoices have business/accountant approval.
8. Super Admin signs UAT and production go-live approval.

## 24. Deployment, ownership, support and handover

### 24.1 Delivery approach

The business requests a **single-shot production delivery**: all Release 1 modules are delivered as one production launch, not a sequence of partial public module releases. Internal delivery can still proceed through design, development, integration, QA, UAT and deployment milestones.

### 24.2 Account ownership and access

- Business Owner owns source code, design assets, cloud account, domains, Google Play/Apple App Store accounts, Razorpay account and project intellectual property.
- Account registration, admin access, billing and manual handover are coordinated by the project team and Super Admin.
- Create provider accounts with business-controlled email/phone/payment methods wherever possible. Developer access is least-privilege and must be revoked/reduced after handover.
- Owner credentials, signing keys, Razorpay keys, SMTP/SMS secrets and cloud root credentials must not be committed to source control or shared in plain text.

### 24.3 Required deliverables

- Android application package/release bundle and iOS application/archive/store submission package.
- Management web application and backend/API source code.
- MongoDB data model/schema/index documentation.
- API documentation and integration specifications.
- Deployment scripts, configuration templates and environment variable inventory (no secret values).
- Source code repository and build instructions.
- Architecture diagrams and technical design.
- Security checklist, audit scorecard, scan reports and remediation evidence.
- Alpha, regression, API, performance, security and UAT test reports.
- CSV/Excel import templates and field dictionary.
- Admin/Marketing/customer user manuals and training materials.
- Database backup/restore and operational handover instructions.
- Third-party account inventory and manual ownership/credential handover checklist.

### 24.4 Warranty and support

A three-month post-handover warranty/support period is required. Support hours, response/resolution SLAs and support contacts are set by Super Admin and documented in the handover agreement. Warranty covers defects against approved PRD requirements; new features, scope changes, third-party platform changes and new integrations follow a separate change request.

## 25. Configurable management settings

The following values are configured by Super Admin or General Manager through the administration interface and must not be hard-coded:

| Settings domain | Configuration owner |
|---|---|
| Product catalogue, categories, variants, units, availability and publishing | Super Admin |
| Base price matrix, pricing class, quantity slabs and price schedule | General Manager / Super Admin create, edit and publish (Q-02) |
| Taxes | Super Admin |
| User type assignment on customer accounts | Super Admin |
| State/District/Taluka/Village/PIN service-area records | Super Admin |
| Stock location master, stock-adjustment controls and negative-stock policy | Super Admin (with delegated GM permissions) |
| Low-stock/reorder thresholds | Super Admin / General Manager |
| Advance-order window, same-day cut-off, closure dates and fulfilment schedule | Super Admin |
| Invoice legal content, numbering, cash receipt numbering and approver routing | Super Admin / General Manager as permitted |
| Coupon validity, targeting, discount caps and redemption limits | General Manager / Super Admin |
| Ad target audience, schedule, active ad and responsive asset policy | General Manager / Super Admin |
| WhatsApp contact number and standard one-liner | Super Admin |
| Notification channels, providers, templates, language and routing | Super Admin |
| Ticket categories, priorities, states, SLA targets, escalation intervals and closure rules | Super Admin |
| KPI library and role-specific widgets | Super Admin; user selection from permitted KPI list |
| RBAC and sensitive-data masking | Super Admin |
| Data retention schedule, export access and policy content | Super Admin, subject to applicable law |
| Support/warranty contacts and post-launch support targets | Super Admin |

The application must validate required settings. Where no configured value exists, the affected feature must remain unpublished/disabled or return a clear configuration error; it must not silently use an invented business value.

## 26. Requirements traceability and acceptance IDs

The following requirement groups must be individually traceable in the development and QA test matrix:

| Requirement group | Minimum test coverage |
|---|---|
| AUTH-01 to AUTH-10 | Login, email verification, password reset, MFA, sessions, pending/active/deactivated account states |
| RBAC-01 to RBAC-12 | All roles, create/edit/delete boundaries, no self-approval, field/object/geography access, Marketing scope |
| GEO-01 to GEO-08 | Hierarchical location selection, active states, serviceability, deactivation guard and cascading controls |
| CAT-01 to CAT-12 | Products, variants, units, bilingual content, product availability, publish/schedule/restore |
| PRICE-01 to PRICE-12 | User type + PIN matrix, quantity slabs, pricing classes, coupon-only customer discounts, price refresh, tax, per-gram amount |
| INV-01 to INV-10 | Central stock, receipts/issues/counts/wastage/adjustments, no reservations, atomic deduction, low-stock alerts |
| ORD-01 to ORD-16 | Approval, after-hours queue, customer pickup, statuses, edits/cancellations, partial/backorder, customer consent, no returns |
| PAY-01 to PAY-14 | Razorpay methods, webhooks, idempotency, pending polling, cash request, customer confirmation, approval, refund and reconciliation |
| LED-01 to LED-08 | Location ledgers, opening balances, transaction statements, fees, Excel export and audit |
| PROMO-01 to PROMO-10 | Offer types/targeting, stacking, assignment/revoke, dates/limits, no hard-coded defaults |
| CMS-01 to CMS-08 | Bilingual content, responsive banner, one active ad, publish/schedule/restore, asset security |
| NOTIF-01 to NOTIF-06 | In-app, push, SMS, email, language and event routing |
| TICKET-01 to TICKET-08 | Ticket creation, L1/L2/L3, reassign/reopen, configurable SLA, attachments and analytics |
| DASH-01 to DASH-08 | Role dashboards, selectable KPI library, date filters, data scoping, reports and exports |
| SEC-01 to SEC-20 | ASVS/MASVS/API controls, audits, scoring, critical/high blocker and security evidence |
| NFR-01 to NFR-10 | 100 concurrent users, response targets, accessibility, browser/OS support, backups |
| DATA-01 to DATA-08 | Import validation, deletion/anonymisation, statutory retention, consent and audit log integrity |

---

## Appendix A – Consolidated Gap Decision Register (G-01 to G-50)

The following table records how every gap answer has been implemented in this PRD. The latest business answer takes precedence over earlier conflicting answers. Where the answer delegates a decision, this PRD supplies a configurable workflow or a recommended baseline rather than hard-coding a business rule.

| Gap | Final decision / implementation |
|---|---|
| G-01 Mortality/farm scope | Not required. Mortality tracking is excluded from Release 1. |
| G-02 Product variants | Variants are supported; Super Admin manages them. This supersedes “No Variations”. |
| G-03 Customer-specific pricing | Same base price for same user type/PIN/class/slab; special customer benefit through coupons only. No individual negotiated base-price override. (Who edits the shared base price changed on 8 December 2026: see Q-02 in Appendix E.) |
| G-04 Customer fields | Mandatory: full name, mobile, user type, PIN, complete address, email, business/restaurant/shop name. Optional: alternate mobile, GSTIN, profile photo, additional information. |
| G-05 OTP | Mobile OTP and OTP login not required. Email verification remains required. Password login/reset flows are used. |
| G-06 User types | Four types fixed; no new types. Super Admin manages multi-type customer account and applicable type selection for each order. |
| G-07 GM profile permissions | General Manager may edit profile and role/type/reporting/region/permission assignments without Super Admin approval; audit required. |
| G-08 Marketing visibility | Marketing Team sees only own onboarded customers, assigned PIN codes and their own customers' orders/ledger balances. |
| G-09 RBAC | Configure module/action/record/field/geography permissions across the four fixed roles. No custom role creation. |
| G-10 Deactivation/deletion | Deactivate locks account/sessions/work. Delete requires a reason; business records and immutable logs retained. Personal data erased/anonymised when legally permitted; retention is policy-driven and statutory minimums prevail. |
| G-11 Location cascade | Prevent Taluka/PIN deactivation while pending orders exist. After clearance, deactivate associated customer/service-area relationships, Marketing assignments, products, addresses, carts and related location records. No physical deletion. |
| G-12 Quantity minimums | No minimum/maximum quantity or minimum order value. Quantity-based pricing slabs are supported. |
| G-13 Weight calculation | Super Admin configures price basis and records actual weight. Weight-based items use per-gram calculation; customer accepts final weighed quantity/amount before payment. INR is recommended base currency. |
| G-14 Pricing classifications | Wholesale/retail/contractual classifications are independent of the four user types and may be configured alongside quantity slabs. No individual base-price override. |
| G-15 Tax/charges | Prices are GST-inclusive. No delivery or packing charges. Tax configuration and invoice split are managed by Super Admin, subject to accountant validation. |
| G-16 Stock display | Show availability label only; do not expose numeric stock quantity to customers. |
| G-17 Reservation | No stock reservations. Atomic stock deduction when order is both approved and paid. |
| G-18 Inventory/farm location | One central stock location and one operational farm for Release 1; add more locations through Super Admin when approved. Earlier four-farm figure is not the Release 1 system stock-location count and must be revalidated before data import. |
| G-19 Batch/expiry | No batch/lot/packing/expiry tracking. Expiry alerts excluded. |
| G-20 Stock adjustments | Super Admin configures creator/approver, evidence and negative-stock policy. No self-approval. Recommended reason and audit event required. |
| G-21 Supplier accounts | Supplier ledgers only for historical/opening balances; supplier master and procurement management not required. |
| G-22 Fulfilment | Customer Pickup confirmed. Supersedes own-vehicle delivery. Vehicle/driver/route features excluded. |
| G-23 Checkout notes/slots | No delivery time slots and no customer order notes. Other checkout details (addresses, contact person, GST details) remain. |
| G-24 Advance/same-day scheduling | Super Admin configures advance-order window, same-day cut-off, closure dates and scheduling behaviour. No fixed code defaults. |
| G-25 Returns | Returned order status, customer returns and inventory returns are not required. |
| G-26 Order lifecycle | Super Admin configures final workflow rules. PRD provides customer-pickup workflow and configurable statuses/permissions; no delivery/returns statuses in Release 1. |
| G-27 Cash receipts/routing | General Manager/Super Admin configure receipt numbering/physical receipt, notifications and approver assignment. |
| G-28 Payment exceptions | Use verified Razorpay webhooks, event-ID idempotency, out-of-order event handling, API reconciliation, retry/polling and exception queue. Three-business-day pending-check window is retained. |
| G-29 Credit | No credit terms, customer credit limits or outstanding-balance controls. Transaction statements remain. |
| G-30 Coupon defaults | No hard-coded campaign defaults. All required campaign dates, eligibility, redemption limits and caps are explicitly configured before publish. |
| G-31 Banner image specs | Responsive to device/screen; no fixed business aspect ratio/file type/file size values. Server-enforced secure upload limits remain configurable within security caps. |
| G-32 Notification channels | All supported channels: in-app, push, SMS and email. WhatsApp remains click-to-chat only; WhatsApp Business API was not required. |
| G-33 Ticket SLA/workflow | Reassignment and reopening supported. Status, categories, priorities, SLA timers, escalation and closure rules are configurable; no hard-coded business SLA. |
| G-34 Dashboard KPIs | Provide a broad KPI library; user selects permitted widgets by checkbox. Role/record/geographic scope is enforced. |
| G-35 Ledger rules | Super Admin controls transaction posting, opening balances, supplier historical balances, statements and aggregation. Transaction statement only; no full double-entry ERP. |
| G-36 Fonts | Use Noto Sans (English) and Noto Sans Devanagari (Hindi), SIL Open Font License 1.1. |
| G-37 OS/browser | Recommended as-of date floor: Android 14+, iOS 17+; Play target API 36+; Chrome/Edge/Safari stable versions no more than 12 months old. Revalidate at release. |
| G-38 Web frontend | React.js / Next.js using JavaScript/JSX only; Node.js/Express.js backend; TypeScript prohibited. |
| G-39 Login/Super Admin | Create one Super Admin account; send secure setup link to owner-specified email. Separate management/end-user login policies; no mobile OTP or OTP login; MFA mandatory for Super Admin/GM. |
| G-40 Privacy/legal | Draft policy and terms against Indian law including DPDP Act/Rules and relevant tax/accounting rules; Super Admin/business counsel approve final content. |
| G-41 Account ownership | Account creation/admin control/billing/credentials/handover handled manually; Business Owner owns assets/accounts/IP; developer access least-privilege and removed at handover. |
| G-42 Hosting operations | Daily backups required. No DR environment, uptime target, monitoring/alerting or central monitoring requested; risk disclosed in handover. |
| G-43 Performance | Define measurable recommended targets in Section 22; verify at 100 concurrent users. Adjustments require Super Admin approval. |
| G-44 Security audit | Use ASVS 5.0 L2, MASVS 2.1, MASTG 2.0 and API Top 10; internal security review/scorecard ≥9/10; no Critical/High findings. Independent penetration test not required per Q-276. |
| G-45 UAT/testing | UAT approval required from Super Admin. All testing types in Section 23; no open Critical/High defect; traceable evidence for every requirement. |
| G-46 Import templates | Development team creates downloadable CSV/Excel import templates and validation workflow; Super Admin supplies/approves data. |
| G-47 Business scale | User counts, order volume, launch date and numeric success targets are not available; do not invent. Concurrent-user target remains 100. |
| G-48 Delivery plan | Single-shot production release. Internal milestones and handover are planned manually. Three-month warranty/support period. |
| G-49 Management profile schema | Same mandatory/optional profile field scheme as G-04 applies to management profiles; User Type maps to the management role. |
| G-50 Marketing-assisted onboarding | Use the secure standard hand-off flow in Section 7.3: Marketing draft → customer app hand-off → customer review/email verification/consent → submit → GM approval. |

---

## Appendix B – Remaining launch configuration checklist

These are operational details or live account values, not unresolved architecture questions. They must be supplied/configured by the business before the relevant feature can go live:

1. Super Admin owner email for secure initial account setup.
2. Confirmed legal entity name, registered address, GSTIN and tax/business invoice details.
3. Approved product catalogue, variant data, unit definitions, HSN/tax codes, actual prices, price classes and quantity slabs.
4. Confirmed single Release 1 farm/central pickup location address and opening stock balances.
5. Live serviceable PIN code list, District/Taluka/Village/City mappings and Marketing Team PIN assignments.
6. WhatsApp click-to-chat number and one-line message.
7. Razorpay merchant account, enabled payment methods, API keys and webhook configuration.
8. SMS and email provider accounts, sender IDs/domains, templates and credentials.
9. Approved English/Hindi legal notices, Terms, Privacy Notice, consent copy and support/grievance contact.
10. Initial coupon, advertisement, ticket SLA, stock threshold, notification and dashboard KPI configurations.
11. Imported customer/product/price/stock/ledger datasets and Super Admin validation of import templates.
12. App Store / Google Play account access and store listing assets.
13. Support hours, escalation contacts and post-launch warranty/support workflow.

No feature may silently use placeholder values for prices, payment credentials, legal entity data, PIN-code coverage, provider credentials or business contact details.

## Appendix C – External standards and current references

The following sources were checked on **30 November 2026** to establish the standards-based recommendations in this PRD. External requirements can change; revalidate before production submission.

1. **OWASP ASVS 5.0.0** – web/application security verification requirements: https://asvs.owasp.org/ (stable version 5.0.0).
2. **OWASP MAS project** – MASVS, MASWE and MASTG mobile security standards/testing resources: https://owasp.org/projects/mobile-application-security
3. **OWASP MASTG v2.0.0** – mobile application security testing guide: https://mas.owasp.org/news/2026/07/04/mastg-v200-release/
4. **OWASP API Security Top 10 (2023)** – API threat model: https://owasp.org/projects/api-security-project
5. **OWASP Password Storage Cheat Sheet** – adaptive password hashing and Argon2id guidance: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
6. **OWASP Logging Cheat Sheet** – secure audit/logging recommendations and exclusion of secrets: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
7. **Razorpay webhook best practices** – duplicate event handling, retries, idempotency and asynchronous/out-of-order webhook processing: https://github.com/razorpay/razorpay.github.io (webhook best-practices documentation) and https://razorpay.com/docs/webhooks/
8. **Google Play target API requirement** – new apps and updates must target Android 16 / API 36 or higher from 31 August 2026: https://support.google.com/googleplay/android-developer/answer/11926878
9. **React Native releases overview** – active release/support status; 0.88.x shown as Active on 30 November 2026: https://reactnative.dev/releases/overview
10. **Apple security releases** – current supported iOS security update/device coverage: https://support.apple.com/en-us/100100
11. **W3C WCAG 2.2** – accessibility guidance: https://www.w3.org/TR/wcag/
12. **Google Core Web Vitals** – LCP, INP and CLS “good” thresholds: https://developers.google.com/search/docs/appearance/core-web-vitals
13. **Noto Devanagari font repository/license** – SIL Open Font License 1.1: https://github.com/notofonts/devanagari
14. **Noto font source** – open-source Noto family and license information: https://github.com/notofonts
15. **Digital Personal Data Protection Act, 2023** – official Government of India Act: https://www.indiacode.nic.in/bitstream/123456789/22037/1/a2023-22.pdf
16. **Digital Personal Data Protection Rules, 2025** – Gazette of India notification and phased commencement: https://egazette.gov.in/WriteReadData/2025/267650.pdf
17. **CBIC GST invoice rules** – Rule 46 invoice particulars: https://cbic-gst.gov.in/gst-invoice-rules.html
18. **CGST Act Section 36** – retention period for accounts and records: https://cbic-gst.gov.in/pdf/CGST-Act-Updated-01082021.pdf
19. **W3C Web Content Accessibility Guidelines** – WCAG 2.2 AA target: https://www.w3.org/TR/WCAG22/

## Appendix D – Revision history and approval

| Version | Date | Description |
|---|---|---|
| v0.1 | 23 Nov 2026 | Initial discovery draft. |
| v0.2–v0.5 | 23–25 Nov 2026 | Discovery Rounds 1–4; business, product, pricing, onboarding and order/fulfilment answers recorded. |
| v1.0 | 27 Nov 2026 | Consolidated initial requirements and recorded 50 gaps. |
| **v2.0** | **30 Nov 2026** | Incorporated all 50 Gap Register answers, resolved superseded conflicts, applied standards-based recommendations where requested, and produced a final consolidated requirements baseline with configuration controls, security/test standards and launch checklist. |
| v2.0-A1 | 8 Dec 2026 | Owner amendments from the permission question list (Q-01 to Q-19) and the second round of 8 December 2026. Section changes are listed in Appendix E. Version number of the baseline is unchanged; amendments are tracked by their identifiers. |

| Approval | Approver | Status | Date |
|---|---|---|---|
| Business Product Owner | Super Admin | Approved by owner instruction (assumed; no signature) | 7 Dec 2026 |
| Operations | Super Admin / authorised delegate | Approved by owner instruction (assumed; no signature) | 7 Dec 2026 |
| Finance / Tax | Super Admin / accountant | Approved by owner instruction (assumed; no signature) | 7 Dec 2026 |
| Marketing | Super Admin / Marketing lead | Approved by owner instruction (assumed; no signature) | 7 Dec 2026 |
| Technology | Development Team lead | Approved by owner instruction (assumed; no signature) | 7 Dec 2026 |
| QA / Security | QA/security lead | Approved by owner instruction (assumed; no signature) | 7 Dec 2026 |

**PRD status:** Final consolidated requirements baseline v2.0, pending written approval by Super Admin. This document is sufficiently structured for technical estimation, solution design and implementation planning. Production development must follow the requirements, configurable controls, legal validation and release gates stated above.

## Appendix E – Owner amendment log, 8 December 2026

Source: the owner's written answers of 8 December 2026 (14:30, 15:58, 16:29 and 16:42 IST) to the permission question list Q-01 to Q-19, to six follow-up questions and to the review points that followed. The owner instructed that this PRD be edited wherever necessary. Where the owner delegated a detail ("define according to the best of your knowledge") the resulting text is marked **Recommended baseline**; it is not a statement of owner fact until the owner confirms it (the critical re-authentication window was confirmed at 16:29 IST; the customer's in-app confirmation of counter cash is still unconfirmed). Under the source-of-truth order this PRD outranks the Technical Blueprint, the OpenAPI contract v1.0 and the design SVGs. On the owner's instruction of 8 December 2026 (17:08 IST) the sentences in those files that stated the earlier rules were edited (Decision D-0081); the PNG contact sheets of the design kit were not re-rendered.

| ID | Owner answer (short) | PRD sections changed |
|---|---|---|
| Q-01 | General Manager has no regional or customer scope. | 6.3 |
| Q-02 | General Manager creates, edits, views and reads base prices; Assistant Manager reads what General Manager reads. The PRD was to change. Same day, 16:29 IST: General Manager publishes base prices too. | 1, 6.3, 6.4, 6.6, 10.1, settings table, G-03 note |
| Q-03 | Super Admin records cash received at the farm counter; later ruling: it needs no approval. | 6.6, 13.3 |
| Q-04 | Super Admin may create and write inventory. | 6.6 |
| Q-05 | Archive means delete; Super Admin only. | 6.6, 9.4 |
| Q-06 | General Manager publishes and restores legal pages. | 6.3, 6.6, 9.4 |
| Q-07 | Grievance handling is kept; reading confirmed: Pending, Rejected and Suspended customers keep grievance and privacy-request access. | 7.4 |
| Q-08 | General Manager changes permissions only for users below General Manager, within what it holds, never its own. | 6.3, 6.6 |
| Q-09 | Grievances: Super Admin handles and decides, General Manager reads and handles, Assistant Manager reads. | 6.3, 6.6 |
| Q-10 | Settings, notification and provider configuration and imports: Super Admin only. | 6.6 |
| Q-11 | Admin session stays on six customer operations; behaviour defined by the development team (API contract only, no PRD text). | none |
| Q-12 | Invoice file upload: Super Admin only (reading confirmed). | 6.6 |
| Q-13 | Re-authentication window default 24 hours, bounded 60 to 86,400 seconds. The owner left the critical window and the critical action list to the development team and accepted the proposal ("Do the recommended", 16:29 IST): 15 minutes and the list in 7.2. | 7.2 |
| Q-14 | Refunds unchanged: Super Admin alone, no second approver. | none |
| Q-15 | Marketing may assign offers created by Super Admin or General Manager. | 6.5, 6.6 |
| Q-16 | Marketing may create or edit a draft only for an assigned PIN code. | 6.5 |
| Q-17 | Assistant Manager may view the audit log (no export). | 6.6, 19.2 (audit logging) |
| Q-18 | General Manager deactivates and reactivates only users below General Manager. | 6.3, 7.6 |
| Q-19 | Marketing sees cash requests only for customers inside its scope. | 6.5 |
| Parity | General Manager and Assistant Manager read equal data in every respect (audit log, area/PIN master, base prices). | 6.3, 6.4, 6.6 |
| Draft / Pending-email | The owner asked for the recommended secure handling of Draft and Pending-email-verification accounts; recorded as a **Recommended baseline**: no session, public verification routes, manual privacy route. | 7.4 |
| Price quote | Customer price quote takes the customer's own selection (variant, quantity, unit, saved address, approved customer type); the owner confirmed the reading (API contract only, no PRD text). | none |
| R4-1 | Counter cash entered by Super Admin is checked against cash banked by Super Admin entering the bank transaction number by hand (8 December 2026, 17:08 IST). | 6.6, 13.3 |
| R4-2 | Unverified registrations are purged after 30 days. | 7.4 |
| R4-3 | Public account routes (register, verify, resend, password reset): the owner said "Do the recommended according to the best of your knowledge". Identical answers whether or not an account exists; limits of 5 per hour per IP and 3 per hour per email for registration, 10 per hour per IP for verification and reset, and for resend and forgot 10 per hour per IP, 3 per hour per email and 60 seconds between two requests for one email; link lifetimes 24 hours (verification) and 30 minutes (reset). Numbers accepted by the owner at 17:46 IST (R5-1). | 7.4 |
| R4-4 | The privacy and grievance contact will be supplied by the owner; the placeholders in the privacy policy draft stay until then. | none |
| R4-5 | Update the other files that still carry the earlier rules. | none (other files, see Decision D-0081) |
| R5-1 | "Proceed with the numbers you have suggested" (8 December 2026, 17:46 IST): rate limits, link lifetimes, bounds and the format of the bank transaction number are accepted. | 7.4, 13.3 |
| R5-2 | A bank transaction number can be used once; a repeat is refused. | 13.3 |
| R5-3 | No duplicate mobile numbers may be registered. | 7.4 |
| R5-4 | Privacy and grievance contact: wait for the owner to supply the route. | none |
| R6-1 | The app is for Indian numbers only (+91, 10 digits); mobile numbers are compared on the 10 digits (8 December 2026, 17:57 IST). | 7.1 |
| R6-2 | The alternate mobile number is not checked against other accounts; only the main mobile number is. | 7.1 |
| R7-1 | Sign-in settings, proposed by the engineering side and approved by the owner (8 December 2026, 18:25 IST, "Do the recommended"): 5 wrong passwords in a row lock the account for 15 minutes, every further 5 double the lock up to 24 hours; access token 10 minutes; mobile sign-in lasts up to 90 days (idle 30 days) with a rotating refresh token; management web sessions idle 12 hours, at most 7 days; management MFA code window 5 minutes. All are settings, not fixed rules. | 7.2 |
| R7-2 | Management MFA is an authenticator app (TOTP) with ten one-use recovery codes shown once. There is no self-service MFA reset. The custodian is the Super Admin (8 December 2026, 19:08 IST): the Super Admin resets another management user's MFA (the person's sessions end, the reason is audited, the password is not bypassed). The Super Admin cannot reset their own MFA through the application; that needs the operator script run by whoever has database access (SEC-048). Passwords: at least 12 characters (14 for Super Admin), no forced character types, common and personal passwords refused; no breached-password check yet. | 7.2 |
| R7-3 | Email is sent through any SMTP provider; the provider, host and sending domain will be supplied at deployment (8 December 2026, 19:08 IST). The owner also said the server is "not necessarily AWS only, it could be any other Server". Sections 20.4 and 20.5 still say "AWS, Mumbai region, India"; they are NOT changed here because the owner has not ruled that hosting moves, and whether data must stay in India whatever the host is open (OPEN-19). | 20.4, 20.5 |
| R7-4 | Bank transaction number format: the owner said it can be "anything between 4 to 24 random characters" and "do not tighten your guess". The rule stays at 4 to 64 characters from letters, digits, space, dot, slash, underscore and hyphen, with at least 4 letters or digits. If the owner wants a hard limit of 24, or symbols outside that list accepted, that is OPEN-20. | 13.3 |
| R7-5 | Customer sign-in takes one field that is an email address or an Indian mobile number (10 digits, optionally with +91), plus the password. Text with an "@" is read as an email address, anything else as a mobile number; only the main mobile number counts. Every failure gives the same answer. Management sign-in stays email only (it is the stronger path and ends in MFA). There is no username. Suggested by the engineering side and approved by the owner (8 December 2026, 18:25 IST, "Do the recommended"). Because mobile numbers are never verified (no OTP), the number is only a login name and the first registrant owns it. | 7.2 |

Consequences the owner should be aware of, recorded rather than decided:
- Sign-in as built differs from PRD 7.2 in three places, all recorded: customers sign in with an email address or a mobile number and a password, management users with email address and password only, and there is no username (the PRD allows username, email or mobile; the mobile number sign-in was suggested and approved, see R7-5); Super Admin can switch two-step verification on or off for an Assistant Manager or Marketing user on the staff account page (D-0190, updated 2026-12-18; it is off by default and switching it off is refused while the person has an authenticator set up, so the authenticator is reset first); management user creation with an emailed activation link is built (D-0188, updated 2026-12-18; before that only the one Super Admin was created, through the one-time claim). Verification and reset emails cannot be sent in production until the owner supplies an email provider, a sending domain and credentials (the SMTP transport is built and tested only against a local test server). A management user who forgets the password asks for a reset link on the portal's forgot-password page (D-0189, updated 2026-12-18; the customer reset route still serves customers only), and the Super Admin who loses the authenticator needs a database operator to run the reset script.
- Because only the main mobile number is compared, a person can enter another account's main number as their alternate mobile number, and the system will not flag it. The check also tests the length and the optional +91, not whether the first digit is one an Indian mobile number starts with; the owner did not state that rule, so it is not enforced.
- Counter cash recorded by Super Admin has no second person approving it. The controls that remain are the customer's in-app confirmation (**Recommended baseline**), the audit entry that records the waiver, and the bank transaction number the Super Admin types later. That number is typed by the same person who entered the cash, is refused if it was used before, and is not checked against the bank, so it makes an unbanked entry visible; it does not prove the money was banked. Matching against bank statements is not designed.
- Pricing classes and quantity slabs are part of the base price record set in the authorisation model, so General Manager can create, edit and publish them as well.
- General Manager can create and publish a base price with no second person involved (the same is true of Super Admin). A wrong price reaches customers once published; the controls that remain are the critical re-authentication window, mandatory General Manager MFA, permanent price history and the audit log.
- The Technical Blueprint, the OpenAPI contract v1.0, the design SVG texts, the project instruction file and the KPF skill texts were edited to remove the earlier rules (D-0075, D-0078, D-0081). Layout changes the rulings call for (for example the bank transaction number on the cash screen) are listed in `04_design_reference/DESIGN_DELTAS_2026-12-08.md` and are not drawn.
