// Composition root: builds the database connection, services, handlers, authorisation and the HTTP app. Nothing else in the API
// reads the environment or creates a service.
import { authz, authRouteLimits, geographyRules, handoffRules, publicRoutes, uploadPolicy } from '@kpf/shared';
import { createApp } from './app.js';
import { connect } from './db/client.js';
import { createOutbox } from './email/outbox.js';
import { createAssetHandlers } from './handlers/asset-handlers.js';
import { createAuthHandlers } from './handlers/auth-handlers.js';
import { createBankNumberHandlers } from './handlers/bank-number-handlers.js';
import { createCatalogueMastersHandlers } from './handlers/catalogue-masters-handlers.js';
import { createAuditHandlers } from './handlers/audit-handlers.js';
import { createAdHandlers } from './handlers/ad-handlers.js';
import { createCmsHandlers } from './handlers/cms-handlers.js';
import { createCouponHandlers } from './handlers/coupon-handlers.js';
import { createOrderHandlers } from './handlers/order-handlers.js';
import { createPaymentHandlers } from './handlers/payment-handlers.js';
import { createInvoiceHandlers } from './handlers/invoice-handlers.js';
import { createInvoiceService } from './services/invoice-service.js';
import { createInventoryHandlers } from './handlers/inventory-handlers.js';
import { createCatalogueReadHandlers } from './handlers/catalogue-read-handlers.js';
import { createPriceRuleHandlers } from './handlers/price-rule-handlers.js';
import { createProductHandlers } from './handlers/product-handlers.js';
import { createUserAdminHandlers } from './handlers/user-admin-handlers.js';
import { createAddressHandlers } from './handlers/address-handlers.js';
import { createGeographyHandlers } from './handlers/geography-handlers.js';
import { createDraftHandlers } from './handlers/draft-handlers.js';
import { createHandoffHandlers } from './handlers/handoff-handlers.js';
import { createDraftService } from './services/draft-service.js';
import { createHandoffService } from './services/handoff-service.js';
import { createPinAssignmentHandlers } from './handlers/pin-assignment-handlers.js';
import { createPinAssignmentService } from './services/pin-assignment-service.js';
import { createMfaResetHandlers } from './handlers/mfa-reset-handlers.js';
import { createMfaRequirementHandlers } from './handlers/mfa-requirement-handlers.js';
import { createCustomerPasswordService } from './services/customer-password-service.js';
import { createAdminCustomerHandlers, createCustomerSelfHandlers, createOnboardingHandlers } from './handlers/onboarding-handlers.js';
import { createPublicHandlers } from './handlers/public-handlers.js';
import { createSessionHandlers } from './handlers/session-handlers.js';
import { createPrincipalResolver } from './http/principal.js';
import { createMongoRateLimiter } from './http/rate-limiter.js';
import { createBodyValidators } from './http/validators.js';
import { createAssetService } from './services/asset-service.js';
import { createAuthService } from './services/auth-service.js';
import { createCustomerCorrectionService } from './services/customer-correction-service.js';
import { createBankNumberService } from './services/bank-number-service.js';
import { createBootstrapService } from './services/bootstrap-service.js';
import { createActivationIssuer } from './services/staff-activation.js';
import { createStaffInviteService } from './services/staff-invite-service.js';
import { createStaffRecoveryService } from './services/staff-recovery-service.js';
import { createCatalogueMastersService } from './services/catalogue-masters-service.js';
import { createAuditReadService } from './services/audit-read-service.js';
import { createAdService } from './services/ad-service.js';
import { createAssetReadService } from './services/asset-read-service.js';
import { CMS_READ_POLICY, createCmsService } from './services/cms-service.js';
import { createExportService } from './services/export-service.js';
import { createExportHandlers } from './handlers/export-handlers.js';
import { createImportHandlers } from './handlers/import-handlers.js';
import { createImportService } from './services/import-service.js';
import { createInAppNotifier, withNotices } from './notifications/in-app-notifier.js';
import { createNotificationService } from './services/notification-service.js';
import { createNotificationConfigHandlers, createNotificationHandlers } from './handlers/notification-handlers.js';
import { createNotificationConfigService } from './services/notification-config-service.js';
import { createDashboardService } from './services/dashboard-service.js';
import { createDashboardHandlers } from './handlers/dashboard-handlers.js';
import { CONTACT_READ_POLICY, createSettingsService } from './services/settings-service.js';
import { maskBody } from './services/masking.js';
import { createSettingsHandlers } from './handlers/settings-handlers.js';
import { createCashHandlers } from './handlers/cash-handlers.js';
import { createLedgerHandlers } from './handlers/ledger-handlers.js';
import { createBookHandlers } from './handlers/book-handlers.js';
import { createBookService } from './services/book-service.js';
import { createCashService } from './services/cash-service.js';
import { createLedgerService } from './services/ledger-service.js';
import { createCouponService } from './services/coupon-service.js';
import { createCouponPricing } from './services/coupon-pricing-service.js';
import { createStockExceptionHandlers } from './handlers/stock-exception-handlers.js';
import { createStockExceptionReadService } from './services/stock-exception-read-service.js';
import { createDeviceHandlers } from './handlers/device-handlers.js';
import { createTicketHandlers } from './handlers/ticket-handlers.js';
import { createPrivacyRequestHandlers } from './handlers/privacy-request-handlers.js';
import { createGrievanceHandlers } from './handlers/grievance-handlers.js';
import { createFavouriteHandlers } from './handlers/favourite-handlers.js';
import { createOfferHandlers } from './handlers/offer-handlers.js';
import { createDeviceService } from './services/device-service.js';
import { createTicketService } from './services/ticket-service.js';
import { createPrivacyRequestService } from './services/privacy-request-service.js';
import { createGrievanceService } from './services/grievance-service.js';
import { createFavouriteService } from './services/favourite-service.js';
import { createOfferService } from './services/offer-service.js';
import { createOrderService } from './services/order-service.js';
import { createPaymentService } from './services/payment-service.js';
import { createRazorpayGateway } from './services/razorpay-gateway.js';
import { createInventoryService } from './services/inventory-service.js';
import { createCatalogueReadService } from './services/catalogue-read-service.js';
import { createPriceRuleService } from './services/price-rule-service.js';
import { createProductService } from './services/product-service.js';
import { createUserAdminService } from './services/user-admin-service.js';
import { createUserRestrictionService } from './services/user-restriction-service.js';
import { createAddressService } from './services/address-service.js';
import { createOrdersAreaGuard } from './services/area-guard.js';
import { createGeographyService } from './services/geography-service.js';
import { createCustomerSelfService } from './services/customer-self-service.js';
import { createMfaResetService } from './services/mfa-reset-service.js';
import { createMfaRequirementService } from './services/mfa-requirement-service.js';
import { createCustomerStatusService } from './services/customer-status-service.js';
import { createCustomerErasureService } from './services/customer-erasure-service.js';
import { createOnboardingService } from './services/onboarding-service.js';
import { createMfaService } from './services/mfa-service.js';
import { createPublicAccountService } from './services/public-account-service.js';
import { createSessionService } from './services/session-service.js';
import { createScanner } from './uploads/scanner.js';
import { createFileStorage } from './uploads/storage.js';
import { createBreachCheck } from './security/breach-check.js';

