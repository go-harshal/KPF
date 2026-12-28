# Data model

Generated from the code by `npm run docs:data-model`. Do not edit by hand.

MongoDB replica set. Every collection has a validator (strict) and the indexes listed. `npm run db:ensure` (the `migrate` step of
the deployment) creates or updates both and never deletes data. Money is in paise (whole numbers). Times are stored in UTC.
70 collections.

Links between collections are by identifier; the database does not enforce them, the API does.

## People, sign-in and permissions

### users

Every account, customer and staff: e-mail, mobile, password hash, management role, status.

| Field | Type | Required |
|---|---|---|
| principalType | `CUSTOMER`, `MANAGEMENT` | yes |
| email | string |  |
| emailKey | string |  |
| emailVerifiedAt | date or null |  |
| mobile | string |  |
| mobileKey | string |  |
| passwordHash | string or null |  |
| managementRole | `SUPER_ADMIN`, `GENERAL_MANAGER`, `ASSISTANT_MANAGER`, `MARKETING`, null |  |
| accountStatus | `DRAFT`, `PENDING_EMAIL_VERIFICATION`, `PENDING_APPROVAL`, `PENDING_ACTIVATION`, `ACTIVE`, `REJECTED`, `SUSPENDED`, `DEACTIVATED`, `DELETED` | yes |
| failedLoginCount | int | yes |
| lockedUntil | date or null |  |
| lastLoginAt | date or null |  |
| authVersion | int | yes |
| mfaRequired | bool |  |
| pendingRegistration | object or null |  |
| createdAt | date | yes |
| updatedAt | date | yes |
| version | int |  |
| reportsToUserId | objectId or null |  |
| fullName | string |  |
| deactivatedAt | date or null |  |
| deactivationReason | string or null |  |
| deactivatedByAreaId | objectId or null |  |
| activatedAt | date or null |  |
| deletedAt | date or null |  |

Indexes:

- `uniq_emailKey`: emailKey — unique; only rows that have the value
- `uniq_mobileKey`: mobileKey — unique; only rows that have the value
- `uniq_single_super_admin`: managementRole — unique; only rows that have the value
- `queue_principal_status_created`: principalType, accountStatus, createdAt
- `by_deactivating_area`: deactivatedByAreaId — only rows that have the value

### customerProfiles

Business details, customer types, pricing class and approval state of a customer.

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| fullName | string | yes |
| businessName | string | yes |
| requestedCustomerTypes | array of `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| customerTypes | array of `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| source | `SELF_REGISTRATION`, `MARKETING_HANDOFF` | yes |
| createdByMarketingUserId | objectId or null |  |
| createdByUserId | objectId or null |  |
| primaryPinCodeId | objectId or null |  |
| pricingClassId | objectId or null |  |
| alternateMobile | string or null |  |
| gstin | string or null |  |
| profilePhotoAssetId | string or null |  |
| additionalInfo | string or null |  |
| approval | object | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_userId`: userId — unique
- `queue_status_created`: approval.status, createdAt, _id
- `queue_pin_status_created`: primaryPinCodeId, approval.status, createdAt
- `by_marketing_status_created`: createdByMarketingUserId, approval.status, createdAt

### customerAddresses

Delivery-area addresses of a customer, tied to the served PIN list.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| label | string | yes |
| contactName | string | yes |
| contactMobile | string or null |  |
| businessName | string or null |  |
| addressLine1 | string | yes |
| addressLine2 | string or null |  |
| landmark | string or null |  |
| stateId | objectId | yes |
| districtId | objectId | yes |
| talukaId | objectId | yes |
| villageCityId | objectId | yes |
| pinCodeId | objectId | yes |
| pinCode | string | yes |
| stateName | string or null |  |
| districtName | string or null |  |
| talukaName | string or null |  |
| villageCityName | string or null |  |
| isDefault | bool | yes |
| isActive | bool | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_customer_active`: customerUserId, isActive
- `by_pin_active`: pinCodeId, isActive

### consentRecords

Which privacy notice and terms a person accepted, and when.

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| noticeVersion | string | yes |
| termsVersion | string | yes |
| language | `en`, `hi` | yes |
| scopes | array of `ESSENTIAL`, `MARKETING` | yes |
| marketingConsent | bool | yes |
| acceptedAt | date | yes |
| source | `SELF_REGISTRATION`, `MARKETING_HANDOFF` | yes |
| createdAt | date | yes |

Indexes:

- `by_user_created`: userId, createdAt (newest first)

### userPermissionOverrides

Actions the Super Admin has taken away from one staff member.

| Field | Type | Required |
|---|---|---|
| restrictions | array of object | yes |
| version | int | yes |
| updatedAt | date | yes |
| updatedById | string |  |

### authSessions

Signed-in sessions (token hashes only).

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| principalType | `CUSTOMER`, `MANAGEMENT` | yes |
| channel | `ADMIN_WEB`, `MOBILE` | yes |
| accessHash | string | yes |
| accessExpiresAt | date | yes |
| refreshHash | string or null |  |
| previousRefreshHash | string or null |  |
| familyId | string |  |
| authVersion | int |  |
| deviceName | string or null |  |
| createdAt | date | yes |
| lastSeenAt | date or null |  |
| idleExpiresAt | date | yes |
| absoluteExpiresAt | date | yes |
| mfaVerifiedAt | date or null |  |
| recentAuthAt | date |  |
| activationOnly | bool |  |
| revokedAt | date or null |  |
| revokedReason | string or null |  |
| purgeAt | date | yes |

Indexes:

- `uniq_accessHash`: accessHash — unique
- `uniq_refreshHash`: refreshHash — unique; only rows that have the value
- `previousRefreshHash`: previousRefreshHash — only rows that have the value
- `user_revoked`: userId, revokedAt
- `ttl_purgeAt`: purgeAt — rows removed 0 s after this time

### emailVerificationTokens

E-mail verification links (hashes only).

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| tokenHash | string | yes |
| expiresAt | date | yes |
| usedAt | date or null |  |
| createdAt | date | yes |
| purgeAt | date | yes |

Indexes:

- `uniq_tokenHash`: tokenHash — unique
- `userId`: userId
- `ttl_purgeAt`: purgeAt — rows removed 0 s after this time

### passwordResetTokens

Password reset links (hashes only).

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| tokenHash | string | yes |
| expiresAt | date | yes |
| usedAt | date or null |  |
| createdAt | date | yes |
| purgeAt | date | yes |

Indexes:

- `uniq_tokenHash`: tokenHash — unique
- `userId`: userId
- `ttl_purgeAt`: purgeAt — rows removed 0 s after this time

### mfaFactors

Authenticator secrets of management accounts, encrypted.

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| type | `TOTP` | yes |
| status | `PENDING`, `ACTIVE` | yes |
| secretSealed | string | yes |
| lastAcceptedStep | int or long | yes |
| createdAt | date | yes |
| confirmedAt | date or null |  |

Indexes:

- `uniq_userId`: userId — unique

### mfaRecoveryCodes

One-time recovery codes (hashes only).

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| codeHash | string | yes |
| usedAt | date or null |  |
| createdAt | date | yes |

Indexes:

- `userId`: userId

### mfaChallenges

A sign-in waiting for its authenticator code.

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| deviceName | string or null |  |
| expiresAt | date | yes |
| attempts | int | yes |
| usedAt | date or null |  |
| createdAt | date | yes |

Indexes:

- `ttl_expiresAt`: expiresAt — rows removed 3600 s after this time

### activationClaims

One-time, expiring claims to activate a management account.

| Field | Type | Required |
|---|---|---|
| tokenHash | string | yes |
| emailKey | string | yes |
| expiresAt | date | yes |
| usedAt | date or null |  |
| createdAt | date | yes |
| purpose | `BOOTSTRAP`, `STAFF_INVITE`, `STAFF_RESET` |  |
| userId | objectId |  |
| issuedBy | objectId or null |  |
| revokedReason | string or null |  |

Indexes:

- `uniq_tokenHash`: tokenHash — unique
- `ttl_expiresAt`: expiresAt — rows removed 86400 s after this time
- `by_userId_usedAt`: userId, usedAt — only rows that have the value

### onboardingHandoffs

Hand-over of a staff-started registration to the customer’s own phone.

| Field | Type | Required |
|---|---|---|
| draftUserId | objectId | yes |
| issuedBy | objectId | yes |
| issuedAt | date | yes |
| expiresAt | date | yes |
| tokenHash | string or null | yes |
| redeemedAt | date or null |  |
| sessionHash | string or null |  |
| sessionExpiresAt | date or null |  |
| revokedAt | date or null |  |
| revokedBy | objectId or null |  |
| revokeReason | string or null |  |
| submittedAt | date or null |  |
| emailVerify | object or null |  |
| issueCount | int | yes |

Indexes:

- `draft_unique`: draftUserId — unique
- `uniq_tokenHash`: tokenHash — unique; only rows that have the value
- `uniq_sessionHash`: sessionHash — unique; only rows that have the value
- `uniq_emailVerifyHash`: emailVerify.tokenHash — unique; only rows that have the value

### marketingPinAssignments

Which PIN codes a Marketing user covers.

| Field | Type | Required |
|---|---|---|
| marketingUserId | objectId | yes |
| pinCodeIds | array of objectId | yes |
| effectiveFrom | date | yes |
| effectiveTo | date or null | yes |
| assignedBy | objectId | yes |
| active | bool | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `marketing_user_unique`: marketingUserId — unique
- `by_pin`: pinCodeIds

### devices

Phones registered for push notifications (not used until push is built).

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| sessionId | objectId | yes |
| platform | `ANDROID`, `IOS` | yes |
| pushToken | string | yes |
| tokenHash | string | yes |
| appVersion | string or null |  |
| locale | `en`, `hi`, null |  |
| registeredAt | date | yes |
| lastRotatedAt | date or null |  |

Indexes:

- `uniq_token`: tokenHash — unique
- `by_customer`: customerUserId, registeredAt (newest first)
- `by_session`: sessionId

## Places, catalogue and prices

### geoNodes

State, district, taluka, village or city and PIN code list.

| Field | Type | Required |
|---|---|---|
| type | `STATE`, `DISTRICT`, `TALUKA`, `VILLAGE_CITY`, `PIN_CODE` | yes |
| code | string | yes |
| parentId | objectId or null | yes |
| nameEn | string | yes |
| nameHi | string | yes |
| active | bool | yes |
| sortOrder | int | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `type_code_unique`: type, code — unique
- `children_by_type`: type, parentId, active, sortOrder, code
- `children`: parentId, sortOrder, code
- `list_order`: sortOrder, code, type

### unitsOfMeasure

Units and their conversion factors.

| Field | Type | Required |
|---|---|---|
| code | string | yes |
| name | object | yes |
| baseUnitCode | string or null |  |
| conversionFactor | decimal or null |  |
| precision | int | yes |
| isActive | bool | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_code`: code — unique

### categories

Product categories, with any change waiting to be published.

| Field | Type | Required |
|---|---|---|
| code | string | yes |
| name | object | yes |
| description | null or object |  |
| parentId | objectId or null |  |
| sortOrder | int | yes |
| status | `DRAFT`, `PUBLISHED`, `INACTIVE` | yes |
| publishedAt | date or null |  |
| pending | object or null |  |
| schedule | object or null |  |
| scheduleProblems | object or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_code`: code — unique
- `by_parent_status`: parentId, status, sortOrder
- `by_schedule`: schedule.at — only rows that have the value

### products

Products and variants, with any change waiting to be published.