export function buildApp({
  env,
  db,
  client,
  log = () => {},
  clock = () => new Date(),
  gateway, // optional payment gateway stand-in (tests); otherwise built from env.razorpay when keys are set
  geography, // optional stand-in for the registration check only ({ resolveServiceableAddress }); tests use it
  storage = createFileStorage({ rootDir: env.assetStorageDir }),
  scanner = createScanner(env.uploadScanner),
  breachCheck = createBreachCheck({ mode: env.passwordBreachCheck, log }),
  version,
  responseCheck,
}) {
  const auth = createAuthService({ db, config: env, clock, log });
  const mfa = createMfaService({ db, config: env, clock, auth });
  const bootstrap = createBootstrapService({ db, config: env, clock, auth, breachCheck });
  const outbox = createOutbox({ db, clock });
  // Nothing is served until a Super Admin (or the import tool) adds places: the master starts empty. The pending-orders guard is
  // the stand-in named in services/geography-service.js (SEC-059) until the orders module exists.
  const baseOnboarding = createOnboardingService({
    client,
    db,
    clock,
    outbox,
    log,
    // the geography service is made just below; it is only asked when a decision is taken
    isServed: async (a) =>
      (await (geography ?? geographyService).resolveServiceableAddress(
        Object.fromEntries(['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId'].map((k) => [k, String(a[k])])),
      )) !== null,
  });
  const customerStatus = createCustomerStatusService({ client, db, clock, outbox, log, onboarding: baseOnboarding });
  // Deactivating a Taluka or PIN code is refused while orders there are pending and switches off the customers who live only there.
  const geographyService = createGeographyService({
    client,
    db,
    clock,
    areaGuard: createOrdersAreaGuard({ db }),
    areaCascade: customerStatus,
    outbox,
    log,
  });
  const accounts = createPublicAccountService({
    client,
    db,
    config: env,
    clock,
    outbox,
    auth,
    geography: geography ?? geographyService,
    breachCheck,
  });
  const drafts = createDraftService({ client, db, clock, geography: geography ?? geographyService });
  const handoffs = createHandoffService({ client, db, config: env, clock, outbox, drafts, breachCheck });
  const pinAssignments = createPinAssignmentService({ client, db, clock });
  const customerSelf = createCustomerSelfService({ client, db, clock });
  const customerPassword = createCustomerPasswordService({ db, auth, outbox, clock, log, breachCheck });
  const addressBook = createAddressService({ client, db, clock, geography: geography ?? geographyService });
  const activationIssuer = createActivationIssuer({ db, config: env, outbox, clock });
  const userAdmin = createUserAdminService({ client, db, clock, activation: activationIssuer });
  const baseStaffInvites = createStaffInviteService({ client, db, activation: activationIssuer, clock, breachCheck });
  const staffRecovery = createStaffRecoveryService({ client, db, config: env, outbox, clock, breachCheck });
  const catalogueMasters = createCatalogueMastersService({ client, db, clock });
  const productService = createProductService({ client, db, clock });
  const priceRuleService = createPriceRuleService({ client, db, clock });
  const catalogueRead = createCatalogueReadService({ db, clock });
  const inventory = createInventoryService({ client, db, clock });
  const couponPricing = createCouponPricing({ db, clock });
  const baseOrders = createOrderService({ client, db, clock, catalogueRead, inventory, coupons: couponPricing });
  const rz = env.razorpay;
  const paymentGateway =
    gateway ?? (rz?.keyId && rz?.keySecret ? createRazorpayGateway({ keyId: rz.keyId, keySecret: rz.keySecret }) : null);
  // The notifier is made further down; a payment is only ever confirmed long after start-up.
  let tellPaid = null;
  let tellRefunded = null;
  const payments = createPaymentService({
    onPaid: (orderId) => tellPaid?.(orderId),
    onRefunded: (refundId) => tellRefunded?.(refundId),
    client,
    db,
    clock,
    gateway: paymentGateway,
    webhookSecret: rz?.webhookSecret ?? null,
    inventory,
  });
  const baseCouponService = createCouponService({ client, db, clock });
  const adService = createAdService({ client, db, clock });
  const cmsService = createCmsService({ client, db, clock });
  const settingsService = createSettingsService({ db, storage, clock });
  const dashboardService = createDashboardService({ db, clock, settings: settingsService });
  // What this person does not see of customers' personal details (D-0259).
  const hiddenFrom = async (principal) => (principal?.role === 'ASSISTANT_MANAGER' ? settingsService.maskedFields() : []);
  const notificationService = createNotificationService({ db, clock });
  // a channel can be switched on only where its account is set up: a real mail server, or a Firebase project (D-0341)
  const notificationConfigService = createNotificationConfigService({
    db,
    clock,
    credentialsPresent: (channel) => (channel === 'EMAIL' && env.emailTransport === 'smtp') || (channel === 'PUSH' && Boolean(env.fcm)),
  });
  const ledgerService = createLedgerService({
    client,
    db,
    clock,
    consolidated: () => settingsService.consolidatedStatementEnabled(),
  });
  const bookService = createBookService({ client, db, clock });
  const exportService = createExportService({
    client,
    db,
    storage,
    dashboard: dashboardService,
    ledger: ledgerService,
    books: bookService,
    clock,
  });
  const importService = createImportService({
    books: bookService,
    client,
    db,
    storage,
    inventory,
    priceRules: priceRuleService,
    productService,
    clock,
    ledger: ledgerService,
    drafts,
    geography: geography ?? geographyService,
  });
  const assetRead = createAssetReadService({ db, storage, adService });
  const offerService = createOfferService({ db, clock });
  const favourites = createFavouriteService({ db, clock });
  const devices = createDeviceService({ db, clock });
  const baseTickets = createTicketService({
    client,
    db,
    clock,
    targets: () => settingsService.ticketTargets(),
    policy: () => settingsService.ticketPolicy(),
    stages: () => settingsService.ticketStages(),
  });
  const privacy = createPrivacyRequestService({ client, db, config: env, clock });
  const baseGrievances = createGrievanceService({ client, db, config: env, outbox, clock });
  const invoices = createInvoiceService({ client, db, clock, log });
  const baseCash = createCashService({
    client,
    db,
    clock,
    inventory,
    enabled: () => settingsService.counterCashEnabled(),
    policy: () => settingsService.cashPolicy(),
    onPaid: (orderId) => invoices.ensureForOrder(orderId),
  });
  // The same services, but a change to an order, ticket or complaint also writes the customer's in-app notice (D-0204).
  const notifier = createInAppNotifier({ db, clock, log });
  const {
    orders,
    tickets: ticketService,
    grievances,
    onboarding,
    coupons: couponService,
    staffInvites,
    cash: cashService,
  } = withNotices({
    cash: baseCash,
    onboarding: baseOnboarding,
    coupons: baseCouponService,
    staffInvites: baseStaffInvites,
    orders: baseOrders,
    tickets: baseTickets,
    grievances: baseGrievances,
    notifier,
  });
  tellPaid = async (orderId) => {
    // A failure here never undoes the payment; the worker issues any missing invoice.
    await invoices.ensureForOrder(orderId).catch((err) => log('warn', { message: 'invoice not issued at payment', name: err?.name }));
    await notifier.order('PAYMENT_CONFIRMED', orderId);
  };
  tellRefunded = (refundId) => notifier.refunded(refundId);
  const stockExceptions = createStockExceptionReadService({ db });
  const auditRead = createAuditReadService({ db });
  const bankNumbers = createBankNumberService({ client, db, clock });
  const mfaReset = createMfaResetService({ client, db, clock, outbox, log });
  const mfaRequirement = createMfaRequirementService({ client, db, clock, outbox, userAdmin, log });
  const sessionsService = createSessionService({ db, clock, auditAuth: auth.auditAuth });
  const assetService = createAssetService({ client, db, config: env, clock, storage, scanner, log });
  const handlers = {
    ...createAuthHandlers({ auth, mfa, bootstrap, staffInvites, staffRecovery, config: env, devices }),
    ...createPublicHandlers({ accounts }),
    ...createBankNumberHandlers({ bankNumbers }),
    ...createCashHandlers({ cashService, orderService: baseOrders }),
    ...createLedgerHandlers({ ledgerService }),
    ...createBookHandlers({ bookService }),
    ...createSessionHandlers({ sessionsService }),
    ...createMfaResetHandlers({ mfaReset }),
    ...createMfaRequirementHandlers({ mfaRequirement }),
    ...createAssetHandlers({ assetService, assetRead, config: env }),
    ...createGeographyHandlers({ geography: geographyService }),
    ...createPinAssignmentHandlers({ pinAssignments, clock }),
    ...createOnboardingHandlers({ onboarding, hiddenFrom }),
    ...createDraftHandlers({ drafts, onboarding }),
    ...createHandoffHandlers({ handoffs, drafts }),
    ...createCustomerSelfHandlers({ customerSelf, customerPassword }),
    ...createAdminCustomerHandlers({
      onboarding,
      customerSelf,
      customerStatus,
      customerErasure: createCustomerErasureService({ client, db, storage, clock, log }),
      customerCorrection: createCustomerCorrectionService({ client, db, geography: geography ?? geographyService, clock }),
      hiddenFrom,
    }),
    ...createAddressHandlers({ addressBook }),
    ...createUserAdminHandlers({ userAdmin, staffInvites, restrictions: createUserRestrictionService({ client, db, clock }) }),
    ...createCatalogueMastersHandlers({ masters: catalogueMasters }),
    ...createProductHandlers({ productService }),
    ...createPriceRuleHandlers({ priceRules: priceRuleService }),
    ...createCatalogueReadHandlers({ catalogueRead }),
    ...createInventoryHandlers({ inventory }),
    ...createOrderHandlers({ orders }),
    ...createPaymentHandlers({ payments, orders, creditStateOf: (refunds) => invoices.creditStateOf(refunds) }),
    ...createInvoiceHandlers({ invoices, orders, hiddenFrom }),
    ...createAuditHandlers({ auditRead }),
    ...createCouponHandlers({ couponService, onboarding }),
    ...createAdHandlers({ adService }),
    ...createCmsHandlers({ cms: cmsService }),
    ...createDashboardHandlers({ dashboard: dashboardService }),
    ...createSettingsHandlers({ settings: settingsService }),
    ...createNotificationHandlers({ notifications: notificationService }),
    ...createNotificationConfigHandlers({ notificationConfig: notificationConfigService }),
    ...createExportHandlers({ exportService, config: env }),
    ...createImportHandlers({ importService }),
    ...createOfferHandlers({ offerService }),
    ...createFavouriteHandlers({ favourites }),
    ...createDeviceHandlers({ devices }),
    ...createGrievanceHandlers({ grievances }),
    ...createPrivacyRequestHandlers({ privacy }),
    ...createTicketHandlers({ ticketService }),
    ...createStockExceptionHandlers({ stockExceptions, orders }),
  };
  const authorizer = authz.createAuthorizer({
    stepUpMaxAgeSeconds: env.stepUpMaxAgeSeconds,
    criticalStepUpMaxAgeSeconds: env.stepUpCriticalMaxAgeSeconds,
  });
  const limiter = createMongoRateLimiter({
    db,
    policy: {
      ...publicRoutes.PUBLIC_ROUTE_POLICY,
      ...authRouteLimits.AUTH_ATTEMPT_POLICY,
      ...uploadPolicy.UPLOAD_ATTEMPT_POLICY,
      ...geographyRules.GEO_LOOKUP_POLICY,
      ...CMS_READ_POLICY,
      ...CONTACT_READ_POLICY,
      ...handoffRules.HANDOFF_ATTEMPT_POLICY,
    },
    secret: env.sessionHmacSecret,
  });
  return createApp({
    version,
    log,
    trustProxyHops: env.trustProxyHops,
    responseCheck,
    operations: {
      handlers,
      authorizer,
      resolvePrincipal: createPrincipalResolver({ auth, config: env, handoff: handoffs }),
      validators: createBodyValidators(),
      limiter,
      redact: async (principal, op, payload) => (op.kind === 'self' ? payload : maskBody(payload, await hiddenFrom(principal))),
    },
  });
}

export async function startApi({ env, log }) {
  const { client, db, close } = await connect({ uri: env.mongodbUri, dbName: env.mongodbDb });
  return { app: buildApp({ env, db, client, log }), close };
}