| Field | Type | Required |
|---|---|---|
| sku | string | yes |
| name | object | yes |
| description | null or object |  |
| storageInstructions | null or object |  |
| qualityInformation | null or object |  |
| categoryId | objectId | yes |
| unitId | objectId | yes |
| unitCode | string | yes |
| variants | array of object | yes |
| visibility | `VISIBLE`, `HIDDEN` | yes |
| orderable | bool or null |  |
| status | `DRAFT`, `PUBLISHED`, `ARCHIVED` | yes |
| serviceability | object | yes |
| imageAssetIds | array of objectId | yes |
| taxCode | string or null |  |
| gstRateBps | int or null |  |
| publishedAt | date or null |  |
| pending | object or null |  |
| schedule | object or null |  |
| scheduleProblems | object or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_sku`: sku — unique
- `by_schedule`: schedule.at — only rows that have the value
- `by_status_visibility_category`: status, visibility, categoryId
- `by_unit`: unitId
- `by_eligible_pin`: serviceability.pinCodeIds
- `by_eligible_type`: serviceability.customerTypes

### catalogueVersions

Every published version of a category or product, for restoring.

| Field | Type | Required |
|---|---|---|
| targetType | `product`, `category` | yes |
| targetId | objectId | yes |
| number | int | yes |
| content | object | yes |
| publishedAt | date or null |  |
| publishedBy | object or null |  |
| via | `NOW`, `SCHEDULE`, `EARLIER` | yes |
| restoredFrom | int or null |  |
| createdAt | date | yes |

Indexes:

- `uniq_target_number`: targetType, targetId, number (newest first) — unique

### pricingClasses

Named pricing classes.

| Field | Type | Required |
|---|---|---|
| code | string | yes |
| name | object | yes |
| description | null or object |  |
| status | `ACTIVE`, `INACTIVE` | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_code`: code — unique

### priceRules

Price for product, customer type, PIN, class and quantity slabs, with its period.

| Field | Type | Required |
|---|---|---|
| productId | objectId | yes |
| variantId | objectId or null | yes |
| customerType | `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| pinCodeId | objectId | yes |
| pricingClassId | objectId or null |  |
| unitCode | string | yes |
| unitPricePaise | int or long or null | yes |
| quantitySlabs | array of object | yes |
| taxInclusive | `true` | yes |
| gstRateBps | int or null |  |
| state | `DRAFT`, `PUBLISHED`, `CANCELLED` | yes |
| effectiveFrom | date | yes |
| effectiveTo | date or null | yes |
| publishedAt | date or null |  |
| publishedBy | objectId or null |  |
| version | int | yes |
| createdBy | objectId | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_match_key`: productId, customerType, pinCodeId, pricingClassId, state, effectiveFrom
- `by_product`: productId, createdAt, _id
- `by_pricing_class`: pricingClassId

### priceHistory

What changed in a price rule, by whom and why.

| Field | Type | Required |
|---|---|---|
| ruleId | objectId | yes |
| productId | objectId | yes |
| action | `CREATE`, `UPDATE`, `END_DATE_CHANGE`, `PUBLISH`, `CANCEL` | yes |
| before | null or object |  |
| after | object | yes |
| changedBy | objectId | yes |
| changedAt | date | yes |
| effectiveAt | date or null |  |
| reason | string or null |  |
| requestId | string | yes |

Indexes:

- `by_product_time`: productId, changedAt (newest first), _id (newest first)
- `by_rule`: ruleId, changedAt

### priceClassDefaults

Which pricing class applies by default to a PIN and customer type.

| Field | Type | Required |
|---|---|---|
| pinCodeId | objectId | yes |
| customerType | `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| pricingClassId | objectId | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_pin_type`: pinCodeId, customerType — unique

## Stock

### inventoryLocations

The stock location (one in Release 1).

| Field | Type | Required |
|---|---|---|
| code | `CENTRAL` | yes |
| name | string | yes |
| address | string | yes |
| validatedAt | date or null | yes |
| validatedBy | null or object | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_code`: code — unique

### inventoryBalances

Stock on hand per product and variant, in millionths of a unit.

| Field | Type | Required |
|---|---|---|
| locationCode | `CENTRAL` | yes |
| productId | objectId | yes |
| variantId | objectId or null | yes |
| unitCode | string | yes |
| onHandMicro | long | yes |
| version | int | yes |
| updatedAt | date | yes |
| lowStockAlertedAt | date or null |  |

Indexes:

- `uniq_location_product_variant`: locationCode, productId, variantId — unique

### inventoryMovements

Every change of stock. Rows are only ever added.

| Field | Type | Required |
|---|---|---|
| locationCode | `CENTRAL` | yes |
| productId | objectId | yes |
| variantId | objectId or null | yes |
| unitCode | string | yes |
| movementType | `OPENING_BALANCE`, `RECEIPT`, `SALE_ISSUE`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, `WASTAGE`, `STOCK_ISSUE`, `COUNT_VARIANCE` | yes |
| deltaMicro | long | yes |
| balanceAfterMicro | long | yes |
| referenceType | string or null |  |
| referenceId | string or null |  |
| reason | string or null |  |
| createdBy | null or object |  |
| approvedBy | null or object |  |
| postedAt | date | yes |
| requestId | string | yes |

Indexes:

- `by_product_time`: productId, postedAt (newest first), _id (newest first)
- `by_time`: postedAt (newest first), _id (newest first)
- `uniq_sale_issue`: referenceType, referenceId, productId, variantId — unique; only rows that have the value
- `uniq_opening_balance`: productId, variantId — unique; only rows that have the value

### stockAdjustments

Corrections waiting for or given approval.

| Field | Type | Required |
|---|---|---|
| locationCode | `CENTRAL` | yes |
| productId | objectId | yes |
| variantId | objectId or null | yes |
| unitCode | string | yes |
| deltaMicro | long | yes |
| reason | string | yes |
| category | `ADJUSTMENT`, `WASTAGE`, `STOCK_ISSUE` |  |
| evidenceAssetIds | array of objectId | yes |
| status | `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `POSTED` | yes |
| createdBy | object | yes |
| approvedBy | null or object |  |
| approvalNote | string or null |  |
| postedAt | date or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_status_time`: status, createdAt (newest first), _id (newest first)
- `by_time`: createdAt (newest first), _id (newest first)

### stockCounts

Physical stock counts and their reconciliation.

| Field | Type | Required |
|---|---|---|
| locationCode | `CENTRAL` | yes |
| status | `DRAFT`, `SUBMITTED`, `RECONCILED`, `CANCELLED` | yes |
| countedAt | date | yes |
| lines | array of object | yes |
| createdBy | object | yes |
| submittedBy | null or object |  |
| submittedAt | date or null |  |
| submitNote | string or null |  |
| approvedBy | null or object |  |
| reconciledAt | date or null |  |
| reconcileNote | string or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_status_time`: status, createdAt (newest first), _id (newest first)
- `by_time`: createdAt (newest first), _id (newest first)

## Cart, orders, money and offers

### carts

A customer’s current cart.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| addressId | objectId | yes |
| selectedCustomerType | `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| lines | array of object | yes |
| couponCodes | array of string |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_customer`: customerUserId — unique

### orderQuotes

A priced offer of a cart, valid for a short time.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| hash | string | yes |
| addressId | objectId | yes |
| selectedCustomerType | `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| lines | array of object | yes |
| totalPaise | int or long or double | yes |
| appliedCoupons | array of object |  |
| expiresAt | date | yes |
| usedAt | date or null | yes |
| orderId | objectId or null |  |
| createdAt | date | yes |
| purgeAt | date | yes |

Indexes:

- `ttl_purge`: purgeAt — rows removed 0 s after this time

### orders

Orders with their frozen prices and status history.

| Field | Type | Required |
|---|---|---|
| orderNumber | string | yes |
| customerUserId | objectId | yes |
| onboardedBy | objectId or null |  |
| addressId | objectId | yes |
| pinCodeId | objectId | yes |
| pinCode | string | yes |
| selectedCustomerType | `TRADER`, `RESTAURANT`, `SHOP_OWNER`, `CUSTOMER` | yes |
| lines | array of object | yes |
| subtotalPaise | int or long or double | yes |
| discountPaise | int or long or double | yes |
| gstIncludedPaise | int or long or double | yes |
| totalPaise | int or long or double | yes |
| appliedCoupons | array of object |  |
| status | `PLACED`, `PENDING_APPROVAL`, `CONFIRMED`, `PROCESSING`, `ON_HOLD`, `STOCK_EXCEPTION`, `PAYMENT_PENDING`, `READY_FOR_PICKUP`, `COLLECTED`, `COMPLETED`, `REJECTED`, `CANCELLED` | yes |
| paymentStatus | string or null |  |
| acceptedTermsVersion | string | yes |
| quoteId | objectId | yes |
| approvedBy | null or object |  |
| approvedAt | date or null |  |
| approvalNotes | string or null |  |
| statusReason | string or null |  |
| collectionDate | string or null |  |
| requestedDate | string or null |  |
| priceHash | string or null |  |
| heldFrom | string or null |  |
| pendingPrice | null or object |  |
| statusHistory | array of object | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_order_number`: orderNumber — unique
- `by_customer_time`: customerUserId, createdAt (newest first), _id (newest first)
- `by_status_time`: status, createdAt (newest first), _id (newest first)
- `by_pin_time`: pinCodeId, createdAt (newest first), _id (newest first)
- `by_onboarder_time`: onboardedBy, createdAt (newest first)
- `uniq_quote`: quoteId — unique

### counters

Running numbers (order and reference numbers).

| Field | Type | Required |
|---|---|---|
| seq | int or long | yes |

### payments

Online payment attempts and what the provider reported for each.

| Field | Type | Required |
|---|---|---|
| orderId | objectId | yes |
| customerUserId | objectId | yes |
| provider | `RAZORPAY` | yes |
| providerOrderId | string | yes |
| providerPaymentId | string or null |  |
| status | `CREATED`, `PENDING`, `AUTHORIZED`, `CAPTURED`, `FAILED`, `CANCELLED`, `REFUND_PENDING`, `PARTIALLY_REFUNDED`, `REFUNDED`, `DISPUTED` | yes |
| amountPaise | int or long or double | yes |
| currency | `INR` | yes |
| priceHash | string | yes |
| capturedAt | date or null |  |
| providerFeePaise | int or long or double or null |  |
| failureCode | string or null |  |
| refundRequired | bool or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_provider_order`: providerOrderId — unique
- `uniq_provider_payment`: providerPaymentId — unique; only rows that have the value
- `by_order_time`: orderId, createdAt (newest first)
- `by_time`: createdAt (newest first), _id (newest first)
- `by_status_time`: status, createdAt (newest first)

### refunds

Money sent back through the provider, and whether it went through.

| Field | Type | Required |
|---|---|---|
| paymentId | objectId | yes |
| orderId | objectId | yes |
| customerUserId | objectId | yes |
| amountPaise | int or long or double | yes |
| currency | `INR` | yes |
| reason | string | yes |
| status | `PENDING`, `PROCESSED`, `FAILED` | yes |
| providerRefundId | string or null |  |
| approvedBy | object | yes |
| processedAt | date or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_provider_refund`: providerRefundId — unique; only rows that have the value
- `by_payment`: paymentId
- `by_time`: createdAt (newest first), _id (newest first)

### invoices

Issued invoices, as printed. Written once, never changed.

| Field | Type | Required |
|---|---|---|
| invoiceNumber | string | yes |
| financialYear | string | yes |
| sequence | int or long | yes |
| kind | `TAX_INVOICE`, `BILL_OF_SUPPLY`, `INVOICE` | yes |
| orderId | objectId | yes |
| orderNumber | string | yes |
| customerUserId | objectId | yes |
| addressId | objectId or null |  |
| supplier | object | yes |
| recipient | object | yes |
| lines | array of object | yes |
| totals | object | yes |
| issuedAt | date | yes |

Indexes:

- `one_per_order`: orderId — unique
- `number`: invoiceNumber — unique
- `customer_time`: customerUserId, issuedAt (newest first)

### creditNotes

GST credit notes against issued invoices, one per refund. Written once, never changed.

| Field | Type | Required |
|---|---|---|
| creditNoteNumber | string | yes |
| financialYear | string | yes |
| sequence | int or long | yes |
| invoiceId | objectId | yes |
| invoiceNumber | string | yes |
| refundId | objectId | yes |
| orderId | objectId | yes |
| customerUserId | objectId | yes |
| supplier | object | yes |
| recipient | object | yes |
| lines | array of object | yes |
| totals | object | yes |
| issuedAt | date | yes |

Indexes:

- `one_per_refund`: refundId — unique
- `number`: creditNoteNumber — unique
- `by_invoice`: invoiceId, issuedAt

### paymentEvents

Provider notifications already processed, so none is applied twice.

| Field | Type | Required |
|---|---|---|
| eventId | string | yes |
| eventType | string | yes |
| providerOrderId | string or null |  |
| providerPaymentId | string or null |  |
| outcome | `APPLIED`, `IGNORED`, `MISMATCH` | yes |
| receivedAt | date | yes |

Indexes:

- `uniq_event`: eventId — unique

### cashCollectionRequests

Cash received against an order, the customer answer to it, and the bank transaction number.

| Field | Type | Required |
|---|---|---|
| status | string | yes |
| amountPaise | int or long | yes |
| approvalMode | `APPROVER_REQUIRED`, `WAIVED_SUPER_ADMIN_COUNTER` | yes |
| reconciliationStatus | `NOT_APPLICABLE`, `AWAITING_BANK_NUMBER`, `BANK_NUMBER_RECORDED` | yes |
| bankTransactionNumber | string or null |  |
| bankNumberRecordedAt | date or null |  |
| bankNumberRecordedBy | objectId or null |  |
| version | int | yes |
| createdAt | date | yes |
| orderId | objectId |  |
| orderNumber | string |  |
| customerId | objectId |  |
| customerName | string |  |
| onboardedBy | objectId or null |  |
| pinCodeId | objectId or null |  |
| receiptReference | string |  |
| note | string or null |  |
| collectedAt | date |  |
| collectedBy | object |  |
| customerConfirmedAt | date or null |  |
| customerComment | string or null |  |
| rejectionReason | string or null |  |
| updatedAt | date |  |

Indexes:

- `status_created`: status, createdAt
- `by_newest`: createdAt (newest first), _id (newest first)
- `by_order`: orderId
- `reconciliation_created`: reconciliationStatus, createdAt

### ledgerAccounts

One statement for each customer delivery address.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| addressId | objectId | yes |
| pinCodeId | objectId or null |  |
| pinCode | string or null |  |
| createdAt | date | yes |

Indexes:

- `uniq_customer_address`: customerUserId, addressId — unique
- `by_time`: createdAt (newest first), _id (newest first)

### bookAccounts

The business's cash, bank, expense, supplier and Razorpay clearing statements.

| Field | Type | Required |
|---|---|---|
| kind | `CASH`, `BANK`, `EXPENSE`, `SUPPLIER`, `GATEWAY` | yes |
| name | string | yes |
| nameKey | string | yes |
| createdBy | null or object |  |
| createdAt | date | yes |

Indexes:

- `uniq_kind_name`: kind, nameKey — unique

### bookEntries

Entries on those statements. Only added, never changed.

| Field | Type | Required |
|---|---|---|
| accountId | objectId | yes |
| entryType | `OPENING_BALANCE`, `ENTRY` | yes |
| side | `DEBIT`, `CREDIT` | yes |
| amountPaise | int or long or double | yes |
| txnAt | date | yes |
| description | string | yes |
| createdBy | object | yes |
| createdAt | date | yes |

Indexes:

- `by_account_time`: accountId, txnAt (newest first), _id (newest first)
- `uniq_opening`: accountId — unique; only rows that have the value

### ledgerEntries

Append-only statement entries: opening balance, sale, money received and correction. The balance is worked out from them.

| Field | Type | Required |
|---|---|---|
| accountId | objectId | yes |
| customerUserId | objectId | yes |
| entryType | `OPENING_BALANCE`, `SALE`, `PAYMENT_CASH`, `PAYMENT_ONLINE`, `REFUND`, `ADJUSTMENT`, `CASH_REVERSAL` | yes |
| side | `DEBIT`, `CREDIT` | yes |
| amountPaise | int or long or double | yes |
| txnAt | date | yes |
| sourceType | string | yes |
| sourceId | string | yes |
| referenceType | string or null |  |
| referenceId | string or null |  |
| description | string or null |  |
| createdBy | null or object |  |
| createdAt | date | yes |

Indexes:

- `by_account_time`: accountId, txnAt (newest first), _id (newest first)
- `by_customer`: customerUserId
- `by_reference`: referenceId
- `by_type_time`: entryType, txnAt (newest first)
- `uniq_source`: sourceType, sourceId, entryType — unique

### bankNumberReservations

Keeps a bank transaction number from being used twice.

| Field | Type | Required |
|---|---|---|
| _id | string | yes |
| cashCollectionId | objectId | yes |
| reservedAt | date | yes |
| reservedBy | objectId | yes |
| replacedAt | date or null |  |

Indexes:

- `cashCollectionId`: cashCollectionId

### stockExceptions

A paid order for which stock ran short.

| Field | Type | Required |
|---|---|---|
| orderId | objectId | yes |
| productId | objectId | yes |
| variantId | objectId or null | yes |
| requiredMicro | long | yes |
| availableMicro | long | yes |
| unitCode | string | yes |
| status | `OPEN`, `RESOLVED` | yes |
| resolution | `FULFIL_PARTIAL`, `BACKORDER`, `CANCEL_LINE`, `ADJUST_AND_FULFIL` |  |
| resolvedAt | date or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_status_time`: status, createdAt (newest first)
- `by_order`: orderId

### coupons

Offers and their rules.

| Field | Type | Required |
|---|---|---|
| name | object | yes |
| code | string or null |  |
| discountType | `PERCENTAGE`, `FIXED_AMOUNT`, `PRODUCT_SPECIFIC`, `BUNDLE`, `FREE_ITEM`, `DELIVERY_DISCOUNT` | yes |
| discountValue | number or null |  |
| targeting | object | yes |
| productIds | array of objectId | yes |
| categoryIds | array of objectId |  |
| requiredProductIds | array of objectId |  |
| freeQuantity | number or null |  |
| validFrom | date or null |  |
| validUntil | date or null |  |
| usageLimit | number or null |  |
| perCustomerLimit | number or null |  |
| maxDiscountPaise | number or null |  |
| stackingPolicy | string or null |  |
| status | `DRAFT`, `PUBLISHED`, `PAUSED`, `ARCHIVED` | yes |
| redeemedCount | number | yes |
| createdBy | object | yes |
| createdByRole | string | yes |
| publishedAt | date or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_code`: code — unique; only rows that have the value
- `by_status_time`: status, createdAt (newest first)
- `by_creator_role`: createdByRole, createdAt (newest first)

### couponAssignments

Which customer was given which coupon.

| Field | Type | Required |
|---|---|---|
| couponId | objectId | yes |
| customerUserId | objectId | yes |
| status | `ACTIVE`, `REVOKED`, `REDEEMED`, `EXPIRED` | yes |
| assignedBy | object | yes |
| assignedAt | date | yes |
| revokedAt | date or null |  |
| revokedBy | null or object |  |
| revokeReason | string or null |  |
| version | int | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_active_assignment`: couponId, customerUserId — unique; only rows that have the value
- `by_coupon_time`: couponId, assignedAt (newest first)
- `by_customer`: customerUserId, status

### couponRedemptions

Use of a coupon on an order.

| Field | Type | Required |
|---|---|---|
| couponId | objectId | yes |
| customerUserId | objectId | yes |
| orderId | objectId | yes |
| code | string | yes |
| discountPaise | int or long or double | yes |
| status | `HELD`, `CONSUMED`, `RELEASED` | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_coupon_order`: couponId, orderId — unique
- `by_order`: orderId
- `by_customer_time`: customerUserId, createdAt (newest first)

### couponUsage

How often a customer has used a coupon.

| Field | Type | Required |
|---|---|---|
| couponId | objectId | yes |
| customerUserId | objectId | yes |
| count | int or long | yes |

Indexes:

- `uniq_coupon_customer`: couponId, customerUserId — unique

## Support and privacy

### tickets

Support requests.

| Field | Type | Required |
|---|---|---|
| title | string | yes |
| description | string | yes |
| category | string | yes |
| priority | `LOW`, `NORMAL`, `HIGH`, `URGENT` | yes |
| status | `NEW`, `ASSIGNED`, `ESCALATED`, `RESOLVED`, `REOPENED` | yes |
| escalationLevel | int | yes |
| customerUserId | objectId or null |  |
| orderId | objectId or null |  |
| pinCodeId | objectId or null |  |
| assignee | null or object |  |
| createdByType | `CUSTOMER`, `STAFF` | yes |
| createdById | string | yes |
| messageCount | int | yes |
| resolution | string or null |  |
| resolvedAt | date or null |  |
| levelSince | date |  |
| reopenedAt | date |  |
| attachmentAssetIds | array of objectId |  |
| stage | null or object |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_newest`: createdAt (newest first), _id (newest first)
- `by_customer_newest`: customerUserId, createdByType, createdAt (newest first), _id (newest first)
- `by_creator_newest`: createdById, createdAt (newest first), _id (newest first)
- `by_assignee_status`: assignee.id, status
- `by_status_newest`: status, createdAt (newest first)
- `by_attachment`: attachmentAssetIds — only rows that have the value

### ticketMessages

The conversation on a ticket.

| Field | Type | Required |
|---|---|---|
| ticketId | objectId | yes |
| authorType | `CUSTOMER`, `STAFF` | yes |
| authorId | string | yes |
| body | string | yes |
| attachmentAssetIds | array of objectId |  |
| createdAt | date | yes |

Indexes:

- `by_ticket_time`: ticketId, createdAt, _id
- `by_attachment`: attachmentAssetIds — only rows that have the value

### grievances

Formal complaints with their statutory dates.

| Field | Type | Required |
|---|---|---|
| referenceNumber | string | yes |
| customerUserId | objectId | yes |
| title | string | yes |
| description | string | yes |
| category | string | yes |
| priority | `LOW`, `NORMAL`, `HIGH`, `URGENT` | yes |
| orderId | objectId or null |  |
| status | `OPEN`, `ACKNOWLEDGED`, `RESOLVED` | yes |
| escalationLevel | int | yes |
| escalations | array of object |  |
| ackDueAt | date | yes |
| resolveDueAt | date | yes |
| dueAt | date or null | yes |
| sortDueAt | date | yes |
| acknowledgedAt | date or null |  |
| acknowledgedBy | null or object |  |
| acknowledgementNote | string or null |  |
| complaintCopyIssuedAt | date or null |  |
| resolution | string or null |  |
| resolvedAt | date or null |  |
| resolvedBy | null or object |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_reference`: referenceNumber — unique
- `by_customer_newest`: customerUserId, createdAt (newest first), _id (newest first)
- `by_customer_status`: customerUserId, status
- `by_due`: sortDueAt, _id

### privacyRequests

Requests about personal data, including account deletion.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| requestType | `ACCESS`, `CORRECTION`, `COMPLETION_UPDATE`, `ERASURE`, `CONSENT_WITHDRAWAL`, `NOMINATION` | yes |
| details | string or null |  |
| consentPurposeCodes | array of string |  |
| status | `RECEIVED`, `IDENTITY_VERIFICATION`, `IN_PROGRESS`, `FULFILLED`, `PARTIALLY_FULFILLED`, `REJECTED`, `WITHDRAWN` | yes |
| receivedAt | date | yes |
| dueAt | date or null |  |
| sortDueAt | date | yes |
| identityVerifiedAt | date or null |  |
| identityVerifiedBy | null or object |  |
| startedAt | date or null |  |
| completedAt | date or null |  |
| completedBy | null or object |  |
| outcomeSummary | string or null |  |
| reason | string or null |  |
| legalHoldApplied | bool | yes |
| legalHoldReason | string or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_customer_newest`: customerUserId, receivedAt (newest first), _id (newest first)
- `by_customer_type_status`: customerUserId, requestType, status
- `by_due`: sortDueAt, _id
- `by_status_due`: status, sortDueAt, _id

## Content, settings and messages

### cmsDocuments

Editable pages (terms, privacy notice and others), current draft.

| Field | Type | Required |
|---|---|---|
| key | string | yes |
| draft | null or object | yes |
| publishedCount | int | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_key`: key — unique

### cmsVersions

Published versions of those pages.

| Field | Type | Required |
|---|---|---|
| key | string | yes |
| number | int | yes |
| content | object | yes |
| effectiveAt | date | yes |
| publishedAt | date | yes |
| publishedBy | object | yes |
| restoredFromId | objectId or null |  |
| createdAt | date | yes |

Indexes:

- `uniq_key_number`: key, number — unique
- `by_key_effective`: key, effectiveAt (newest first), number (newest first)

### advertisements

Banners in the customer app.

| Field | Type | Required |
|---|---|---|
| title | object | yes |
| description | null or object |  |
| imageAssetId | objectId | yes |
| targeting | object | yes |
| startsAt | date or null |  |
| endsAt | date or null |  |
| cta | object | yes |
| status | `DRAFT`, `PUBLISHED`, `PAUSED`, `ARCHIVED` | yes |
| createdBy | object | yes |
| publishedAt | date or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_status_window`: status, startsAt, endsAt
- `by_time`: createdAt (newest first), _id (newest first)

### settings

Business settings saved in the portal.

| Field | Type | Required |
|---|---|---|
| key | string | yes |
| value | object | yes |
| updatedBy | object or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_key`: key — unique

### dashboardPreferences

Which dashboard figures a user chose.

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| selectedKpiIds | array of string | yes |
| layout | array of object | yes |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_user`: userId — unique

### favourites

A customer’s favourite products.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId | yes |
| productId | objectId | yes |
| addedAt | date | yes |

Indexes:

- `uniq_customer_product`: customerUserId, productId — unique
- `by_customer_newest`: customerUserId, addedAt (newest first), _id (newest first)

### notifications

In-app notices.

| Field | Type | Required |
|---|---|---|
| customerUserId | objectId |  |
| staffUserId | objectId |  |
| title | object | yes |
| body | null or object |  |
| channel | `IN_APP`, `PUSH`, `EMAIL` | yes |
| actionUrl | string or null |  |
| event | string |  |
| dedupeKey | string |  |
| readAt | date or null | yes |
| createdAt | date | yes |

Indexes:

- `by_customer_newest`: customerUserId, createdAt (newest first), _id (newest first)
- `uniq_customer_dedupe`: customerUserId, dedupeKey — unique; only rows that have the value
- `by_staff_newest`: staffUserId, createdAt (newest first), _id (newest first) — only rows that have the value
- `uniq_staff_dedupe`: staffUserId, dedupeKey — unique; only rows that have the value

### notificationTemplates

Message wording per event, channel and language.

| Field | Type | Required |
|---|---|---|
| key | string | yes |
| channel | `IN_APP`, `PUSH`, `EMAIL` | yes |
| language | `en`, `hi` | yes |
| subject | string |  |
| body | string | yes |
| status | `DRAFT`, `PUBLISHED` | yes |
| publishedSnapshot | object or null |  |
| updatedBy | object or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_event_channel_language`: key, channel, language — unique

### notificationConfig

Which channels are on and who receives each event.

| Field | Type | Required |
|---|---|---|
| _id | string | yes |
| routes | array |  |
| channel | `PUSH`, `EMAIL` |  |
| enabled | bool |  |
| senderIdRef | string |  |
| updatedBy | object or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

### emailOutbox

E-mail waiting to be sent; removed after sending and a short period.

| Field | Type | Required |
|---|---|---|
| to | string | yes |
| template | string | yes |
| locale | `en`, `hi` | yes |
| payload | object or null |  |
| dedupeKey | string |  |
| status | `PENDING`, `SENDING`, `SENT`, `FAILED` | yes |
| attempts | int | yes |
| nextAttemptAt | date | yes |
| lockedUntil | date or null |  |
| createdAt | date | yes |
| sentAt | date or null |  |
| lastError | string or null |  |
| purgeAt | date | yes |

Indexes:

- `queue_status_next`: status, nextAttemptAt
- `uniq_dedupeKey`: dedupeKey — unique; only rows that have the value
- `ttl_purgeAt`: purgeAt — rows removed 0 s after this time

### pushOutbox

Push messages waiting to be sent; removed two days after they were queued.

| Field | Type | Required |
|---|---|---|
| userId | objectId | yes |
| title | string | yes |
| body | string | yes |
| link | string or null |  |
| dedupeKey | string | yes |
| status | `PENDING`, `SENDING`, `SENT`, `FAILED` | yes |
| attempts | int | yes |
| nextAttemptAt | date | yes |
| lockedUntil | date or null |  |
| lastError | string or null |  |
| createdAt | date | yes |
| purgeAt | date | yes |

Indexes:

- `uniq_dedupeKey`: dedupeKey — unique
- `queue_status_next`: status, nextAttemptAt
- `by_user`: userId
- `ttl_purgeAt`: purgeAt — rows removed 0 s after this time

## Files, jobs and protection

### fileAssets

Uploaded files: owner, purpose, type, checksum, scan result.

| Field | Type | Required |
|---|---|---|
| ownerId | objectId | yes |
| ownerType | `CUSTOMER`, `MANAGEMENT` | yes |
| purpose | `PRODUCT_IMAGE`, `AD_BANNER`, `BRAND_LOGO`, `PROFILE_IMAGE`, `TICKET_ATTACHMENT`, `IMPORT_FILE`, `INVOICE`, `STOCK_EVIDENCE`, `CASH_EVIDENCE` | yes |
| displayName | string | yes |
| declaredType | string | yes |
| declaredSize | int | yes |
| maxBytes | int | yes |
| status | `PENDING_UPLOAD`, `UPLOADED`, `SCANNING`, `AVAILABLE`, `REJECTED` | yes |
| tokenHash | string | yes |
| expiresAt | date | yes |
| uploadLockUntil | date or null |  |
| scanLockUntil | date or null |  |
| quarantineKey | string or null |  |
| storageKey | string or null |  |
| receivedBytes | int or null |  |
| receivedSha256 | string or null |  |
| uploadedAt | date or null |  |
| detectedType | string or null |  |
| bytes | int or null |  |
| checksumSha256 | string or null |  |
| width | int or null |  |
| height | int or null |  |
| reencoded | bool or null |  |
| scanResult | `CLEAN`, `INFECTED`, `NOT_SCANNED`, null |  |
| scanSignature | string or null |  |
| availableAt | date or null |  |
| rejectReason | `PURPOSE_NOT_SUPPORTED`, `TYPE_NOT_ALLOWED`, `EXTENSION_MISMATCH`, `FILE_NAME_NOT_USABLE`, `SIZE_NOT_VALID`, `FILE_TOO_LARGE`, `SIZE_MISMATCH`, `CHECKSUM_MISMATCH`, `TYPE_MISMATCH`, `NOT_A_VALID_FILE`, `IMAGE_TOO_LARGE`, `ACTIVE_CONTENT`, `MALWARE_FOUND`, `EXPIRED`, `OWNER_DELETED`, null |  |
| rejectedAt | date or null |  |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `owner_created`: ownerId, createdAt (newest first)
- `status_expires`: status, expiresAt
- `status_updated`: status, updatedAt

### importJobs

CSV imports, their check result and state.

| Field | Type | Required |
|---|---|---|
| importType | `CUSTOMERS`, `PRODUCTS`, `PRICES`, `OPENING_STOCK`, `LEDGER_OPENING`, `SUPPLIER_OPENING` | yes |
| fileAssetId | objectId | yes |
| createdBy | objectId | yes |
| status | `UPLOADED`, `VALIDATING`, `VALIDATED`, `COMMITTED`, `ROLLED_BACK`, `FAILED` | yes |
| rowCount | int |  |
| validRows | int |  |
| rejectedRows | int |  |
| committedRows | int |  |
| errors | array |  |
| rows | array |  |
| postedSkus | array |  |
| createdRecords | array of object |  |
| rolledBackRows | int |  |
| keptRows | int |  |
| rolledBackAt | date or null |  |
| tokenHash | string or null |  |
| validatedAt | date or null |  |
| lockUntil | date or null |  |
| completedAt | date or null |  |
| version | int | yes |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `uniq_file`: fileAssetId — unique
- `by_newest`: createdAt (newest first), _id (newest first)

### exportJobs

Reports being prepared and ready for download.

| Field | Type | Required |
|---|---|---|
| requestedBy | objectId | yes |
| requestedByName | string |  |
| exportType | string | yes |
| filters | object | yes |
| status | `QUEUED`, `PROCESSING`, `READY`, `FAILED`, `EXPIRED` | yes |
| startedAt | date or null |  |
| readyAt | date or null |  |
| expiresAt | date or null |  |
| storageKey | string or null |  |
| bytes | int or long or null |  |
| checksumSha256 | string or null |  |
| errorCode | string or null |  |
| createdAt | date | yes |
| updatedAt | date | yes |

Indexes:

- `by_requester`: requestedBy, createdAt (newest first)
- `by_status_oldest`: status, createdAt

### auditEvents

Who did what, when. Rows are only ever added.

| Field | Type | Required |
|---|---|---|
| eventId | string | yes |
| actorUserId | string or null |  |
| actorRole | string | yes |
| action | string | yes |
| module | string | yes |
| targetType | string | yes |
| targetId | string or null |  |
| before | object or null |  |
| after | object or null |  |
| requestId | string | yes |
| createdAt | date | yes |

Indexes:

- `uniq_eventId`: eventId — unique
- `createdAt_desc`: createdAt (newest first)
- `target_createdAt`: targetType, targetId, createdAt (newest first)
- `actor_createdAt`: actorUserId, createdAt (newest first)
- `module_createdAt`: module, createdAt (newest first)
- `action_createdAt`: action, createdAt (newest first)

### idempotencyRecords

Lets a repeated request be answered without doing it twice.

| Field | Type | Required |
|---|---|---|
| scope | string | yes |
| keyHash | string | yes |
| requestHash | string | yes |
| state | `IN_PROGRESS`, `COMPLETED` | yes |
| attemptId | string | yes |
| startedAt | date | yes |
| completedAt | date or null |  |
| response | object or null |  |
| expiresAt | date | yes |

Indexes:

- `uniq_scope_keyHash`: scope, keyHash — unique
- `ttl_expiresAt`: expiresAt — rows removed 0 s after this time

### rateLimitCounters

Request counts that limit abuse.

| Field | Type | Required |
|---|---|---|
| count | int | yes |
| until | date or null |  |
| expireAt | date | yes |

Indexes:

- `ttl_expireAt`: expireAt — rows removed 0 s after this time
